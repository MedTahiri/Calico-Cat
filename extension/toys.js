// Things the cat plays with: a yarn ball with simple physics, the laser dot
// that follows the pointer, and a food bowl. They are drawn with cairo so no
// extra image assets are needed.

import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Graphene from 'gi://Graphene';

import {segAt} from './world.js';

const GRAVITY = 2000;
const TAU = Math.PI * 2;

// ------------------------------------------------------------------ yarn ball

export class Yarn {
    constructor(layer, world, radius) {
        this._world = world;
        this.r = Math.round(radius);
        const size = this.r * 2 + 4;
        this.actor = new St.DrawingArea({
            width: size, height: size, reactive: true,
            pivot_point: new Graphene.Point({x: 0.5, y: 0.5}),
        });
        this.actor.connect('repaint', a => this._paint(a));
        layer.add_child(this.actor);
        this.x = 0;
        this.y = 0;            // bottom of the ball (contact point)
        this.vx = 0;
        this.vy = 0;
        this.ground = null;
        this.held = false;
    }

    get moving() {
        return this.held || !this.ground || Math.abs(this.vx) > 15;
    }

    get speed() {
        return Math.hypot(this.vx, this.vy);
    }

    kick(vx, vy) {
        this.vx = vx;
        this.vy = vy;
        if (vy < 0)
            this.ground = null;
    }

    _paint(area) {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        const r = this.r, cx = w / 2, cy = h / 2;

        cr.arc(cx, cy, r, 0, TAU);
        cr.setSourceRGBA(0.86, 0.32, 0.42, 1);
        cr.fillPreserve();
        cr.setSourceRGBA(0.45, 0.1, 0.2, 0.9);
        cr.setLineWidth(Math.max(1, r * 0.08));
        cr.stroke();

        // wound strands
        cr.save();
        cr.arc(cx, cy, r - 0.5, 0, TAU);
        cr.clip();
        cr.setLineWidth(Math.max(1, r * 0.11));
        const bands = [[0.3, 0.55, 1, 0.72, 0.78], [1.4, 0.4, 1, 0.6, 0.68], [2.4, 0.7, 0.68, 0.2, 0.3]];
        for (const [rot, squash, red, green, blue] of bands) {
            for (const k of [0.45, 0.75, 1.05]) {
                cr.save();
                cr.translate(cx, cy);
                cr.rotate(rot);
                cr.scale(1, squash);
                cr.newPath();
                cr.arc(0, 0, r * k, 0, TAU);
                cr.restore();       // stroke with an unscaled pen
                cr.setSourceRGBA(red, green, blue, 0.75);
                cr.stroke();
            }
        }
        cr.restore();

        // shine
        cr.arc(cx - r * 0.35, cy - r * 0.4, r * 0.22, 0, TAU);
        cr.setSourceRGBA(1, 1, 1, 0.35);
        cr.fill();
        cr.$dispose();
    }

    place(x, y) {
        this.x = x;
        this.y = y;
        this._sync();
    }

    _sync() {
        const s = this.r * 2 + 4;
        this.actor.set_position(Math.round(this.x - s / 2), Math.round(this.y - s + 2));
    }

    step(dt) {
        if (this.held) {
            this._sync();
            return;
        }
        const w = this._world;
        if (this.ground) {
            const r = w.refresh(this.ground, this.x);
            if (!r) {
                this.ground = null;
            } else {
                this.x += r.dx;
                this.y = r.p.y;
                this.ground = r.p;
            }
        }
        const x0 = this.x, y0 = this.y;
        if (this.ground) {
            this.vx *= Math.exp(-dt * 1.3);
            if (Math.abs(this.vx) < 10)
                this.vx = 0;
            this.x += this.vx * dt;
            const g = this.ground;
            const inside = g.kind === 'floor' ? this.x >= g.x0 && this.x <= g.x1 : !!segAt(g, this.x);
            if (!inside) {
                if (w.onScreen(this.x, this.y - this.r)) {
                    this.ground = null;      // rolled off the edge
                    this.vy = 0;
                } else {
                    this.x = x0;             // screen edge: bounce back
                    this.vx = -this.vx * 0.6;
                }
            }
        } else {
            this.vy = Math.min(this.vy + GRAVITY * dt, 2400);
            this.x += this.vx * dt;
            this.y += this.vy * dt;
            const side = Math.sign(this.vx) || 1;
            if (!w.onScreen(this.x + side * this.r, Math.min(this.y, y0) - this.r)) {
                this.x = x0;
                this.vx = -this.vx * 0.6;
            }
            const m = w.monitor(w.monitorIndexAt(this.x, y0));
            if (this.y - this.r * 2 < m.y) {
                this.y = m.y + this.r * 2;
                this.vy = Math.abs(this.vy) * 0.4;
            }
            if (this.vy > 0) {
                let p = w.landingFor(this.x, y0, this.y);
                const f = w.floorAt(this.x, y0);
                if (!p && this.y >= f.y)
                    p = f;
                if (p) {
                    this.y = p.y;
                    if (this.vy > 260) {
                        this.vy = -this.vy * 0.48;
                        this.vx *= 0.85;
                    } else {
                        this.vy = 0;
                        this.ground = p;
                    }
                }
            }
        }
        this.actor.rotation_angle_z += (this.x - x0) / this.r * (180 / Math.PI);
        this._sync();
    }

