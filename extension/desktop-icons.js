// SPDX-License-Identifier: MIT
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {localFile} from './state.js';

const BUS_NAME = 'io.github.gdframes.DesktopIcons';
const OBJECT_PATH = '/io/github/gdframes/DesktopIcons';
const MENU_PATH = '/io/github/gdframes/DesktopMenu';
const MENU_INTERFACE = 'io.github.gdframes.DesktopMenu';
export const FRAME_ICON_MIME = 'application/x-gdframes-icon';
export const FRAME_TAB_MIME = 'application/x-gdframes-tab';
const INTERFACE = `<node><interface name="${BUS_NAME}">
    <property name="GroupedUris" type="as" access="read"/>
    <property name="SupportsMultipleFrames" type="b" access="read"/>
    <method name="CreateFrame"><arg type="as" direction="in"/></method>
    <method name="DetachTab">
        <arg type="u" direction="in"/><arg type="u" direction="in"/>
        <arg type="i" direction="in"/><arg type="i" direction="in"/>
    </method>
    <method name="ClearFrameSelections"/>
    <method name="ReturnIcon">
        <arg type="u" direction="in"/><arg type="s" direction="in"/><arg type="s" direction="out"/>
    </method>
</interface></node>`;

function call(busName, path, iface, method, parameters, replyType, cancellable = null) {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call(busName, path, iface, method, parameters,
            new GLib.VariantType(replyType), Gio.DBusCallFlags.NO_AUTO_START, 1500, cancellable,
            (connection, result) => {
                try {
                    resolve(connection.call_finish(result).deep_unpack());
                } catch (error) {
                    reject(error);
                }
            });
    });
}

const DBUS = 'org.freedesktop.DBus';

async function busQuery(method, name, type, cancellable) {
    const [value] = await call(DBUS, '/org/freedesktop/DBus', DBUS, method,
        new GLib.Variant('(s)', [name]), type, cancellable);
    return value;
}

let verifiedOwner = null;
let expectedRenderer = null;

// Only the GTK 4 child consumes this value. Shell verifies the PID first.
export function bindRenderer() {
    const owner = GLib.getenv('GDF_RENDERER_OWNER');
    GLib.unsetenv('GDF_RENDERER_OWNER');
    if (expectedRenderer || !owner || !Gio.dbus_is_unique_name(owner))
        throw new Error('Start D-Frames from the integrated GD Frames extension');
    expectedRenderer = owner;
}

async function checkMenu(owner, cancellable) {
    const [xml] = await call(owner, MENU_PATH, 'org.freedesktop.DBus.Introspectable',
        'Introspect', null, '(s)', cancellable);
    const menu = Gio.DBusNodeInfo.new_for_xml(xml).lookup_interface(MENU_INTERFACE);
    const signature = args => args.map(arg => arg.signature).join('');
    for (const [name, input, output] of [
        ['GetVersion', '', 'u'], ['GetMenu', 's', 'ss'], ['Activate', 'su', ''],
        ['ClearDesktopSelection', '', ''],
    ]) {
        const method = menu?.lookup_method(name);
        if (!method || signature(method.in_args) !== input || signature(method.out_args) !== output)
            throw new Error(`Missing or incompatible desktop menu method ${name}`);
    }
}

export async function companionOwner(cancellable = null, rendererPid = null) {
    let owner;
    try {
        owner = await busQuery('GetNameOwner', MENU_INTERFACE, '(s)', cancellable);
    } catch (error) {
        if (error.matches?.(Gio.DBusError, Gio.DBusError.NAME_HAS_NO_OWNER))
            throw new Error('Waiting for the bundled desktop menu.');
        throw error;
    }
    if (rendererPid !== null) {
        const pid = await busQuery('GetConnectionUnixProcessID', owner, '(u)', cancellable);
        if (pid !== Number(rendererPid))
            throw new Error('A different process owns the desktop menu');
        if (await busQuery('NameHasOwner', BUS_NAME, '(b)', cancellable))
            throw new Error('Another D-Frame service is still running');
    } else if (owner !== expectedRenderer) {
        throw new Error('The active desktop renderer changed');
    }
    const [version] = await call(owner, MENU_PATH, MENU_INTERFACE, 'GetVersion', null, '(u)', cancellable);
    if (version !== 8)
        throw new Error(`Desktop menu version ${version} is incompatible. Install version 8.`);
    if (owner !== verifiedOwner)
        await checkMenu(owner, cancellable);
    if (owner !== await busQuery('GetNameOwner', MENU_INTERFACE, '(s)', cancellable))
        throw new Error('Desktop menu changed while checking it');
    verifiedOwner = owner;
    return owner;
}

export async function checkFrameService(pid, cancellable) {
    const owner = await busQuery('GetNameOwner', BUS_NAME, '(s)', cancellable);
    const processId = await busQuery('GetConnectionUnixProcessID', owner, '(u)', cancellable);
    if (processId !== Number(pid))
        throw new Error('Unexpected D-Frame process');
    const [multiple] = await call(owner, OBJECT_PATH, 'org.freedesktop.DBus.Properties', 'Get',
        new GLib.Variant('(ss)', [BUS_NAME, 'SupportsMultipleFrames']), '(v)', cancellable);
    if (!multiple.get_boolean() ||
        owner !== await busQuery('GetNameOwner', BUS_NAME, '(s)', cancellable))
        throw new Error('Unexpected D-Frame process or missing multiple-frame support');
    return owner;
}

