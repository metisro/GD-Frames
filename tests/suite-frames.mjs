import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk?version=4.0';

function check(value, message) {
    if (!value)
        throw new Error(message);
}
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');
const root = Gio.File.new_for_path(ARGV[0]);
const load = name => import(root.get_child(name).get_uri());
const {Frames} = await load('frames.js');
const {ShortcutFrame, FrameWindows} = await load('headless.js');
const {readInitialLayout} = await load('state.js');
const {desktopIconSettings} = await load('settings-organize.js');
const settings = desktopIconSettings();
check(settings?.schema_id === 'org.gnome.shell.extensions.gdframes-integrated', 'Wrong desktop preferences');
settings.set_string('icon-size', 'tiny');
check(desktopIconSettings().get_string('icon-size') === 'tiny', 'Private settings lost');
new Gtk.CssProvider().load_from_file(root.get_child('frame.css'));
const dir = Gio.File.new_for_path(GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP));
const [a, b, c, d] = ['A B', 'B', 'C', 'D'].map(name => dir.get_child(name).get_uri());
let published;
const model = new Frames();
check(model.items.get(0).headerTitle === 'Original' && model.collapseExpansion === 'hover' &&
    model.groupedUris().join() === a, 'Existing v1 state lost');
const owner = Object.assign(Object.create(FrameWindows.prototype), {
    _multiple: true, _frames: model, _windows: new Map(), _icons: {update(uris) { published = uris; }},
    _showFrame() {}, _syncGroups() {}, _flushGroupAppearanceEditors: () => true,
});
owner.create([b, c]);
const id = 7;
check(published.join() === [a, b, c].join(), 'New frame not published');
let rejected = false;
try { owner.create([b, d]); } catch { rejected = true; }
check(rejected && model.items.size === 2, 'Duplicate grouping allowed');
const original = model.items.get(id);
const view = Object.assign(Object.create(ShortcutFrame.prototype), {
    _displayId: id, _windowId: id, _owner: owner, _displayedData: original,
    _uris: original.uris, _grouped: original.grouped, _storedFiles: [],
    _group: model.groups.get(id), _window: {get_visible: () => true},
    _renderItems() {}, _showStatus() {}, hide() {}, destroy() {},
});
owner._windows.set(id, view);
check(view._addFiles([Gio.File.new_for_uri(d)]) && published.includes(d), 'Visual drop failed');
const payload = {kind: 'icon', id, uri: d, stored: false};
owner.beginDrag(view, {}, payload);
const previous = owner._drag;
owner.endDrag(view);
owner.beginDrag(view, {}, payload);
check(!owner.returnIcon(id, d, previous) && published.includes(d), 'Stale drag accepted');
const drag = owner._drag;
check(await owner.returnIcon(id, d, drag) === d && !published.includes(d), 'Icon not returned');
check(!owner.returnIcon(id, d, drag), 'Drag was reusable');
model.updateFrameSettings(id, {tabTitle: 'Documents'});
model.setIconOrder(id, [c, b]);
model.setGlobalAppearance({frameOpacity: 84});
check(owner.mergeFrames(id, 0), 'Merge failed');
model.select(0, id);
model.moveTab(0, id, 0);
const reloaded = new Frames();
check(reloaded.groups.get(0).activeId === id && reloaded.groups.get(0).tabs[0] === id &&
    reloaded.items.get(id).iconOrder.join() === [c, b].join() &&
    reloaded.items.get(id).tabTitle === 'Documents' && reloaded.getGlobalAppearance().frameOpacity === 84,
    'Lost tabs, appearance or order after reopening');
owner._frames = reloaded;
const host = {_windowId: 0, _window: {get_visible: () => true}, _group: reloaded.groups.get(0)};
owner._windows.set(0, host);
owner.beginDrag(host, {}, {kind: 'tab', id, hostId: 0, reorder: false});
check(await owner.detachTab(0, id, -400, 200, owner._drag), 'Tab detachment failed');
const saved = await readInitialLayout();
check(saved.frames[id].x === -400 && saved.pendingMoves[id] && new Frames().groups.size === 2,
    'Pending wallpaper placement or detached record lost');
owner.remove(id);
check(new Frames().groupedUris().join() === a && published.join() === a, 'Remove did not release icons');
print('frame checks passed');