    destroy() {
        this.actor.destroy();
    }
}

// ------------------------------------------------------------------ laser dot

export class LaserDot {
    constructor(layer) {
        this.actor = new St.Widget({style_class: 'calico-cat-laser', reactive: false, opacity: 0});
        layer.add_child(this.actor);
        this.actor.ease({opacity: 255, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        this._t = 0;
    }

    move(x, y, dt) {
        this._t += dt;
        // a faint flicker like a real laser
        const s = 1 + Math.sin(this._t * 23) * 0.08;
        this.actor.scale_x = this.actor.scale_y = s;
        const [w, h] = [this.actor.width || 12, this.actor.height || 12];
        this.actor.set_position(Math.round(x - w / 2), Math.round(y - h / 2));
    }

    destroy() {
        this.actor.destroy();
    }
}

// ------------------------------------------------------------------ food bowl

export class Bowl {
    constructor(layer, width) {
        this.w = Math.round(width);
        this.h = Math.round(width * 0.42);
        this.food = 1;
        this.actor = new St.DrawingArea({width: this.w, height: this.h, reactive: false, opacity: 0});
        this.actor.connect('repaint', a => this._paint(a));
        layer.add_child(this.actor);
        this.actor.ease({opacity: 255, duration: 250, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        this.x = 0;
        this.y = 0;
    }

    place(x, y) {
        this.x = x;
        this.y = y;
        this.actor.set_position(Math.round(x - this.w / 2), Math.round(y - this.h));
    }

    eat(amount) {
        const before = Math.ceil(this.food * 7);
        this.food = Math.max(0, this.food - amount);
        if (Math.ceil(this.food * 7) !== before)
            this.actor.queue_repaint();
    }

    _paint(area) {
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        const rim = h * 0.38;
        // kibble heap
        const n = Math.ceil(this.food * 7);
        const kib = [[0.5, 0.2], [0.38, 0.27], [0.62, 0.27], [0.28, 0.36], [0.5, 0.33], [0.72, 0.36], [0.44, 0.12]];
        for (let i = 0; i < n; i++) {
            const [kx, ky] = kib[i];
            cr.save();
            cr.translate(w * kx, h * ky + h * 0.08);
            cr.scale(1, 0.75);
            cr.arc(0, 0, h * 0.13, 0, TAU);
            cr.restore();
            cr.setSourceRGBA(0.62 - i * 0.02, 0.38, 0.18, 1);
            cr.fill();
        }
        // bowl body
        cr.moveTo(w * 0.04, rim);
        cr.lineTo(w * 0.96, rim);
        cr.curveTo(w * 0.94, h * 0.85, w * 0.8, h - 1, w * 0.5, h - 1);
        cr.curveTo(w * 0.2, h - 1, w * 0.06, h * 0.85, w * 0.04, rim);
        cr.closePath();
        cr.setSourceRGBA(0.25, 0.5, 0.82, 1);
        cr.fillPreserve();
        cr.setSourceRGBA(0.1, 0.25, 0.5, 0.9);
        cr.setLineWidth(1.5);
        cr.stroke();
        // rim highlight and a little fish-bone-free stripe
        cr.moveTo(w * 0.06, rim + 1.5);
        cr.lineTo(w * 0.94, rim + 1.5);
        cr.setSourceRGBA(0.75, 0.88, 1, 0.9);
        cr.setLineWidth(2);
        cr.stroke();
        cr.arc(w * 0.5, h * 0.68, h * 0.11, 0, TAU);
        cr.setSourceRGBA(1, 1, 1, 0.8);
        cr.fill();
        cr.$dispose();
    }

    fadeAndDestroy() {
        this.actor.ease({
            opacity: 0, duration: 600, mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onStopped: () => this.actor.destroy(),
        });
    }

    destroy() {
        this.actor.destroy();
    }
}
