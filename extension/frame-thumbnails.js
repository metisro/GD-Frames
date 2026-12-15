// SPDX-License-Identifier: MIT
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GioUnix from 'gi://GioUnix';

// A FUSE mount can have a native path. Inspect the mount table without
// touching its contents, including when a network provider is stalled.
const LOCAL_TYPES = new Set(['ext2', 'ext3', 'ext4', 'btrfs', 'xfs', 'zfs', 'f2fs',
    'tmpfs', 'overlay', 'vfat', 'exfat', 'ntfs', 'ntfs3', 'fuseblk', 'bcachefs']);

export function localPath(path, mounts) {
    if (!path)
        return false;
    const mount = mounts.find(({root}) => root === '/' || path === root || path.startsWith(root + '/'));
    return !!mount && LOCAL_TYPES.has(mount.type);
}

export class FrameThumbnails {
    constructor(refresh) {
        this._jobs = new Set();
        this._active = new Set();
        this._cache = new Map();
        const schema = Gio.SettingsSchemaSource.get_default()?.lookup('org.gnome.nautilus.preferences', true);
        if (!schema?.has_key('show-image-thumbnails') || !schema.has_key('thumbnail-limit'))
            return;
        this._settings = Gio.Settings.new_full(schema, null, null);
        const reset = () => {
            this._mounts = null;
            this._cache.clear();
            for (const job of [...this._jobs])
                this._cancel(job);
            refresh();
        };
        this._signals = ['show-image-thumbnails', 'thumbnail-limit'].map(key =>
            this._settings.connect('changed::' + key, reset));
        this._monitor = GioUnix.MountMonitor.get();
        this._mountSignal = this._monitor.connect('mounts-changed', reset);
    }

    request(file, info, paint) {
        if (!this._settings || this._settings.get_string('show-image-thumbnails') === 'never' ||
            info.get_is_symlink() || info.get_file_type() !== Gio.FileType.REGULAR ||
            info.get_size() <= 0 || info.get_size() > this._settings.get_uint64('thumbnail-limit') * 1048576)
            return null;
        const mime = info.get_attribute_string('standard::fast-content-type');
        if (!mime?.startsWith('image/') || !file.is_native())
            return null;
        this._mounts ??= GioUnix.mount_entries_get()[0].map(entry => ({
            root: entry.get_mount_path(), type: entry.get_fs_type(),
        })).sort((a, b) => b.root.length - a.root.length);
        if (!localPath(file.get_path(), this._mounts))
            return null;

        const uri = file.get_uri();
        const modified = info.get_attribute_uint64('time::modified');
        const key = JSON.stringify([uri, modified, info.get_attribute_uint32('time::modified-usec'), info.get_size()]);
        if (this._cache.has(key)) {
            const preview = this._cache.get(key);
            this._cache.delete(key);
            this._cache.set(key, preview);
            paint(preview);
            return null;
        }
        if (this._factory === undefined) {
            try {
                imports.gi.versions.GnomeDesktop = '4.0';
                const desktop = imports.gi.GnomeDesktop;
                this._factory = desktop.DesktopThumbnailFactory.new(desktop.DesktopThumbnailSize.NORMAL);
            } catch {
                this._factory = null;
            }
        }
        if (!this._factory?.generate_thumbnail_async)
            return null;
        const job = {key, uri, mime, paint};
        this._jobs.add(job);
        this._pump();
        return () => this._cancel(job);
    }

    _cancel(job) {
        this._jobs.delete(job);
        job.paint = null;
        if (job.timer)
            GLib.source_remove(job.timer);
        job.timer = 0;
        job.cancel?.cancel();
    }

    _pump() {
        for (const job of this._jobs) {
            if (this._active.size >= 2)
                break;
            if (job.cancel)
                continue;
            this._active.add(job);
            job.cancel = new Gio.Cancellable();
            job.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 5000, () => {
                job.timer = 0;
                this._cancel(job);
                return GLib.SOURCE_REMOVE;
            });
            try {
                this._factory.generate_thumbnail_async(job.uri, job.mime, job.cancel, (source, result) => {
                    let pixbuf;
                    try {
                        pixbuf = source.generate_thumbnail_finish(result);
                    } catch {
                        // Cancellation, broken images and missing decoders keep the themed icon.
                    }
                    this._finish(job, pixbuf);
                });
            } catch {
                this._finish(job, null, false);
            }
        }
    }

    _finish(job, pixbuf, pump = true) {
        this._active.delete(job);
        if (job.timer)
            GLib.source_remove(job.timer);
        job.timer = 0;
        try {
            if (this._jobs.delete(job) && pixbuf) {
                if (!this._cache.delete(job.key) && this._cache.size >= 32)
                    this._cache.delete(this._cache.keys().next().value);
                this._cache.set(job.key, pixbuf);
                job.paint(pixbuf);
            }
        } finally {
            job.paint = null;
            if (pump)
                this._pump();
        }
    }

    close() {
        for (const id of this._signals ?? [])
            this._settings.disconnect(id);
        this._monitor?.disconnect(this._mountSignal);
        this._settings = null;
        for (const job of this._jobs)
            this._cancel(job);
        this._cache.clear();
    }
}
