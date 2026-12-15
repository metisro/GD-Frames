import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gdk from 'gi://Gdk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';
const check = (v, message) => { if (!v) throw new Error(message); };
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');
const root = Gio.File.new_for_path(ARGV[0]);
const load = name => import(root.get_child(name).get_uri());
const {ShortcutFrame, FrameWindows} = await load('ui.js');
const {SettingsWindow} = await load('settings-window.js');
const {LIGHT_COLORS, DEFAULT_APPEARANCE, mergeAppearance, getEffectiveAppearance,
    appearanceCssVariables} = await load('appearance-model.js');

function luminance(hex) {
    return hex.slice(1).match(/../g).reduce((sum, pair, i) => {
        const c = parseInt(pair, 16) / 255;
        const linear = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        return sum + linear * [0.2126, 0.7152, 0.0722][i];
    }, 0);
}
const css = new Gtk.CssProvider();
css.connect('parsing-error', (_provider, _where, error) => { throw error; });
css.load_from_file(root.get_child('frame.css'));
for (const colors of [DEFAULT_APPEARANCE.colors, LIGHT_COLORS]) {
    check(Object.keys(colors).sort().join() === Object.keys(DEFAULT_APPEARANCE.colors).sort().join(), 'Incomplete palette');
    for (const [label, surface] of [['headerText', 'headerBackground'], ['itemLabelText', 'frameBackground'],
        ['tabText', 'tabBackground'], ['tabSelectedText', 'tabSelectedBackground'],
        ['itemSelectedText', 'itemSelectedBackground'], ['statusText', 'frameBackground'],
        ['dropHintText', 'dropHintBackground'], ['bodyText', 'frameBackground']]) {
        const [low, high] = [colors[label], colors[surface]].map(luminance).sort((a, b) => a - b);
        check((high + 0.05) / (low + 0.05) >= 4.5, 'Insufficient contrast ' + label);
    }
    const global = mergeAppearance({frameOpacity: 54, iconOpacity: 81, imageThumbnails: true}, {colors});
    const result = getEffectiveAppearance(0, global, [{appearanceOverride: {colors: {frameText: '#123456'}}}]);
    check(result.colors.frameText === '#123456' && result.frameOpacity === 54 && result.iconOpacity === 81 &&
        result.imageThumbnails && result.colors.tabBackground === colors.tabBackground, 'Palette affected other settings');
    css.load_from_data('.sample {' + appearanceCssVariables(result) + '}', -1);
}

let visible = false, presented = 0, page;
const settings = Object.assign(Object.create(SettingsWindow.prototype), {
    _stack: {set_visible_child_name(id) { page = id; }},
    window: {get_visible: () => visible, present() { visible = true; presented++; }},
});
const owner = Object.assign(Object.create(FrameWindows.prototype), {
    _frames: {groups: new Map([[7, {hostId: 7, activeId: 9}]]),
        items: new Map([[9, {headerTitle: 'Work_files'}]])},
    _settingsWindow: settings, availableTargets: () => [7],
});
check(owner.targetLabel(7) === 'Work__files (D-Frame 7)', 'Wrong active group title');
check(owner.targetLabel(0) === 'GD Frames', 'Default title');
let hint, text, actions, menu;
const button = {set_menu_model(model) { menu = model; }, get_popover: () => menu ? {connect() {}} : null};
const frame = Object.assign(Object.create(ShortcutFrame.prototype), {
    _owner: owner, _displayId: 0, _displayedData: {headerVisible: true}, _storage: {},
    _optionsButton: button, _footerOptionsButton: button, _tabBar: {get_parent: () => null},
    _window: {insert_action_group(_name, group) { actions = group; }},
    _emptyHint: {set_visible(v) { hint = v; }, set_label(value) { text = value; }},
});
frame._syncEmptyHint(0);
check(hint && text.includes('F1'), 'No onboarding hint');
frame._syncEmptyHint(1);
check(!hint, 'Hint over icons');
frame._storage = null;
frame._syncEmptyHint(0);
check(text.includes('storage'), 'Missing storage warning');
frame._ensureOptionsMenu(button);
check(menu instanceof Gio.Menu && actions.has_action('help'), 'Missing help action');
actions.activate_action('help', null);
check(page === 'getting-started', 'Menu help');
check(frame._handleFrameKey(Gdk.KEY_comma, Gdk.ModifierType.CONTROL_MASK) && page === 'appearance', 'Settings key');
check(frame._handleFrameKey(Gdk.KEY_F1, 0) && page === 'getting-started', 'Help key');
settings.present();
check(page === 'getting-started', 'External activation changed current page');
visible = false;
settings.present();
check(page === 'appearance', 'Default page on reopen');
for (const field of ['_titleEdit', '_activeDrag', '_contextMenu']) {
    frame[field] = {};
    check(!frame._handleFrameKey(Gdk.KEY_F1, 0), 'Interrupted ' + field);
    frame[field] = null;
}
check(!frame._handleFrameKey(Gdk.KEY_F1, Gdk.ModifierType.SHIFT_MASK) && presented === 5, 'Modified key captured');
