// Exercise the packaged GTK controller without a display or a session bus.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
function check(ok, message) { if (!ok) throw new Error(message); }
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');
const root = Gio.File.new_for_path(ARGV[0]);
const load = name => import(root.get_child(name).get_uri());
const {ShortcutFrame, FrameWindows} = await load('probe.js');
const {DEFAULT_APPEARANCE} = await load('appearance-model.js');
const expanders = [], entries = [];
let windows = 0, providers = 0, presented = 0, cssLoads = 0;
class Widget {
    constructor(opts) { Object.assign(this, opts); this.handlers = new Map(); }
    connect(signal, fn) {
        check(!this.handlers.has(signal), 'Duplicate handler ' + signal);
        this.handlers.set(signal, fn);
        return signal;
    }
    disconnect(signal) { check(this.handlers.delete(signal), 'Missing handler'); }
    emit(signal) { return this.handlers.get(signal)?.(this); }
    get_expanded() { return this.expanded; }
    set_text(value) { this.text = value; }
    set_visible(value) { this.visible = value; }
    present() { this.visible = true; presented++; }
    load_from_data() { cssLoads++; }
    destroy() {}
}
for (const name of ['append', 'attach', 'set_child', 'set_can_target', 'set_size_request',
    'set_center_widget', 'set_end_widget', 'update_property', 'set_tooltip_text', 'set_label',
    'set_sensitive', 'set_rgba', 'set_selected', 'set_value', 'remove_css_class', 'add_controller'])
    Widget.prototype[name] = () => {};
for (const name of ['Box', 'Button', 'CenterBox', 'ColorDialog', 'ColorDialogButton', 'CssProvider',
    'DropDown', 'EventControllerFocus', 'FlowBox', 'FlowBoxChild', 'Grid', 'Image', 'Label',
    'Scale', 'ScrolledWindow', 'Separator', 'ToggleButton'])
    Gtk[name] = Widget;
Gtk.ApplicationWindow = class extends Widget { constructor(opts) { super(opts); windows++; } };
Gtk.Expander = class extends Widget { constructor(opts) { super(opts); expanders.push(this); } };
Gtk.Entry = class extends Widget { constructor(opts) { super(opts); entries.push(this); } };
Gtk.StyleContext.add_provider_for_display = () => { providers++; };
Gtk.StyleContext.remove_provider_for_display = () => { providers--; };
let effective = DEFAULT_APPEARANCE;
const subscriptions = new Set();
function subscribe(fn) { subscriptions.add(fn); return () => subscriptions.delete(fn); }
const owner = Object.assign(Object.create(FrameWindows.prototype), {
    _frames: {getGroupHostId: id => id}, _groupCustomizationWindows: new Map(),
    availableTargets: () => [], getEffectiveAppearance: () => effective,
    getGroupAppearanceOverride: () => null,
    subscribeAppearanceChanges: subscribe, subscribeGroupAppearanceFlush: subscribe,
});
let actions, models = 0, popups = 0, closes = 0;
const gear = () => ({
    set_menu_model(model) {
        check(model instanceof Gio.Menu && !this.popup, 'Replaced existing popup');
        this.popup = new Widget();
        popups++;
    },
    get_popover() { return this.popup; },
    set_popover(value) { this.popup = value; },
});
const header = gear(), footer = gear();
const frame = Object.assign(Object.create(ShortcutFrame.prototype), {
    _owner: owner, _displayId: 1, _displayedData: {headerVisible: true},
    _optionsButton: header, _footerOptionsButton: footer, _tabBar: {get_parent: () => null},
    _window: {insert_action_group(name, group) { actions = group; if (group) models++; }},
    _queueHoverLeave() { closes++; },
});
if (ARGV[1] === 'menus') {
    frame._ensureOptionsMenu(null);
    check(models === 1 && !popups, 'Right-click built hidden gear popups');
    for (let i = 0; i < 100; i++) {
        const gear = i < 50 ? header : footer;
        frame._ensureOptionsMenu(gear);
        gear.popup.emit('closed');
        if (i === 49) check(popups === 1, 'Unused gear created a popup');
    }
    check(models === 1 && closes === 100 && popups === 2 && !windows, 'Menu churn');
    frame._invalidateOptionsMenu();
    check(!actions && !header.popup && !footer.popup, 'Old menu retained');
    frame._displayId = 2;
    frame._ensureOptionsMenu(footer);
    actions.activate_action('group-appearance', null);
    check(models === 2 && popups === 3 && owner._groupCustomizationWindows.has(2), 'Stale group');
} else {
    for (let i = 0; i < 100; i++) {
        if (ARGV[1] === 'panel') {
            check(owner.openGroupCustomization(1, frame._window), 'Open failed');
        } else {
            frame._ensureOptionsMenu(header);
            actions.activate_action('group-appearance', null);
        }
        const w = owner._groupCustomizationWindows.get(1).window;
        check(w.visible && w.emit('close-request') && !w.visible, 'Close failed');
    }
    check(models === (ARGV[1] === 'panel' ? 0 : 1), 'Unexpected menu creation');
    check(windows === 1 && presented === 100 && providers === 1 && cssLoads === 1 &&
        subscriptions.size === 2 && entries.length === 0 && expanders.length === 4, 'Retained widgets');
    effective = {...effective, colors: {...effective.colors, frameBackground: '#234567'}};
    for (const section of expanders) {
        for (let i = 0; i < 20; i++) {
            section.expanded = i % 2 === 0;
            section.emit('notify::expanded');
        }
    }
    check(entries.length === Object.keys(DEFAULT_APPEARANCE.colors).length, 'Duplicate or missing colors');
    check(entries[0].text === '#234567', 'Stale inherited color');
}
for (const panel of owner._groupCustomizationWindows.values()) panel.destroy();
check(!providers && !subscriptions.size, 'Missing cleanup');
