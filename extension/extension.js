// SPDX-License-Identifier: GPL-3.0-only
// GD Frames, 2026-12-15. Adapted from the GD Frames 0.60 Shell lifecycle
// and Desktop Icons NG geometry and clipboard handling (see NOTICE).
// Copyright (C) 2019-2025 Sergio Costas, based on work by Carlos Soriano.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import {getLoginManager} from 'resource:///org/gnome/shell/misc/loginManager.js';
import {FrameController} from './frame-controller.js';

const CONTROL = '/io/github/gdframes/Suite/Control';
// Earlier suites share our data and both desktop services.
const PREVIOUS_SUITE = 'gdframes-suite@gdframes.local';
const CONFLICTS = [
    PREVIOUS_SUITE,
    'gdframes-integrated@gdframes.local',
    'ding@rastersoft.com', 'gtk4-ding@smedius.gitlab.com',
    'gdframes-icons@gdframes.local', 'gdframes@gdframes.local',
    'gdframes-desktop-preview@gdframes.local',
];

function configuredRenderer() {
    const enabled = global.settings.get_strv('enabled-extensions');
    const disabled = global.settings.get_strv('disabled-extensions');
    return CONFLICTS.find(uuid => {
        const extension = Main.extensionManager.lookup(uuid);
        if (!extension)
            return false;
        return [ExtensionState.ACTIVATING, ExtensionState.ACTIVE, ExtensionState.DEACTIVATING]
            .includes(extension.state) || (!disabled.includes(uuid) &&
                (enabled.includes(uuid) || Main.sessionMode.enabledExtensions?.includes(uuid)));
    });
}

// DING needs full monitor bounds plus insets, even for monitors left of the primary.
function monitorLayout() {
    const primaryMonitor = global.display.get_primary_monitor();
    const count = global.display.get_n_monitors();
    if (primaryMonitor < 0 || primaryMonitor >= count)
        return [];
    const workspace = global.workspace_manager.get_active_workspace();
    const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
    const monitors = [];
    for (let monitorIndex = 0; monitorIndex < count; ++monitorIndex) {
        const {x, y, width, height} = global.display.get_monitor_geometry(monitorIndex);
        const area = workspace.get_work_area_for_monitor(monitorIndex);
        if (area.width < 1 || area.height < 1)
            return [];
        monitors.push({
            monitorIndex, primaryMonitor, x, y, width, height, scaleFactor,
            marginTop: area.y - y, marginLeft: area.x - x,
            marginBottom: y + height - area.y - area.height,
            marginRight: x + width - area.x - area.width,
        });
    }
    return monitors;
}

function geometryVariant(layout) {
    return new GLib.Variant('av', layout.map(area => new GLib.Variant('a{sd}', area)));
}

export default class IntegratedDesktop extends Extension {
    enable() {
        this._connections = [];
        this._windows = new Map();
        this._delay = 1000;
        this._previousOwner = null;
        this._sleeping = false;
        const connect = (object, signal, handle) =>
            this._connections.push([object, object.connect(signal, handle)]);
        connect(global.window_manager, 'map', (_manager, actor) => this._mapped(actor.get_meta_window()));
        for (const key of ['enabled-extensions', 'disabled-extensions'])
            connect(global.settings, 'changed::' + key, () => this._sync());
        connect(Main.extensionManager, 'extension-state-changed', (_manager, extension) => {
            if (CONFLICTS.includes(extension.uuid))
                this._sync();
        });
        connect(global.display, 'workareas-changed', () => this._sync());
        connect(Main.layoutManager, 'monitors-changed', () => this._sync());
        connect(global.workspace_manager, 'active-workspace-changed', () => this._sync());
        connect(St.ThemeContext.get_for_stage(global.stage), 'notify::scale-factor', () => this._sync());
        connect(getLoginManager(), 'prepare-for-sleep', (_manager, asleep) => {
            this._sleeping = asleep;
            this._sync();
        });
        // A stock or build 56 renderer can outlive its extension switch.
        // Observe its disappearance without claiming its name or modifying it.
        const token = this._connections;
        const changed = present => {
            if (this._connections !== token)
                return;
            this._previousOwner = present;
            this._sync();
        };
        this._watch = Gio.bus_watch_name(Gio.BusType.SESSION, 'com.rastersoft.ding',
            Gio.BusNameWatcherFlags.NONE, () => changed(true), () => changed(false));
    }

