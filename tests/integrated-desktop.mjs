// Exercise the packaged GTK 3 renderer with real GIO, dummy widgets and no bus.
imports.gi.versions.Gtk = '3.0';
imports.gi.versions.Gdk = '3.0';
const {Gio, GLib, Gdk, GdkPixbuf, Gtk} = imports.gi;
const {DesktopManager} = imports.desktopManager;
const {FileItem} = imports.fileItem;
const {FileItemMenu} = imports.fileItemMenu;
const {AskRenamePopup} = imports.askRenamePopup;
const {Selection} = imports.enums;
const check = (condition, message) => { if (!condition) throw new Error(message); };
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');
imports.preferences.init(ARGV[0]);
check(imports.preferences.desktopSettings.schema_id === 'org.gnome.shell.extensions.gdframes-integrated',
    'Loaded the wrong schema');
check(new Gtk.CssProvider().load_from_file(Gio.File.new_for_path(ARGV[0]).get_child('stylesheet.css')),
    'Desktop styling failed to load');
const area = {x: 0, y: 0, width: 1920, height: 1080, marginTop: 32, marginBottom: 0,
    marginLeft: 64, marginRight: 0, monitorIndex: 0, primaryMonitor: 0, scaleFactor: 1};
const {DesktopGrid} = imports.desktopGrid;
const grid = Object.assign(Object.create(DesktopGrid.prototype), {_desktopDescription: area});
grid.updateWindowGeometry();
grid.updateUnscaledHeightWidthMargins();
grid.createGrids();
check(grid._width === 1856 && grid._height === 1048 && grid._maxColumns > 0 && grid._maxRows > 0,
    'Panel or dock not accounted for');
const layouts = Object.assign(Object.create(DesktopManager.prototype), {
    _asDesktop: true, _desktops: [], _desktopList: [area], _fileList: [], _placeAllFilesOnGrids() {},
});
imports.desktopGrid.DesktopGrid = class {
    constructor(_manager, title) { this.title = title; }
    destroy() { this.closed = true; }
};
layouts._createGridWindows();
const first = layouts._desktops[0];
layouts.updateGridWindows([area, {...area, x: -1920, monitorIndex: 1}]);
check(first.closed && layouts._desktops.map(g => g.title).join() === 'GD Frames Desktop 1,GD Frames Desktop 2',
    'Display change failed to recreate the expected window titles');
for (const [proto, methods] of [
    [Gio.FileEnumerator.prototype, ['next_files_async', 'close_async']],
    [Gio._LocalFilePrototype, ['enumerate_children_async', 'query_info_async']],
]) {
    for (const method of methods)
        imports.promiseUtils._promisify({keepOriginal: true}, proto, method);
}

const dir = imports.desktopIconsUtil.getDesktopDir();
const manager = Object.assign(Object.create(DesktopManager.prototype), {
    _desktopDir: dir, _pendingDropFiles: Object.create(null), _popupCounter: 0,
});
manager._artwork = new imports.desktopArtwork.DesktopArtwork(manager);
imports.desktopIconsUtil.getExtraFolders = () => [];
imports.desktopIconsUtil.getMounts = () => [];
imports.fileItem.FileItem = class {
    constructor(owner, file, info, special) {
        const item = Object.assign(Object.create(FileItem.prototype), {
            _desktopManager: owner, _file: file, _fileExtra: special, _isSelected: false,
            _isKeyboardSelected: false, _dropCoordinates: null,
            container: {set_tooltip_text(text) { item.tooltip = text; }},
            _setFileName(name) { this.label = name; },
            _setSelectedStatus() {},
            async updateIcon() { this.icon = this._getDefaultIcon(); },
        });
        item._updateMetadataFromFileInfo(info);
        return item;
    }
};
const items = manager._fileList = await manager._doReadAsync();
check(items?.length === 127, 'Enumeration or hidden-file filtering failed');
const named = name => items.find(i => i.fileName === name);
const links = items.filter(item => item._isSymlink);
check(links.length === 126 && links.every(i => i._fileType === Gio.FileType.SYMBOLIC_LINK),
    'Initial enumeration followed a link');
manager._artwork.watchItems(items);
for (let i = 0; i < 500 && links.some(item => !item.icon); ++i) {
    await new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 10, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}
const expected = ['report.txt', 'folder'].map(name => dir.get_parent().get_child(name)
    .query_info('standard::icon', Gio.FileQueryInfoFlags.NONE, null).get_icon());
check(!expected[0].equal(expected[1]), 'File and directory should have distinct GIcons');
for (let i = 0; i < 125; ++i) {
    const item = named('link-' + i);
    check(item.icon?.equal(expected[i % 2]) && item._isSymlink && !item._isBrokenSymlink,
        'Target artwork not selected for ' + item.fileName);
    check(item.label === item.fileName && !item._execLine, 'Link identity lost');
}
check(named('broken')._isBrokenSymlink && named('broken').tooltip, 'Broken link needs a placeholder');

// Theme lookup works without a screen. Exercise the real pixel compositor with
// in-memory artwork so no external image decoder or desktop bus is required.
const theme = new Gtk.IconTheme();
theme.set_custom_theme('Yaru');
const icons = expected.map(icon => theme.lookup_by_gicon_for_scale(icon, 64, 1,
    Gtk.IconLookupFlags.FORCE_SIZE)?.get_filename());
