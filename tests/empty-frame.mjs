import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
function check(ok, message) { if (!ok) throw new Error(message); }
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');

if (ARGV[0] === 'menu') {
    imports.gi.versions.Gtk = '3.0';
    imports.gi.versions.Gdk = '3.0';
    const {Gtk} = imports.gi;
    const {DesktopManager} = imports.desktopManager;
    const {GDFramesBridge} = imports.frameBridge;
    const entries = [], calls = [];
    Gtk.MenuItem = class {
        constructor({label}) { this.label = label; }
        connect(signal, handler) { this[signal] = handler; }
        set_sensitive(value) { this.enabled = value; }
        hide() {}
    };
    Gtk.SeparatorMenuItem = class {};
    Gtk.Clipboard.get = () => ({request_targets() {}});
    imports.desktopIconsUtil.createDesktopMenu = () => ({add(item) { entries.push(item); }, show_all() {}});
    const bridge = Object.assign(Object.create(GDFramesBridge.prototype), {_watch: {}});
    const desktop = Object.assign(Object.create(DesktopManager.prototype), {
        _gdFramesBridge: bridge, _addSortingMenu() {}, _syncUndoRedo() {},
        templatesMonitor: {createMenu: () => null},
        getCurrentSelection() { throw new Error('Wallpaper used selection'); },
    });
    desktop._createDesktopBackgroundMenu();
    const item = entries[1];
    check(item.label === 'New D-Frame', 'Missing menu action after New Folder');
    desktop._prepareMenu();
    check(!item.enabled, 'Enabled without frame service');
    bridge._watch.proxy = {
        get_name_owner: () => ':1.76',
        get_cached_property: name => new GLib.Variant('b', name === 'SupportsMultipleFrames'),
        call(name, args) { calls.push([name, args.deep_unpack()]); },
    };
    desktop._prepareMenu();
    check(item.enabled, 'Action unavailable');
    item.activate();
    bridge._watch.proxy = null;
    item.activate();
    check(JSON.stringify(calls) === '[["CreateFrame",[[]]]]', 'Wrong or repeated request');
} else {
    const root = Gio.File.new_for_path(ARGV[0]);
    const {Frames} = await import(root.get_child('frames.js').get_uri());
    const {FrameWindows} = await import(root.get_child('ui.js').get_uri());
    const model = new Frames();
    let shown;
    const owner = Object.assign(Object.create(FrameWindows.prototype), {
        _multiple: true, _frames: model, _windows: new Map(), _syncGroups() {},
        _showFrame(data) { shown = data.id; }, _icons: {update(uris) { check(!uris.length, 'Grouped items'); }},
    });
    owner.create([]);
    const saved = new Frames();
    check(shown > 0 && saved.items.get(shown)?.uris.length === 0 &&
        saved.groups.get(shown)?.tabs.join() === String(shown), 'Lost empty D-Frame');
    const file = Gio.File.new_for_path(GLib.get_home_dir() + '/Desktop/A');
    file.replace_contents('test', null, false, Gio.FileCreateFlags.NONE, null);
    const uri = file.get_uri();
    for (const invalid of [[uri], [uri, uri], ['invalid', 'bad'], null]) {
        let rejected = false;
        try { saved.create(invalid); } catch { rejected = true; }
        check(rejected, 'Invalid selection created an empty frame');
    }
    saved.update({id: shown, uris: [uri], grouped: [uri], iconOrder: [uri]});
    check(new Frames().groupedUris().join() === uri, 'Cannot populate empty frame');
    saved.update({id: shown, uris: [], grouped: [], iconOrder: []});
    check(new Frames().items.get(shown)?.uris.length === 0 && file.query_exists(null), 'Lost frame or file');
    saved.remove(shown);
    check(new Frames().items.size === 1, 'Empty frame removal failed');
}
