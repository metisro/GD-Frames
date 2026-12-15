imports.gi.versions.Gtk = '3.0';
imports.gi.versions.Gdk = '3.0';
const {GLib, Gio} = imports.gi;
const {DesktopManager} = imports.desktopManager;
function check(value, message) { if (!value) throw new Error(message); }
const home = GLib.get_home_dir();
check(GLib.getenv('GD_FRAMES_TEST_HOME') === home, 'Use test_beta.py');
const desktop = imports.desktopIconsUtil.getDesktopDir();
check(desktop.get_path() === home + '/Desktop', 'Unexpected desktop');
// Only emulate GVfs position metadata. Copies and directory creation use real GIO.
const positioned = [];
Gio._LocalFilePrototype.set_attributes_from_info = function () {
    positioned.push(this.get_basename());
    return true;
};
const manager = Object.assign(Object.create(DesktopManager.prototype), {
    _desktopDir: desktop, _fileList: [], _clickX: 20, _clickY: 40, unselectAll() {},
    dbusManager: {doNotify(title) { throw new Error(title); }},
});
function create(ext, index) {
    const name = 'Note' + (index ? ' ' + index : '') + '.' + ext;
    manager._newDocument(home + '/Note.' + ext);
    const file = desktop.get_child(name);
    check(positioned.pop() === name && file.query_exists(null), 'Missing ' + name);
    manager._fileList.push({fileName: name});
    file.replace_contents(name, null, false, Gio.FileCreateFlags.NONE, null);
    return file;
}
const grouped = [];
for (let i = 0; i < 5; i++)
    grouped.push(create('txt', i));
// The bridge omits grouped items from both desktop lists but keeps their paths.
manager._fileList = [];
create('txt', 5);
grouped.push(create('csv', 0));
manager._fileList.pop();
create('csv', 1);
manager._fileList = []; // A stale listing between rapid creations.
create('txt', 6);
for (const file of grouped) {
    const text = new TextDecoder().decode(file.load_contents(null)[1]);
    check(text === file.get_basename(), 'Grouped data changed');
}
desktop.get_child('Note 2.txt').delete(null);
create('txt', 2);
desktop.get_child('Folder').make_directory(null);
check(manager.doNewFolder([1, 2], 'Folder') === desktop.get_child('Folder 1').get_uri() &&
    manager.newFolderDoRename === 'Folder 1', 'Wrong folder or rename target');
let attempts = 0;
const denied = new GLib.Error(Gio.IOErrorEnum, Gio.IOErrorEnum.PERMISSION_DENIED, 'denied');
try {
    manager._createDesktopChild('Denied.txt', () => {
        if (++attempts === 1)
            throw denied;
    });
    throw new Error('Permission failure retried');
} catch (error) {
    check(error === denied && attempts === 1, 'Non-collision error suppressed');
}
