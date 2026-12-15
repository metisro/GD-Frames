// Run the packaged Shell lifecycle with real GActions and GVariants, but no
// compositor, D-Bus, child processes, real settings, clipboard or timers.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const check = (condition, message) => { if (!condition) throw new Error(message); };
const dir = Gio.File.new_for_path(ARGV[0]);
const code = new TextDecoder().decode(dir.get_child('extension.js').load_contents(null)[1])
    .replace(/^import .*$/gm, '').replace('export default class', 'return class');
let next = 1, watch, control, clipboard, active = '', primary = 1;
const children = [], timers = new Map(), connections = new Map();
function signals(fields = {}) {
    return Object.assign(fields, {
        connect(name, callback) {
            connections.set(++next, {sender: this, name, callback});
            return next;
        },
        connect_after(name, cb) { return this.connect(name, cb); },
        disconnect(id) { check(connections.delete(id), 'Stale signal'); },
        emit(name, ...args) {
            for (const entry of [...connections.values()]) {
                if (entry.sender === this && entry.name === name)
                    entry.callback(this, ...args);
            }
        },
    });
}
const desktop = [{x: -1200, y: 0, width: 1200, height: 900}, {x: 0, y: 0, width: 1600, height: 900}];
const login = signals(), theme = signals({scaleFactor: 1}), compositor = signals();
const previous = 'gdframes-suite@gdframes.local';
const configured = new Map();
const global = {
    settings: signals({get_strv: key => configured.get(key) ?? []}), window_manager: compositor,
    display: signals({get_primary_monitor: () => primary, get_n_monitors: () => desktop.length,
        get_monitor_geometry: i => desktop[i]}),
    workspace_manager: signals({get_active_workspace: () => ({
        get_work_area_for_monitor: i => ({...desktop[i], y: 30, height: 870}),
    })}),
};
const Main = {layoutManager: signals(), sessionMode: {}, notify() {},
    extensionManager: signals({lookup: uuid => active === uuid ? {state: 1} : uuid === previous ? {state: 0} : null})};
const read = file => new TextDecoder().decode(dir.get_child(file).load_contents(null)[1]);
const menuName = 'io.github.gdframes.DesktopMenu';
const menuXML = read('app/frameBridge.js').match(/const MENU_XML = `([\s\S]*?)`;/)[1]
    .replace('${MENU_INTERFACE}', menuName);
let menuPid = 9999, framePid = 222, rendererOwner = ':1.30', serviceOwner = ':1.40', occupied = false;
const bus = {
    call(dest, path, iface, method, parameters, type, flags, timeout, token, done) {
        const key = parameters?.deep_unpack()?.[0];
        let value;
        switch (method) {
        case 'GetNameOwner': value = key === menuName ? rendererOwner : serviceOwner; break;
        case 'NameHasOwner': value = occupied; break;
        case 'GetConnectionUnixProcessID': value = key === rendererOwner ? menuPid : framePid; break;
        case 'GetVersion': value = 8; break;
        case 'Introspect': value = menuXML; break;
        case 'Get': value = new GLib.Variant('b', true); break;
        default: throw new Error('Unexpected call ' + method);
        }
        done(this, new GLib.Variant(type.dup_string(), [value]));
    },
    call_finish(value) { return value; },
    get_unique_name: () => ':1.23',
    export_action_group(path, group) {
        check(path === '/io/github/gdframes/Suite/Control' && !control, 'Duplicate control');
        control = group;
        return 12;
    },
    unexport_action_group(id) { check(id === 12 && control, 'Unexport'); control = null; },
};
const mockGio = {
    IOErrorEnum: Gio.IOErrorEnum, DBusError: Gio.DBusError,
    Cancellable: Gio.Cancellable, DBusNodeInfo: Gio.DBusNodeInfo, DBusCallFlags: Gio.DBusCallFlags,
    DataInputStream: class { read_line_async() {} },
    DBus: {session: bus}, SimpleActionGroup: Gio.SimpleActionGroup, SimpleAction: Gio.SimpleAction,
    BusType: Gio.BusType, BusNameWatcherFlags: Gio.BusNameWatcherFlags, SubprocessFlags: Gio.SubprocessFlags,
    bus_watch_name(_type, name, _flags, seen, lost) {
        check(name === 'com.rastersoft.ding', 'Renderer watch');
        watch = {seen, lost};
        return 1;
    },
    bus_unwatch_name() { watch = null; },
    SubprocessLauncher: class {
        set_cwd() {}
        setenv(key, value) { this[key] = value; }
        close() {}
    },
};
const mockGLib = {
    Variant: GLib.Variant, VariantType: GLib.VariantType, Bytes: GLib.Bytes,
    get_monotonic_time: GLib.get_monotonic_time,
    uuid_string_random: GLib.uuid_string_random, get_home_dir: GLib.get_home_dir,
    timeout_add(_priority, ms, cb) { timers.set(++next, {ms, cb}); return next; },
    source_remove(id) { check(timers.delete(id), 'Removing stale timer'); },
};
const frames = [];
const Meta = {WindowType: {DESKTOP: 5}, WaylandClient: {
    new_subprocess(_context, env, args) {
        if (args[1] === '-m' && args[2] === dir.get_child('frame.js').get_path()) {
            check(env.GDF_RENDERER_OWNER === rendererOwner && args[2] === dir.get_child('frame.js').get_path()
                && args.includes('--multiple-frames') && args.includes('--rollup-layout'), 'Frame launch arguments');
            const proc = {get_identifier: () => '222', get_stdout_pipe() {},
                wait_async(_cancel, cb) { this.finish = () => cb(this); }, wait_finish() {},
                send_signal(n) { check(n === 15 && !this.stopped, "Graceful frame stop"); this.stopped = true; },
                force_exit() { this.forced = this.stopped = true; }};
            frames.push(proc);
            return {get_subprocess: () => proc, owns_window: w => w.owner === proc};
        }
        check(env.GDK_BACKEND === 'wayland' && env.GDF_DESKTOP_KEY, 'Launch environment');
        check(args[1] === '-m', 'Desktop must run as a GJS module');
        args = [args[0], ...args.slice(2)];
        check(args[1] === dir.get_child('app/ding.js').get_path() && args[3] === ':1.23', 'Entry point');
        const child = {get_identifier: () => '111', key: env.GDF_DESKTOP_KEY, layout: JSON.parse(args[4]),
            wait_async(_cancel, cb) { this.finish = () => cb(this); }, wait_finish() {},
            send_signal(n) { check(n === 15 && !this.stopped, 'Stop only once'); this.stopped = true; }};
        children.push(child);
        return {get_subprocess: () => child, owns_window: w => w.owner === child};
    },
}};
const St = {ThemeContext: {get_for_stage: () => theme}, ClipboardType: {CLIPBOARD: 1},
    Clipboard: {get_default: () => ({set_content(_type, mime, bytes) {
        check(mime === 'x-special/gnome-copied-files', 'Clipboard format');
        clipboard = new TextDecoder().decode(bytes.get_data());
    }})}};
