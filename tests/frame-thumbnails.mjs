import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gdk from 'gi://Gdk?version=4.0';

function check(value, message) {
    if (!value)
        throw new Error(message);
}
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');
const root = Gio.File.new_for_path(ARGV[0]);
const load = name => import(root.get_child(name).get_uri());
const {Frames} = await load('frames.js');
const {FrameThumbnails, localPath} = await load('frame-thumbnails.js');
const {validateAppearance, updateAppearanceOverrideField} = await load('appearance-model.js');
const dir = Gio.File.new_for_path(GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP));
const file = dir.get_child('example image.png');
const pixbuf = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, true, 8, 24, 16);
pixbuf.fill(0x40abffff);
file.replace_contents(GLib.base64_decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='),
    null, false, Gio.FileCreateFlags.NONE, null);
const other = dir.get_child('other.txt');
other.replace_contents('test', null, false, Gio.FileCreateFlags.NONE, null);
const model = new Frames();
check(!model.getEffectiveAppearance(0).imageThumbnails, 'Default on');
check(!Object.hasOwn(validateAppearance({imageThumbnails: 'true'}), 'imageThumbnails'), 'Invalid type');
const {id} = model.create([file.get_uri(), other.get_uri()]);
model.setGroupAppearanceOverride(0, {imageThumbnails: false});
model.setGlobalAppearance({imageThumbnails: true});
check(!model.getEffectiveAppearance(0).imageThumbnails && model.getEffectiveAppearance(id).imageThumbnails,
    'Explicit false lost');
model.merge(id, 0);
model.select(0, id);
const next = new Frames();
check(!next.getEffectiveAppearance(id).imageThumbnails, 'Merged group lost its override');
next.setGroupAppearanceOverride(id, updateAppearanceOverrideField(next.getGroupAppearanceOverride(id),
    'imageThumbnails', null));
check(next.getEffectiveAppearance(0).imageThumbnails, 'Group reset');
next.setGroupAppearanceOverride(id, {imageThumbnails: true});
next.setGlobalAppearance({imageThumbnails: false});
next.detach(0, id, 'Pictures');
check(new Frames().getEffectiveAppearance(id).imageThumbnails, 'Detached override lost');

const mounts = [{root: '/mnt/cloud', type: 'fuse.rclone'}, {root: '/', type: 'ext4'}];
check(!localPath('/mnt/cloud/a', mounts) && localPath('/mnt/clouds/a', mounts), 'Mount boundaries');
const info = file.query_info('standard::type,standard::is-symlink,standard::size,standard::fast-content-type,time::modified,time::modified-usec',
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
check(info.get_attribute_string('standard::fast-content-type') === 'image/png', 'Missing fast type');
const loader = new FrameThumbnails(() => {});
const jobs = [];
loader._factory = {
    generate_thumbnail_async(uri, mime, cancel, callback) {
        check(uri === file.get_uri() && mime === 'image/png', 'Wrong source');
        jobs.push({cancel, finish: value => callback(this, value)});
    },
    generate_thumbnail_finish(value) {
        if (!value) throw new Error('bad image');
        return value;
    },
};
let count = 0;
const request = () => loader.request(file, info, result => {
    check(Gdk.Texture.new_for_pixbuf(result).get_width() === 24, 'Bad texture');
    count++;
});
loader._settings.set_string('show-image-thumbnails', 'never');
check(!request(), 'Privacy preference bypassed');
loader._settings.set_string('show-image-thumbnails', 'local-only');
loader._settings.set_uint64('thumbnail-limit', 1);
const size = info.get_size();
info.set_size(1048577);
check(!request(), 'Too large');
info.set_size(size);
info.set_is_symlink(true);
check(!request(), 'Link preview');
info.set_is_symlink(false);
const cancel = request();
request();
request();
check(jobs.length === 2, 'Concurrency limit');
cancel();
jobs[0].finish(pixbuf);
check(!count && jobs.length === 3, 'Cancelled paint or queue stalled');
jobs[1].finish(null);
jobs[2].finish(pixbuf);
request();
check(count === 2 && jobs.length === 3, 'Cache or fallback');
info.set_attribute_uint32('time::modified-usec', 12345);
request();
loader._settings.set_string('show-image-thumbnails', 'never');
jobs[3].finish(pixbuf);
check(count === 2 && jobs[3].cancel.is_cancelled() && !loader._cache.size, 'Late privacy reply');
loader.close();

// Exercise the actual tile binding without a compositor or decoder service.
const {ShortcutFrame} = await load('tiles.js');
const {IconLoader} = await load('icon-loader.js');
const frameSource = new TextDecoder().decode(root.get_child('frame.js').load_contents(null)[1]);
const attributes = [...frameSource.match(/new IconLoader\(([^,]*?.*?), \{checkTrust/s)[1]
    .matchAll(/'([^']+)'/g)].map(match => match[1]).join('');
const realIcons = new IconLoader(attributes);
const loaded = await new Promise(resolve => realIcons.watch(file, resolve));
realIcons.close();
check(loaded?.get_attribute_string('standard::fast-content-type') === 'image/png', 'Tile metadata');
let observe, paint, requested = 0, revoked = 0, texture = null;
const tile = Object.assign(Object.create(ShortcutFrame.prototype), {
    _tileWatches: [], _windowId: 0, _group: {hostId: 0}, _showThumbnails: false,
    _owner: {
        iconLoader: {watch(_file, callback) { observe = callback; return () => {}; }},
        thumbnails: {request(_file, _info, callback) { requested++; paint = callback; return () => revoked++; }},
    },
});
tile._loadTileIcon(file, 'image', {
    set_from_gicon() { texture = null; },
    set_from_paintable(image) { texture = image; },
}, {set_label() {}}, {});
observe(loaded, false);
check(!requested, 'Default started preview work');
tile._showThumbnails = true;
observe(loaded, true);
check(!requested, 'Followed link started preview work');
observe(loaded, false);
paint(pixbuf);
check(requested === 1 && texture.get_height() === 16, 'Tile did not receive preview');
tile._clearTileWatches();
check(revoked === 1, 'Destroyed tile retained callback');
