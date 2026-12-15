import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Gdk from 'gi://Gdk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';
function check(ok, message) { if (!ok) throw new Error(message); }
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');
const root = Gio.File.new_for_path(ARGV[0]);
const {ShortcutFrame} = await import(root.get_child('memory.js').get_uri());
let created = 0, subscriptions = 0, menu, drag, selected;
class Widget {
    constructor(opts) { Object.assign(this, opts); this.controllers = []; }
    connect(signal, fn) { this[signal] = fn; }
    add_controller(c) { this.controllers.push(c); }
    update_property(_, values) { this.accessible = values[0]; }
    reset_property() { this.accessible = null; }
    set_label(text) { this.label = text; }
    set_from_icon_name(name) { this.image = name; }
    clear() { this.image = null; }
    get_height() { return 64; }
    get_width() { return 64; }
    set_child() {}
    append() {}
    remove_css_class() {}
    grab_focus() {}
    set_state() {}
}
for (const name of ['Box', 'Label', 'Image', 'GestureClick', 'EventControllerKey', 'DragSource'])
    Gtk[name] = Widget;
Gtk.FlowBoxChild = class extends Widget { constructor(opts) { super(opts); created++; } };
const items = new GObject.Object();
const handler = items.connect('notify', () => {});
const children = [];
items.remove_all = () => { children.length = 0; };
items.get_selected_children = () => selected ? [selected] : [];
items.unselect_all = () => { selected = null; };
items.select_child = tile => { selected = tile; };
items.append = tile => children.push(tile);
items.invalidate_sort = () => {};
const frame = Object.assign(Object.create(ShortcutFrame.prototype), {
    _displayedData: {}, _windowId: 1, _group: {hostId: 1}, _items: items,
    _itemSelectionHandler: handler, _storedFiles: [], _tileSlots: [], _tileWatches: [],
    _contextRequest: 0, _syncEmptyHint() {}, _owner: {
        getSelectedIcon: id => id === 1 ? 'file:///tmp/1-0' : null,
        iconLoader: {watch() { subscriptions++; return () => subscriptions--; }},
    },
    _showContextMenu(tile, file, stored) { menu = [file.get_uri(), stored]; },
    _trackDrag(source, describe) { source.describe = describe; },
});
function render(id, count) {
    frame._displayId = id;
    frame._uris = Array.from({length: count}, (_, i) => 'file:///tmp/' + id + '-' + i);
    frame._renderItems();
    check(children.length === count && subscriptions === count, 'Wrong tile/watch count');
}
for (let i = 0; i <= 90; i++) {
    const id = 1 + i % 2;
    render(id, id === 1 ? 34 : 4);
    const tile = children[0];
    const uri = frame._uris[0];
    check(tile.itemUri === uri && tile.accessible === id + '-0' && tile.tooltip_text === '/tmp/' + id + '-0', 'Old identity');
    check(selected === (id === 1 ? tile : null), 'Selection crossed tabs');
    const [click, keys, source] = tile.controllers;
    click.pressed(click, 1, 0, 0);
    check(menu[0] === uri && !menu[1], 'Old click target');
    menu = null;
    keys['key-pressed'](keys, Gdk.KEY_Menu, 0, 0);
    check(menu[0] === uri, 'Old keyboard target');
    drag = source.describe();
    check(drag.id === id && drag.uri === uri && !drag.stored, 'Old drag target');
    if (i % 2)
        check(!frame._tileSlots[5].file && !frame._tileSlots[5].icon.image, 'Spare retained data');
}
check(created === 34, 'Created extra widgets after warmup');
render(2, 100);
render(2, 0);
check(frame._tileSlots.length === 40 && !subscriptions, 'Unbounded spare widgets');
frame._group = {hostId: 3};
frame._renderItems();
check(!frame._tileSlots.length, 'Hidden window retained tiles');
items.disconnect(handler);
let detached = 0;
const button = {set_popover(value) { if (value === null) detached++; }};
frame._optionsButton = frame._footerOptionsButton = button;
frame._window = {insert_action_group(name, group) { check(name === 'frame-options' && group === null, 'Old actions'); }};
frame._frameMenuModel = {};
for (let i = 0; i < 90; i++) frame._invalidateOptionsMenu();
check(detached === 2 && !frame._frameMenuModel, 'Popover churn');
