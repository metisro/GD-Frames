// SPDX-License-Identifier: MIT
// Adapted for the bundled 0.71 renderer from the GD Frames build 56 bridge.
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const Gtk = imports.gi.Gtk;
const {FileItem} = imports.fileItem;
const {FileItemMenu} = imports.fileItemMenu;
const Enums = imports.enums;
var FRAME_ICON_MIME = 'application/x-gdframes-icon';
var FRAME_ICON_TARGET = 214;
var FRAME_TAB_MIME = 'application/x-gdframes-tab';
var FRAME_TAB_TARGET = 215;
const MENU_PATH = '/io/github/gdframes/DesktopMenu';
const MENU_INTERFACE = 'io.github.gdframes.DesktopMenu';
const MENU_XML = `<node><interface name="${MENU_INTERFACE}">
    <method name="GetVersion"><arg type="u" direction="out"/></method>
    <method name="GetMenu">
        <arg type="s" direction="in"/><arg type="s" direction="out"/><arg type="s" direction="out"/>
    </method>
    <method name="Activate"><arg type="s" direction="in"/><arg type="u" direction="in"/></method>
    <method name="ClearDesktopSelection"/>
</interface></node>`;


// Only Shell can publish a verified frame owner. Use its unique connection
// for both the property watch and the calls, including long-running drops.
var GDFramesBridge = class extends imports.desktopArtwork.DesktopArtwork {
    constructor(desktop) {
        super(desktop);
        this.grouped = new Set();
        this._returns = new Map();
        this._watch = {};
        this._selectionNotifyId = 0;
        this._selection = Object.create(desktop);
        this._selection._fileList = [];
        this._selection.doNewFolder = desktop.doNewFolder.bind(desktop);
        this._menu = new FileItemMenu(this._selection);
        this._export = Gio.DBusExportedObject.wrapJSObject(MENU_XML, this);
        const bus = Gio.DBus.session;
        this._export.export(bus, MENU_PATH);
        const actions = new Gio.SimpleActionGroup();
        const settings = Gio.SimpleAction.new('changeDesktopIconSettings', null);
        settings.connect('activate', () => imports.preferences.showPreferences());
        actions.add_action(settings);
        this._actionId = bus.export_action_group('/io/github/gdframes/Suite/Desktop', actions);
        this._owner = Gio.bus_own_name_on_connection(bus, MENU_INTERFACE,
            Gio.BusNameOwnerFlags.NONE, null, null);
    }

    _resetWatch() {
        const previous = this._watch;
        this._watch = {};
        previous.cancel?.cancel();
        for (const id of previous.signals ?? [])
            previous.proxy.disconnect(id);
        if (previous.retry)
            GLib.source_remove(previous.retry);
        if (this._selectionNotifyId)
            GLib.source_remove(this._selectionNotifyId);
        this._selectionNotifyId = 0;
        this._cancelMenuInfo?.();
        this._menuRequest = this._token = this._actions = null;
        this._selection._fileList[0]?.removeFromGrid(true);
        this._selection._fileList = [];
        for (const drop of this._returns.values())
            this._forgetReturn(drop);
        if (this.grouped.size) {
            this.grouped.clear();
            if (!this._closed)
                this._redraw();
        }
    }

    setFrameOwner(owner) {
        if (this._closed || this._watch.owner === owner)
            return;
        this._resetWatch();
        if (!owner || !Gio.dbus_is_unique_name(owner))
            return;
        const watch = this._watch;
        watch.owner = owner;
        watch.cancel = new Gio.Cancellable();
        const connect = () => {
            watch.retry = 0;
            Gio.DBusProxy.new_for_bus(Gio.BusType.SESSION, Gio.DBusProxyFlags.DO_NOT_AUTO_START,
                null, owner, '/io/github/gdframes/DesktopIcons', 'io.github.gdframes.DesktopIcons',
                watch.cancel, (_source, result) => {
                    try {
                        const proxy = Gio.DBusProxy.new_for_bus_finish(result);
                        if (this._watch !== watch)
                            return;
                        if (proxy.get_name_owner() !== owner ||
                            !proxy.get_cached_property('SupportsMultipleFrames')?.get_boolean() ||
                            !proxy.get_cached_property('GroupedUris'))
                            throw new Error('D-Frame properties unavailable');
                        watch.proxy = proxy;
                        const refresh = () => {
                            if (this._watch !== watch)
                                return;
                            if (proxy.get_name_owner() !== owner) {
                                this._resetWatch();
                                return;
                            }
                            this._setGroups(proxy.get_cached_property('GroupedUris')?.deep_unpack() ?? []);
                        };
                        watch.signals = [proxy.connect('g-properties-changed', refresh),
                            proxy.connect('notify::g-name-owner', refresh)];
                        refresh();
                    } catch (error) {
                        if (this._watch === watch) {
                            if (!watch.warned)
                                logError(error, 'GD Frames could not read membership. Retrying.');
                            watch.warned = true;
                            watch.retry = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 3000, connect);
                        }
                    }
                });
            return GLib.SOURCE_REMOVE;
        };
        connect();
    }

    _setGroups(uris) {
        const current = new Set(uris);
        if (current.size === this.grouped.size && [...current].every(uri => this.grouped.has(uri)))
            return;
        this.grouped = current;
        this._redraw();
    }

    get ready() {
        return Boolean(this._watch.proxy?.get_name_owner());
    }

    openFrameSettings() {
        const owner = this._watch.proxy?.get_name_owner();
        if (!owner)
            return;
        Gio.DBus.session.call(owner, '/io/github/gdframes/Settings', 'io.github.gdframes.Settings',
            'Open', null, null, Gio.DBusCallFlags.NO_AUTO_START, 3000, this._watch.cancel, (bus, result) => {
                try {
                    bus.call_finish(result);
                } catch (error) {
                    if (owner === this._watch.proxy?.get_name_owner())
                        this._desktop.dbusManager.doNotify('GD Frames Settings', error.message);
                }
            });
    }

    async *entries(enumerator, cancel) {
        for await (const info of super.entries(enumerator, cancel)) {
            const uri = enumerator.get_child(info).get_uri();
            if (this.grouped.has(uri))
                continue;
            const drop = this._returns.get(uri);
            if (drop?.position) {
                info.set_attribute_string('metadata::gdframes-icon-position', '');
                info.set_attribute_string('metadata::gdframes-drop-position', drop.position);
                info.gdReturn = drop;
            }
            yield info;
        }
    }

    watchItems(items) {
        // A cancelled enumeration must not consume a pending wallpaper return.
        for (const item of items) {
            if (item._fileInfo.gdReturn)
                this._forgetReturn(item._fileInfo.gdReturn);
        }
        super.watchItems(items);
    }

    _forgetReturn(drop) {
        if (this._returns.get(drop.uri) !== drop)
            return;
        this._returns.delete(drop.uri);
        if (drop.timer)
            GLib.source_remove(drop.timer);
        drop.timer = 0;
    }

    _trackReturn(uri, drop) {
        const previous = this._returns.get(uri);
        if (previous)
            this._forgetReturn(previous);
        drop.uri = uri;
        this._returns.set(uri, drop);
    }


    close() {
        this._closed = true;
        this._resetWatch();
        Gio.bus_unown_name(this._owner);
        this._export.unexport();
        Gio.DBus.session.unexport_action_group(this._actionId);
        super.close();
    }

    _menuInfo(file) {
        this._cancelMenuInfo?.();
        return new Promise((resolve, reject) => {
            let stop;
            const finish = info => {
                if (this._cancelMenuInfo !== cancel)
                    return;
                this._cancelMenuInfo = null;
                if (timer)
                    GLib.source_remove(timer);
                stop?.();
                if (info)
                    resolve(info);
                else
                    reject(new Error('Shortcut storage is unavailable or the menu was dismissed.'));
            };
            const cancel = this._cancelMenuInfo = () => finish(null);
            let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1100, () => {
                timer = 0;
                cancel();
                return GLib.SOURCE_REMOVE;
            });
            try {
                stop = this._loader.watch(file, finish);
                // A cached result may arrive before watch() returns.
                if (this._cancelMenuInfo !== cancel)
                    stop();
            } catch {
                cancel();
            }
        });
    }

    GetVersion() {
        return 8;
    }

    ClearDesktopSelectionAsync(_args, invocation) {
        try {
            this._checkSender(invocation);
            this._desktop.unselectAll();
            invocation.return_value(new GLib.Variant('()', []));
        } catch (error) {
            invocation.return_dbus_error(`${MENU_INTERFACE}.SelectionFailed`, error.message);
        }
    }

    selectionChanged() {
        if (this._selectionNotifyId)
            return;
        this._selectionNotifyId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._selectionNotifyId = 0;
            const proxy = this._watch.proxy;
            if (!proxy?.get_name_owner())
                return GLib.SOURCE_REMOVE;
            proxy.call('ClearFrameSelections', new GLib.Variant('()', []),
                Gio.DBusCallFlags.NO_AUTO_START, 2000, null, (source, result) => {
                    try {
                        source.call_finish(result);
                    } catch (error) {
                        logError(error, 'Could not clear the D-Frame item selection');
                    }
                });
            return GLib.SOURCE_REMOVE;
        });
    }

    get canCreateFrame() {
        return this.ready && this._watch.proxy.get_cached_property('SupportsMultipleFrames')?.deep_unpack() === true;
    }

    createEmptyFrame() {
        this._createFrame(this._watch.proxy, []);
    }

    addCreateFrameAction(menu, items) {
        const proxy = this._watch.proxy;
        if (!this.canCreateFrame || !items || items.length < 2)
            return;

        const desktop = this._desktop._desktopDir;
        if (items.some(item => item.isSpecial || item.isStackMarker ||
            !item.file.get_parent()?.equal(desktop)))
            return;

        const uris = items.map(item => item.file.get_uri());
        menu._addElementToMenu('Create D-Frame', () => this._createFrame(proxy, uris));
    }

    _createFrame(proxy, uris) {
        if (proxy !== this._watch.proxy || !this.canCreateFrame)
            return;
        proxy.call('CreateFrame', new GLib.Variant('(as)', [uris]),
            Gio.DBusCallFlags.NO_AUTO_START, 8000, null, (source, result) => {
                try {
                    source.call_finish(result);
                } catch (error) {
                    Gio.DBusError.strip_remote_error(error);
                    this._desktop.dbusManager.doNotify('Could not create a D-Frame', error.message);
                    logError(error, 'Could not create a D-Frame');
                }
            });
    }

    async GetMenuAsync([uri], invocation) {
        try {
            this._checkSender(invocation);
            const file = Gio.File.new_for_uri(uri);
            if (!file.is_native() || file.get_path() === null)
                throw new Error('The desktop menu requires a local item');

            this._token = this._actions = null;
            const request = this._menuRequest = {};
            const info = await this._menuInfo(file);
            this._checkSender(invocation);
            if (request !== this._menuRequest)
                throw new Error('A newer desktop menu was requested');
            const previous = this._selection._fileList[0];
            const item = new FileItem(this._desktop, file, info, Enums.FileType.NONE, null);
            const window = this._desktop._desktops[0]?._window;
            if (window)
                item.container.get_toplevel = () => window;
            [item._x1, item._y1] = item.savedCoordinates ?? [0, 0];
            item.setSelected();
            this._selection._fileList = [item];
            const menu = this._menu.showMenu(item, null, false, true);
            previous?.removeFromGrid(true);

            this._actions = [];
            this._token = GLib.uuid_string_random();
            const entries = this._describeMenu(menu);
            invocation.return_value(new GLib.Variant('(ss)', [this._token, JSON.stringify(entries)]));
        } catch (error) {
            invocation.return_dbus_error(`${MENU_INTERFACE}.Unavailable`, error.message);
        }
    }

    ActivateAsync([token, index], invocation) {
        try {
            this._checkSender(invocation);
            const item = token === this._token && this._actions?.[index];
            if (!item || !item.get_sensitive() || item._gdFramesRename)
                throw new Error('The desktop menu action is unavailable');
            this._token = this._actions = null;
            item.activate();
            invocation.return_value(new GLib.Variant('()', []));
        } catch (error) {
            invocation.return_dbus_error(`${MENU_INTERFACE}.ActionFailed`, error.message);
        }
    }

    _checkSender(invocation) {
        if (this._watch.proxy?.get_name_owner() !== invocation.get_sender())
            throw new Error('The caller does not own the active GD Frames service');
    }

    _describeMenu(menu) {
        return menu.get_children().map(item => {
            if (item instanceof Gtk.SeparatorMenuItem)
                return {separator: true};

            const label = item.get_label();
            const enabled = item.get_sensitive();
            const submenu = item.get_submenu();
            if (submenu)
                return {label, enabled, children: this._describeMenu(submenu)};

            const index = this._actions.push(item) - 1;
            return {label, enabled, index, rename: item._gdFramesRename === true};
        });
    }

    receiveDrop(context, selection, x, y, timestamp) {
        const proxy = this._watch.proxy;
        const data = selection.get_data();
        if (!proxy?.get_name_owner() || !data?.length) {
            Gtk.drag_finish(context, false, false, timestamp);
            return;
        }
        let parameters;
        try {
            const {id, uri} = JSON.parse(new TextDecoder().decode(data));
            if (!Number.isInteger(id) || id < 0 || id > 0xffffffff || typeof uri !== 'string')
                throw new Error('Invalid D-Frame icon');
            parameters = new GLib.Variant('(us)', [id, uri]);
        } catch {
            Gtk.drag_finish(context, false, false, timestamp);
            return;
        }
        const originalUri = parameters.deep_unpack()[1];
        const pending = this._returns.get(originalUri);
        if (pending && !pending.position) {
            Gtk.drag_finish(context, false, false, timestamp);
            return;
        }
        const drop = {};
        this._trackReturn(originalUri, drop);
        // A physical move can outlast the normal D-Bus deadline. Notify
        // without ending the drag or retrying the move. Wait for its result.
        drop.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 30000, () => {
            drop.timer = 0;
            this._desktop.dbusManager.doNotify('GD Frames', 'Still returning the item. Please wait.');
            return GLib.SOURCE_REMOVE;
        });
        proxy.call('ReturnIcon', parameters,
            Gio.DBusCallFlags.NO_AUTO_START, 0x7fffffff, null, (source, result) => {
                let accepted = false;
                try {
                    const [returnedUri] = source.call_finish(result).deep_unpack();
                    if (returnedUri && this._returns.get(drop.uri) === drop) {
                        this._forgetReturn(drop);
                        // The physical move is confirmed even if another drop
                        // already owns the returned name's grid coordinates.
                        accepted = true;
                        // A stored file can be restored under a different name.
                        if (!this._returns.has(returnedUri)) {
                            this._trackReturn(returnedUri, drop);
                            drop.position = `${x},${y}`;
                            drop.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 8000, () => {
                                drop.timer = 0;
                                this._forgetReturn(drop);
                                return GLib.SOURCE_REMOVE;
                            });
                        }
                        this._redraw();
                    }
                } catch (error) {
                    logError(error, 'Could not confirm a D-Frame return');
                    if (!this._closed && proxy === this._watch.proxy) {
                        this._desktop.dbusManager.doNotify('GD Frames',
                            'Return could not be confirmed. Check the Desktop and D-Frame before retrying.');
                        this._redraw();
                    }
                }
                if (!accepted)
                    this._forgetReturn(drop);
                Gtk.drag_finish(context, accepted, false, timestamp);
            });
    }

    receiveTabDrop(context, selection, x, y, timestamp) {
        const proxy = this._watch.proxy;
        const data = selection.get_data();
        if (!proxy?.get_name_owner() || !data?.length) {
            Gtk.drag_finish(context, false, false, timestamp);
            return;
        }
        let parameters;
        try {
            const {kind, hostId, id, reorder} = JSON.parse(new TextDecoder().decode(data));
            if (kind !== 'tab' || typeof reorder !== 'boolean' ||
                !Number.isInteger(hostId) || hostId < 0 || hostId > 0xffffffff ||
                !Number.isInteger(id) || id < 0 || id > 0xffffffff ||
                !Number.isInteger(x) || x < -0x80000000 || x > 0x7fffffff ||
                !Number.isInteger(y) || y < -0x80000000 || y > 0x7fffffff)
                throw new Error('Invalid D-Frame tab');
            parameters = new GLib.Variant('(uuii)', [hostId, id, x, y]);
        } catch {
            Gtk.drag_finish(context, false, false, timestamp);
            return;
        }
        proxy.call('DetachTab', parameters,
            Gio.DBusCallFlags.NO_AUTO_START, 8000, null, (source, result) => {
                let accepted = false;
                try {
                    source.call_finish(result);
                    accepted = true;
                    if (proxy === this._watch.proxy)
                        this._redraw();
                } catch (error) {
                    logError(error, 'Could not create a D-Frame from a tab');
                }
                Gtk.drag_finish(context, accepted, false, timestamp);
            });
    }

};
