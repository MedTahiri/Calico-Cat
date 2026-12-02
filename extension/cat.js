// The cat: behaviour (a small state machine with a bit of randomness and a
// sleepiness/curiosity "mood"), physics (walking, jumping, falling, riding on
// windows) and interaction (click, drag & throw, petting, cursor chasing).

import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {Sprite} from './sprite.js';
import {SKINS, DEFAULT_SKIN} from './skins.js';
import {World, segAt, clamp, dropX} from './world.js';

const GRAVITY = 2400;      // px/s²
const WALK_SPEED = 72;     // px/s for a cat of REF_SIZE
const RUN_SPEED = 300;
const REF_SIZE = 84;

const rand = (a, b) => a + Math.random() * (b - a);
const chance = p => Math.random() < p;

// Survives disable/enable (e.g. screen lock), so the cat stays where it was.
let SAVED = null;

export class Cat {
    constructor(ext) {
        this._ext = ext;
        this._settings = ext.getSettings();
        this._world = new World();

        this.x = 0;
        this.y = 0;
        this.vx = 0;
        this.vy = 0;
        this.speed = 0;
        this.ground = null;
        this.state = 'sit';
        this._st = {};
        this._clip = null;
        this._awake = 0;
        this._sleepAt = this._newSleepAt();
        this._interest = 0;
        this._chaseCooldown = 0;
        this._playfulUntil = 0;
        this._clicks = [];
        this._ptr = [];
        this._ptrSpeed = 0;
        this._pet = {acc: 0, last: 0, cooldown: 0};
        this._press = null;
        this._grab = null;
        this._menuOpen = false;
        this._hiddenByOverview = Main.overview.visible;
        this._visCheck = 0;
        this._tickId = 0;

        // full-screen, non-reactive layer above all windows; only the cat
        // itself (a small hit box) receives input, so it never blocks work.
        this._layer = new St.Widget({reactive: false});
        Main.layoutManager.addTopChrome(this._layer);
        // the shell tears its UI down on logout without disabling extensions
        this._layer.connect('destroy', () => {
            if (this._tickId)
                GLib.source_remove(this._tickId);
            this._tickId = 0;
            this._layer = null;
        });

        this._readSettings();
        this._buildSprite();

        this._settingsId = this._settings.connect('changed', (_s, key) => this._onSetting(key));
        this._overviewIds = [
            Main.overview.connect('showing', () => {
                this._hiddenByOverview = true;
                this._updateVisibility();
            }),
            Main.overview.connect('hidden', () => {
                this._hiddenByOverview = false;
                this._updateVisibility();
            }),
        ];
        this._wsId = global.workspace_manager.connect('active-workspace-changed',
            () => this._world.invalidate());
        this._monId = Main.layoutManager.connect('monitors-changed', () => {
            this._world.invalidate();
            if (Main.layoutManager.monitors.length && !this._needSpawn)
                this._rescue();
        });
        this._restackId = global.display.connect('restacked', () => this._world.invalidate());

        this._needSpawn = false;
        if (Main.layoutManager.monitors.length && Main.layoutManager.primaryMonitor)
            this._spawn();
        else
            this._needSpawn = true;
        this._last = GLib.get_monotonic_time();
        this._schedule(16);
    }

    // ------------------------------------------------------------------ setup

    _readSettings() {
        this.sitH = this._settings.get_int('size');
        this.k = this.sitH / REF_SIZE;
        this.catW = this.sitH * 1.25;
        this._skin = SKINS[this._settings.get_string('skin')] ? this._settings.get_string('skin') : DEFAULT_SKIN;
        this._chaseOn = this._settings.get_boolean('chase-cursor');
        this._world.walkOnWindows = this._settings.get_boolean('walk-on-windows');
        this._world.invalidate();
        this._activity = this._settings.get_double('activity');
        this._bubbles = this._settings.get_boolean('show-bubbles');
    }

    _onSetting(key) {
        const oldSkin = this._skin, oldSize = this.sitH;
        this._readSettings();
        if (key === 'size' || key === 'skin') {
            if (oldSkin !== this._skin || oldSize !== this.sitH)
                this._buildSprite();
        }
    }

    _buildSprite() {
        const facing = this.sprite?.facingLeft ?? false;
        if (this._menu) {
            this._menu.destroy();
            this._menu = null;
        }
        this._endPress();
        this.sprite?.destroy();

        const dir = `${this._ext.path}/skins/${this._skin}`;
        this.sprite = new Sprite(dir, SKINS[this._skin], this.sitH);
        this._layer.add_child(this.sprite.actor);
        this.sprite.setFacing(facing);

        const hit = this.sprite.hit;
        hit.connect('button-press-event', (_a, e) => this._onPress(e));
        hit.connect('button-release-event', (_a, e) => this._onRelease(e));
        hit.connect('motion-event', (_a, e) => this._onMotion(e));
        hit.connect('scroll-event', () => Clutter.EVENT_STOP);

        this._buildMenu();
        if (this._clip) {
            const name = this._clip.name;
            this._clip = null;
            this.play(name);
        } else {
            this.play('sit');
        }
        this.sprite.place(this.x, this.y);
    }

