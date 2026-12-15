// Run the generated GTK 3 grid and bridge together, with no display or live bus.
imports.gi.versions.Gtk = '3.0';
imports.gi.versions.Gdk = '3.0';
const {Gtk, Gdk, GLib} = imports.gi;
const {DesktopGrid} = imports.desktopGrid;
const {GDFramesBridge, FRAME_ICON_MIME, FRAME_TAB_MIME} = imports.frameBridge;
const {DndTargetInfo} = imports.enums;

function check(ok, message) {
    if (!ok)
        throw new Error(message);
}

let reply, flags, targets, native, requested;
const finished = [];
const signals = new Map();
const context = {get_selected_action: () => Gdk.DragAction.COPY};
Gtk.drag_finish = (ctx, success, remove, time) => {
    check(ctx === context && !remove && time === 42, 'incorrect finish arguments');
    finished.push(success);
};
const bridge = Object.assign(Object.create(GDFramesBridge.prototype), {
    _returns: new Map(), _redraw() {},
    _watch: {proxy: {
        get_name_owner: () => ':1.2',
        call(method, params, _flags, _timeout, _cancel, done) {
            check(!reply, 'duplicate request');
            reply = {method, params: params.deep_unpack(), done};
        },
    }},
});
const grid = Object.assign(Object.create(DesktopGrid.prototype), {
    _desktopManager: {_gdFramesBridge: bridge, onDragLeave() {}},
    _elementWidth: 80, _elementHeight: 90,
    coordinatesLocalToGlobal: (x, y) => [x + 10, y + 20],
    connectSignal(_widget, name, handler) { signals.set(name, handler); },
    receiveDrop(...args) { native = args; },
});
const widget = {
    drag_dest_set(value) { flags = value; },
    drag_dest_set_target_list(list) { targets = list; },
    drag_dest_find_target() { return this.target; },
    drag_get_data(ctx, target, time) {
        check(ctx === context && time === 42 && !requested, 'unexpected data request');
        requested = target;
    },
};
grid.setDropDestination(widget);

function drop(target, payload) {
    widget.target = target;
    reply = native = requested = null;
    finished.length = 0;
    const auto = flags & Gtk.DestDefaults.DROP;
    if (auto)
        widget.drag_get_data(context, target, 42);
    else if (!signals.get('drag-drop')(widget, context, 105, 196, 42))
        return false;
    check(requested === target, 'wrong target');
    const [found, info] = targets.find(target);
    check(found, 'not a registered grid target');
    const data = payload ? new TextEncoder().encode(JSON.stringify(payload)) : new Uint8Array();
    const selection = {get_length: () => data.length, get_data: () => data};
    signals.get('drag-data-received')(widget, context, 105, 196, selection, info, 42);
    // GTK 3 finishes DEFAULT_DROP immediately after the data handler returns.
    if (auto)
        Gtk.drag_finish(context, true, false, 42);
    return true;
}

const uri = 'file:///home/test/Desktop/report%20one';
for (const success of [true, false]) {
    check(drop(FRAME_ICON_MIME, {id: 5, uri}), 'icon rejected');
    check(reply?.method === 'ReturnIcon' && reply.params[0] === 5 && reply.params[1] === uri,
        'incorrect return request');
    check(!finished.length, 'GTK ended the icon drag before renderer verification');
    reply.done({call_finish: () => new GLib.Variant('(s)', [success ? uri : ''])});
    check(finished.length === 1 && finished[0] === success, 'incorrect icon completion');
    const pending = bridge._returns.get(uri);
    if (success) {
        check(pending?.position === '90,200', 'lost grid position');
        bridge._forgetReturn(pending);
    } else {
        check(!pending, 'refusal left a pending return');
    }
}
check(drop(FRAME_TAB_MIME, {kind: 'tab', hostId: 0, id: 5, reorder: false}), 'tab rejected');
check(reply?.method === 'DetachTab' && reply.params.join() === '0,5,90,200' &&
    !finished.length, 'early tab completion');
reply.done({call_finish() {}});
check(finished.length === 1 && finished[0], 'incorrect tab completion');
check(drop(FRAME_ICON_MIME, {}) && !reply && finished.length === 1 && !finished[0], 'invalid icon accepted');
check(drop(FRAME_ICON_MIME, null) && !reply && finished.length === 1 && !finished[0], 'empty data accepted');
check(drop('text/uri-list', {}) && !reply && !finished.length &&
    native[4] === DndTargetInfo.URI_LIST && native[6], 'ordinary drop bypassed DING');
check(!drop(null, {}) && !requested && !reply, 'unsupported target accepted');
