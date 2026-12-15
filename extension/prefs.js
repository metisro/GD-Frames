// SPDX-License-Identifier: MIT
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class GDFramesPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({title: 'GD Frames'});
        const retry = new Gtk.Button({label: 'Open Settings'});
        group.add(retry);
        page.add(group);
        window.add(page);

        const cancel = new Gio.Cancellable();
        const open = () => {
            retry.sensitive = false;
            group.description = 'Opening GD Frames Settings…';
            Gio.DBus.session.call('io.github.gdframes.DesktopIcons', '/io/github/gdframes/Settings',
                'io.github.gdframes.Settings', 'Open', null, null,
                Gio.DBusCallFlags.NO_AUTO_START, 3000, cancel, (bus, result) => {
                    try {
                        bus.call_finish(result);
                        if (!cancel.is_cancelled())
                            window.close();
                    } catch {
                        if (cancel.is_cancelled())
                            return;
                        group.description = 'Open Extensions and turn off other desktop icon providers, including Desktop Icons NG (DING). Enable GD Frames, wait for the desktop to appear, then try again.';
                        retry.sensitive = true;
                    }
                });
        };
        window.connect('close-request', () => {
            cancel.cancel();
            return false;
        });
        retry.connect('clicked', open);
        window.connect_after('show', open);
    }
}
