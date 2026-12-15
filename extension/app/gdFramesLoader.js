// SPDX-License-Identifier: MIT
const {Gio, GLib} = imports.gi;

// Adapted for the integrated desktop from GD Frames build 56. Never
// stat a target to decide which queue to put it in. Keep local reads separate
// and allow just one follow operation per probable mount at a time.
function lane(file, link) {
    const target = link?.get_is_symlink() && link.get_symlink_target();
    const path = target ? GLib.canonicalize_filename(target, file.get_parent().get_path()) : file.get_path();
    if (!path)
        return file.get_uri_scheme();
    const home = GLib.get_home_dir() + '/';
    if (path.startsWith(home))
        return home + path.slice(home.length).split('/')[0];
    return path.split('/').slice(0, 3).join('/');
}

var IconLoader = class {
    constructor(attributes) {
        this._attributes = attributes;
        this._jobs = new Map();
        this._active = new Set();
        this._slow = new Set();
        this._monitor = Gio.VolumeMonitor.get();
        this._signals = ['mount-added', 'mount-removed', 'mount-changed'].map(signal =>
            this._monitor.connect(signal, () => this.refresh()));
        this._connect = new Gio.Cancellable();
        Gio.bus_get(Gio.BusType.SYSTEM, this._connect, (_source, result) => {
            try {
                const bus = Gio.bus_get_finish(result);
                if (this._connect.is_cancelled())
                    return;
                this._system = bus;
                this._wake = bus.signal_subscribe('org.freedesktop.login1',
                    'org.freedesktop.login1.Manager', 'PrepareForSleep', '/org/freedesktop/login1',
                    null, Gio.DBusSignalFlags.NONE, (_bus, _name, _path, _iface, _signal, args) => {
                        if (!args.deep_unpack()[0])
                            this.refresh();
                    });
            } catch (error) {
                if (!this._connect.is_cancelled())
                    console.warn(`GD Frames resume signal unavailable: ${error.message}`);
            }
        });
    }

    // initial is supplied when DING already has no-follow metadata or a mount
    // placeholder. Return a subscription tied to the lifetime of the tile.
    watch(file, callback, initial = null) {
        const uri = file.get_uri();
        let job = this._jobs.get(uri);
        const target = initial?.get_is_symlink() ? initial.get_symlink_target() : null;
        if (!job) {
            job = {file, listeners: new Set(), area: lane(file), target,
                key: initial ? lane(file, initial) : null, pending: true, retry: 0, delay: 5000};
            this._jobs.set(uri, job);
        } else if (initial && target !== job.target) {
            // A redraw can subscribe to a replacement before the previous
            // tile unsubscribes. The URI alone does not identify a target.
            this._invalidate(job);
            job.target = target;
            job.key = lane(file, initial);
        } else if (target !== null) {
            // A new enumeration can see identical link text after the
            // referent changed. Never replay the old metadata into a new tile.
            job.result = undefined;
            job.pending = true;
            if (job.active)
                job.active.superseded = true;
            if (job.retry)
                GLib.source_remove(job.retry);
            job.retry = 0;
        }
        job.listeners.add(callback);
        if (job.result !== undefined)
            callback(job.result);
        this._pump();
        return () => {
            job.listeners.delete(callback);
            if (job.listeners.size)
                return;
            this._jobs.delete(uri);
            this._invalidate(job);
        };
    }

    _invalidate(job) {
        if (job.retry)
            GLib.source_remove(job.retry);
        job.retry = 0;
        job.delay = 5000;
        job.result = undefined;
        job.pending = true;
        // Hold the original lane until its native completion arrives. The
        // new operation has its own identity, queue and deadline.
        const operation = job.active;
        job.active = null;
        if (operation) {
            if (operation.timer)
                GLib.source_remove(operation.timer);
            operation.timer = 0;
            operation.cancel.cancel();
        }
    }

    // The frame process has no fresh enumerator info after a link is replaced.
    // Probe the link itself before following the new target.
    replaced(file) {
        const job = this._jobs.get(file.get_uri());
        if (!job)
            return;
        this._invalidate(job);
        job.target = job.key = null;
        this._publish(job, null);
        this._pump();
    }

    cached(file) {
        return this._jobs.get(file.get_uri())?.result;
    }

    refreshItem(file) {
        const job = this._jobs.get(file.get_uri());
        if (!job)
            return false;
        if (job.retry)
            GLib.source_remove(job.retry);
        job.retry = 0;
        job.pending = true;
        this._pump();
        return true;
    }

    refresh() {
        if (this._refreshId)
            return;
        this._refreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this._refreshId = 0;
            for (const job of this._jobs.values()) {
                if (job.retry)
                    GLib.source_remove(job.retry);
                job.retry = 0;
                job.pending = true;
            }
            this._pump();
            return GLib.SOURCE_REMOVE;
        });
    }

    _pump() {
        for (const job of this._jobs.values()) {
            if (!job.pending || job.active)
                continue;
            const active = [...this._active].filter(other => !!other.key === !!job.key);
            const busy = active.find(other => job.key ? other.key === job.key : other.area === job.area);
            if (busy?.timedOut && job.result !== null)
                this._publish(job, null);
            if (active.length >= 4 || busy)
                continue;
            job.pending = false;
            const operation = {key: job.key, area: job.area, cancel: new Gio.Cancellable()};
            job.active = operation;
            this._active.add(operation);
            operation.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
                operation.timer = 0;
                operation.timedOut = true;
                this._unavailable(job);
                return GLib.SOURCE_REMOVE;
            });
            const flags = operation.key ? Gio.FileQueryInfoFlags.NONE : Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS;
            job.file.query_info_async(this._attributes, flags, GLib.PRIORITY_DEFAULT, operation.cancel,
                (file, result) => {
                    let info;
                    try {
                        info = file.query_info_finish(result);
                    } catch {
                        // Transient mount errors and broken links are retryable.
                    }
                    if (operation.timer)
                        GLib.source_remove(operation.timer);
                    this._active.delete(operation);
                    try {
                        if (job.active !== operation)
                            return;
                        job.active = null;
                        if (job.listeners.size && !operation.superseded)
                            this._complete(job, info);
                    } finally {
                        this._pump();
                    }
                });
        }
    }

    _complete(job, info) {
        if (!job.key && info?.get_is_symlink()) {
            job.target = info.get_symlink_target();
            job.key = lane(job.file, info);
            job.pending = true;
            return;
        }
        if (!info || info.get_file_type() === Gio.FileType.SYMBOLIC_LINK) {
            this._unavailable(job);
            if (!job.pending) {
                job.retry = GLib.timeout_add(GLib.PRIORITY_DEFAULT, job.delay, () => {
                    job.retry = 0;
                    job.pending = true;
                    this._pump();
                    return GLib.SOURCE_REMOVE;
                });
                job.delay = Math.min(job.delay * 2, 60000);
            }
            return;
        }
        this._slow.delete(job.key ?? job.area);
        job.delay = 5000;
        this._publish(job, info);
    }

    _unavailable(job) {
        if (!job.listeners.size)
            return;
        if (!this._slow.has(job.key ?? job.area)) {
            this._slow.add(job.key ?? job.area);
            console.warn('GD Frames storage or shortcut target unavailable. Keeping icons and retrying.');
        }
        for (const other of this._jobs.values()) {
            if (other === job || (job.active?.timedOut && job.key && other.key === job.key && other.pending))
                this._publish(other, null);
        }
    }

    _publish(job, info) {
        job.result = info;
        for (const notify of job.listeners)
            notify(info);
    }

    close() {
        if (this._refreshId)
            GLib.source_remove(this._refreshId);
        this._signals.forEach(id => this._monitor.disconnect(id));
        this._connect.cancel();
        if (this._wake)
            this._system.signal_unsubscribe(this._wake);
        for (const job of this._jobs.values()) {
            job.listeners.clear();
            this._invalidate(job);
        }
        this._jobs.clear();
    }
}
