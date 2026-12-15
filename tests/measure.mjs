// Standalone GTK benchmark. measure.py supplies a copy without application startup.
import Gtk from 'gi://Gtk?version=4.0';
import GLib from 'gi://GLib';
import Gdk from 'gi://Gdk?version=4.0';
import {FrameWindows, ShortcutFrame} from './probe.js';
import {DEFAULT_APPEARANCE} from './appearance-model.js';

const mode = ARGV[0];
Gtk.init();
const css = new Gtk.CssProvider();
css.load_from_path('frame.css');
Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css,
    Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
const wait = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));
const owner = Object.assign(Object.create(FrameWindows.prototype), {
    _app: null, _frames: {getGroupHostId: id => id}, _groupCustomizationWindows: new Map(),
    availableTargets: () => [], getEffectiveAppearance: () => DEFAULT_APPEARANCE,
    getGroupAppearanceOverride: () => null, subscribeAppearanceChanges: () => () => {},
    subscribeGroupAppearanceFlush: () => () => {},
});
const parent = new Gtk.Window({title: 'GD Frames memory test · ' + mode, default_width: 360});
const button = new Gtk.MenuButton({label: 'Measuring automatically. Please wait.'});
parent.set_child(button);
const frame = Object.assign(Object.create(ShortcutFrame.prototype), {
    _owner: owner, _displayId: 1, _displayedData: {headerVisible: true}, _window: parent,
    _optionsButton: button, _footerOptionsButton: new Gtk.MenuButton(),
    _tabBar: {get_parent: () => null}, _queueHoverLeave() {},
});
let builds = 0;
const build = frame._buildOptionsModel.bind(frame);
frame._buildOptionsModel = () => { builds++; build(); };
button.set_create_popup_func(() => frame._ensureOptionsMenu(button));
function sample(cycles) {
    const status = new TextDecoder().decode(GLib.file_get_contents('/proc/self/status')[1]);
    const pid = status.match(/^Pid:\s+(\d+)/m)[1];
    const rss = Number(status.match(/^VmRSS:\s+(\d+)/m)[1]);
    print(mode, 'PID', pid, 'cycles', cycles, 'RSS MiB', (rss / 1024).toFixed(1),
        'menu builds', builds, 'group windows', owner._groupCustomizationWindows.size);
}
parent.present();
try {
    await wait(1000);
    sample(0);
    for (let i = 1; i <= 30; i++) {
        if (mode !== 'panel') {
            button.popup();
            await wait(250);
            button.popdown();
            if (!frame._frameMenuModel)
                throw new Error('Menu was not constructed');
        }
        if (mode !== 'menus') {
            if (mode === 'combined')
                parent.activate_action('frame-options.group-appearance', null);
            else
                owner.openGroupCustomization(1, parent);
            await wait(350);
            const panel = owner._groupCustomizationWindows.get(1)?.window;
            if (!panel?.get_visible())
                throw new Error('Appearance was not presented');
            panel.close();
        }
        await wait(250);
        if (i % 10 === 0) {
            await wait(3000);
            sample(i);
        }
    }
} finally {
    button.set_create_popup_func(null);
    frame._invalidateOptionsMenu();
    for (const panel of owner._groupCustomizationWindows.values()) panel.destroy();
    parent.destroy();
}