// Use the original D-Bus probes and placement controller with mock transport.
const strip = file => read(file).replace(/^import [^;]+;$/gm, '').replace(/^export /gm, '');
const probe = new Function('Gio', 'GLib', strip('desktop-icons.js') +
    '\nreturn {companionOwner, checkFrameService};')(mockGio, mockGLib);
const state = await import(dir.get_child('state.js').get_uri());
const deps = {global, Gio: mockGio, GLib: mockGLib, Meta, ...probe, ...state, editFrameLayout: async () => {}};
const FrameController = new Function(...Object.keys(deps), strip('frame-controller.js') +
    '\nreturn FrameController;')(...Object.values(deps));
async function settle() {
    await new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}
function runTimer(ms) {
    const found = [...timers].find(([, task]) => task.ms === ms);
    check(found, 'No timer for ' + ms);
    timers.delete(found[0]);
    found[1].cb();
}
const Desktop = new Function('Extension', 'Main', 'global', 'getLoginManager', 'ExtensionState',
    'Meta', 'St', 'Gio', 'GLib', 'FrameController', code)(class {}, Main, global, () => login,
    {ACTIVE: 1, ACTIVATING: 2, DEACTIVATING: 3}, Meta, St, mockGio, mockGLib, FrameController);
const extension = new Desktop();
extension.dir = dir;
extension.enable();
watch.seen();
check(!control && !children.length, 'Previous renderer still running');
for (const uuid of [previous, 'ding@rastersoft.com', 'gdframes-icons@gdframes.local', 'gdframes@gdframes.local',
    'gdframes-integrated@gdframes.local', 'gdframes-desktop-preview@gdframes.local', 'gtk4-ding@smedius.gitlab.com']) {
    active = uuid;
    watch.lost();
    check(!children.length, 'Failed to pause for ' + uuid);
}
active = '';
configured.set('enabled-extensions', [previous]);
global.settings.emit('changed::enabled-extensions');
check(!children.length, 'Started while the previous suite was scheduled to start');
configured.set('disabled-extensions', [previous]);
global.settings.emit('changed::disabled-extensions');
check(children.length === 1, 'Disabled rollback copy blocked the release');
const child = children[0];
check(child.layout[0].x === -1200 && child.layout[0].marginTop === 30 &&
    child.layout[0].primaryMonitor === 1 && child.layout[0].scaleFactor === 1, 'Initial layout');
