#!@GJS@ -m
// Modified by GD Frames on 2026-12-14 for 0.72. See NOTICE.

/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Copyright (C) 2019 Sergio Costas (rastersoft@gmail.com)
 * Based on code original (C) Carlos Soriano
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */
'use strict';
imports.gi.versions.Gtk = '3.0';
const Gtk = imports.gi.Gtk;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;

// The parent supplies its unique D-Bus address, the initial monitor layout
// and a per-launch key for clipboard requests. Drop the key before launching apps.
const [codePath, shellName, geometry] = ARGV;
const key = GLib.getenv('GDF_DESKTOP_KEY');
GLib.unsetenv('GDF_DESKTOP_KEY');
if (!key || !shellName?.startsWith(':') || !GLib.path_is_absolute(codePath))
    throw new Error('Start the integrated desktop from GNOME Shell');
const desktops = JSON.parse(geometry);
const desktop = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP);
if (!desktop || !GLib.path_is_absolute(desktop) ||
    Gio.File.new_for_path(desktop).equal(Gio.File.new_for_path(GLib.get_home_dir())) ||
    !Gio.File.new_for_path(desktop).get_parent() || !GLib.file_test(desktop, GLib.FileTest.IS_DIR))
    throw new Error('GD Frames needs a dedicated local XDG Desktop directory');

imports.searchPath.unshift(codePath);

const DBusUtils = imports.dbusUtils;
const Prefs = imports.preferences;
const Gettext = imports.gettext;
const PromiseUtils = imports.promiseUtils;

PromiseUtils._promisify({keepOriginal: true}, Gio.FileEnumerator.prototype, 'close_async');
PromiseUtils._promisify({keepOriginal: true}, Gio.FileEnumerator.prototype, 'next_files_async');
PromiseUtils._promisify({keepOriginal: true}, Gio._LocalFilePrototype, 'delete_async');
PromiseUtils._promisify({keepOriginal: true}, Gio._LocalFilePrototype, 'enumerate_children_async');
PromiseUtils._promisify({keepOriginal: true}, Gio._LocalFilePrototype, 'make_directory_async');
PromiseUtils._promisify({keepOriginal: true}, Gio._LocalFilePrototype, 'query_info_async');
PromiseUtils._promisify({keepOriginal: true}, Gio._LocalFilePrototype, 'set_attributes_async');

let localePath = GLib.build_filenamev([codePath, '..', 'locale']);
if (Gio.File.new_for_path(localePath).query_exists(null)) {
    Gettext.bindtextdomain('ding', localePath);
}

const DesktopManager = imports.desktopManager;

GLib.set_application_name('GD Frames Desktop');
const app = new Gtk.Application({
    application_id: 'io.github.gdframes.IntegratedDesktop',
    flags: Gio.ApplicationFlags.NON_UNIQUE,
});
let manager;
app.connect('activate', () => {
    if (manager)
        return;
    Prefs.init(codePath);
    if (!Prefs.nautilusSettings)
        throw new Error('GD Frames needs the Files (Nautilus) settings schema');
    const bus = DBusUtils.init(shellName, key);
    manager = new DesktopManager.DesktopManager(app, bus, desktops, codePath, true, desktops[0].primaryMonitor);
});
app.run([]);
