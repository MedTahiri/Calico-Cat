// The cat's view of the desktop: floors (bottom of each monitor's work area,
// i.e. the top of the dock/taskbar if there is one) and the visible top edges
// of normal windows on the current workspace, which the cat can walk on.

import Meta from 'gi://Meta';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const CACHE_MS = 150;

export class World {
    constructor() {
        this.walkOnWindows = true;
        this._cache = null;
        this._cacheTime = 0;
    }

    invalidate() {
        this._cache = null;
    }

    monitorIndexAt(x, y) {
        const mons = Main.layoutManager.monitors;
        let best = Main.layoutManager.primaryIndex, bestD = Infinity;
        for (let i = 0; i < mons.length; i++) {
            const m = mons[i];
            const dx = Math.max(m.x - x, 0, x - (m.x + m.width));
            const dy = Math.max(m.y - y, 0, y - (m.y + m.height));
            const d = dx + dy;
            if (d < bestD) {
                bestD = d;
                best = i;
            }
        }
        return best;
    }

    monitor(i) {
        return Main.layoutManager.monitors[i] ?? Main.layoutManager.primaryMonitor;
    }

    workArea(i) {
        return Main.layoutManager.getWorkAreaForMonitor(i);
    }

    floor(mon) {
        const wa = this.workArea(mon);
        return {
            kind: 'floor', id: `floor:${mon}`, mon,
            y: wa.y + wa.height, x0: wa.x, x1: wa.x + wa.width,
            segs: [[wa.x, wa.x + wa.width]],
        };
    }

    // Side-by-side monitors the cat can hop over to from monitor `mon`:
    // [{side: -1|1, edge: x of the shared edge, to: floor of the other one}]
    crossings(mon) {
        const mons = Main.layoutManager.monitors;
        const m = mons[mon];
        if (!m)
            return [];
        const out = [];
        for (let i = 0; i < mons.length; i++) {
            if (i === mon)
                continue;
            const n = mons[i];
            const vOverlap = Math.min(m.y + m.height, n.y + n.height) - Math.max(m.y, n.y);
            if (vOverlap < 200)
                continue;
            if (Math.abs(n.x + n.width - m.x) <= 4)
                out.push({side: -1, edge: m.x, to: this.floor(i)});
            else if (Math.abs(m.x + m.width - n.x) <= 4)
                out.push({side: 1, edge: m.x + m.width, to: this.floor(i)});
        }
        return out;
    }

    // true when (x, y) is on some screen (not in a gap between monitors)
    onScreen(x, y) {
        return Main.layoutManager.monitors.some(m =>
            x >= m.x && x < m.x + m.width && y >= m.y && y <= m.y + m.height + 2);
    }

    floorAt(x, y) {
        return this.floor(this.monitorIndexAt(x, y));
    }

    platforms() {
        const now = Date.now();
        if (this._cache && now - this._cacheTime < CACHE_MS)
            return this._cache;

        const list = [];
        const nMon = Main.layoutManager.monitors.length;
        for (let i = 0; i < nMon; i++)
            list.push(this.floor(i));

        if (this.walkOnWindows) {
            try {
                list.push(...this._windowPlatforms());
            } catch (e) {
                logError(e, 'calico-cat: window scan failed');
            }
        }
        this._cache = list;
        this._cacheTime = now;
        return list;
    }

    _usableWindows() {
        const ws = global.workspace_manager.get_active_workspace();
        let wins = global.get_window_actors()
            .map(a => a.get_meta_window())
            .filter(w => w &&
                !w.minimized &&
                (w.get_window_type() === Meta.WindowType.NORMAL ||
                 w.get_window_type() === Meta.WindowType.DIALOG) &&
                w.located_on_workspace(ws) &&
                w.showing_on_its_workspace());
        return global.display.sort_windows_by_stacking(wins); // bottom -> top
    }

    _windowPlatforms() {
        const wins = this._usableWindows();
        const rects = wins.map(w => w.get_frame_rect());
        const out = [];
        for (let i = 0; i < wins.length; i++) {
            const w = wins[i], r = rects[i];
            if (w.is_fullscreen() || r.width < 140 || r.height < 60)
                continue;
            const wa = this.workArea(w.get_monitor());
            // no room above maximised / top-hugging windows
            if (r.y < wa.y + 60 || r.y > wa.y + wa.height - 40)
                continue;
            let segs = [[Math.max(r.x, wa.x), Math.min(r.x + r.width, wa.x + wa.width)]];
            // remove the parts covered by windows stacked above this one
            for (let j = i + 1; j < wins.length; j++) {
                const o = rects[j];
                if (o.y < r.y + 6 && o.y + o.height > r.y - 12)
                    segs = subtract(segs, o.x, o.x + o.width);
            }
            segs = segs.filter(s => s[1] - s[0] >= 70);
            if (!segs.length)
                continue;
            out.push({
                kind: 'window', id: `win:${w.get_id()}`, win: w,
                y: r.y, x0: r.x, x1: r.x + r.width, rx: r.x, segs,
            });
        }
        return out;
    }