check(icons.every(Boolean) && icons[0] !== icons[1], 'File and folder must resolve to separate theme assets');
const tile = named('link-0');
manager.showLinkEmblem = true;
function fill(size, color) {
    const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, size, size);
    pixbuf.fill(color);
    return pixbuf;
}
for (const factor of [1, 2]) {
    tile._icon = {get_scale_factor: () => factor};
    const base = fill(64 * factor, 0xff0000ff);
    tile._loadEmblem = () => null;
    check(tile._addEmblemsToPixbufIfNeeded(base) === base, 'Missing badge hid the icon');
    tile._loadEmblem = (name, size, scale) => {
        check(name === 'emblem-symbolic-link', 'Wrong link badge');
        return fill(size * scale, 0x0000ffff);
    };
    const painted = tile._addEmblemsToPixbufIfNeeded(base).get_pixels();
    check(painted[0] === 255 && painted[Math.floor(painted.length / 2)] === 255 &&
        painted.at(-4) === 0 && base.get_pixels().at(-4) === 255, 'Link badge obscured the file or modified the cache');
}

// Use upstream menu construction and callbacks. Replace only GTK presentation
// and Nautilus operations, so no files can be moved by this test.
let actions, trash, renamed, clipboard, paste;
imports.desktopIconsUtil.createDesktopMenu = () => {
    actions = new Map();
    return {show_all() {}, popup_at_pointer() {}, destroy() {}};
};
manager.fileItemMenu = Object.assign(Object.create(FileItemMenu.prototype), {
    _desktopManager: manager, _askedSupportedTypes: true, _scriptsMonitor: {createMenu: () => null},
    _menuSignals: {connectSignal() {}, disconnectAllSignals() {}},
    _getExtractableAutoAr: () => false, _getExtractable: () => false, _addSeparator() {},
    _addElementToMenu(label, activate) {
        actions.set(label, activate);
        return {set_sensitive(enabled) { if (!enabled) actions.delete(label); }};
    },
});
imports.dbusUtils.RemoteFileOperations = {
    MoveURIsRemote(files, dest) { paste = ['cut', files, dest]; },
    CopyURIsRemote(files, dest) { paste = ['copy', files, dest]; },
    TrashURIsRemote(files) { trash = files; },
    RenameURIRemote(uri, name) { renamed = [uri, name]; },
    canDeletePermanently: false,
};
imports.dbusUtils.clipboardKey = 'test-key';
imports.dbusUtils.extensionControl = {
    activate_action(name, parameters) { clipboard = [name, ...parameters.recursiveUnpack()]; },
};
const a = named('link-0'), b = named('link-1'), other = named('other.txt');
manager.selected(a, Selection.ALONE);
manager.selected(b, Selection.WITH_SHIFT);
other.isKeyboardSelected = true;
a._doButtonThreePressed({});
check(actions.has('Common Properties') && actions.has('Open All...') && !actions.has('Rename…'),
    'Wrong multi-selection menu');
const selected = [a.uri, b.uri].sort().join();
actions.get('Copy')();
check(clipboard[0] === 'doCopy' && clipboard[1] === 'test-key' &&
    clipboard[2].sort().join() === selected, 'Copy payload');
manager._pasteFiles('cut\nnot a file');
manager._pasteFiles('delete\n' + a.uri);
check(!paste, 'Invalid operation or URI sent to Files');
for (const op of ['copy', 'cut']) {
    manager._pasteFiles([op, ...clipboard[2]].join('\n') + (op === 'cut' ? '\n' : ''));
    check(paste[0] === op && paste[1].join() === selected && paste[2] === dir.get_uri(), 'Paste arguments');
}
actions.get('Move to Trash')();
check(trash.sort().join() === selected, 'Trash must target only the selected links');
manager.doDeletePermanently(); // Unsupported operations must not empty Trash.
check(!actions.has('Delete permanently'), 'Legacy delete menu');
other._doButtonThreePressed({});
check(manager.getNumberOfSelectedItems() === 1 && other.isSelected && actions.has('Rename…'),
    'Right-click on an unselected item must select only it');
const key = symbol => manager.onKeyPress(null, {get_keyval: () => [true, symbol], get_state: () => [true, 0]});
key(Gdk.KEY_Delete);
check(trash.length === 1 && trash[0] === other.uri, 'Delete must use Trash');
let popup;
imports.askRenamePopup.AskRenamePopup = class {
    constructor(_owner, item) {
        popup = Object.assign(Object.create(AskRenamePopup.prototype), {
            _fileItem: item, _desktopPath: dir.get_path(), _button: {}, _textArea: {},
            _popover: {popdown() { popup._fileItem = null; }},
        });
        return popup;
    }
};
key(Gdk.KEY_F2);
for (const name of ['', '.', '..', 'a/b', other.fileName, 'broken', a.fileName]) {
    popup._textArea.text = name;
    popup._do_rename();
    check(!renamed && !popup._button.sensitive, 'Invalid rename ' + name);
}
popup._textArea.text = 'renamed.txt';
popup._do_rename();
check(renamed[0] === other.uri && renamed[1] === 'renamed.txt', 'Nautilus rename arguments');
manager._artwork.close();
print('renderer checks passed');