function map(owner, title) {
    const win = signals({owner, get_title: () => title, hide_from_window_list() { this.hidden = true; },
        set_type(value) { this.role = value; }, stick() { this.stuck = true; }, lower() { this.low = true; },
        move_resize_frame(_user, x, y, w, h) { this.placed = [x, y, w, h]; },
        get_frame_rect: () => ({x: 2, y: 2}), move_frame(_user, x, y) { this.origin = [x, y]; }});
    compositor.emit('map', {get_meta_window: () => win});
    return win;
}
check(!map(null, 'GD Frames Desktop 1').hidden && !map(child, 'Preferences').hidden,
    'Foreign or normal window affected');
const left = map(child, 'GD Frames Desktop 1');
map(child, 'GD Frames Desktop 2');
check(left.hidden && left.stuck && left.low && left.role === 5 && left.origin.join() === '-1200,0'
    && !extension._deadline, 'Owned desktop placement');
desktop[0].x = -1300;
theme.scaleFactor = 2;
theme.emit('notify::scale-factor');
const layout = control.get_action_state('desktopGeometry').recursiveUnpack();
check(layout[0].scaleFactor === 2 && left.origin[0] === -1300 && children.length === 1, 'Live geometry');
control.change_action_state('desktopGeometry', new GLib.Variant('av', []));
check(control.get_action_state('desktopGeometry').recursiveUnpack().length === 2, 'Remote geometry mutation');
const cut = (key, uri) => control.activate_action('doCut', new GLib.Variant('(sas)', [key, [uri]]));
cut('wrong', 'file:///a');
cut(child.key, 'file:///a\nfile:///b');
for (const uri of ['bare text', 'file:///bad name', 'file:///bad\rline', 'file:///' + 'a'.repeat(4194304)])
    cut(child.key, uri);
control.activate_action('doCopy', new GLib.Variant('(sas)', [child.key, Array(10001).fill('file:///a')]));
check(!clipboard, 'Invalid clipboard request');
control.activate_action('doCopy', new GLib.Variant('(sas)', [child.key, ['file:///a', 'file:///b%20c']]));
check(clipboard === 'copy\nfile:///a\nfile:///b%20c', 'Copy payload changed');
cut(child.key, 'file:///a');
check(clipboard === 'cut\nfile:///a', 'Cut not dispatched');
const owner = () => control.get_action_state('frameOwner').deep_unpack();
await settle();
check(!frames.length && !owner(), 'Foreign desktop owner accepted');
menuPid = 111;
occupied = true;
runTimer(250);
await settle();
check(!frames.length, 'Started while another service owns frames');
occupied = false;
framePid = 999;
runTimer(250);
await settle();
check(frames.length === 1 && !owner(), 'Foreign frame PID accepted or frame not started');
framePid = 222;
runTimer(250);
await settle();
check(owner() === serviceOwner, 'Verified frame owner unavailable');
control.change_action_state('frameOwner', new GLib.Variant('s', ':1.99'));
check(owner() === serviceOwner, 'Owner changed externally');
check(!map(child, 'GD Frames 7').hidden && !map(frames[0], 'GD Frames Desktop 1').hidden,
    'Wrong child claimed a window');
const win = map(frames[0], 'GD Frames 7');
await settle();
check(win.hidden && win.low && win.stuck && win.placed?.length === 4 && !win.role, 'Frame not placed');
frames[0].finish();
check(!owner() && !child.stopped, 'Frame crash stopped the renderer or kept filtering');
serviceOwner = ':1.41';
runTimer(3000);
await settle();
check(frames.length === 2 && owner() === serviceOwner && children.length === 1, 'Frame-only recovery failed');
login.emit('prepare-for-sleep', true);
check(frames[1].stopped && !frames[1].forced, 'Frame left behind on sleep');
check(!control && child.stopped && !timers.size, 'Sleep cleanup');
login.emit('prepare-for-sleep', false);
child.finish();
cut(child.key, 'file:///b');
check(children.length === 2 && clipboard === 'cut\nfile:///a', 'Stale process after resume');
watch.seen();
check(children[1].stopped && !control, 'Runtime conflict');
watch.lost();
const retryChild = children[2];
retryChild.finish();
check(!control && timers.size === 1, 'Failed startup must schedule a single retry');
const [timer, task] = [...timers][0];
timers.delete(timer);
task.cb();
check(task.ms === 1000 && children.length === 4, 'Retry failed');
active = previous;
Main.extensionManager.emit('extension-state-changed', {uuid: previous});
check(!control && children[3].stopped && !timers.size, 'Old suite activation did not pause the release');
active = '';
Main.extensionManager.emit('extension-state-changed', {uuid: previous});
check(children.length === 5 && control, 'Release did not resume after previous suite stopped');
extension.disable();
await settle();
check(frames.length === 2, 'Cancelled startup launched a late child');
check(!watch && !control && !connections.size && !timers.size && children[4].stopped, 'Disable leaked resources');
print('shell checks passed');
