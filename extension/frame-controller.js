// SPDX-License-Identifier: MIT
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import {checkFrameService, companionOwner} from './desktop-icons.js';
import {
    MIN_HEIGHT, MIN_WIDTH, frameWindowId, isGeometry, placeFrame, placeNewFrame, readInitialLayout, editFrameLayout,
} from './state.js';

// One controller per desktop subprocess. Leave the desktop usable if frames fail.
export class FrameController {
    constructor(dir, rendererPid, ownerAction, onFailure) {
        this.dir = dir;
        this._rendererPid = rendererPid;
        this._ownerAction = ownerAction;
        this._onFailure = onFailure;
        this._enabled = true;
        this._layoutErrors = new Map();
        this._retryDelay = 3000;
    }

    start() {
        this._revalidate();
    }

    _scheduleRetry(delay, retry) {
        if (this._retryId)
            GLib.source_remove(this._retryId);
        this._retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._retryId = 0;
            retry();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelProbe() {
        this._startup?.cancel();
        this._startup = null;
        if (this._retryId)
            GLib.source_remove(this._retryId);
        this._retryId = 0;
    }

    _revalidate() {
        this._cancelProbe();
        if (!this._enabled)
            return;
        const startup = new Gio.Cancellable();
        this._startup = startup;

        let saved = {};
        let renderer;
        this._waitFor(startup, async () => {
            renderer = await companionOwner(startup, this._rendererPid);
            if (startup.is_cancelled())
                return;
            this._readOnly = false;
            try {
                saved = await readInitialLayout(startup);
                if (!startup.is_cancelled())
                    this._layoutErrors.delete('load layout');
            } catch (error) {
                if (!startup.is_cancelled()) {
                    this._readOnly = true;
                    this._layoutError('load layout', error);
                }
            }
        }, () => {
            this._startFrames(saved, renderer);
            const pid = this._process.get_identifier();
            this._waitFor(startup, () => checkFrameService(pid, startup), owner => {
                this._ownerAction.set_state(new GLib.Variant('s', owner));
                this._startup = null;
                this._retryDelay = 3000;
                this._lastFailure = null;
            });
        });
    }

    _recover(error) {
        this._cancelProbe();
        this._stopFrames(true);
        if (!this._enabled)
            return;
        const message = error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.TIMED_OUT)
            ? 'Desktop service timed out. Check unavailable storage and renderer responsiveness.'
            : error.message;
        if (message !== this._lastFailure) {
            this._lastFailure = message;
            this._onFailure(message);
        }
        this._scheduleRetry(this._retryDelay, () => this._revalidate());
        this._retryDelay = Math.min(60000, this._retryDelay * 2);
    }

    _waitFor(startup, probe, ready) {
        const deadline = GLib.get_monotonic_time() + 10_000_000;
        const attempt = async () => {
            let value;
            try {
                value = await probe();
            } catch (error) {
                if (startup.is_cancelled())
                    return;
                if (GLib.get_monotonic_time() < deadline) {
                    this._scheduleRetry(this._lastFailure ? 2500 : 250, attempt);
                    return;
                }
                this._recover(error);
                return;
            }
            if (!startup.is_cancelled()) {
                try {
                    ready(value);
                } catch (error) {
                    this._recover(error);
                }
            }
        };
        attempt();
    }

