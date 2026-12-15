// Load the real module and its legacy imports. Do not initialize a display.
imports.gi.versions.Gtk = '3.0';
const {Gtk, Gio, GLib} = imports.gi;
if (GLib.getenv('GD_FRAMES_TEST_HOME') !== GLib.get_home_dir())
    throw new Error('Use test_beta.py');
let ran = false;
Gtk.Application = class {
    connect(signal, callback) {
        if (signal === 'activate')
            this.activate = callback;
    }
    run() {
        if (!this.activate || GLib.getenv('GDF_DESKTOP_KEY') !== null)
            throw new Error('Invalid application setup or leaked clipboard key');
        imports.preferences.init = () => { imports.preferences.nautilusSettings = {}; };
        imports.dbusUtils.init = (name, key) => {
            if (name !== ':1.23' || key !== 'test')
                throw new Error('Missing private control parameters');
            return {};
        };
        imports.desktopManager.DesktopManager = class {
            constructor(app, bus, layout, path, desktop, primary) {
                ran = desktop && primary === 0 && path === ARGV[0];
            }
        };
        this.activate();
    }
};
await import(Gio.File.new_for_path(ARGV[0]).get_child('ding.js').get_uri());
if (!ran)
    throw new Error('No desktop started');
