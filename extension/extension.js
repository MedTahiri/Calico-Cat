import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {Cat} from './cat.js';

export default class CalicoCatExtension extends Extension {
    enable() {
        this._cat = new Cat(this);
    }

    disable() {
        this._cat?.destroy();
        this._cat = null;
    }
}
