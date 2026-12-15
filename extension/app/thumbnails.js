// Modified by GD Frames on 2026-12-14 for 0.72. See NOTICE.
/* DING: Desktop Icons New Generation for GNOME Shell
 *
 * Copyright (C) 2021 Sergio Costas (rastersoft@gmail.com)
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3 of the License.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */
'use strict';
var GnomeDesktop = null;
try {
    imports.gi.versions.GnomeDesktop = '3.0';
    GnomeDesktop = imports.gi.GnomeDesktop;
} catch(e) {}
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const Gettext = imports.gettext.domain('ding');

const _ = Gettext.gettext;

var ThumbnailLoader = class {
    constructor(desktopManager) {
        this._queue = new Map();
        this._active = null;
        if (!GnomeDesktop) {
            desktopManager.dbusManager.doNotify(_('GnomeDesktop-3.0 GIR file not found'),
                _('Install GnomeDesktop 3.0 to enable desktop thumbnails.'));
            return;
        }
        const {DesktopThumbnailFactory, DesktopThumbnailSize} = GnomeDesktop;
        this._normal = DesktopThumbnailFactory.new(DesktopThumbnailSize.NORMAL);
        this._large = DesktopThumbnailFactory.new(DesktopThumbnailSize.LARGE);
    }

    getThumbnail(file, callback) {
        if (this._closed || !this._large || file._destroyed || file._isSymlink)
            return null;
        const {uri, modifiedTime, attributeContentType} = file;
        try {
            const cached = this._large.lookup(uri, modifiedTime) ?? this._normal.lookup(uri, modifiedTime);
            if (cached)
                return cached;
            // Older libraries can still display cached thumbnails. Never launch
            // an extra interpreter or synchronously stat a queued file.
            if (this._large.generate_thumbnail_async && this._large.save_thumbnail_async &&
                !this._large.has_valid_failed_thumbnail(uri, modifiedTime) &&
                this._large.can_thumbnail(uri, attributeContentType, modifiedTime)) {
                if (this._active?.file !== file || this._active.modifiedTime !== modifiedTime ||
                    this._active.uri !== uri) {
                    this._queue.set(file, {file, uri, modifiedTime, attributeContentType, callback});
                    this._pump();
                }
            }
        } catch {
            // Keep the themed icon if the cache is unavailable.
        }
        return null;
    }

    _pump() {
        if (this._active || this._closed)
            return;
        for (const [file, job] of this._queue) {
            this._queue.delete(file);
            if (file._destroyed || file._isSymlink || file.uri !== job.uri ||
                file.modifiedTime !== job.modifiedTime)
                continue;
            this._active = job;
            job.cancel = new Gio.Cancellable();
            job.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 5000, () => {
                job.timer = 0;
                job.cancel.cancel();
                this._finish(job, false);
                return GLib.SOURCE_REMOVE;
            });
            this._render(job);
            break;
        }
    }

    _render(job) {
        const {uri, modifiedTime, attributeContentType, cancel} = job;
        try {
            this._large.generate_thumbnail_async(uri, attributeContentType, cancel, (factory, result) => {
                let pixbuf;
                try {
                    pixbuf = factory.generate_thumbnail_finish(result);
                } catch {
                    if (this._active === job)
                        this._failed(job);
                    return;
                }
                if (this._active !== job)
                    return;
                try {
                    factory.save_thumbnail_async(pixbuf, uri, modifiedTime, cancel, (source, saved) => {
                        let success = false;
                        try {
                            success = source.save_thumbnail_finish(saved) !== false;
                        } catch {
                            // A cache write failure must not stop the queue.
                        }
                        this._finish(job, success);
                    });
                } catch {
                    this._finish(job, false);
                }
            });
        } catch {
            this._finish(job, false);
        }
    }

    _failed(job) {
        try {
            this._large.create_failed_thumbnail_async(job.uri, job.modifiedTime, job.cancel, (source, result) => {
                try {
                    source.create_failed_thumbnail_finish(result);
                } catch {
                    // Recording a failed thumbnail is optional.
                }
                this._finish(job, false);
            });
        } catch {
            this._finish(job, false);
        }
    }

    _finish(job, saved) {
        if (this._active !== job)
            return;
        this._active = null;
        if (job.timer)
            GLib.source_remove(job.timer);
        const {file} = job;
        try {
            if (saved && !this._closed && !file._destroyed && !file._isSymlink &&
                file.uri === job.uri && file.modifiedTime === job.modifiedTime)
                job.callback?.();
        } finally {
            this._pump();
        }
    }

    close() {
        this._closed = true;
        this._queue.clear();
        const job = this._active;
        if (job) {
            job.cancel.cancel();
            this._finish(job, false);
        }
    }
};
