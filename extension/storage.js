// SPDX-License-Identifier: MIT
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {configDirectory, decodeState, encodeState, ownedPath} from './state.js';

const noFollow = Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS;

// Only the GTK model uses synchronous transactions for shortcuts.json.
// Shell layout snapshots keep their own etags across asynchronous operations.
const etags = new Map();

export function readState(name, fallback) {
    const directory = configDirectory();
    const file = directory.get_child(name);
    etags.delete(name);
    if (!ownedPath(directory, Gio.FileType.DIRECTORY) || !ownedPath(file, Gio.FileType.REGULAR)) {
        etags.set(name, null);
        return fallback;
    }
    const [, bytes, etag] = file.load_contents(null);
    const saved = decodeState(name, bytes);
    etags.set(name, etag);
    return saved;
}

export function writeState(name, data) {
    const directory = configDirectory();
    const file = directory.get_child(name);
    if (!etags.has(name) || !ownedPath(directory, Gio.FileType.DIRECTORY, true) ||
        ownedPath(file, Gio.FileType.REGULAR) !== (etags.get(name) !== null))
        throw new Error(`Read ${name} successfully before saving changes`);
    const [, etag] = file.replace_contents(encodeState(data), etags.get(name), false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
    etags.set(name, etag);
}

export function openFrameStorage() {
    const home = Gio.File.new_for_path(GLib.get_user_data_dir());
    const current = home.get_child('gdframes');
    const directory = current.get_child('files');
    if (!ownedPath(current, Gio.FileType.DIRECTORY, true) ||
        !ownedPath(directory, Gio.FileType.DIRECTORY, true))
        throw new Error('Could not open the D-Frame storage folder');
    return {directory};
}

export function listStoredItems({directory}) {
    if (!ownedPath(directory.get_parent(), Gio.FileType.DIRECTORY) ||
        !ownedPath(directory, Gio.FileType.DIRECTORY))
        throw new Error('D-Frame storage is unavailable');
    const files = [];
    const entries = directory.enumerate_children('standard::name', noFollow, null);
    try {
        let info;
        while ((info = entries.next_file(null)) !== null)
            files.push(entries.get_child(info));
    } finally {
        entries.close(null);
    }
    return files.sort((a, b) => a.get_basename().localeCompare(b.get_basename()));
}

export function moveOutOfFrame(source, storage, destination) {
    const {directory} = openFrameStorage();
    if (!directory.equal(storage.directory) || !source.get_parent()?.equal(directory))
        throw new Error('This item is outside the frame’s storage folder');
    if (destination.equal(directory) || destination.has_prefix(directory))
        throw new Error('Choose a folder outside the frame’s storage');
    if (!source.is_native() || !destination.is_native())
        throw new Error('Choose a local file or folder');
    return moveItem(source, directory, destination);
}

function inspect(file, attributes, cancel) {
    return new Promise((resolve, reject) => {
        file.query_info_async(attributes, noFollow, GLib.PRIORITY_DEFAULT, cancel, (source, result) => {
            try {
                resolve(source.query_info_finish(result));
            } catch (error) {
                reject(error);
            }
        });
    });
}

async function directoryId(file, cancel) {
    const info = await inspect(file, 'standard::type,id::file', cancel);
    const id = info.get_attribute_string('id::file');
    if (!id || info.get_file_type() !== Gio.FileType.DIRECTORY)
        throw new Error('Could not verify the Restore folder');
    return id;
}

function communicate(process, cancel) {
    return new Promise((resolve, reject) => {
        process.communicate_utf8_async(null, cancel, (child, result) => {
            try {
                resolve(child.communicate_utf8_finish(result));
            } catch (error) {
                reject(error);
            }
        });
    });
}

async function resolveDestination(storage, destination, cancel) {
    // Resolve every component, including links in the middle of the chosen
    // path. Pass a single argument and strip only realpath's final newline.
    const child = Gio.Subprocess.new(['/usr/bin/realpath', '-e', '--', destination.get_path()],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
    let output;
    try {
        [, output] = await communicate(child, cancel);
    } catch (error) {
        if (cancel.is_cancelled())
            child.force_exit();
        throw error;
    }
    if (!child.get_successful() || !output?.startsWith('/') || !output.endsWith('\n'))
        throw new Error('The Restore folder is unavailable');
    const resolved = Gio.File.new_for_path(output.slice(0, -1));
    const storageId = await directoryId(storage, cancel);
    for (let folder = resolved; folder; folder = folder.get_parent()) {
        if (await directoryId(folder, cancel) === storageId)
            throw new Error('Choose a folder outside the frame’s storage');
    }
    return resolved;
}

async function chooseTarget(source, storage, destination, cancel) {
    const metadata = await inspect(source, 'standard::type', cancel);
    if (![Gio.FileType.REGULAR, Gio.FileType.DIRECTORY, Gio.FileType.SYMBOLIC_LINK].includes(metadata.get_file_type()))
        throw new Error('Choose a file, folder, or link');

    const directory = await resolveDestination(storage, destination, cancel);
    const name = source.get_basename();
    const dot = metadata.get_file_type() === Gio.FileType.DIRECTORY ? -1 : name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const extension = dot > 0 ? name.slice(dot) : '';
    for (let suffix = 1; ; suffix++) {
        const target = directory.get_child(suffix === 1 ? name : `${stem} (${suffix})${extension}`);
        try {
            await inspect(target, 'standard::type', cancel);
        } catch (error) {
            if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                throw error;
            return target;
        }
    }
}

async function moveItem(source, storage, destination) {
    // Only the metadata phase can time out. Never abandon a move in progress.
    const cancel = new Gio.Cancellable();
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 8000, () => {
            timer = 0;
            reject(new Error('Restore timed out while checking the folder. No files moved.'));
            cancel.cancel();
            return GLib.SOURCE_REMOVE;
        });
    });
    let target;
    try {
        target = await Promise.race([chooseTarget(source, storage, destination, cancel), timeout]);
    } finally {
        if (timer)
            GLib.source_remove(timer);
    }
    // GNU mv can move a whole directory across mounts. Guard against overwriting
    // a name that another process might create after the checks above.
    const process = Gio.Subprocess.new([
        '/usr/bin/mv', '--update=none-fail', '--no-target-directory', '--',
        source.get_path(), target.get_path(),
    ], Gio.SubprocessFlags.STDERR_PIPE);
    const [, , stderr] = await communicate(process, null);
    if (!process.get_successful())
        throw new Error(stderr?.trim() || 'The move failed');
    return destination.get_child(target.get_basename());
}