    // Re-validate the platform the cat is standing on. Returns the fresh
    // platform plus how far it moved (windows can be dragged around with the
    // cat on top), or null when it disappeared from under the cat's feet.
    refresh(ground, x) {
        if (!ground)
            return null;
        if (ground.kind === 'floor') {
            const f = this.floor(ground.mon);
            return {p: f, dx: 0, dy: f.y - ground.y};
        }
        const fresh = this.platforms().find(p => p.id === ground.id);
        if (!fresh)
            return null;
        // live geometry so the cat rides smoothly on a window being moved
        let r;
        try {
            r = ground.win.get_frame_rect();
        } catch (e) {
            return null;
        }
        const dx = r.x - ground.rx, dy = r.y - ground.y;
        const p = {
            ...fresh, y: r.y, x0: r.x, x1: r.x + r.width, rx: r.x,
            segs: fresh.segs.map(([a, b]) => [a + (r.x - fresh.rx), b + (r.x - fresh.rx)]),
        };
        if (!segAt(p, x + dx))
            return null;
        return {p, dx, dy};
    }

    // Platform hit while moving from y0 to y1 (falling), at horizontal x.
    landingFor(x, y0, y1, preferId = null, ignoreId = null) {
        let hit = null;
        for (const p of this.platforms()) {
            if (p.y < y0 - 1 || p.y > y1 + 1)
                continue;
            if (ignoreId && p.id === ignoreId && p.id !== preferId)
                continue;
            if (!segAt(p, x))
                continue;
            if (p.kind === 'floor' && p.mon !== this.monitorIndexAt(x, p.y - 1))
                continue;
            if (!hit || p.id === preferId || (hit.id !== preferId && p.y < hit.y))
                hit = p;
        }
        return hit;
    }

    // Platforms (other than `ground`) the cat could jump to from (x, y).
    jumpTargets(ground, x, y, catH, catW) {
        const res = [];
        const mon = this.monitorIndexAt(x, y - 1);
        for (const p of this.platforms()) {
            if (ground && p.id === ground.id)
                continue;
            if (p.kind === 'floor' && p.mon !== mon)
                continue;
            const up = y - p.y;
            if (up > catH * 8.5 || Math.abs(up) < 25)
                continue;
            let segs = p.segs;
            // going down from a window means hopping off past its edge
            if (ground?.kind === 'window' && p.y > y)
                segs = subtract(segs, ground.x0 - catW * 0.6, ground.x1 + catW * 0.6);
            for (const [a, b] of segs) {
                if (b - a < catW * 1.3)
                    continue;
                const lo = a + catW * 0.6, hi = b - catW * 0.6;
                const tx = clamp(x + (Math.random() - 0.5) * 500, lo, hi);
                if (Math.abs(tx - x) > 650)
                    continue;
                res.push({p, x: tx});
            }
        }
        return res;
    }
}

export function segAt(p, x) {
    for (const s of p.segs) {
        if (x >= s[0] && x <= s[1])
            return s;
    }
    return null;
}

// x position just past the edge of the window the cat stands on, on the side
// nearest to `want`, so a jump down does not land back on the same window
export function dropX(ground, x, want, catW, minX, maxX) {
    if (ground?.kind !== 'window')
        return clamp(want, minX, maxX);
    const m = catW * 0.7;
    if (want < ground.x0 - m || want > ground.x1 + m)
        return clamp(want, minX, maxX);
    const left = ground.x0 - m, right = ground.x1 + m;
    let pick = Math.abs(want - left) < Math.abs(want - right) ? left : right;
    if (pick < minX || pick > maxX)
        pick = pick === left ? right : left;
    return clamp(pick, minX, maxX);
}

export function clamp(v, lo, hi) {
    if (lo > hi)
        return (lo + hi) / 2;
    return Math.min(hi, Math.max(lo, v));
}

function subtract(segs, a, b) {
    const out = [];
    for (const [s, e] of segs) {
        if (b <= s || a >= e) {
            out.push([s, e]);
            continue;
        }
        if (a > s)
            out.push([s, a]);
        if (b < e)
            out.push([b, e]);
    }
    return out;
}