    _startFrames(saved, renderer) {
        this._geometries = new Map(
            Object.entries(saved.frames ?? {})
                .filter(([id, geometry]) => Number.isSafeInteger(Number(id)) && Number(id) > 0 && isGeometry(geometry, 1))
                .map(([id, geometry]) => [Number(id), geometry]));
        if (isGeometry(saved.geometry, 1))
            this._geometries.set(0, saved.geometry);
        this._windows = new Map();

        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE});
        // A private Wayland connection lets Mutter identify this extension's own windows.
        launcher.setenv('GDK_BACKEND', 'wayland', true);
        launcher.setenv('GDF_RENDERER_OWNER', renderer, true);
        try {
            this._client = Meta.WaylandClient.new_subprocess(global.context, launcher, [
                '/usr/bin/gjs', '-m', this.dir.get_child('frame.js').get_path(), '--multiple-frames', '--rollup-layout',
            ]);
        } finally {
            launcher.close();
        }

        this._process = this._client.get_subprocess();
        this._rollupReader = new Gio.Cancellable();
        this._readRollupEvents(new Gio.DataInputStream({base_stream: this._process.get_stdout_pipe()}), this._rollupReader);
        this._process.wait_async(null, (process, result) => {
            process.wait_finish(result);
            if (this._process !== process)
                return;
            this._process = null;
            this._recover(new Error('D-Frame process exited.'));
        });

        this._mapId = global.window_manager.connect_after('map', (_manager, actor) => {
            const window = actor.get_meta_window();
            const id = frameWindowId(window?.get_title());
            if (id !== null && this._client?.owns_window(window))
                this._manageFrame(window, id);
        });
        this._workareasId = global.display.connect('workareas-changed', () => {
            for (const frame of this._windows.values())
                this._placeFrame(frame);
        });
        this._grabEndId = global.display.connect('grab-op-end', (_display, window) => {
            const frame = this._windows.get(window);
            if (frame) {
                const {y, height} = window.get_frame_rect();
                frame.rollupBottom = frame.rollup?.expandMinimum === null ? y + height : null;
                this._cancelPlacement(frame);
                frame.placed = true;
                frame.grabbed = true;
                this._queueLayoutSave(frame);
            }
        });
    }

    close() {
        this._enabled = false;
        this._layoutErrors = null;
        this._cancelProbe();
        this._stopFrames();
    }

    _stopFrames(failed = false) {
        this._ownerAction.set_state(new GLib.Variant('s', ''));
        try {
            if (this._mapId)
                global.window_manager.disconnect(this._mapId);
            if (this._workareasId)
                global.display.disconnect(this._workareasId);
            if (this._grabEndId)
                global.display.disconnect(this._grabEndId);
            this._mapId = this._workareasId = this._grabEndId = 0;
            for (const frame of this._windows?.values() ?? []) {
                this._forgetFrame(frame);
            }
        } finally {
            this._rollupReader?.cancel();
            this._rollupReader = null;
            const process = this._process;
            this._process = null;
            this._client = null;
            // Recovery can involve a stalled startup. Normal shutdown must let GTK save edits.
            if (failed)
                process?.force_exit();
            else
                process?.send_signal(15);
        }
    }

    _readRollupEvents(stream, cancellable) {
        stream.read_line_async(GLib.PRIORITY_DEFAULT, cancellable, (source, result) => {
            try {
                const [line] = source.read_line_finish_utf8(result);
                if (line === null || cancellable.is_cancelled())
                    return;
                const match = /^gd-frames-rollup (\d+) (collapse|expand) (\d+)$/.exec(line);
                if (match)
                    this._updateRollup(Number(match[1]), match[2], Number(match[3]));
                this._readRollupEvents(stream, cancellable);
            } catch (error) {
                if (!cancellable.is_cancelled())
                    console.error(`GD Frames could not read frame size events: ${error.message}`);
            }
        });
    }

    _updateRollup(id, phase, height) {
        const frame = [...this._windows.values()].find(record => record.id === id);
        if (!frame || !Number.isSafeInteger(height) || height <= 0)
            return;
        if (phase === 'collapse') {
            const rect = frame.window.get_frame_rect();
            const expandedHeight = Math.max(height, frame.rollup?.expandedHeight ?? rect.height);
            frame.rollupBottom ??= rect.y + expandedHeight;
            frame.rollup = {
                expandedHeight,
                expandMinimum: null,
            };
        } else if (frame.rollup) {
            frame.rollup.expandMinimum = height;
        }
        this._alignRollup(frame);
        this._queueLayoutSave(frame);
    }

    _manageFrame(window, id) {
        const existing = this._windows.get(window);
        if (existing) {
            this._requestPlacement(existing);
            return;
        }

        const frame = {id, window, saveId: 0};
        window.hide_from_window_list();
        window.stick();
        window.lower();
        frame.signals = [
            window.connect_after('raised', () => window.lower()),
            window.connect('size-changed', () => {
                this._alignRollup(frame);
                this._queueLayoutSave(frame);
            }),
            window.connect('unmanaged', () => this._forgetFrame(frame)),
        ];
        this._windows.set(window, frame);
        this._requestPlacement(frame);
    }

    _requestPlacement(frame) {
        this._refreshDropGeometry(frame).catch(error => {
            if (this._windows?.get(frame.window) === frame)
                this._layoutError('place the D-Frame', error);
        });
    }

    _cancelPlacement(frame) {
        frame.placement?.cancel();
        frame.placement = null;
    }

    _forgetFrame(frame) {
        this._cancelPlacement(frame);
        if (frame.saveId) {
            GLib.source_remove(frame.saveId);
            frame.saveId = 0;
        }
        if (frame.placed || frame.grabbed)
            this._saveLayout(frame);
        for (const id of frame.signals)
            frame.window.disconnect(id);
        this._windows.delete(frame.window);
    }

    _placeFrame(frame) {
        if (frame.placement || frame.saveId || frame.rollup)
            return false;

        const workspace = global.workspace_manager.get_active_workspace();
        const areas = Array.from({length: global.display.get_n_monitors()},
            (_, index) => workspace.get_work_area_for_monitor(index));
        const primary = global.display.get_primary_monitor();
        const minimumSize = this._minimumSize(frame.window);
        const saved = this._geometries.get(frame.id);
        const rect = saved || frame.id === 0
            ? placeFrame(saved, areas, primary, minimumSize)
            : placeNewFrame(areas, primary, [...this._windows.values()].filter(other => other !== frame).map(other =>
                other.window.get_frame_rect()), minimumSize);
        if (!rect)
            return false;
        frame.rollupBottom = null;
        frame.window.move_resize_frame(true, rect.x, rect.y, rect.width, rect.height);
        frame.placed = true;
        const differsFromSaved = !saved || rect.x !== saved.x || rect.y !== saved.y ||
            rect.width !== saved.width || rect.height !== saved.height;
        if (differsFromSaved && isGeometry(rect, minimumSize.height)) {
            this._geometries.set(frame.id, rect);
            this._writeLayout(frame.id);
        }
        return true;
    }

    _minimumSize(window) {
        try {
            const result = window.get_min_size();
            let width;
            let height;
            if (Array.isArray(result) && result.length >= 3) {
                if (!result[0])
                    throw new Error('Mutter has no minimum-size hint for this D-Frame');
                [, width, height] = result;
            } else if (Array.isArray(result) && result.length >= 2) {
                [width, height] = result;
            } else if (result && Number.isFinite(result.width) && Number.isFinite(result.height)) {
                ({width, height} = result);
            } else {
                throw new Error('Mutter returned an invalid minimum-size hint');
            }
            if (![width, height].every(Number.isSafeInteger) || width < 1 || height < 1)
                throw new Error('Mutter returned an invalid minimum-size hint');
            return {width: Math.max(MIN_WIDTH, width), height};
        } catch (_error) {
            return {width: MIN_WIDTH, height: MIN_HEIGHT};
        }
    }

    _queueLayoutSave(frame) {
        // Never save the initial compositor allocation over the pending placement.
        if (!frame.placed && frame.placement)
            return;
        if (frame.saveId)
            GLib.source_remove(frame.saveId);

        // A Wayland client can still be applying the last resize when the grab ends.
        frame.saveId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._lastFailure ? 2500 : 250, () => {
            frame.saveId = 0;
            this._saveLayout(frame);
            return GLib.SOURCE_REMOVE;
        });
    }

    _alignRollup(frame) {
        if (!frame.rollup || frame.rollupBottom == null)
            return;
        const {x, y, height} = frame.window.get_frame_rect();
        const top = frame.window.get_work_area_current_monitor().y;
        const targetY = Math.max(top, frame.rollupBottom - height);
        if (targetY !== y)
            frame.window.move_frame(false, x, targetY);
    }

    _saveLayout(frame) {
        const rect = frame.window.get_frame_rect();
        if (!isGeometry(rect, 1))
            return;

        const {x, width} = rect;
        let {y, height} = rect;
        // Mutter can still report the header-only allocation after an expand request.
        if (frame.rollup) {
            if (frame.rollup.expandMinimum !== null && height >= frame.rollup.expandMinimum) {
                frame.rollup = null;
            } else {
                height = frame.rollup.expandedHeight;
                if (frame.rollupBottom != null)
                    y = Math.max(frame.window.get_work_area_current_monitor().y, frame.rollupBottom - height);
            }
        }
        this._geometries.set(frame.id, {x, y, width, height});
        // A completed Mutter grab is the user's latest position. Never reapply a
        // pending wallpaper drop here; consume that marker while saving this move.
        this._writeLayout(frame.id, frame.grabbed);
        frame.grabbed = false;
    }

    _layoutError(action, error) {
        // A persistent file error can otherwise flood the journal on every resize.
        if (!this._layoutErrors || this._layoutErrors.get(action) === error.message)
            return;
        this._layoutErrors.set(action, error.message);
        console.error(`GD Frames could not ${action}: ${error.message}`);
    }

    async _writeLayout(id, grabbed = false) {
        if (this._readOnly)
            return;
        const errors = this._layoutErrors;
        try {
            const geometry = this._geometries.get(id);
            await editFrameLayout(id, current => current.pending && !grabbed
                ? null : {geometry});
            errors?.delete('save the layout');
        } catch (error) {
            if (errors === this._layoutErrors)
                this._layoutError('save the layout', error);
        }
    }

    async _refreshDropGeometry(frame) {
        this._cancelPlacement(frame);
        const token = new Gio.Cancellable();
        frame.placement = token;
        const {id} = frame;
        let saved;
        try {
            saved = await readInitialLayout(token);
        } catch (error) {
            if (!token.is_cancelled())
                this._layoutError('read the drop position', error);
        }
        // Window destruction, a newer map, disable or completed grab supersedes this snapshot.
        if (token.is_cancelled())
            return;
        frame.placement = null;
        if (saved)
            this._layoutErrors.delete('read the drop position');
        const geometry = id === 0 ? saved?.geometry : saved?.frames?.[id];
        const pending = saved?.pendingMoves?.[id] && isGeometry(geometry, 1);
        if (!pending && frame.placed)
            return;
        if (pending) {
            if (frame.saveId)
                GLib.source_remove(frame.saveId);
            frame.saveId = 0;
            frame.grabbed = false;
            this._geometries.set(id, geometry);
        } else if (!this._geometries.has(id) && isGeometry(geometry, 1)) {
            this._geometries.set(id, geometry);
        }
        if (!this._placeFrame(frame) || !pending || this._readOnly)
            return;

        // Only consume the exact pending rectangle observed before placement.
        const errors = this._layoutErrors;
        try {
            await editFrameLayout(id, current => current.pending &&
                ['x', 'y', 'width', 'height'].every(k => current.geometry?.[k] === geometry[k])
                ? {geometry} : null);
            errors.delete('acknowledge the drop');
        } catch (error) {
            if (errors === this._layoutErrors)
                this._layoutError('acknowledge the drop', error);
        }
    }
}
