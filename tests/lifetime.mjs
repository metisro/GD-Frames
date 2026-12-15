import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
function check(ok, message) { if (!ok) throw new Error(message); }
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');
if (ARGV[0] === 'menu') {
    imports.gi.versions.Gtk = '3.0';
    imports.gi.versions.Gdk = '3.0';
    const {GDFramesBridge} = imports.frameBridge;
    let stopped = 0, activated = 0, rejected = 0;
    const owner = ':1.85';
    const bridge = Object.assign(Object.create(GDFramesBridge.prototype), {
        _watch: {proxy: {get_name_owner: () => owner}},
        _selection: {_fileList: []}, grouped: new Set(), _returns: new Map(),
        _loader: {watch() { return () => stopped++; }},
    });
    const invocation = {get_sender: () => owner, return_value() {}, return_dbus_error() { rejected++; }};
    const item = {get_sensitive: () => true, activate() { activated++; }};
    bridge._actions = [item];
    bridge._token = 'current';
    bridge.ActivateAsync(['current', 0], invocation);
    bridge.ActivateAsync(['current', 0], invocation);
    check(activated === 1 && rejected === 1 && !bridge._actions, 'Action not released');
    bridge._actions = [item];
    bridge._token = 'previous';
    const uri = Gio.File.new_for_path(GLib.get_home_dir()).get_uri();
    const first = bridge.GetMenuAsync([uri], invocation);
    bridge.ActivateAsync(['previous', 0], invocation);
    check(activated === 1 && rejected === 2, 'Old menu remained active');
    const second = bridge.GetMenuAsync([uri], invocation);
    check(stopped === 1, 'Superseded metadata watch retained');
    bridge._resetWatch();
    await Promise.all([first, second]);
    check(stopped === 2 && rejected === 4 && !bridge._cancelMenuInfo, 'Owner change retained menu');
    bridge._loader.watch = (_file, done) => { done(item); return () => stopped++; };
    check(await bridge._menuInfo(null) === item && stopped === 3, 'Cached response leaked');
} else {
    const {ShortcutFrame} = await import(Gio.File.new_for_path(ARGV[0]).get_child('audit.js').get_uri());
    const {default: GObject} = await import('gi://GObject');
    const items = new GObject.Object();
    const id = items.connect('notify', () => {});
    let tiles = 0, watches = 0;
    items.remove_all = () => { tiles = 0; };
    items.invalidate_sort = () => {};
    const frame = Object.assign(Object.create(ShortcutFrame.prototype), {
        _windowId: 7, _displayId: 7, _items: items, _itemSelectionHandler: id,
        _owner: {getSelectedIcon: () => null}, _storedFiles: [], _tileWatches: [],
        _displayedData: {}, _uris: Array.from({length: 34}, (_, i) => 'file:///tmp/' + i),
        _syncEmptyHint() {}, _contextRequest: 0,
        _addTile() { tiles++; watches++; this._tileWatches.push(() => watches--); },
    });
    for (let i = 0; i < 100; i++) {
        frame._group = {hostId: 7};
        frame._renderItems();
        check(tiles === 34 && watches === 34, 'Detached host not populated');
        frame._group = {hostId: 2};
        frame._activeDrag = {};
        frame._renderItems();
        check(tiles === 34 && frame._refreshAfterDrag, 'Active drag disrupted');
        frame._activeDrag = null;
        frame._renderItems();
        check(!tiles && !watches && !frame._iconPositions.size && frame._uris.length === 34,
            'Hidden tab kept work or lost its saved items');
    }
    items.disconnect(id);
}
