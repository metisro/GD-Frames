// No session clipboard or real Files service.
imports.gi.versions.Gtk = '3.0';
imports.gi.versions.Gdk = '3.0';
const {Gtk, Gdk, Gio, GLib} = imports.gi;
const {DesktopManager} = imports.desktopManager;
function check(value, message) { if (!value) throw new Error(message); }
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');
const target = 'x-special/gnome-copied-files';
const probes = [], reads = [], operations = [];
let sensitive;
Gtk.Clipboard.get = selection => {
    check(selection === 'CLIPBOARD', 'Unexpected selection');
    return {
        request_targets(callback) { probes.push(callback); },
        request_contents(mime, callback) {
            check(mime === target, 'Unexpected clipboard target');
            reads.push(callback);
        },
    };
};
imports.dbusUtils.RemoteFileOperations = {
    MoveURIsRemote(files, dest) { operations.push(['cut', files, dest]); },
    CopyURIsRemote(files, dest) { operations.push(['copy', files, dest]); },
};
const manager = Object.assign(Object.create(DesktopManager.prototype), {
    _popupCounter: 0, _desktopDir: Gio.File.new_for_path(GLib.get_home_dir() + '/Desktop'),
    _newFrameItem: {set_sensitive() {}}, _frameSettingsItem: {set_sensitive() {}}, templatesMonitor: {createMenu: () => null},
    _pasteMenuItem: {set_sensitive(value) { sensitive = value; }},
    _newDocumentItem: {hide() {}}, _syncUndoRedo() {}, getCurrentSelection: () => null,
    doCopy() { throw new Error('Keyboard copy'); },
    doCut() { throw new Error('Keyboard cut'); },
});
for (const key of [Gdk.KEY_c, Gdk.KEY_X, Gdk.KEY_v]) {
    const event = {get_keyval: () => [true, key], get_state: () => [true, Gdk.ModifierType.CONTROL_MASK]};
    check(!manager.onKeyPress(null, event), 'Unexpected default clipboard binding');
}
let warnings = 0;
const writer = Object.assign(Object.create(DesktopManager.prototype), {
    dbusManager: {doNotify() { warnings++; }},
    getCurrentSelection: () => Array(10001).fill('file:///large'),
});
writer.doCut();
writer.getCurrentSelection = () => ['file:///' + 'a'.repeat(4194304)];
writer.doCopy();
check(warnings === 2, 'Oversized selection must warn before writing');
manager._prepareMenu();
manager._prepareMenu();
probes[1](null, ['text/plain']);
probes[0](null, [target]);
check(!sensitive && !reads.length, 'Stale menu response or clipboard read');
manager._prepareMenu();
probes[2](null, [target]);
check(sensitive && !reads.length, 'Menu must only check formats');
function reply(index, value) {
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
    reads[index](null, {get_length: () => bytes.length, get_data: () => bytes});
}
for (const text of ['copy\nfile:///bad%xx', 'cut\nfile:///bad\rname', 'copy\nfile:///ok\ninvalid',
    'cut\nfile:///a\nfile:///a', 'cut\nfile:///', 'copy\n' + manager._desktopDir.get_uri(),
    'cut\n' + manager._desktopDir.get_parent().get_uri(), 'copy\nfile:///abc\0x',
    'copy\nfile:///file with spaces', 'copy\ndata:text/plain,foo', 'copy\nfile:///a\n\n',
    'copy\n' + Array.from({length: 10001}, (_, i) => 'file:///' + i).join('\n')])
    manager._pasteFiles(text);
manager._doPaste();
reads[0](null, {get_length: () => 4194305, get_data() { throw new Error('Oversize read'); }});
manager._doPaste();
reply(1, Uint8Array.from([...new TextEncoder().encode('copy\nfile:///'), 255]));
manager._doPaste();
manager._doPaste();
reply(2, 'cut\nfile:///stale');
check(!operations.length, 'Rejected input must not reach Files');
const uri = 'file:///path%20with%20spaces';
reply(3, 'copy\r\n' + uri + '\r\n');
reply(3, 'cut\nfile:///replayed');
check(operations.length === 1 && operations[0][0] === 'copy' && operations[0][1][0] === uri &&
    operations[0][2] === manager._desktopDir.get_uri(), 'Incorrect operation or URI changed');
manager._doPaste();
manager._forcedExit = true;
reply(4, 'cut\nfile:///late');
check(operations.length === 1, 'Paste after shutdown');
