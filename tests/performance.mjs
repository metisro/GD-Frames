import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
function check(ok, message) { if (!ok) throw new Error(message); }
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');
const root = Gio.File.new_for_path(ARGV[0]);
const load = name => import(root.get_child(name).get_uri());
const ids = Array.from({length: 5000}, (_, i) => 'file:///Desktop/item-' + i);
function measure(label, fn) {
    const start = GLib.get_monotonic_time();
    fn();
    print(label + ' ' + ((GLib.get_monotonic_time() - start) / 1000).toFixed(2) + ' ms');
}
if (ARGV[1] === 'desktop') {
    imports.gi.versions.Gtk = '3.0';
    imports.gi.versions.Gdk = '3.0';
    const {DesktopManager} = imports.desktopManager;
    const selected = ids.filter((_, i) => i % 2);
    const manager = Object.assign(Object.create(DesktopManager.prototype), {
        getCurrentSelection: () => selected, _removeAllFilesFromGrids() {}, _placeAllFilesOnGrids() {},
        _artwork: {watchItems() {}}, fileItemMenu: {refreshedIcons() {}},
    });
    const files = ids.map(uri => ({uri, setSelected() { this.selected = true; }}));
    measure('5000 icons, 2500 selected', () => manager._drawDesktop(files));
    check(files.every((f, i) => !!f.selected === !!(i % 2)), 'Selection changed');
} else if (ARGV[1] === 'frames') {
    const {ShortcutFrame, FrameWindows} = await load('scale.js');
    const {IconLoader} = await load('icon-loader.js');
    let saved;
    const frame = Object.assign(Object.create(ShortcutFrame.prototype), {
        _uris: ids, _grouped: ids, _displayedData: {iconOrder: [...ids, 'stored']},
        _owner: {update(data) { saved = data; }}, _renderItems() {}, _showStatus() {},
    });
    measure('5000 shortcut removal', () => frame._updateShortcuts(ids.slice(1)));
    check(saved.grouped.join() === ids.slice(1).join() &&
        saved.iconOrder.join() === [...ids.slice(1), 'stored'].join(), 'Lost order or membership');
    const groups = new Map(), windows = new Map();
    for (let i = 0; i < 1000; i += 5) {
        const tabs = Array.from({length: 5}, (_, j) => i + j);
        groups.set(i, {tabs, hostId: i, activeId: i + 4});
        for (const id of tabs)
            windows.set(id, {show() { this.visible = true; }, hide() { this.visible = false; }});
    }
    const owner = Object.assign(Object.create(FrameWindows.prototype), {
        _frames: {groups}, _windows: windows, _groupCustomizationWindows: new Map(),
        _syncFrameGroup(id, view, group) { view.host = group.hostId; }, _emitAppearanceChanged() {},
    });
    measure('200 groups, 1000 tabs', () => owner._syncGroups());
    for (const [id, view] of windows)
        check(view.host === id - id % 5 && view.visible === (id % 5 === 0) &&
            owner._displayedFrameId(id) === (view.visible ? id + 4 : id), 'Wrong host');
    const loader = new IconLoader('standard::type');
    const pending = [];
    let completed = 0;
    const info = new Gio.FileInfo();
    info.set_is_symlink(false);
    info.set_file_type(Gio.FileType.REGULAR);
    const watch = path => loader.watch({
        get_path: () => path, get_uri: () => 'file://' + path, get_basename: () => 'item',
        query_info_async(attrs, flags, priority, cancel, done) {
            pending.push({path, cancel, finish: () => done(this, null)});
        },
        query_info_finish: () => info,
    }, value => { if (value) completed++; });
    const stalled = watch('/mnt/OneDrive/stalled');
    const unsub = [];
    measure('1000 subscriptions', () => {
        for (let i = 0; i < 1000; i++)
            unsub.push(watch('/tmp/Desktop/' + i));
    });
    check(pending.length === 2, 'Mount isolation or concurrency broken');
    const slow = pending.shift();
    unsub[500]();
    measure('999 metadata completions', () => {
        while (pending.length)
            pending.shift().finish();
    });
    check(completed === 999 && loader._active.size === 1, 'Local queue blocked or cancelled callback painted');
    stalled();
    slow.finish();
    check(slow.cancel.is_cancelled() && completed === 999, 'Stale reply');
    for (let i = 0; i < 10; i++)
        watch('/var/lane' + i + '/item');
    check(pending.length === 4, 'Local concurrency limit');
    while (pending.length)
        pending.shift().finish();
    check(completed === 1009, 'Queued lanes lost');
    loader.close();
    check(!loader._jobs.size && !loader._active.size && !loader._queues?.size, 'Retained jobs');
}
if (ARGV[1] === 'cache') {
    const {FrameThumbnails} = await load('frame-thumbnails.js');
    const cache = new FrameThumbnails(() => {});
    cache._settings.set_string('show-image-thumbnails', 'local-only');
    cache._settings.set_uint64('thumbnail-limit', 1);
    cache._mounts = [{root: '/', type: 'ext4'}];
    const info = new Gio.FileInfo();
    info.set_is_symlink(false);
    info.set_file_type(Gio.FileType.REGULAR);
    info.set_size(45);
    info.set_attribute_string('standard::fast-content-type', 'image/png');
    info.set_attribute_uint64('time::modified', 10);
    info.set_attribute_uint32('time::modified-usec', 1);
    let renders = 0;
    cache._factory = {
        generate_thumbnail_async(uri, mime, cancel, done) { renders++; done(this, uri); },
        generate_thumbnail_finish(value) { return value; },
    };
    const show = id => cache.request(root.get_child(id + '.png'), info, () => {});
    for (let i = 0; i < 32; i++) show(i);
    show(0);
    show(32);
    show(0);
    check(renders === 33 && cache._cache.size === 32, 'Hot preview evicted');
    show(1);
    check(renders === 34 && cache._cache.size === 32, 'Cold preview retained');
    cache.close();
}
