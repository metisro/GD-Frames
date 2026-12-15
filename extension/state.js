// SPDX-License-Identifier: MIT
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {clampFrameHeight} from './tab-model.js';

// Shared native title prefix for the Shell and GTK process.
export const FRAME_TITLE = 'GD Frames';
export const MIN_WIDTH = 260;
export const MIN_HEIGHT = 170;

export function configDirectory() {
    return Gio.File.new_for_path(GLib.get_user_config_dir()).get_child('gdframes');
}

const attributes = 'standard::type,unix::uid,unix::mode,access::can-read';
const noFollow = Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS;

function checkInfo(file, type, info) {
    if (info.get_file_type() !== type || !info.get_attribute_boolean('access::can-read') ||
        !info.has_attribute('unix::uid') || !info.has_attribute('unix::mode') ||
        info.get_attribute_uint32('unix::uid') !== Gio.Credentials.new().get_unix_user())
        throw new Error(`Unsafe or unreadable GD Frames path: ${file.get_path()}`);
    if (info.get_attribute_uint32('unix::mode') & 0o022)
        throw new Error(`Check permissions on ${file.get_path()}. Only the owner may have write access.`);
    return true;
}

export function ownedPath(file, type, create = false) {
    let info;
    try {
        info = file.query_info(attributes, noFollow, null);
    } catch (error) {
        if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
            throw error;
        if (!create)
            return false;
        if (GLib.mkdir_with_parents(file.get_path(), 0o700) !== 0)
            throw new Error(`Could not create ${file.get_path()}`);
        return ownedPath(file, type);
    }
    return checkInfo(file, type, info);
}

function checkPath(file, type, cancellable) {
    return new Promise((resolve, reject) => {
        file.query_info_async(attributes, noFollow, GLib.PRIORITY_DEFAULT, cancellable, (source, result) => {
            try {
                resolve(checkInfo(file, type, source.query_info_finish(result)));
            } catch (error) {
                if (error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                    resolve(false);
                else
                    reject(error);
            }
        });
    });
}

async function layoutSnapshot(directory, cancellable) {
    const file = directory.get_child('layout.json');
    if (!await checkPath(directory, Gio.FileType.DIRECTORY, cancellable) ||
        !await checkPath(file, Gio.FileType.REGULAR, cancellable))
        return {saved: {}, etag: null, file};

    const [, bytes, etag] = await new Promise((resolve, reject) => {
        file.load_contents_async(cancellable, (source, result) => {
            try {
                resolve(source.load_contents_finish(result));
            } catch (error) {
                reject(error);
            }
        });
    });
    return {saved: decodeState('layout.json', bytes), etag, file};
}

export async function readInitialLayout(cancellable = null) {
    return (await layoutSnapshot(configDirectory(), cancellable)).saved;
}

export function decodeState(name, bytes) {
    const saved = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
    if (saved?.version !== 1)
        throw new Error(`Unsupported format in ${name}`);
    if (name === 'layout.json') {
        const {geometry, frames = {}, pendingMoves = {}} = saved;
        if ((geometry != null && !isGeometry(geometry, 1)) ||
            !frames || typeof frames !== 'object' || Array.isArray(frames) ||
            Object.entries(frames).some(([id, rect]) => !/^[1-9]\d*$/.test(id) || !isGeometry(rect, 1)) ||
            !pendingMoves || typeof pendingMoves !== 'object' || Array.isArray(pendingMoves) ||
            Object.entries(pendingMoves).some(([id, move]) => !/^\d+$/.test(id) || typeof move !== 'boolean'))
            throw new Error('Invalid saved layout');
    }
    return saved;
}

export function encodeState(data) {
    return new TextEncoder().encode(JSON.stringify({...data, version: 1}, null, 2) + '\n');
}

async function replaceLayout(directory, {file, saved, etag}) {
    if (!await checkPath(directory, Gio.FileType.DIRECTORY, null) ||
        await checkPath(file, Gio.FileType.REGULAR, null) !== (etag !== null))
        throw new Error('GD Frames layout changed while saving');
    const contents = new GLib.Bytes(encodeState(saved));
    await new Promise((resolve, reject) => {
        file.replace_contents_bytes_async(contents, etag, false,
            Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null,
            (source, result) => {
                try {
                    resolve(source.replace_contents_finish(result));
                } catch (error) {
                    reject(error);
                }
            });
    });
}

// The GTK process and Shell must serialize the entire read/modify/replace.
// An etag alone does not exclude two replacements that start together.
// Keep the original open file description in the launcher until commit.
// flock inherits it as fd 3. No lock file survives a crash or a first save.
let layoutTail = Promise.resolve();

export function editFrameLayout(id, change) {
    const operation = layoutTail.then(() => lockedLayoutEdit(id, change));
    layoutTail = operation.catch(() => {});
    return operation;
}

async function lockedLayoutEdit(id, change) {
    const directory = configDirectory();
    if (!await checkPath(directory, Gio.FileType.DIRECTORY, null)) {
        // Preserve private permissions on first creation, even with a permissive umask.
        if (GLib.mkdir_with_parents(directory.get_path(), 0o700) !== 0 ||
            !await checkPath(directory, Gio.FileType.DIRECTORY, null))
            throw new Error('GD Frames configuration is unavailable');
    }
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
    try {
        // Linux O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC. Open read-only.
        const fd = GLib.open(directory.get_path(), 0o200000 | 0o400000 | 0o2000000, 0);
        if (fd < 0)
            throw new Error('Cannot open GD Frames configuration for locking');
        launcher.take_fd(fd, 3);
        const lock = launcher.spawnv(['/usr/bin/flock', '--exclusive', '--timeout', '2', '3']);
        await new Promise((resolve, reject) => {
            lock.wait_check_async(null, (child, result) => {
                try {
                    resolve(child.wait_check_finish(result));
                } catch (error) {
                    reject(new Error('Cannot lock GD Frames layout: ' + error.message));
                }
            });
        });
        // Await the commit inside the try so close() cannot release the lock early.
        return await mergeFrameLayout(directory, id, change);
    } finally {
        launcher.close();
    }
}

async function mergeFrameLayout(directory, id, change) {
    for (let attempt = 0; ; attempt++) {
        const snapshot = await layoutSnapshot(directory, null);
        const {saved} = snapshot;
        const previous = {
            geometry: id === 0 ? saved.geometry : saved.frames?.[id],
            pending: saved.pendingMoves?.[id],
        };
        const next = change(previous);
        if (!next)
            return previous;
        const frames = {...saved.frames};
        const pendingMoves = {...saved.pendingMoves};
        if (id === 0)
            saved.geometry = next.geometry ?? null;
        else if (next.geometry)
            frames[id] = next.geometry;
        else
            delete frames[id];
        saved.frames = frames;
        if (next.pending === undefined)
            delete pendingMoves[id];
        else
            pendingMoves[id] = next.pending;
        if (Object.keys(pendingMoves).length)
            saved.pendingMoves = pendingMoves;
        else
            delete saved.pendingMoves;
        try {
            await replaceLayout(directory, snapshot);
            return previous;
        } catch (error) {
            if (attempt >= 2 || !error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.WRONG_ETAG))
                throw error;
        }
    }
}