    _buildMenu() {
        this._menu = new PopupMenu.PopupMenu(this.sprite.actor, 0.5, St.Side.BOTTOM);
        Main.uiGroup.add_child(this._menu.actor);
        this._menu.actor.hide();
        this._menuMgr = new PopupMenu.PopupMenuManager(this.sprite.actor);
        this._menuMgr.addMenu(this._menu);

        this._menu.addAction('Pet', () => this._petted());
        this._menu.addAction('Play', () => this._doPlay());
        this._sleepItem = this._menu.addAction('Go to sleep', () => {
            if (this.state === 'sleep')
                this._wake();
            else
                this._goSleep(true);
        });
        this._menu.addAction('Come here', () => this._comeToPointer());
        const chase = new PopupMenu.PopupSwitchMenuItem('Chase my cursor', this._chaseOn);
        chase.connect('toggled', (_i, on) => this._settings.set_boolean('chase-cursor', on));
        this._menu.addMenuItem(chase);
        this._menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._menu.addAction('Settings…', () => this._ext.openPreferences());

        this._menu.connect('open-state-changed', (_m, open) => {
            this._menuOpen = open;
            if (open) {
                chase.setToggleState(this._chaseOn);
                this._sleepItem.label.text = this.state === 'sleep' ? 'Wake up' : 'Go to sleep';
                if (['move', 'chase', 'act'].includes(this.state))
                    this._sit(rand(3, 6));
            }
        });
    }

    _spawn() {
        const saved = SAVED;
        SAVED = null;
        if (saved) {
            this.x = saved.x;
            this.y = saved.y;
            this.sprite.setFacing(saved.facing);
            this._awake = saved.awake;
            this._sleepAt = saved.sleepAt;
            const f = this._world.floorAt(this.x, this.y - 1);
            if (saved.onFloor) {
                this.y = f.y;
                this.ground = f;
                if (saved.sleeping)
                    this._sleep(saved.sleepLeft);
                else
                    this._sit(rand(1, 3));
            } else {
                this._fall(0, 0);
            }
            this._rescue();
            return;
        }
        // first appearance: trot in from the left edge of the primary screen
        const f = this._world.floor(Main.layoutManager.primaryIndex);
        this.ground = f;
        this.x = f.x0 - this.catW * 0.4;
        this.y = f.y;
        this.sprite.setFacing(false);
        this._moveTo(f.x0 + rand(150, 400) * this.k, {
            onArrive: () => this._act('look', () => this._sit(rand(2, 4))),
        });
    }

    destroy() {
        SAVED = {
            x: this.x, y: this.y, facing: this.sprite?.facingLeft ?? false,
            onFloor: this.ground?.kind === 'floor',
            awake: this._awake, sleepAt: this._sleepAt,
            sleeping: this.state === 'sleep',
            sleepLeft: this.state === 'sleep' ? Math.max(10, this._st.dur - this._st.t) : 0,
        };
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = 0;
        this._endPress();
        this._settings.disconnect(this._settingsId);
        this._overviewIds.forEach(id => Main.overview.disconnect(id));
        global.workspace_manager.disconnect(this._wsId);
        Main.layoutManager.disconnect(this._monId);
        global.display.disconnect(this._restackId);
        this._menu?.destroy();
        this._menu = null;
        if (this._layer) {
            Main.layoutManager.removeChrome(this._layer);
            this._layer.destroy();
        }
        this.sprite = null;
        this._layer = null;
        this._settings = null;
    }

    // ------------------------------------------------------------- main loop

