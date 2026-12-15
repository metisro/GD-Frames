// Exercise the packaged GTK 3 reader and menu with real GActions, no live session bus.
imports.gi.versions.Gtk = '3.0';
imports.gi.versions.Gdk = '3.0';
const {Gio, GLib} = imports.gi;
const {DesktopManager} = imports.desktopManager;
const {GDFramesBridge} = imports.frameBridge;
function check(value, message) { if (!value) throw new Error(message); }
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');
for (const [proto, methods] of [
    [Gio.FileEnumerator.prototype, ['next_files_async', 'close_async']],
    [Gio._LocalFilePrototype, ['enumerate_children_async', 'query_info_async']],
]) {
    for (const method of methods)
        imports.promiseUtils._promisify({keepOriginal: true}, proto, method);
}
const dir = imports.desktopIconsUtil.getDesktopDir();
const manager = Object.assign(Object.create(DesktopManager.prototype), {
    _desktopDir: dir, _pendingDropFiles: Object.create(null),
});
const bridge = Object.assign(Object.create(GDFramesBridge.prototype), {
    _desktop: manager, _watch: {}, _selection: {_fileList: []}, grouped: new Set(),
    _returns: new Map(), _watches: [], _redraw() { redraws++; },
});
manager._gdFramesBridge = manager._artwork = bridge;
imports.desktopIconsUtil.getExtraFolders = () => [];
imports.desktopIconsUtil.getMounts = () => [];
imports.fileItem.FileItem = class {
    constructor(_owner, file, info) { this.file = file; this._fileInfo = info; }
};
let redraws = 0, group = [], sender = ':1.71', command, callback;
const signals = new Map(), pending = [];
const proxy = {
    connect(name, cb) { signals.set(name, cb); return name; },
    disconnect(name) { signals.delete(name); },
    get_name_owner: () => sender,
    get_cached_property(name) {
        return name === 'GroupedUris' ? new GLib.Variant('as', group) : new GLib.Variant('b', true);
    },
    call(name, parameters) { command = [name, ...parameters.deep_unpack()]; },
};
Gio.DBusProxy.new_for_bus = (_type, _flags, _info, owner, path, iface, cancel, done) => {
    check(path === '/io/github/gdframes/DesktopIcons' && iface === 'io.github.gdframes.DesktopIcons',
        'Unexpected frame interface');
    pending.push({owner, cancel, done});
};
Gio.DBusProxy.new_for_bus_finish = () => proxy;
const control = imports.dbusUtils.extensionControl = new Gio.SimpleActionGroup();
const action = Gio.SimpleAction.new_stateful('frameOwner', null, new GLib.Variant('s', ''));
control.add_action(action);
manager._dbusAdvertiseUpdate();
const publish = name => action.set_state(new GLib.Variant('s', name));
const read = async () => (await manager._doReadAsync()).sort((a, b) =>
    a.file.get_basename().localeCompare(b.file.get_basename()));
const [a, b, c] = await read();
const menu = {_addElementToMenu(label, cb) { check(label === 'Create D-Frame', label); callback = cb; }};
bridge.addCreateFrameAction(menu, [a, c]);
check(!callback, 'Frame creation offered without an owner');
publish(':1.70');
publish(sender);
check(pending[0].cancel.is_cancelled() && pending[1].owner === sender, 'Stale request not cancelled');
pending[0].done();
check(!bridge.ready, 'Old reply accepted');
pending[1].done();
check(bridge.ready && !redraws && bridge.GetVersion() === 8, 'Bridge not ready');
bridge.addCreateFrameAction(menu, [a]);
bridge.addCreateFrameAction(menu, [a, {...b, isSpecial: true}]);
bridge.addCreateFrameAction(menu, [a, {file: dir.get_parent()}]);
check(!callback, 'Invalid selection accepted');
bridge.addCreateFrameAction(menu, [a, c]);
callback();
group = [a.file.get_uri(), c.file.get_uri()];
check(command[0] === 'CreateFrame' && command[1].join() === group.join(), 'Wrong selection sent');
signals.get('g-properties-changed')();
signals.get('g-properties-changed')();
const filtered = await read();
check(redraws === 1 && filtered.length === 1 && filtered[0].file.equal(b.file), 'Grouping filter failed');
const returned = group.pop();
bridge._trackReturn(returned, {position: '120,220'});
signals.get('g-properties-changed')();
const restored = await read();
check(restored.length === 2 && restored[1]._fileInfo.get_attribute_string(
    'metadata::gdframes-drop-position') === '120,220', 'Return location missing');
check(bridge._returns.has(returned), 'Cancelled scan consumed drop');
bridge.watchItems(restored);
check(!bridge._returns.size, 'Accepted scan retained drop');
let cleared = false, denied = false;
manager.unselectAll = () => { cleared = true; };
bridge.ClearDesktopSelectionAsync([], {get_sender: () => ':1.99', return_dbus_error() { denied = true; }});
check(denied && !cleared, 'Unexpected sender cleared selection');
bridge.ClearDesktopSelectionAsync([], {get_sender: () => sender, return_value() {}});
check(cleared, 'Desktop selection remained');
bridge.selectionChanged();
await new Promise(resolve => GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));
check(command[0] === 'ClearFrameSelections', 'Frame selection remained');
command = null;
sender = null;
signals.get('notify::g-name-owner')();
callback();
check(!command && !signals.size && !bridge.ready && (await read()).length === 3,
    'Lost owner left a hidden item or usable stale menu');
print('bridge checks passed');