export async function stageFrameDrop(id, place) {
    let staged;
    const previous = await editFrameLayout(id, current => {
        staged = place(current.geometry);
        return {geometry: staged, pending: true};
    });
    // Roll back only our unconsumed drop, preserving intervening edits.
    return () => editFrameLayout(id, current => {
        if (!current.pending || !['x', 'y', 'width', 'height'].every(k => current.geometry?.[k] === staged[k]))
            return null;
        return previous;
    });
}

export function isGeometry(rect, minimumHeight = MIN_HEIGHT) {
    return rect !== null && typeof rect === 'object' &&
        Number.isSafeInteger(minimumHeight) && minimumHeight >= 1 &&
        [rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) &&
        rect.width >= MIN_WIDTH && rect.height >= minimumHeight;
}

function intersectionArea(a, b) {
    const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
    const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    return width * height;
}

export function frameWindowTitle(id) {
    return id === 0 ? FRAME_TITLE : `${FRAME_TITLE} ${id}`;
}

export function frameWindowId(title) {
    if (title === FRAME_TITLE)
        return 0;
    if (!title?.startsWith(`${FRAME_TITLE} `))
        return null;
    const id = Number(title.slice(FRAME_TITLE.length + 1));
    return Number.isSafeInteger(id) && id > 0 && frameWindowTitle(id) === title ? id : null;
}

export function placeFrame(saved, workAreas, primaryIndex,
    minimumSize = {width: MIN_WIDTH, height: MIN_HEIGHT}) {
    let area = workAreas[primaryIndex] ?? workAreas[0];
    if (!area)
        return null;

    if (saved) {
        for (const candidate of workAreas) {
            if (intersectionArea(saved, candidate) > intersectionArea(saved, area))
                area = candidate;
        }
    }

    const minimumWidth = Math.max(MIN_WIDTH, minimumSize.width ?? MIN_WIDTH);
    const minimumHeight = Math.max(1, minimumSize.height ?? MIN_HEIGHT);
    const width = Math.min(Math.max(saved?.width ?? 340, minimumWidth), area.width);
    const height = Math.min(clampFrameHeight(saved?.height ?? 260, minimumHeight), area.height);
    const x = saved?.x ?? area.x + area.width - width - 28;
    const y = saved?.y ?? area.y + 28;
    return {
        x: Math.max(area.x, Math.min(x, area.x + area.width - width)),
        y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
        width,
        height,
    };
}

export function placeNewFrame(workAreas, primaryIndex, occupied,
    minimumSize = {width: MIN_WIDTH, height: MIN_HEIGHT}) {
    const areas = workAreas.slice();
    if (areas[primaryIndex])
        areas.unshift(areas.splice(primaryIndex, 1)[0]);
    let best = null;
    let bestOverlap = Infinity;
    for (const area of areas) {
        const {width, height} = placeFrame(null, [area], 0, minimumSize);
        const right = area.x + area.width - width;
        const bottom = area.y + area.height - height;
        for (let y = Math.min(area.y + 28, bottom); ; y = Math.min(y + 32, bottom)) {
            for (let x = Math.max(area.x, right - 28); ; x = Math.max(x - 32, area.x)) {
                const candidate = {x, y, width, height};
                const overlap = occupied.reduce((sum, frame) => sum + intersectionArea(candidate, frame), 0);
                if (overlap === 0)
                    return candidate;
                if (overlap < bestOverlap) {
                    best = candidate;
                    bestOverlap = overlap;
                }
                if (x === area.x)
                    break;
            }
            if (y === bottom)
                break;
        }
    }
    return best;
}

export function localFile(uri) {
    if (typeof uri !== 'string' || GLib.uri_parse_scheme(uri)?.toLowerCase() !== 'file')
        return null;
    const file = Gio.File.new_for_uri(uri);
    return file.is_native() && file.get_path() !== null ? file : null;
}