export async function desktopFileMenu(uri) {
    const owner = await companionOwner();
    const [token, entries] = await call(owner, MENU_PATH, MENU_INTERFACE,
        'GetMenu', new GLib.Variant('(s)', [uri]), '(ss)');
    return {token: {owner, token}, entries: JSON.parse(entries)};
}

export async function activateDesktopMenuItem({owner, token}, index) {
    if (owner !== await companionOwner())
        throw new Error('Desktop renderer changed. Reopen the menu.');
    return call(owner, MENU_PATH, MENU_INTERFACE,
        'Activate', new GLib.Variant('(su)', [token, index]), '()');
}

export async function clearDesktopSelection() {
    return call(await companionOwner(), MENU_PATH, MENU_INTERFACE,
        'ClearDesktopSelection', new GLib.Variant('()', []), '()');
}

export async function openDesktopIconSettings(cancellable) {
    const owner = await companionOwner(cancellable);
    return call(owner, '/io/github/gdframes/Suite/Desktop', 'org.gtk.Actions', 'Activate',
        new GLib.Variant('(sava{sv})', ['changeDesktopIconSettings', [], {}]), '()', cancellable);
}

export function desktopFolder() {
    const path = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP);
    return path ? Gio.File.new_for_path(path) : null;
}

export function desktopItemUris(uris, desktop = desktopFolder()) {
    return desktop ? uris.filter(uri => localFile(uri)?.get_parent()?.equal(desktop)) : [];
}

export class DesktopIconGroups {
    constructor(uris, {multiple, openSettings, createFrame, currentDrag, detachTab, clearFrameSelections, returnIcon}) {
        this._cancellable = new Gio.Cancellable();
        this._uris = uris;
        const groups = this;
        const checkRenderer = async invocation => {
            const owner = await companionOwner(this._cancellable);
            if (this._cancellable.is_cancelled() || invocation.get_sender() !== owner)
                throw new Error('Only the desktop renderer can manage frame icons');
        };
        this._object = Gio.DBusExportedObject.wrapJSObject(INTERFACE, {
            get GroupedUris() {
                return groups._uris;
            },
            get SupportsMultipleFrames() {
                return multiple;
            },
            async CreateFrameAsync([selected], invocation) {
                try {
                    await checkRenderer(invocation);
                    createFrame(selected);
                    invocation.return_value(new GLib.Variant('()', []));
                } catch (error) {
                    invocation.return_dbus_error(`${BUS_NAME}.CreateFailed`, error.message);
                }
            },
            async DetachTabAsync([hostId, id, x, y], invocation) {
                try {
                    const drag = currentDrag();
                    await checkRenderer(invocation);
                    if (!multiple)
                        throw new Error('D-Frame tabs are not enabled');
                    if (!await detachTab(hostId, id, x, y, drag))
                        throw new Error('This tab can no longer be detached');
                    invocation.return_value(new GLib.Variant('()', []));
                } catch (error) {
                    invocation.return_dbus_error(`${BUS_NAME}.DetachFailed`, error.message);
                }
            },
            async ClearFrameSelectionsAsync(_args, invocation) {
                try {
                    await checkRenderer(invocation);
                    clearFrameSelections();
                    invocation.return_value(new GLib.Variant('()', []));
                } catch (error) {
                    invocation.return_dbus_error(`${BUS_NAME}.SelectionFailed`, error.message);
                }
            },
            async ReturnIconAsync([id, uri], invocation) {
                try {
                    const drag = currentDrag();
                    await checkRenderer(invocation);
                    const returnedUri = await returnIcon(id, uri, drag);
                    invocation.return_value(new GLib.Variant('(s)', [returnedUri ?? '']));
                } catch (error) {
                    invocation.return_dbus_error(`${BUS_NAME}.ReturnFailed`, error.message);
                }
            },
        });
        this._settings = Gio.DBusExportedObject.wrapJSObject(
            '<node><interface name="io.github.gdframes.Settings"><method name="Open"/></interface></node>', {
                Open() {
                    if (!openSettings())
                        throw new Error('Could not present GD Frames Settings');
                },
            });
        this._owner = Gio.bus_own_name(Gio.BusType.SESSION, BUS_NAME, Gio.BusNameOwnerFlags.DO_NOT_QUEUE,
            connection => {
                this._object.export(connection, OBJECT_PATH);
                this._settings.export(connection, '/io/github/gdframes/Settings');
            }, null, null);
    }

    update(uris) {
        this._uris = uris;
        if (this._object.get_connection())
            this._object.emit_property_changed('GroupedUris', new GLib.Variant('as', uris));
    }

    close() {
        this._cancellable.cancel();
        if (this._object.get_connection())
            this._object.unexport();
        if (this._settings.get_connection())
            this._settings.unexport();
        Gio.bus_unown_name(this._owner);
    }
}