    _sync() {
        if (!this._connections)
            return;
        const conflict = configuredRenderer() || (this._previousOwner && 'Desktop Icons NG');
        const layout = monitorLayout();
        if (conflict || this._previousOwner === null || this._sleeping || !layout.length) {
            this._stop();
            if (conflict && !this._paused) {
                const name = conflict === PREVIOUS_SUITE
                    ? `the earlier GD Frames suite (${conflict})`
                    : Main.extensionManager.lookup(conflict)?.metadata?.name ?? conflict;
                Main.notify('GD Frames is paused',
                    `Open Extensions and turn off ${name}. GD Frames will resume automatically.`);
            }
            this._paused = Boolean(conflict);
            return;
        }
        this._paused = false;
        if (this._retry)
            return;
        try {
            if (!this._client) {
                this._start(layout);
            } else if (JSON.stringify(this._layout) !== JSON.stringify(layout)) {
                this._layout = layout;
                this._geometry.set_state(geometryVariant(layout));
                for (const [window, {index}] of this._windows)
                    this._place(window, index);
                this._checkWindows();
            }
        } catch (error) {
            this._failed(error.message);
        }
    }

    _start(layout) {
        this._layout = layout;
        const bus = Gio.DBus.session;
        this._key = GLib.uuid_string_random();
        this._actions = new Gio.SimpleActionGroup();
        this._geometry = Gio.SimpleAction.new_stateful('desktopGeometry', null, geometryVariant(layout));
        // Disabling an action alone does not prevent change_action_state().
        // Consume external requests and use set_state() locally for real changes.
        this._geometry.set_enabled(false);
        this._handlers = [[this._geometry, this._geometry.connect('change-state', () => {})]];
        this._actions.add_action(this._geometry);
        const owner = Gio.SimpleAction.new_stateful('frameOwner', null, new GLib.Variant('s', ''));
        owner.set_enabled(false);
        this._handlers.push([owner, owner.connect('change-state', () => {})]);
        this._actions.add_action(owner);
        for (const name of ['doCopy', 'doCut']) {
            const action = Gio.SimpleAction.new(name, new GLib.VariantType('(sas)'));
            const id = action.connect('activate', (_action, parameters) => {
                const [key, uris] = parameters.recursiveUnpack();
                // Only the current desktop gets this launch key. Never read clipboard
                // content in Shell. Keep one valid URI per line in the Files format.
                if (key !== this._key || !uris.length || uris.length > 10000 ||
                    uris.some(uri => !/^[a-z][a-z0-9+.-]*:\/\//i.test(uri) || /[\x00-\x20\x7f]/.test(uri)))
                    return;
                const text = [name === 'doCut' ? 'cut' : 'copy', ...uris].join('\n');
                const bytes = new TextEncoder().encode(text);
                if (bytes.length > 4 * 1024 * 1024)
                    return;
                St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD,
                    'x-special/gnome-copied-files', new GLib.Bytes(bytes));
            });
            this._handlers.push([action, id]);
            this._actions.add_action(action);
        }
        this._export = bus.export_action_group(CONTROL, this._actions);

        const app = this.dir.get_child('app');
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
        try {
            launcher.set_cwd(GLib.get_home_dir());
            launcher.setenv('GDK_BACKEND', 'wayland', true);
            launcher.setenv('GDF_DESKTOP_KEY', this._key, true);
            this._client = Meta.WaylandClient.new_subprocess(global.context, launcher, [
                '/usr/bin/gjs', '-m', app.get_child('ding.js').get_path(),
                app.get_path(), bus.get_unique_name(), JSON.stringify(layout),
            ]);
        } finally {
            launcher.close();
        }
        const renderer = this._client.get_subprocess();
        renderer.wait_async(null, (child, result) => {
            child.wait_finish(result);
            if (this._client?.get_subprocess() !== child)
                return;
            this._client = null;
            this._failed('The integrated desktop process exited.');
        });
        this._frames = new FrameController(this.dir, renderer.get_identifier(), owner, message => {
            console.warn('GD Frames waiting for D-Frames: ' + message);
            Main.notify('D-Frames will retry automatically', message);
        });
        this._frames.start();
        this._checkWindows();
    }

    _mapped(window) {
        if (!window || !this._client?.owns_window(window))
            return;
        const match = /^GD Frames Desktop ([1-9]\d*)$/.exec(window.get_title());
        if (!match)
            return;
        const index = Number(match[1]) - 1;
        if (!this._layout[index])
            return;
        try {
            if (!this._windows.has(window)) {
                const ids = [];
                this._windows.set(window, {index, ids});
                ids.push(window.connect('raised', () => window.lower()));
                ids.push(window.connect('unmanaged', () => {
                    this._forget(window);
                    this._checkWindows();
                }));
                window.hide_from_window_list();
                window.set_type(Meta.WindowType.DESKTOP);
                window.stick();
                window.lower();
            }
            this._place(window, index);
            this._checkWindows();
        } catch (error) {
            this._failed(error.message);
        }
    }

    _place(window, index) {
        const area = this._layout[index];
        if (!area)
            return;
        const rect = window.get_frame_rect();
        // GTK owns the grid's scaled width and height. Shell owns its origin.
        if (rect.x !== area.x || rect.y !== area.y)
            window.move_frame(true, area.x, area.y);
    }

    _forget(window) {
        for (const id of this._windows.get(window).ids)
            window.disconnect(id);
        this._windows.delete(window);
    }

    _checkWindows() {
        const mapped = new Set([...this._windows.values()].map(item => item.index));
        if (this._layout.every(area => mapped.has(area.monitorIndex))) {
            if (this._deadline)
                GLib.source_remove(this._deadline);
            this._deadline = 0;
            if (!this._stable) {
                this._stable = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 30000, () => {
                    this._stable = 0;
                    this._delay = 1000;
                    this._failure = null;
                    return GLib.SOURCE_REMOVE;
                });
            }
        } else if (!this._deadline) {
            this._deadline = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 15000, () => {
                this._deadline = 0;
                this._failed('A desktop window did not appear.');
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _failed(message) {
        this._stop();
        if (!this._connections)
            return;
        if (this._failure !== message) {
            this._failure = message;
            console.warn('GD Frames 1.0.0: ' + message);
            Main.notify('GD Frames 1.0.0 will retry', message);
        }
        this._retry = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._delay, () => {
            this._retry = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
        this._delay = Math.min(30000, this._delay * 2);
    }

    _stop() {
        this._frames?.close();
        this._frames = null;
        if (this._deadline)
            GLib.source_remove(this._deadline);
        if (this._retry)
            GLib.source_remove(this._retry);
        if (this._stable)
            GLib.source_remove(this._stable);
        this._retry = this._stable = this._deadline = 0;
        for (const window of this._windows.keys())
            this._forget(window);
        this._key = null;
        if (this._export)
            Gio.DBus.session.unexport_action_group(this._export);
        this._export = 0;
        for (const [action, id] of this._handlers ?? [])
            action.disconnect(id);
        this._handlers = this._actions = this._geometry = this._layout = null;
        const process = this._client?.get_subprocess();
        this._client = null;
        process?.send_signal(15);
    }

    disable() {
        const connections = this._connections;
        this._connections = null;
        for (const [object, id] of connections)
            object.disconnect(id);
        Gio.bus_unwatch_name(this._watch);
        this._watch = 0;
        this._stop();
        this._windows = null;
        this._failure = null;
        this._paused = false;
    }
}
