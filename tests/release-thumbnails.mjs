// Drive the queue with out-of-order replies and a simulated thumbnail cache.
imports.gi.versions.Gtk = '3.0';
const {GLib} = imports.gi;
const {ThumbnailLoader} = imports.thumbnails;
function check(value, message) { if (!value) throw new Error(message); }
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');
const renders = [], saves = [], refresh = [];
const factory = {
    lookup: () => null, can_thumbnail: () => true, has_valid_failed_thumbnail: () => false,
    generate_thumbnail_async(uri, mime, cancel, done) { renders.push({uri, cancel, done}); },
    generate_thumbnail_finish(value) { if (!value) throw new Error('missing'); return value; },
    save_thumbnail_async(pixbuf, uri, modified, cancel, done) { saves.push(done); },
    save_thumbnail_finish(value) { if (!value) throw new Error('cache unavailable'); return true; },
    create_failed_thumbnail_async(uri, time, cancel, done) { done(this); },
    create_failed_thumbnail_finish() { throw new Error('no cache'); },
};
const loader = Object.assign(Object.create(ThumbnailLoader.prototype),
    {_normal: factory, _large: factory, _queue: new Map()});
const files = ['a', 'b', 'c', 'd', 'e', 'f'].map(name =>
    ({uri: 'file:///' + name, modifiedTime: 123, attributeContentType: 'image/png'}));
const queue = file => loader.getThumbnail(file, () => refresh.push(file.uri));
for (const file of files) {
    queue(file);
    queue(file);
}
check(renders.length === 1 && loader._queue.size === 5, 'Duplicate or concurrent thumbnails');
files[2]._destroyed = true;
renders[0].done(factory, null);
renders[1].done(factory, true);
saves[0](factory, false);
check(renders[2].uri === files[3].uri, 'Stalled after errors or updated a removed file');
const timedOut = loader._active;
GLib.source_remove(timedOut.timer);
timedOut.timer = 0;
timedOut.cancel.cancel();
loader._finish(timedOut, false);
renders[2].done(factory, true);
check(saves.length === 1 && renders.length === 4, 'Late callback interfered with next job');
renders[3].done(factory, true);
saves[1](factory, true);
check(refresh.join() === files[4].uri, 'Wrong item repainted');
loader.close();
renders[4].done(factory, true);
check(renders[4].cancel.is_cancelled() && !loader._active && saves.length === 2, 'Work after shutdown');
