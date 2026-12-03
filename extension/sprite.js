// Renders the cat: one St.Icon per frame, stacked; only the current frame is
// visible. Switching frames can cross-fade (new frame fades in on top of the
// old one) which hides the small drawing differences between sprite frames.

import St from 'gi://St';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Graphene from 'gi://Graphene';

export class Sprite {
    constructor(skinDir, skinDef, sitHeightPx) {
        const meta = JSON.parse(new TextDecoder().decode(
            GLib.file_get_contents(`${skinDir}/skin.json`)[1]));
        this.meta = meta;
        this.clips = skinDef.clips;
        // canvas size so that a sitting cat is `sitHeightPx` tall
        this.size = Math.round(sitHeightPx / meta.sitHeight);
        this.baseline = meta.baseline;

        this.actor = new St.Widget({width: this.size, height: this.size, reactive: false});
        this.swing = new St.Widget({width: this.size, height: this.size, pivot_point: new Graphene.Point({x: 0.5, y: 0.25})});
        this.flip = new St.Widget({width: this.size, height: this.size, pivot_point: new Graphene.Point({x: 0.5, y: 0.5})});
        // pivot near the front paws: rotating lifts/lowers the rear end
        this.frames = new St.Widget({
            width: this.size, height: this.size,
            pivot_point: new Graphene.Point({x: 0.62, y: meta.baseline}),
        });
        this.hit = new St.Widget({reactive: true, track_hover: true});
        this.actor.add_child(this.swing);
        this.swing.add_child(this.flip);
        this.flip.add_child(this.frames);
        this.flip.add_child(this.hit);

        this._icons = new Map();
        for (const [anim, count] of Object.entries(meta.anims)) {
            for (let i = 0; i < count; i++) {
                const file = Gio.File.new_for_path(`${skinDir}/${anim}_${i}.png`);
                const icon = new St.Icon({
                    gicon: new Gio.FileIcon({file}),
                    icon_size: this.size,
                    width: this.size, height: this.size,
                    style: 'padding: 0;',
                    opacity: 0,
                });
                this.frames.add_child(icon);
                this._icons.set(`${anim}_${i}`, icon);
            }
        }
        this._cur = null;
        this._under = null;
        this.facingLeft = false;
    }

    setFacing(left) {
        if (left === this.facingLeft)
            return;
        this.facingLeft = left;
        this.flip.scale_x = left ? -1 : 1;
    }

    show(anim, idx, fadeMs = 0) {
        const key = `${anim}_${idx}`;
        if (key === this._cur)
            return;
        const icon = this._icons.get(key);
        if (!icon)
            return;
        const prev = this._cur ? this._icons.get(this._cur) : null;

        // drop any frame still lingering from an earlier fade
        if (this._under && this._under !== prev && this._under !== icon) {
            this._under.remove_all_transitions();
            this._under.opacity = 0;
        }
        this._cur = key;
        this.frames.set_child_above_sibling(icon, null);
        icon.remove_all_transitions();

        if (fadeMs > 0 && prev) {
            this._under = prev;
            prev.remove_all_transitions();
            prev.opacity = 255;
            icon.opacity = 0;
            icon.ease({
                opacity: 255,
                duration: fadeMs,
                mode: Clutter.AnimationMode.EASE_IN_OUT_QUAD,
                onStopped: finished => {
                    if (finished && this._icons.get(this._cur) === icon && this._under === prev) {
                        prev.opacity = 0;
                        this._under = null;
                    }
                },
            });
        } else {
            icon.opacity = 255;
            if (prev) {
                prev.remove_all_transitions();
                prev.opacity = 0;
            }
            if (this._under && this._under !== icon) {
                this._under.remove_all_transitions();
                this._under.opacity = 0;
            }
            this._under = null;
        }

        // keep the clickable area tight around the visible cat
        const box = this.meta.boxes[anim]?.[idx];
        if (box) {
            const s = this.size, pad = 4;
            this.hit.set_position(Math.round(box[0] * s) - pad, Math.round(box[1] * s) - pad);
            this.hit.set_size(Math.round((box[2] - box[0]) * s) + 2 * pad,
                Math.round((box[3] - box[1]) * s) + 2 * pad);
        }
    }

    // position so that the cat's feet (bottom centre) are at (x, y)
    place(x, y) {
        this.actor.set_position(Math.round(x - this.size / 2), Math.round(y - this.size * this.baseline));
    }

    destroy() {
        this.actor.destroy();
        this._icons.clear();
    }
}