    _schedule(ms) {
        if (this._tickId)
            GLib.source_remove(this._tickId);
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._tickId = 0;
            this._tick();
            return GLib.SOURCE_REMOVE;
        });
    }

    _tick() {
        if (!this._layer)
            return;
        const now = GLib.get_monotonic_time();
        // no screen yet (session starting, monitors being reconfigured)
        if (Main.layoutManager.monitors.length === 0 || !Main.layoutManager.primaryMonitor) {
            this._last = now;
            this._schedule(250);
            return;
        }
        if (this._needSpawn) {
            this._needSpawn = false;
            this._spawn();
        }
        const dt = Math.min((now - this._last) / 1e6, 0.1);
        this._last = now;
        try {
            this._update(dt, now / 1000);
        } catch (e) {
            logError(e, 'calico-cat');
            this._rescue(true);
        }
        if (!this._layer)
            return;
        const busy = ['move', 'chase', 'air', 'crouch', 'drag'].includes(this.state) ||
            (this._clip && this._clip.def.fps > 4.5) || this._press;
        this._schedule(busy ? 16 : 50);
    }

    _update(dt, nowMs) {
        this._sampleCursor(nowMs);

        this._visCheck -= dt;
        if (this._visCheck <= 0) {
            this._visCheck = 0.5;
            this._updateVisibility();
        }

        // stay glued to the floor / the window we're sitting on
        if (!['drag', 'air', 'crouch'].includes(this.state)) {
            const r = this._world.refresh(this.ground, this.x);
            if (!r) {
                this._fall(0, 0);
            } else {
                this.x += r.dx;
                this.y = r.p.y;
                this.ground = r.p;
            }
        }

        if (!this._menuOpen || this.state === 'air') {
            switch (this.state) {
            case 'sit': this._sitTick(dt); break;
            case 'move': this._moveTick(dt); break;
            case 'chase': this._chaseTick(dt); break;
            case 'crouch': this._crouchTick(dt); break;
            case 'air': this._airTick(dt); break;
            case 'sleep': this._sleepTick(dt); break;
            case 'drag': this._dragTick(dt); break;
            case 'act': break;
            }
        }

        this._advanceClip(dt);
        if (this.state !== 'sleep')
            this._awake += dt;
        if (this._st.t !== undefined)
            this._st.t += dt;
        this._chaseCheck(dt, nowMs);
        this._pet.cooldown = Math.max(0, this._pet.cooldown - dt);

        // let the body swing settle after being carried
        const sw = this.sprite.swing;
        if (this.state !== 'drag' && sw.rotation_angle_z !== 0) {
            const a = sw.rotation_angle_z * Math.max(0, 1 - dt * 8);
            sw.rotation_angle_z = Math.abs(a) < 0.5 ? 0 : a;
        }
        this.sprite.place(this.x, this.y);
    }

    _updateVisibility() {
        if (!this._layer)
            return;
        const mon = this._world.monitorIndexAt(this.x, this.y - 1);
        const fullscreen = global.display.get_monitor_in_fullscreen(mon);
        const visible = !fullscreen && !this._hiddenByOverview;
        if (visible !== this._layer.visible)
            this._layer.visible = visible;
    }

    // Something went wrong or the screen layout changed: put the cat back
    // on a valid floor.
    _rescue(force = false) {
        const mons = Main.layoutManager.monitors;
        const inside = mons.some(m => this.x >= m.x && this.x <= m.x + m.width &&
            this.y >= m.y && this.y <= m.y + m.height + 4);
        if (!force && inside)
            return;
        const f = this._world.floor(this._world.monitorIndexAt(this.x, this.y));
        this.x = clamp(this.x, f.x0 + this.catW, f.x1 - this.catW);
        this.y = f.y;
        this.ground = f;
        this._endPress();
        this._sit(rand(1, 3));
    }

    // ------------------------------------------------------------- animation

    play(name, {onDone = null, restart = false} = {}) {
        const def = this.sprite.clips[name] ?? this.sprite.clips.sit;
        if (!restart && this._clip && this._clip.name === name && !this._clip.done) {
            this._clip.onDone = onDone;
            return;
        }
        const prev = this._clip?.name;
        this._clip = {name, def, i: 0, t: 0, onDone, rate: 1, done: false};
        const airy = ['airUp', 'airDown', 'reach', 'crouch', 'land', 'dangle'];
        let fade = Math.max(def.fade ?? 0, 120);
        if (airy.includes(name) || airy.includes(prev))
            fade = 50;
        if (['walk', 'run'].includes(name) && ['walk', 'run'].includes(prev))
            fade = 80;
        this._showFrame(fade);
    }

    _showFrame(fade) {
        const c = this._clip;
        const [anim, idx] = c.def.frames[c.i];
        this.sprite.show(anim, idx, fade);
    }

    _advanceClip(dt) {
        const c = this._clip;
        if (!c || c.done)
            return;
        c.t += dt * c.def.fps * c.rate;
        while (c.t >= 1) {
            c.t -= 1;
            if (c.i < c.def.frames.length - 1) {
                c.i++;
                this._showFrame(c.def.fade ?? 0);
            } else if (c.def.loop) {
                c.i = 0;
                this._showFrame(c.def.fade ?? 0);
            } else {
                c.done = true;
                const cb = c.onDone;
                c.onDone = null;
                if (cb)
                    cb();
                return;
            }
        }
    }

    _enter(state, st = {}) {
        this.state = state;
        this._st = {t: 0, ...st};
    }

    _face(dx) {
        if (Math.abs(dx) > 1)
            this.sprite.setFacing(dx < 0);
    }

    // ------------------------------------------------------------- behaviours

    _sit(dur = rand(2, 6)) {
        this._enter('sit', {dur, blink: rand(1.5, 4)});
        this.speed = 0;
        this.play('sit');
    }

    _sitTick() {
        const st = this._st;
        if (st.t > st.blink && this._clip.name === 'sit') {
            st.blink = st.t + rand(2.5, 7);
            this.play('blink', {onDone: () => this.state === 'sit' && this.play('sit')});
        }
        // glance towards a nearby moving cursor
        const p = this._ptr[this._ptr.length - 1];
        if (p && this._ptrSpeed > 150 && Math.abs(p.x - this.x) < 500 && Math.abs(p.y - this.y) < 500)
            this._face(p.x - this.x);
        if (st.t > st.dur)
            this._decide();
    }

    // play a one-shot clip standing still, then continue
    _act(clip, then = null) {
        this._enter('act');
        this.speed = 0;
        this.play(clip, {restart: true, onDone: () => (then ? then() : this._decide())});
    }

    _decide() {
        if (this._menuOpen) {
            this._sit(2);
            return;
        }
        if (this._awake > this._sleepAt) {
            this._goSleep();
            return;
        }
        const a = this._activity;
        const seg = this._seg();
        const options = [
            [22 / a, () => this._sit(rand(2, 7) / Math.sqrt(a))],
            [30 * a, () => this._wander(false)],
            [4 * a, () => this._wander(true)],
            [10, () => this._act('look', () => this._sit(rand(1, 3)))],
            [5, () => this._act('stretch', () => this._sit(rand(1, 3)))],
            [7 * a, () => this._doPlay()],
            [4 * a, () => this._act('play2', () => this._sit(rand(1, 3)))],
            [3, () => this._act('content', () => this._sit(rand(1, 3)))],
        ];
        if (this.ground?.kind === 'floor') {
            const cross = this._world.crossings(this.ground.mon);
            if (cross.length)
                options.push([7 * a, () => this._crossTo(cross[Math.floor(Math.random() * cross.length)])]);
        }
        const targets = this._world.jumpTargets(this.ground, this.x, this.y, this.sitH, this.catW);
        if (targets.length) {
            const up = targets.filter(t => t.p.y < this.y);
            const down = targets.filter(t => t.p.y > this.y);
            if (up.length)
                options.push([12 * a, () => this._leapTo(up[Math.floor(Math.random() * up.length)])]);
            if (down.length)
                options.push([(this.ground?.kind === 'window' ? 14 : 2) * a,
                    () => this._leapTo(down[Math.floor(Math.random() * down.length)])]);
        }
        if (!seg || seg[1] - seg[0] < this.catW * 2.5)
            options.splice(1, 2); // no room to wander here
        let total = options.reduce((s, o) => s + o[0], 0);
        let r = Math.random() * total;
        for (const [w, fn] of options) {
            r -= w;
            if (r <= 0) {
                fn();
                return;
            }
        }
        this._sit();
    }

    _seg() {
        if (!this.ground)
            return null;
        if (this.ground.kind === 'floor')
            return [this.ground.x0, this.ground.x1];
        return segAt(this.ground, this.x);
    }

    _clampToGround(x) {
        const seg = this._seg();
        if (!seg)
            return x;
        const m = this.ground.kind === 'floor' ? this.catW * 0.5 : this.catW * 0.45;
        return clamp(x, seg[0] + m, seg[1] - m);
    }

    _wander(zoomies) {
        const dist = zoomies ? rand(350, 900) : rand(80, 450);
        const dir = chance(0.5) ? -1 : 1;
        let tx = this._clampToGround(this.x + dir * dist * this.k);
        if (Math.abs(tx - this.x) < 40)
            tx = this._clampToGround(this.x - dir * dist * this.k);
        this._moveTo(tx, {run: zoomies});
    }

    _moveTo(tx, {run = false, onArrive = null} = {}) {
        this._enter('move', {tx, run, onArrive});
    }

    // walk/run toward tx with smooth acceleration; returns true on arrival
    _stepToward(tx, dt, run) {
        const dx = tx - this.x;
        const dist = Math.abs(dx);
        if (dist < 2) {
            this.speed = 0;
            return true;
        }
        const walk = WALK_SPEED * this.k, runS = RUN_SPEED * this.k;
        let want = run ? runS : walk;
        want = Math.min(want, Math.max(walk * 0.55, dist * 2.8)); // ease out
        const acc = (want > this.speed ? 700 : 1100) * this.k;
        this.speed += clamp(want - this.speed, -acc * dt, acc * dt);
        this.speed = Math.max(this.speed, walk * 0.4);
        const step = Math.min(dist, this.speed * dt);
        this.x += Math.sign(dx) * step;
        this._face(dx);

        const running = this.speed > walk * 1.8;
        this.play(running ? 'run' : 'walk');
        this._clip.rate = clamp(this.speed / (running ? runS : walk), 0.55, 1.5);
        return dist - step < 2;
    }

    _moveTick(dt) {
        const st = this._st;
        const tx = this._clampToGround(st.tx);
        if (this._stepToward(tx, dt, st.run)) {
            this.speed = 0;
            if (st.onArrive)
                st.onArrive();
            else if (st.run)
                this._act('stretch', () => this._sit());
            else
                this._sit();
        }
    }

    // walk up to the shared edge, then leap over onto the other monitor
    _crossTo(cross, {run = false, then = null} = {}) {
        const k = this.k;
        const startX = cross.edge - cross.side * this.catW * 0.9;
        const go = () => {
            const f = cross.to;
            const tx = clamp(cross.edge + cross.side * rand(110, 220) * k,
                f.x0 + this.catW * 0.6, f.x1 - this.catW * 0.6);
            this._jump(tx, f.y, f.id, {
                apexY: Math.min(this.y, f.y) - this.sitH * 1.3,
                onLand: then ?? (() => this._act('look', () => this._sit(rand(1, 3)))),
            });
        };
        if (Math.abs(this.x - startX) < 30)
            go();
        else
            this._moveTo(startX, {run, onArrive: go});
    }

    _doPlay() {
        this._act('play', () => this._sit(rand(1, 3)));
    }

    _comeToPointer() {
        const p = this._ptr[this._ptr.length - 1];
        if (!p)
            return;
        const pm = this._world.monitorIndexAt(p.x, p.y);
        if (this.ground?.kind === 'floor' && pm !== this.ground.mon) {
            const cross = this._world.crossings(this.ground.mon).find(c => c.to.mon === pm);
            if (cross) {
                this._crossTo(cross, {run: true, then: () => this._comeToPointer()});
                return;
            }
        }
        const tx = this._clampToGround(p.x);
        this._moveTo(tx, {
            run: Math.abs(tx - this.x) > 250,
            onArrive: () => {
                this._face(p.x - this.x);
                this._hearts(1);
                this._act('content', () => this._sit());
            },
        });
    }

    // ---------------------------------------------------------- jump & fall

    _leapTo(t) {
        this._jump(t.x, t.p.y, t.p.id, {});
    }

    // anticipation crouch, then a ballistic arc through an apex
    _jump(tx, ty, targetId, {apexY = null, style = 'leap', onLand = null, crouch = 0.24} = {}) {
        this._enter('crouch', {tx, ty, targetId, apexY, style, onLand, crouch});
        this.speed = 0;
        this._face(tx - this.x);
        this.play('crouch');
    }

    _crouchTick() {
        const st = this._st;
        if (st.t < st.crouch)
            return;
        let apex = st.apexY ?? Math.min(this.y, st.ty) - Math.max(30, this.sitH * 0.55);
        apex = Math.min(apex, this.y - 15, st.ty - 15);
        const up = this.y - apex, down = st.ty - apex;
        const t = Math.sqrt(2 * up / GRAVITY) + Math.sqrt(2 * down / GRAVITY);
        this.vy = -Math.sqrt(2 * GRAVITY * up);
        this.vx = (st.tx - this.x) / t;
        this._launch(st.style, st.targetId, st.onLand);
    }

    _fall(vx, vy, onLand = null) {
        this.vx = vx;
        this.vy = vy;
        this._launch('fall', null, onLand);
    }

    _launch(style, targetId, onLand) {
        const fromId = this.ground?.id ?? null;
        this._enter('air', {style, targetId, onLand, fromId});
        this.ground = null;
    }

    _airTick(dt) {
        const st = this._st;
        const y0 = this.y;
        this.vy = Math.min(this.vy + GRAVITY * dt, 2600);
        this.x += this.vx * dt;
        this.y += this.vy * dt;

        // thrown/dropped: bounce off the outer screen edges and the gaps
        // between monitors; aimed jumps follow their planned arc (they may
        // cross from one monitor to another)
        if (st.style === 'fall') {
            const x0 = this.x - this.vx * dt;
            if (!this._world.onScreen(this.x, Math.min(this.y, y0))) {
                this.x = x0;
                this.vx = -this.vx * 0.3;
            }
            const m = this._world.monitor(this._world.monitorIndexAt(this.x, y0));
            if (this.y < m.y + this.sitH) {
                this.y = m.y + this.sitH;
                this.vy = Math.max(this.vy, 0);
            }
        }
        if (this.vx)
            this._face(this.vx);

        if (st.style === 'reach' && this.vy < 120)
            this.play('reach');
        else if (st.style === 'fall' && this.vy < 300)
            this.play('dangle');
        else
            this.play(this.vy < 0 ? 'airUp' : 'airDown');

        if (this.vy > 0) {
            const p = this._world.landingFor(this.x, y0, this.y, st.targetId,
                st.targetId ? st.fromId : null);
            const floor = this._world.floorAt(this.x, y0);
            if (p)
                this._land(p, this.vy);
            else if (this.y >= floor.y)
                this._land(floor, this.vy);
        }
    }

    _land(p, impact) {
        const st = this._st;
        this.y = p.y;
        this.ground = p;
        this.vx = this.vy = 0;
        this.speed = 0;
        const hard = st.style === 'fall' && impact > 1300;
        this._enter('act');
        this.play('land', {restart: true});
        const hold = hard ? 0.4 : 0.16;
        this._clip.def = {...this._clip.def, fps: 1 / hold};
        this._clip.onDone = () => {
            if (st.onLand)
                st.onLand();
            else if (hard)
                this._act('grumpy', () => this._sit(rand(1, 2)));
            else
                this._sit(rand(1, 3));
        };
    }

    // ------------------------------------------------------------- sleeping

    _newSleepAt() {
        const hour = GLib.DateTime.new_now_local().get_hour();
        const night = hour >= 22 || hour < 7;
        return rand(200, 520) * (night ? 0.55 : 1);
    }

    _goSleep(now = false) {
        // cats sleep where they like, but mostly down on the taskbar
        if (this.ground?.kind === 'window' && !now && chance(0.6)) {
            const f = this._world.floorAt(this.x, this.y);
            const tx = dropX(this.ground, this.x, this.x + (chance(0.5) ? -1 : 1) * rand(60, 160),
                this.catW, f.x0 + this.catW, f.x1 - this.catW);
            this._jump(tx, f.y, f.id, {
                onLand: () => this._fallAsleep(),
            });
            return;
        }
        if (!now && this.ground?.kind === 'floor' && chance(0.7)) {
            this._moveTo(this._clampToGround(this.x + (chance(0.5) ? -1 : 1) * rand(80, 300) * this.k), {
                onArrive: () => this._fallAsleep(),
            });
            return;
        }
        this._fallAsleep();
    }

    _fallAsleep() {
        this._act('yawn', () => this._sleep(rand(70, 260)));
    }

    _sleep(dur) {
        this._enter('sleep', {dur, z: 1.5});
        this.play('sleep');
    }

    _sleepTick() {
        const st = this._st;
        if (st.t > st.z) {
            st.z = st.t + rand(2.2, 3.4);
            this._bubble(chance(0.5) ? 'z' : 'Z', 'calico-cat-zzz', {
                dy: -this.sitH * 0.55, dx: (this.sprite.facingLeft ? -1 : 1) * this.sitH * 0.25, rise: 40,
            });
        }
        if (st.t > st.dur)
            this._wake();
    }

    _wake() {
        this._awake = 0;
        this._sleepAt = this._newSleepAt();
        this._act('yawn', () => this._act('stretch', () => this._sit(rand(1, 3))));
    }

    // --------------------------------------------------------- cursor chase

    _sampleCursor(nowMs) {
        const [x, y] = global.get_pointer();
        const h = this._ptr;
        h.push({x, y, t: nowMs});
        while (h.length > 2 && nowMs - h[0].t > 160)
            h.shift();
        let d = 0;
        for (let i = 1; i < h.length; i++)
            d += Math.hypot(h[i].x - h[i - 1].x, h[i].y - h[i - 1].y);
        const span = (h[h.length - 1].t - h[0].t) / 1000;
        this._ptrSpeed = span > 0 ? d / span : 0;
    }

    _chaseCheck(dt, nowMs) {
        this._chaseCooldown = Math.max(0, this._chaseCooldown - dt);
        if (!this._chaseOn || this._menuOpen || this._press || this._chaseCooldown > 0 ||
            !['sit', 'move'].includes(this.state) || !this._layer.visible) {
            this._interest = Math.max(0, this._interest - dt);
            return;
        }
        const p = this._ptr[this._ptr.length - 1];
        const d = Math.hypot(p.x - this.x, p.y - (this.y - this.sitH * 0.6));
        const playful = nowMs < this._playfulUntil ? 2.5 : 1;
        if (this._ptrSpeed > 650 && d < 900)
            this._interest += dt * (this._ptrSpeed / 1500) * playful * this._activity;
        else
            this._interest = Math.max(0, this._interest - dt * 0.4);
        if (this._interest > 0.45) {
            this._interest = 0;
            this._startChase();
        }
    }

    _startChase() {
        this._enter('chase', {still: 0, pounceCd: 0.6, swat: 0, hop: 0});
        this._face(this._ptr[this._ptr.length - 1].x - this.x);
        if (chance(0.5))
            this._bubble('!', 'calico-cat-bubble', {});
    }

    _endChase() {
        this._chaseCooldown = rand(8, 20) / this._activity;
        if (chance(0.5))
            this._act('play', () => this._sit(rand(2, 4)));
        else
            this._act('look', () => this._sit(rand(2, 4)));
    }

    _chaseTick(dt) {
        const st = this._st;
        const p = this._ptr[this._ptr.length - 1];
        st.still = this._ptrSpeed < 40 ? st.still + dt : 0;
        st.pounceCd -= dt;
        st.hop -= dt;
        if (st.still > 3 || st.t > 25) {
            this._endChase();
            return;
        }
        const rise = this.y - p.y; // how far above the cat's feet the cursor is

        // cursor way below us (we're up on a window) -> jump down after it
        if (rise < -60 && this.ground?.kind === 'window' && st.hop <= 0) {
            const f = this._world.floorAt(p.x, p.y);
            if (p.y <= f.y + 5) {
                const tx = dropX(this.ground, this.x, this.x + clamp(p.x - this.x, -300, 300),
                    this.catW, f.x0 + this.catW, f.x1 - this.catW);
                this._jump(tx, f.y, f.id, {onLand: () => this._resumeChase(st)});
                return;
            }
        }
        // cursor above, over a window edge we can reach -> climb up there
        if (rise > this.sitH * 3 && st.hop <= 0 && this._world.walkOnWindows) {
            st.hop = 1.5;
            const t = this._world.jumpTargets(this.ground, this.x, this.y, this.sitH, this.catW)
                .filter(c => c.p.y < this.y && c.p.y > p.y && segAt(c.p, p.x));
            if (t.length) {
                const c = t[0];
                const seg = segAt(c.p, p.x);
                const tx = clamp(p.x, seg[0] + this.catW * 0.5, seg[1] - this.catW * 0.5);
                if (Math.abs(tx - this.x) < 600) {
                    this._jump(tx, c.p.y, c.p.id, {onLand: () => this._resumeChase(st)});
                    return;
                }
            }
        }

        // cursor is on another monitor: follow it over there
        const pm = this._world.monitorIndexAt(p.x, p.y);
        if (this.ground?.kind === 'floor' && pm !== this.ground.mon) {
            const cross = this._world.crossings(this.ground.mon).find(c => c.to.mon === pm);
            if (cross) {
                const startX = cross.edge - cross.side * this.catW * 0.9;
                if (Math.abs(this.x - startX) < 30)
                    this._crossTo(cross, {then: () => this._resumeChase(st)});
                else
                    this._stepToward(startX, dt, true);
                return;
            }
        } else if (this.ground?.kind === 'window' && pm !== this._world.monitorIndexAt(this.x, this.y - 1) &&
                   st.hop <= 0) {
            st.hop = 1.5;
            const f = this._world.floorAt(this.x, this.y);
            const tx = dropX(this.ground, this.x, p.x < this.x ? this.x - 200 : this.x + 200,
                this.catW, f.x0 + this.catW, f.x1 - this.catW);
            this._jump(tx, f.y, f.id, {onLand: () => this._resumeChase(st)});
            return;
        }

        const tx = this._clampToGround(p.x);
        const dx = tx - this.x;
        if (Math.abs(dx) > 22) {
            this._stepToward(tx, dt, Math.abs(dx) > 160);
            return;
        }
        this.speed = 0;
        this._face(p.x - this.x);
        const near = Math.abs(p.x - this.x) < this.catW * 0.8;
        if (near && rise > this.sitH * 0.9 && rise < this.sitH * 3.4 && st.pounceCd <= 0) {
            // leap straight up and bat at the cursor
            st.pounceCd = rand(0.9, 1.8);
            const apex = p.y + this.sitH * 1.05;
            this._jump(this.x + clamp(p.x - this.x, -40, 40), this.y, this.ground.id, {
                apexY: apex, style: 'reach', crouch: 0.18,
                onLand: () => this._resumeChase(st),
            });
        } else if (near && rise > -20 && rise <= this.sitH * 0.9) {
            if (this._clip.name !== 'play' || this._clip.done)
                this.play('play', {restart: true});
        } else if (this._clip.name !== 'sit') {
            this.play('sit');
        }
    }

    _resumeChase(st) {
        this._enter('chase', {...st, t: st.t + 1});
    }

    // --------------------------------------------------------- interaction

    _onPress(e) {
        const btn = e.get_button();
        if (btn === Clutter.BUTTON_SECONDARY) {
            this._menu.toggle();
            return Clutter.EVENT_STOP;
        }
        if (btn !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_STOP;
        if (this._menu?.isOpen)
            this._menu.close();
        const [px, py] = e.get_coords();
        this._press = {
            x: px, y: py, offX: this.x - px, offY: this.y - py,
            t: GLib.get_monotonic_time() / 1000, dragging: false,
        };
        this._grab = global.stage.grab(this.sprite.hit);
        return Clutter.EVENT_STOP;
    }

    _onMotion(e) {
        const [px, py] = e.get_coords();
        if (this._press) {
            if (!this._press.dragging && Math.hypot(px - this._press.x, py - this._press.y) > 6)
                this._startDrag();
            if (this._press.dragging) {
                this.x = px + this._press.offX;
                this.y = py + this._press.offY;
                this.sprite.place(this.x, this.y);
            }
            return Clutter.EVENT_STOP;
        }
        // stroking the cat with the pointer = petting
        const now = GLib.get_monotonic_time() / 1000;
        const pet = this._pet;
        if (now - pet.last > 450)
            pet.acc = 0;
        if (pet.lx !== undefined)
            pet.acc += Math.min(60, Math.hypot(px - pet.lx, py - pet.ly));
        pet.lx = px;
        pet.ly = py;
        pet.last = now;
        if (pet.acc > 420 && pet.cooldown <= 0) {
            pet.acc = 0;
            pet.cooldown = 2.5;
            this._petted();
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _onRelease(e) {
        if (!this._press || e.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_STOP;
        const press = this._press;
        this._endPress();
        if (press.dragging)
            this._throw();
        else
            this._click();
        return Clutter.EVENT_STOP;
    }

    _endPress() {
        if (this._grab) {
            this._grab.dismiss();
            this._grab = null;
        }
        this._press = null;
    }

    _startDrag() {
        this._press.dragging = true;
        // hold the cat by the scruff: keep the pointer on its upper body
        this._press.offX = clamp(this._press.offX, -this.catW * 0.25, this.catW * 0.25);
        this._press.offY = clamp(this._press.offY, this.sitH * 0.55, this.sitH * 1.0);
        this._enter('drag');
        this.ground = null;
        this.play('dangle');
        if (chance(0.6))
            this._bubble(chance(0.5) ? 'Mew?!' : '!', 'calico-cat-bubble', {});
    }

    _dragTick(dt) {
        const p = this._ptr[this._ptr.length - 1];
        // safety net in case the release event never reaches us
        const [, , mods] = global.get_pointer();
        if (this._press) {
            if (mods & Clutter.ModifierType.BUTTON1_MASK)
                this._press.sawButton = true;
            else if (this._press.sawButton)
                this._endPress();
        }
        if (this._press) {
            this.x = p.x + this._press.offX;
            this.y = p.y + this._press.offY;
        }
        // body swings with the motion
        const h = this._ptr;
        const span = (h[h.length - 1].t - h[0].t) / 1000;
        const vx = span > 0 ? (h[h.length - 1].x - h[0].x) / span : 0;
        const target = clamp(-vx * 0.025, -28, 28);
        const sw = this.sprite.swing;
        sw.rotation_angle_z += (target - sw.rotation_angle_z) * Math.min(1, dt * 10);
        if (!this._press)
            this._throw();
    }

    _throw() {
        const h = this._ptr;
        const span = Math.max((h[h.length - 1].t - h[0].t) / 1000, 0.016);
        const vx = clamp((h[h.length - 1].x - h[0].x) / span, -1400, 1400);
        const vy = clamp((h[h.length - 1].y - h[0].y) / span, -1200, 1200);
        this._fall(vx * 0.8, vy * 0.6);
    }

    _click() {
        const now = GLib.get_monotonic_time() / 1000;
        this._clicks = this._clicks.filter(t => now - t < 2500);
        this._clicks.push(now);
        this._playfulUntil = now + 30000;

        if (['air', 'crouch', 'drag'].includes(this.state))
            return;

        if (this.state === 'sleep') {
            // startled awake
            this._bubble('!', 'calico-cat-bubble', {});
            const sleepy = this._awake;
            const st = this._st;
            this._jump(this.x, this.y, this.ground?.id, {
                apexY: this.y - this.sitH * 0.5, crouch: 0.05,
                onLand: () => this._act('grumpy', () => {
                    if (chance(0.5) && st.dur - st.t > 30) {
                        this._awake = sleepy;
                        this._fallAsleep();
                    } else {
                        this._awake = 0;
                        this._sleepAt = this._newSleepAt();
                        this._sit(rand(2, 4));
                    }
                }),
            });
            return;
        }

        if (this._clicks.length >= 4) {
            // that's enough!
            this._clicks = [];
            this._bubble('Hss!', 'calico-cat-bubble', {});
            this._chaseCooldown = 25;
            const seg = this._seg() ?? [this.x - 400, this.x + 400];
            const far = this.x - seg[0] > seg[1] - this.x ? seg[0] : seg[1];
            this._moveTo(this._clampToGround(far), {
                run: true, onArrive: () => this._act('grumpy', () => this._sit(rand(3, 6))),
            });
            return;
        }

        const r = Math.random();
        if (r < 0.3) {
            this._hearts(3);
            this._act('play', () => this._sit(rand(1, 3)));
        } else if (r < 0.55) {
            this._bubble(chance(0.5) ? 'Mrrp?' : 'Mew?', 'calico-cat-bubble', {});
            this._act('look', () => this._sit(rand(1, 3)));
        } else if (r < 0.8) {
            this._bubble('Meow!', 'calico-cat-bubble', {});
            this._jump(this.x, this.y, this.ground?.id, {
                apexY: this.y - this.sitH * 0.7, style: 'reach', crouch: 0.15,
            });
        } else {
            this._hearts(2);
            this._act('content', () => this._sit(rand(2, 4)));
        }
    }

    _petted() {
        this._hearts(2);
        if (this.state === 'sleep') {
            this._st.dur += 20; // so comfy...
            this._bubble('purr', 'calico-cat-purr', {dy: -this.sitH * 0.5});
            return;
        }
        if (['air', 'crouch', 'drag'].includes(this.state))
            return;
        this._bubble('purr~', 'calico-cat-purr', {});
        this._awake += 15; // petting makes a cat sleepy
        this._act('content', () => this._sit(rand(2, 5)));
    }

    // ------------------------------------------------------------- bubbles

    _hearts(n) {
        for (let i = 0; i < n; i++) {
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, i * 220, () => {
                if (this._layer)
                    this._bubble('♥', 'calico-cat-heart', {dx: rand(-0.35, 0.35) * this.sitH, rise: 50});
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _bubble(text, style, {dx = 0, dy = null, rise = 30, dur = 1500}) {
        if (!this._bubbles || !this._layer || !this._layer.visible)
            return;
        const label = new St.Label({text, style_class: style, opacity: 0});
        let dead = false;
        label.connect('destroy', () => (dead = true));
        this._layer.add_child(label);
        const [, w] = label.get_preferred_width(-1);
        const [, h] = label.get_preferred_height(-1);
        const x = Math.round(this.x + dx - w / 2);
        const y = Math.round(this.y + (dy ?? -this.sitH * 1.05) - h);
        label.set_position(x, y);
        label.ease({
            y: y - rise,
            duration: dur,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
        label.ease({
            opacity: 255,
            duration: 180,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                label.ease({
                    opacity: 0,
                    delay: Math.max(0, dur - 700),
                    duration: 500,
                    mode: Clutter.AnimationMode.EASE_IN_QUAD,
                    onStopped: () => {
                        if (!dead)
                            label.destroy();
                    },
                });
            },
        });
    }
}
