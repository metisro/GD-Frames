import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {Frames} from './frames.js';
import {writeState, openFrameStorage, listStoredItems, moveOutOfFrame} from './storage.js';

function assert(ok, message) {
    if (!ok)
        throw new Error(message);
}

function refuses(action) {
    try {
        action();
    } catch (error) {
        return;
    }
    throw new Error('Expected refusal');
}

const directory = GLib.get_user_config_dir();
const file = 'shortcuts.json';
if (GLib.getenv('GD_FRAMES_TEST_HOME') !== GLib.get_home_dir())
    throw new Error('Use test_beta.py with a temporary home');
switch (ARGV[0]) {
case 'refuse':
    refuses(() => new Frames());
    refuses(() => writeState(file, {uris: []}));
    break;
case 'restore': {
    const storage = openFrameStorage();
    const [item] = listStoredItems(storage);
    const target = Gio.File.new_for_path(directory);
    refuses(() => moveOutOfFrame(target.get_child('outside'), storage, target));
    const result = await moveOutOfFrame(item, storage, target);
    assert(result.get_path() === directory + '/sample (2)' && !listStoredItems(storage).length, 'restore');
    break;
}
default:
    throw new Error('Unknown storage case');
}
