// SPDX-License-Identifier: MIT
// GD Frames 0.70. Bounded icon and mount loading, adapted from the build 56 bridge.
const {Gio, GLib} = imports.gi;

var DesktopArtwork = class {
    constructor(desktop) {
        this._desktop = desktop;
        this._loader = new imports.gdFramesLoader.IconLoader(imports.enums.DEFAULT_ATTRIBUTES);
        this._watches = [];
    }

    // File-backed artwork is optional. Keep the normal themed placeholder
    // until decoding finishes. A blocked read retains its slot until completion.
    requestArtwork(item, file, size, paint) {
        if (this._closed || !file.is_native())
            return;
        const request = {item, file, size, paint};
        this._artQueue ??= new Map();
        this._artActive ??= new Set();
        this.cancelArtwork(item);
        this._artQueue.set(item, request);
        this._pumpArtwork();
    }

    cancelArtwork(item) {
        this._artQueue?.delete(item);
        for (const active of this._artActive ?? []) {
            if (active.item === item)
                active.cancel.cancel();
        }
    }

    _pumpArtwork() {
        for (const [item, request] of this._artQueue) {
            if (this._closed || this._artActive.size >= 4)
                break;
            this._artQueue.delete(item);
            if (item._destroyed)
                continue;
            const cancel = request.cancel = new Gio.Cancellable();
            this._artActive.add(request);
            let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
                timer = 0;
                cancel.cancel();
                return GLib.SOURCE_REMOVE;
            });
            this._readArtwork(request).then(pixbuf => {
                if (!cancel.is_cancelled() && !item._destroyed && !this._closed)
                    request.paint(pixbuf);
            }).catch(() => {
                // Missing, invalid or slow images keep the themed fallback.
            }).finally(() => {
                if (timer)
                    GLib.source_remove(timer);
                this._artActive.delete(request);
                this._pumpArtwork();
            });
        }
    }

    async _readArtwork({file, size, cancel}) {
        const info = await file.query_info_async_promise('standard::type,standard::size',
            Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancel);
        if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > 8388608)
            throw new Error('Unsupported icon file');
        const stream = await new Promise((resolve, reject) => {
            file.read_async(GLib.PRIORITY_DEFAULT, cancel, (source, result) => {
                try {
                    resolve(source.read_finish(result));
                } catch (error) {
                    reject(error);
                }
            });
        });
        try {
            const Pixbuf = imports.gi.GdkPixbuf.Pixbuf;
            return await new Promise((resolve, reject) => {
                Pixbuf.new_from_stream_at_scale_async(stream, size, size, true, cancel, (_source, result) => {
                    try {
                        resolve(Pixbuf.new_from_stream_finish(result));
                    } catch (error) {
                        reject(error);
                    }
                });
            });
        } finally {
            stream.close_async(GLib.PRIORITY_DEFAULT, null, (source, result) => {
                try {
                    source.close_finish(result);
                } catch {
                    // The stream is no longer used.
                }
            });
        }
    }

    // DING's own PromiseUtils installs the _promise methods on startup.
    // Ask for access flags only on non-links. GIO may follow links for
    // access::* even when enumeration itself uses NOFOLLOW_SYMLINKS.
    async *entries(enumerator, cancel) {
        while (true) {
            const batch = await enumerator.next_files_async_promise(48, GLib.PRIORITY_DEFAULT, cancel);
            if (!batch.length)
                return;
            for (const info of batch) {
                const file = enumerator.get_child(info);
                if (!info.get_is_symlink() && (info.get_attribute_uint32('unix::mode') & 0o111)) {
                    const access = await file.query_info_async_promise('access::can-execute',
                        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, GLib.PRIORITY_DEFAULT, cancel)
                        .catch(() => null);
                    info.set_attribute_boolean('access::can-execute',
                        access?.get_attribute_boolean('access::can-execute') ?? false);
                }
                yield info;
            }
        }
    }

    folderPlaceholder(file) {
        const known = this._loader.cached(file);
        if (known)
            return known;
        const info = new Gio.FileInfo();
        info.gdPendingFolder = true;
        const name = file.get_basename() || file.get_uri_scheme();
        info.set_name(name);
        info.set_display_name(name);
        info.set_is_symlink(false);
        info.set_is_hidden(false);
        info.set_attribute_boolean('standard::is-backup', false);
        info.set_size(0);
        info.set_file_type(Gio.FileType.DIRECTORY);
        info.set_content_type('inode/directory');
        info.set_icon(Gio.ThemedIcon.new(file.get_uri_scheme() === 'trash' ? 'user-trash' : 'folder'));
        return info;
    }

    // Only subscribe to items that survived hidden-file filtering
    // and redraw cancellation. Link metadata updates stay in place.
    watchItems(items) {
        const old = this._watches;
        this._watches = [];
        for (const item of items) {
            if (!item._isSymlink && !item._isSpecial)
                continue;
            const initial = item._fileInfo;
            this._watches.push(this._loader.watch(item.file, info => {
                if (item._destroyed)
                    return;
                // Let DING apply saved special-folder positions once metadata
                // arrives. Never save the temporary position over a real one.
                if (initial.gdPendingFolder && info && !this._folderRedraw) {
                    this._folderRedraw = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                        this._folderRedraw = 0;
                        this._redraw();
                        return GLib.SOURCE_REMOVE;
                    });
                }
                item._updateMetadataFromFileInfo(info ?? initial);
                if (item._isSymlink)
                    item.container.set_tooltip_text(info ? null : 'Shortcut unavailable. Retrying automatically.');
                item._execLine = !item._isSymlink && item._attributeCanExecute && !item._isValidDesktopFile
                    ? item.file.get_path() : null;
                item._updateName();
                item.updateIcon().catch(error => logError(error, 'GD Frames icon refresh'));
            }, initial));
        }
        old.forEach(stop => stop());
    }

    close() {
        this._closed = true;
        this._artQueue?.clear();
        for (const request of this._artActive ?? [])
            request.cancel.cancel();
        if (this._folderRedraw)
            GLib.source_remove(this._folderRedraw);
        this._watches.forEach(stop => stop());
        this._loader.close();
    }

    _redraw() {
        this._desktop._updateDesktop().catch(error => logError(error, 'GD Frames refresh'));
    }
};
