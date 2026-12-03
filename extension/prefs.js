import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SKINS = [['calico', 'Calico'], ['calico_kitten', 'Calico kitten']];

export default class CalicoCatPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;
        const page = new Adw.PreferencesPage({title: 'Cat', icon_name: 'face-smile-symbolic'});
        window.add(page);

        const look = new Adw.PreferencesGroup({title: 'Appearance'});
        page.add(look);

        const name = new Adw.EntryRow({title: 'Name', show_apply_button: true});
        name.text = settings.get_string('name');
        name.connect('apply', () => settings.set_string('name', name.text.trim()));
        look.add(name);

        const skin = new Adw.ComboRow({
            title: 'Sprite set',
            model: Gtk.StringList.new(SKINS.map(s => s[1])),
        });
        const cur = Math.max(0, SKINS.findIndex(s => s[0] === settings.get_string('skin')));
        skin.selected = cur;
        skin.connect('notify::selected', () => settings.set_string('skin', SKINS[skin.selected][0]));
        look.add(skin);

        const size = new Adw.SpinRow({
            title: 'Size',
            subtitle: 'Height of the sitting cat, in pixels',
            adjustment: new Gtk.Adjustment({lower: 40, upper: 220, step_increment: 4, page_increment: 20}),
        });
        settings.bind('size', size, 'value', Gio.SettingsBindFlags.DEFAULT);
        look.add(size);

        const bubbles = new Adw.SwitchRow({title: 'Bubbles', subtitle: 'Hearts, meows and Zzz'});
        settings.bind('show-bubbles', bubbles, 'active', Gio.SettingsBindFlags.DEFAULT);
        look.add(bubbles);

        const beh = new Adw.PreferencesGroup({title: 'Behaviour'});
        page.add(beh);

        const chase = new Adw.SwitchRow({title: 'Chase the cursor', subtitle: 'When the mouse moves quickly nearby'});
        settings.bind('chase-cursor', chase, 'active', Gio.SettingsBindFlags.DEFAULT);
        beh.add(chase);

        const wins = new Adw.SwitchRow({title: 'Walk on windows', subtitle: 'Jump onto window title bars'});
        settings.bind('walk-on-windows', wins, 'active', Gio.SettingsBindFlags.DEFAULT);
        beh.add(wins);

        const act = new Adw.SpinRow({
            title: 'Energy',
            subtitle: 'Lower is lazier, higher is more playful',
            digits: 1,
            adjustment: new Gtk.Adjustment({lower: 0.3, upper: 2.5, step_increment: 0.1, page_increment: 0.5}),
        });
        settings.bind('activity', act, 'value', Gio.SettingsBindFlags.DEFAULT);
        beh.add(act);

        const notif = new Adw.SwitchRow({title: 'Notice notifications', subtitle: 'Look up (and paw) at new notification banners'});
        settings.bind('notice-notifications', notif, 'active', Gio.SettingsBindFlags.DEFAULT);
        beh.add(notif);

        const away = new Adw.PreferencesGroup({title: 'When you are away'});
        page.add(away);

        const idle = new Adw.SwitchRow({title: 'Nap while you are away', subtitle: 'Wakes up, yawns and stretches when you come back'});
        settings.bind('sleep-when-idle', idle, 'active', Gio.SettingsBindFlags.DEFAULT);
        away.add(idle);

        const mins = new Adw.SpinRow({
            title: 'Away after',
            subtitle: 'Minutes without keyboard or mouse input',
            adjustment: new Gtk.Adjustment({lower: 1, upper: 60, step_increment: 1, page_increment: 5}),
        });
        settings.bind('idle-minutes', mins, 'value', Gio.SettingsBindFlags.DEFAULT);
        settings.bind('sleep-when-idle', mins, 'sensitive', Gio.SettingsBindFlags.GET);
        away.add(mins);

        const help = new Adw.PreferencesGroup({
            title: 'Tips',
            description: 'Click the cat to get its attention, stroke it with the pointer to pet it, ' +
                'drag it to pick it up (and throw it gently), right-click it for a menu ' +
                'with food, a yarn ball and a laser pointer. It gets hungry over a few hours, ' +
                'and lonely if you ignore it for too long.',
        });
        page.add(help);
    }
}
