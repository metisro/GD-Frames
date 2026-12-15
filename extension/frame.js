#!@GJS@ -m
// SPDX-License-Identifier: MIT
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import {FrameThumbnails} from './frame-thumbnails.js';
import {IconLoader} from './icon-loader.js';
import GLib from 'gi://GLib';
import GLibUnix from 'gi://GLibUnix';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';
import {
    MIN_HEIGHT, MIN_WIDTH, frameWindowTitle, isGeometry, localFile, stageFrameDrop,
} from './state.js';
import {clampFrameHeight, frameMinimumHeights} from './tab-model.js';
import {
    DesktopIconGroups, FRAME_ICON_MIME, FRAME_TAB_MIME, activateDesktopMenuItem, clearDesktopSelection, desktopFileMenu,
    bindRenderer, desktopFolder, desktopItemUris,
} from './desktop-icons.js';
import {Frames, tabDropIndex} from './frames.js';
import {iconDropPosition, moveIcon, orderIcons} from './icon-order.js';
import {listStoredItems, moveOutOfFrame, openFrameStorage} from './storage.js';
import {
    appearanceCssVariables, getEffectiveAppearance as resolveEffectiveAppearance,
} from './appearance-model.js';
import {desktopIconSettings} from './settings-organize.js';
import {GroupCustomizationWindow, SettingsWindow} from './settings-window.js';

const DESKTOP_ICON_SIZES = {tiny: 36, small: 48, standard: 64, large: 96};
const GROUP_HINT = 'Release to group in this D-Frame';
const STATUS_TIMEOUT_MS = 5000;
const HOVER_LEAVE_MS = 120;
const HOVER_REARM_MS = 150;
const ROLLUP_DURATION_MS = 150;
const RESIZE_EDGE_SIZE = 5;
const RESIZE_CORNER_SIZE = 10;
const FOOTER_HEIGHT = 30;

function defaultFrameTitle(id) {
    return id === 0 ? 'GD Frames' : `D-Frame ${id}`;
}

function tabTitle(data) {
    return data.tabTitle || defaultFrameTitle(data.id);
}

function headerTitle(data) {
    return data.headerTitle || defaultFrameTitle(data.id);
}

// Use DING's trust conditions before replacing the visible filename.
// Symlinks and missing metadata always keep their filesystem identity.
function trustedLauncher(info) {
    if (!info.gdLauncher || info.get_is_symlink() || !info.gdSafeLocation ||
        info.get_content_type() !== 'application/x-desktop' ||
        info.get_attribute_as_string('metadata::trusted') !== 'true' ||
        !info.has_attribute('unix::mode') || (info.get_attribute_uint32('unix::mode') & 0o022) ||
        !info.get_attribute_boolean('access::can-execute'))
        return null;
    try {
        // GLib can construct an app for an incomplete key file.
        const entry = info.gdLauncher;
        if (entry.get_string('Desktop Entry', 'Type') !== 'Application' ||
            !entry.get_string('Desktop Entry', 'Name')?.trim() ||
            !entry.get_string('Desktop Entry', 'Exec')?.trim())
            return null;
        return GioUnix.DesktopAppInfo.new_from_keyfile(entry);
    } catch {
        return null;
    }
}

class ShortcutFrame {
    constructor(application, owner, data) {
        this._owner = owner;
        this._windowId = data.id;
        this._displayId = data.id;
        this._displayedData = data;
        this._uris = data.uris;
        this._grouped = data.grouped;
        this._tileWatches = [];
        this._tileSlots = [];
        this._storedFiles = [];
        this._titleEdit = null;
        this._collapsed = false;
        this._hoverExpanded = false;
        this._hoverLeaveId = 0;
        this._hoverRearmId = 0;
        this._expandedHeight = 0;
        this._rollupTickId = 0;
        this._resizeHandles = [];
        this._activeDrag = null;
        this._iconDropTile = null;
        this._iconPositions = new Map();
        this._measuredHeaderHeight = 0;
        this._minimumHeight = MIN_HEIGHT;
        this._busy = false;
        this._contextRequest = 0;
        this._statusTimeoutId = 0;
        this._desktopSettings = desktopIconSettings();
        this._window = new Gtk.ApplicationWindow({
            application,
            title: frameWindowTitle(this._windowId),
            decorated: false,
            deletable: false,
            gravity: Gtk.WindowGravity.TOP_LEFT,
            default_width: 340,
            default_height: 260,
            width_request: MIN_WIDTH,
            height_request: MIN_HEIGHT,
        });
        this._window.connect('close-request', () => true);
        this._window.add_css_class('gdf-frame');
        this._appearanceClass = `gdf-frame-appearance-${this._windowId}`;
        this._window.add_css_class(this._appearanceClass);
        this._appearanceDisplay = Gdk.Display.get_default();
        this._appearanceProvider = new Gtk.CssProvider();
        this._appearanceCss = null;
        Gtk.StyleContext.add_provider_for_display(
            this._appearanceDisplay,
            this._appearanceProvider,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION + 1);
        this.applyAppearance(this._owner.getEffectiveAppearance(this._displayId));
        this._mapHandlerId = this._window.connect('map', () => {
            this._updateMinimumHeight();
            this._owner.refreshFrameAppearance(this._windowId);
        });
        this._scaleFactorHandlerId = this._window.connect('notify::scale-factor', () =>
            this._updateMinimumHeight());

        const frameSurface = new Gtk.Overlay();
        const layout = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        const content = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        this._content = content;
        frameSurface.set_child(layout);
        this._window.set_child(frameSurface);
        this._addResizeEdges(frameSurface);
        const header = new Gtk.CenterBox({css_classes: ['gdf-header']});
        this._header = header;
        layout.append(header);
        const title = new Gtk.Label({
            label: headerTitle(data),
            hexpand: true, xalign: 0.5,
            ellipsize: Pango.EllipsizeMode.END,
        });
        this._titleLabel = title;
        title.set_tooltip_text('Double-click to rename. Drag to move the D-Frame.');
        const titleOverlay = new Gtk.Overlay({child: title, hexpand: true});
        header.set_center_widget(titleOverlay);
        this._addTitleDrag(title);
        this._addTitleDoubleClick(title, () =>
            this._beginTitleEdit(titleOverlay, title, 'headerTitle', this._displayId));

        const clickOutsideEditor = new Gtk.GestureClick({button: 0, propagation_phase: Gtk.PropagationPhase.CAPTURE});
        clickOutsideEditor.connect('pressed', (_gesture, _count, x, y) => {
            const entry = this._titleEdit?.entry;
            if (!entry)
                return;
            const picked = this._window.pick(x, y, Gtk.PickFlags.DEFAULT);
            if (picked !== entry && !picked?.is_ancestor(entry))
                this._finishTitleEdit(true);
        });
        this._window.add_controller(clickOutsideEditor);
        this._window.connect('notify::is-active', () => {
            if (!this._window.is_active)
                this._finishTitleEdit(true);
        });

        const headerControls = new Gtk.Box({spacing: 8, margin_start: 8});
        header.set_end_widget(headerControls);
        headerControls.append(this._makeMoveHandle('gdf-drag-handle'));
        const dragHandle = new Gtk.Label({
            label: '⣿',
            tooltip_text: 'Drag this D-Frame onto another D-Frame to add a tab',
            css_classes: ['gdf-drag-handle'],
        });
        dragHandle.set_cursor(Gdk.Cursor.new_from_name('grab', null));
        dragHandle.update_property([Gtk.AccessibleProperty.LABEL],
            ['Drag this D-Frame onto another D-Frame to add a tab']);
        const frameDrag = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
        this._trackDrag(frameDrag, () => ({kind: 'frame', id: this._windowId}),
            payload => this._frameProvider(payload));
        frameDrag.connect('drag-end', () => this._showStatus(''));
        dragHandle.add_controller(frameDrag);
        headerControls.append(dragHandle);

        this._optionsButton = new Gtk.MenuButton({
            icon_name: 'preferences-system-symbolic',
            tooltip_text: 'Settings and Customize',
            css_classes: ['flat', 'gdf-header-menu'],
        });
        this._optionsButton.update_property([Gtk.AccessibleProperty.LABEL], ['Settings and Customize']);
        headerControls.append(this._optionsButton);

        this._collapseButton = new Gtk.Button({css_classes: ['flat']});
        this._collapseButton.connect('clicked', () => this._setCollapsed(!this._collapsed));
        headerControls.append(this._collapseButton);
        this._updateCollapseButton();
        this._attachHoverExpansion();

        this._body = new Gtk.Revealer({
            reveal_child: true, vexpand: true,
            transition_type: Gtk.RevealerTransitionType.SLIDE_UP, transition_duration: ROLLUP_DURATION_MS,
        });
        this._body.set_child(content);
        layout.append(this._body);
        this._body.connect('notify::child-revealed', () => this._finishCollapse());

        this._dropHint = new Gtk.Label({
            label: 'Drop to add tab', visible: false, css_classes: ['gdf-drop-indicator'],
        });
        content.append(this._dropHint);
        this._tabBar = new Gtk.Box({
            spacing: 4,
            homogeneous: true,
            hexpand: true,
            halign: Gtk.Align.FILL,
            visible: false,
            css_classes: ['gdf-tab-bar'],
        });
        content.append(this._tabBar);

        this._status = new Gtk.Label({
            visible: false,
            xalign: 0,
            wrap: true,
            css_classes: ['gdf-status'],
        });
        content.append(this._status);

        const scroll = new Gtk.ScrolledWindow({
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            vexpand: true,
            css_classes: ['gdf-item-scroll'],
        });
        this._items = new Gtk.FlowBox({
            selection_mode: Gtk.SelectionMode.SINGLE,
            activate_on_single_click: false,
            homogeneous: true,
            min_children_per_line: 1,
            max_children_per_line: 100,
            column_spacing: 8,
            row_spacing: 8,
            halign: Gtk.Align.START,
            valign: Gtk.Align.START,
            css_classes: ['gdf-items'],
        });
        this._items.connect('child-activated', (_items, tile) => this._open(tile.itemUri));
        this._itemSelectionHandler = this._items.connect('selected-children-changed', () => {
            if (this._renderedFrameId !== this._displayId || !this._window.get_visible())
                return;
            const uri = this._items.get_selected_children()[0]?.itemUri ?? null;
            this._owner.frameSelectionChanged(this, this._displayId, uri);
        });
        this._items.set_sort_func((a, b) => this._iconPositions.get(a.itemUri) - this._iconPositions.get(b.itemUri));
        this._itemScroll = scroll;
        scroll.set_child(this._items);
        this._attachIconDropTarget(scroll);
        // Overlay children do not contribute to height trimming or intercept drops.
        const viewport = new Gtk.Overlay({child: scroll, vexpand: true});
        this._emptyHint = new Gtk.Label({
            can_target: false, visible: false, wrap: true, justify: Gtk.Justification.CENTER,
            halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER, max_width_chars: 34,
            css_classes: ['gdf-empty-hint'],
        });
        viewport.add_overlay(this._emptyHint);
        viewport.set_clip_overlay(this._emptyHint, true);
        content.append(viewport);

        const shortcuts = new Gtk.EventControllerKey();
        shortcuts.connect('key-pressed', (_controller, key, _code, modifiers) =>
            this._handleFrameKey(key, modifiers));
        this._window.add_controller(shortcuts);

        this._footer = new Gtk.Box({
            height_request: FOOTER_HEIGHT,
            css_classes: ['gdf-footer-spacer'],
        });
        this._footerTabs = new Gtk.Box({
            hexpand: true,
            css_classes: ['gdf-footer-surface'],
        });
        this._footer.append(this._footerTabs);
        content.append(this._footer);

        const footerControls = new Gtk.Box({
            spacing: 4, valign: Gtk.Align.END, margin_end: 0, margin_bottom: 0,
            css_classes: ['gdf-footer-controls'],
        });
        const hiddenMoveHandle = this._makeMoveHandle('gdf-footer-handle');
        hiddenMoveHandle.set_size_request(26, 22);
        footerControls.append(hiddenMoveHandle);

        const hiddenTabHandle = new Gtk.Label({
            label: '⣿',
            tooltip_text: 'Drag this D-Frame onto another D-Frame to add a tab',
            xalign: 0.5, yalign: 0.5,
            halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER,
            css_classes: ['gdf-drag-handle', 'gdf-footer-handle'],
        });
        hiddenTabHandle.set_size_request(26, 22);
        hiddenTabHandle.set_cursor(Gdk.Cursor.new_from_name('grab', null));
        hiddenTabHandle.update_property([Gtk.AccessibleProperty.LABEL],
            ['Drag this D-Frame onto another D-Frame to add a tab']);
        const hiddenFrameDrag = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
        this._trackDrag(hiddenFrameDrag, () => ({kind: 'frame', id: this._windowId}),
            payload => this._frameProvider(payload));
        hiddenFrameDrag.connect('drag-end', () => this._showStatus(''));
        hiddenTabHandle.add_controller(hiddenFrameDrag);
        footerControls.append(hiddenTabHandle);

        this._footerOptionsButton = new Gtk.MenuButton({
            icon_name: 'preferences-system-symbolic',
            tooltip_text: 'Settings and Customize',
            halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER,
            css_classes: ['gdf-footer-handle', 'gdf-footer-settings'],
        });
        this._footerOptionsButton.set_size_request(26, 22);
        this._footerOptionsButton.update_property([Gtk.AccessibleProperty.LABEL], ['Settings and Customize']);
        footerControls.append(this._footerOptionsButton);
        this._footerControlsArea = new Gtk.Box({css_classes: ['gdf-footer-surface']});
        this._footerControlsArea.append(footerControls);
        this._footer.append(this._footerControlsArea);
        this._placeTabBar(data.tabPosition);
        for (const button of [this._optionsButton, this._footerOptionsButton])
            button.set_create_popup_func(() => this._ensureOptionsMenu(button));

        // Keep the original in place, even when the drag started on the desktop.
        const drop = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
        drop.connect('enter', target => {
            if (!this._owner.canSave || this._isOwnIconDrag(target.get_current_drop()))
                return 0;
            this._window.add_css_class('gdf-drop');
            this._showStatus(GROUP_HINT);
            return Gdk.DragAction.COPY;
        });
        drop.connect('leave', () => {
            this._window.remove_css_class('gdf-drop');
            if (this._status?.get_label() === GROUP_HINT)
                this._showStatus('');
        });
        drop.connect('drop', (target, files) => {
            this._window.remove_css_class('gdf-drop');
            if (this._isOwnIconDrag(target.get_current_drop()))
                return false;
            return this._addFiles(files.get_files());
        });
        frameSurface.add_controller(drop);
        this._attachFrameDropTarget(frameSurface);
        const frameMenuGesture = new Gtk.GestureClick({button: Gdk.BUTTON_SECONDARY});
        frameMenuGesture.set_propagation_phase(Gtk.PropagationPhase.BUBBLE);
        frameMenuGesture.connect('pressed', (controller, presses, x, y) => {
            if (presses !== 1)
                return;
            this._showFrameMenu(frameSurface, x, y);
            controller.set_state(Gtk.EventSequenceState.CLAIMED);
        });
        frameSurface.add_controller(frameMenuGesture);
        this._measuredHeaderHeight = this._measureHeaderHeight();
        this._setHeaderControlsVisible(data.headerVisible !== false);

        if (this._windowId === 0) {
            try {
                this._storage = openFrameStorage();
                this._storedFiles = listStoredItems(this._storage);
            } catch (error) {
                this._storage = null;
                this._storageError = error.message;
                console.error('GD Frames could not open D-Frame storage.');
            }
        }

        // The first group sync renders each host once. A failed state load
        // has no group sync, so still render its recovery view here.
        if (!this._owner.canSave)
            this._renderItems();
        this._updateMinimumHeight();
        this._settingsHandlers = this._desktopSettings
            ? ['icon-size', 'show-link-emblem'].map(key =>
                this._desktopSettings.connect(`changed::${key}`, () => this._renderItems()))
            : [];
        this._showStatus(!this._owner.canSave ? this._owner.loadError :
            this._windowId === 0 && !this._storage ? this._storageError : '');
    }

    _handleFrameKey(key, modifiers) {
        if (this._titleEdit || this._activeDrag || this._contextMenu)
            return false;
        const mask = modifiers & Gtk.accelerator_get_default_mod_mask();
        if (key === Gdk.KEY_F1 && !mask)
            return this._openPage('getting-started');
        if (key === Gdk.KEY_comma && mask === Gdk.ModifierType.CONTROL_MASK)
            return this._openPage('appearance');
        return false;
    }

    _openPage(page) {
        if (!this._owner.openSettings(page))
            this._showStatus('Could not open Settings. Try again from the desktop menu.');
        return true;
    }

    _syncEmptyHint(count) {
        this._emptyHint.set_visible(count === 0);
        if (count)
            return;
        const message = !this._owner.canSave ? 'Saved items unavailable. Check your configuration.' :
            this._displayId === 0 && !this._storage ? 'D-Frame storage unavailable. Check folder access.' :
            'Drop files or folders here\nF1 for Getting Started';
        this._emptyHint.set_label(message);
    }

    applyAppearance(appearance) {
        const refresh = this._showThumbnails !== undefined && this._showThumbnails !== appearance.imageThumbnails;
        this._showThumbnails = appearance.imageThumbnails;
        if (refresh)
            this._renderItems();
        const css = `.${this._appearanceClass} {\n${appearanceCssVariables(appearance)}\n}`;
        if (css === this._appearanceCss)
            return false;
        this._appearanceProvider.load_from_data(css, -1);
        this._appearanceCss = css;
        return true;
    }

    show() {
        this._window.set_visible(true);
    }

    hide() {
        this._finishTitleEdit(true);
        this._cancelHoverTimers();
        if (this._collapsed) {
            this._setCollapsed(false, false);
        } else if (this._rollupTickId) {
            this._stopRollupAnimation();
            this._finishExpand(this._window.get_default_size()[0], this._expandedHeight);
        }
        this._window.set_visible(false);
    }

    clearSelection() {
        this._items.unselect_all();
    }

    setTabGroup(group, items, tabAppearance, effectiveAppearance, {reuseTabButtons = false} = {}) {
        this._group = group;
        const displayed = group.hostId === this._windowId
            ? items.get(group.activeId)
            : items.get(this._windowId);
        this._showThumbnails = effectiveAppearance.imageThumbnails;
        this._setFrameData(displayed);
        this.applyAppearance(effectiveAppearance);
        this._placeTabBar(this._displayedData.tabPosition);
        this._renderTabBar(group, items, reuseTabButtons);
        this._window.remove_css_class('gdf-tabs-compact');
        if (group.hostId === this._windowId && group.tabs.length > 1 && tabAppearance === 'compact')
            this._window.add_css_class('gdf-tabs-compact');
        this._updateMinimumHeight();
        if (!this._collapseEnabled()) {
            this._cancelHoverTimers();
            if (this._setCollapsed(false))
                return;
        }
        this._invalidateOptionsMenu();
    }

    _setFrameData(data) {
        if (!data)
            return;
        if (this._titleEdit?.field === 'headerTitle' && this._titleEdit.id !== data.id)
            this._finishTitleEdit(false);
        this._displayId = data.id;
        this._displayedData = data;
        this._uris = data.uris;
        this._grouped = data.grouped;
        this._titleLabel.set_label(headerTitle(data));
        this._setHeaderControlsVisible(data.headerVisible !== false);
        try {
            this._storedFiles = this._displayId === 0
                ? listStoredItems(this._storage ??= openFrameStorage()) : [];
        } catch (error) {
            this._storedFiles = [];
            console.error('GD Frames could not read D-Frame storage.');
        }
        this._renderItems();
    }

    _placeTabBar(position) {
        const parent = this._tabBar.get_parent();
        const atBottom = position === 'bottom';
        if (parent === (atBottom ? this._footerTabs : this._content))
            return;

        parent.remove(this._tabBar);
        if (atBottom)
            this._footerTabs.append(this._tabBar);
        else
            this._content.insert_child_after(this._tabBar, this._dropHint);
    }

    _renderTabBar(group, items, reuseButtons) {
        const showTabs = group.hostId === this._windowId && group.tabs.length > 1;
        this._tabBar.set_visible(showTabs);
        this._syncFooter();
        if (reuseButtons) {
            for (const [id, button] of this._tabButtons)
                button.set_active(id === group.activeId);
            return;
        }

        if (this._titleEdit?.field === 'tabTitle')
            this._finishTitleEdit(false);
        while (this._tabBar.get_first_child())
            this._tabBar.remove(this._tabBar.get_first_child());
        this._tabButtons = new Map();
        if (!showTabs)
            return;

        for (const id of group.tabs) {
            const button = new Gtk.ToggleButton({
                active: id === group.activeId,
                hexpand: true,
                halign: Gtk.Align.FILL,
                valign: Gtk.Align.CENTER,
                css_classes: ['gdf-tab-button'],
            });
            const tabLabel = new Gtk.Label({
                xalign: 0.5,
                hexpand: true,
                halign: Gtk.Align.FILL,
                single_line_mode: true,
                ellipsize: Pango.EllipsizeMode.END,
                css_classes: ['gdf-tab-label'],
            });
            button.set_child(tabLabel);
            this._setTabButtonTitle(button, tabTitle(items.get(id) ?? {id}));
            const tabOverlay = new Gtk.Overlay({child: button, hexpand: true, valign: Gtk.Align.CENTER});
            this._addTitleDoubleClick(tabOverlay, () =>
                this._beginTitleEdit(tabOverlay, tabLabel, 'tabTitle', id, button));
            button.connect('clicked', () => {
                if (this._group.activeId !== id)
                    this._owner.selectTab(group.hostId, id);
                button.set_active(this._group.activeId === id);
            });

            const context = new Gtk.GestureClick({button: Gdk.BUTTON_SECONDARY});
            context.connect('pressed', (controller, presses, x, y) => {
                if (presses !== 1)
                    return;
                this._showTabMenu(button, id, x, y);
                controller.set_state(Gtk.EventSequenceState.CLAIMED);
            });
            button.add_controller(context);
            const keys = new Gtk.EventControllerKey();
            keys.connect('key-pressed', (_controller, key, _code, modifiers) => {
                if (key === Gdk.KEY_F2 && !(modifiers & Gtk.accelerator_get_default_mod_mask()))
                    return this._beginTitleEdit(tabOverlay, tabLabel, 'tabTitle', id, button);
                if (key !== Gdk.KEY_Menu && !(key === Gdk.KEY_F10 && (modifiers & Gdk.ModifierType.SHIFT_MASK)))
                    return false;
                this._showTabMenu(button, id, button.get_width() / 2, button.get_height());
                return true;
            });
            button.add_controller(keys);

            const drag = new Gtk.DragSource({actions: Gdk.DragAction.MOVE});
            this._trackDrag(drag, source => {
                const state = source.get_current_event_state();
                const modifiers = Array.isArray(state) ? state[0] : state;
                return {
                    kind: 'tab', id, hostId: group.hostId,
                    reorder: Boolean(modifiers & Gdk.ModifierType.SHIFT_MASK),
                };
            }, payload => this._tabProvider(payload));
            button.add_controller(drag);
            this._attachFrameDropTarget(button, id);
            this._tabBar.append(tabOverlay);
            this._tabButtons.set(id, button);
        }
    }

    _setTabButtonTitle(button, title) {
        button.get_child().set_label(title);
        button.set_tooltip_text(`${title}. Double-click or press F2 to rename. Right-click for tab options. Hold Shift while dragging to reorder tabs.`);
        button.update_property([Gtk.AccessibleProperty.LABEL], [title]);
    }

    refreshTitles(data) {
        if (this._displayId === data.id) {
            this._displayedData = data;
            this._titleLabel.set_label(headerTitle(data));
        }
        const button = this._tabButtons?.get(data.id);
        if (button)
            this._setTabButtonTitle(button, tabTitle(data));
    }

    _setHeaderControlsVisible(visible) {
        if (this._header.get_visible()) {
            const measured = this._measureHeaderHeight();
            if (measured > 0)
                this._measuredHeaderHeight = measured;
        }
        this._header.set_visible(visible || this._collapsed);
        this._collapseButton.set_visible(this._collapseEnabled());
        this._syncFooter();
    }

    _syncFooter() {
        const controls = !this._header.get_visible();
        const tabs = this._tabBar.get_visible() && this._tabBar.get_parent() === this._footerTabs;
        this._footerControlsArea.set_visible(controls);
        this._footer.set_visible(controls || tabs);
        if (controls || tabs)
            this._items.remove_css_class('gdf-compact-bottom');
        else
            this._items.add_css_class('gdf-compact-bottom');
        // A visible bottom strip paints its own background.
        if (tabs)
            this._footerTabs.remove_css_class('gdf-footer-surface');
        else
            this._footerTabs.add_css_class('gdf-footer-surface');
    }

    _attachHoverExpansion() {
        // Include the frame's native popovers in the pointer region so their grabs
        // don't keep the frame open or close it while navigating its menu.
        this._frameMotion = new Gtk.EventControllerMotion({
            propagation_limit: Gtk.PropagationLimit.NONE,
        });
        this._frameMotion.connect('leave', () => {
            if (this._collapsed && !this._body.get_visible() && !this._hoverRearmId)
                this._hoverArmed = true;
            this._queueHoverLeave();
        });
        const expandOnHover = () => {
            if (this._collapsed && this._hoverArmed && this._collapseExpansion() === 'hover' &&
                this._pointerOverFrame(false))
                this._hoverExpanded = this._setCollapsed(false);
        };
        this._frameMotion.connect('enter', () => {
            this._cancelHoverLeave();
            expandOnHover();
        });
        this._frameMotion.connect('motion', expandOnHover);
        this._window.add_controller(this._frameMotion);
    }

    _pointerOverFrame(includePopups = true) {
        const pointer = this._window.get_display().get_default_seat()?.get_pointer();
        const [surface, x, y] = pointer?.get_surface_at_position() ?? [];
        if (!surface?.get_mapped() || x < 0 || y < 0 ||
            x >= surface.get_width() || y >= surface.get_height())
            return false;
        // A dismissed popup can leave the GTK crossing state set until the mouse moves.
        // Check the live surface and accept any mapped popup belonging to this frame.
        let target = surface;
        while (includePopups && target instanceof Gdk.Popup)
            target = target.get_parent();
        return target === this._window.get_surface();
    }

    _queueHoverLeave() {
        if (!this._hoverExpanded || this._hoverLeaveId || this._titleEdit)
            return;
        const delay = this._rollupTickId ? ROLLUP_DURATION_MS : HOVER_LEAVE_MS;
        this._hoverLeaveId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._hoverLeaveId = 0;
            if (this._collapseExpansion() === 'hover' && !this._pointerOverFrame())
                this._setCollapsed(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelHoverLeave() {
        if (this._hoverLeaveId) {
            GLib.source_remove(this._hoverLeaveId);
            this._hoverLeaveId = 0;
        }
    }

    _cancelHoverTimers() {
        this._cancelHoverLeave();
        if (this._hoverRearmId) {
            GLib.source_remove(this._hoverRearmId);
            this._hoverRearmId = 0;
        }
        this._hoverExpanded = false;
    }

    _collapseEnabled() {
        return this._displayedData.collapseEnabled !== false;
    }

    _collapseExpansion() {
        return this._displayedData.collapseExpansionOverride ?? this._owner.collapseExpansion;
    }

    _updateCollapseButton() {
        const label = this._collapsed ? 'Expand D-Frame' : 'Collapse D-Frame';
        this._collapseButton.set_icon_name(this._collapsed ? 'pan-down-symbolic' : 'pan-up-symbolic');
        this._collapseButton.set_tooltip_text(label);
        this._collapseButton.update_property([Gtk.AccessibleProperty.LABEL], [label]);
    }

    _setCollapsed(collapsed, animate = true) {
        if (this._collapsed === collapsed || (collapsed && (this._activeDrag || !this._collapseEnabled())))
            return false;
        this._finishTitleEdit(true);
        const wasAnimating = this._stopRollupAnimation();
        this._cancelHoverTimers();
        const [width, height] = this._window.get_default_size();
        this._closeContextMenu();
        this._collapsed = collapsed;
        this._hoverArmed = false;
        this._setHeaderControlsVisible(this._displayedData.headerVisible !== false);
        for (const handle of this._resizeHandles)
            handle.set_visible(false);
        this._titleLabel.set_cursor(Gdk.Cursor.new_from_name(collapsed ? 'default' : 'grab', null));
        this._titleLabel.set_tooltip_text(collapsed ? 'Double-click to rename.' :
            'Double-click to rename. Drag to move the D-Frame.');
        this._updateCollapseButton();
        this._invalidateOptionsMenu();
        if (collapsed) {
            this._rolledUpWidth = width;
            if (!wasAnimating)
                this._expandedHeight = Math.max(height, this._minimumHeight);
            this._owner.reportRollup(this._windowId, 'collapse', this._expandedHeight);
            this._collapseButton.grab_focus();
            this._updateMinimumHeight();
            this._body.set_reveal_child(false);
            this._animateRollup(width, this._minimumHeight, animate);
            this._finishCollapse();
        } else {
            this._body.set_visible(true);
            this._body.set_reveal_child(true);
            this._updateMinimumHeight(false, true);
            const targetHeight = Math.max(this._expandedHeight, this._minimumHeight);
            this._owner.reportRollup(this._windowId, 'expand', targetHeight);
            this._animateRollup(width, targetHeight, animate);
        }
        return true;
    }

    _stopRollupAnimation() {
        if (!this._rollupTickId)
            return false;
        this._window.remove_tick_callback(this._rollupTickId);
        this._rollupTickId = 0;
        return true;
    }

    _animateRollup(width, targetHeight, animate) {
        const from = this._window.get_height();
        const finish = () => {
            if (this._collapsed)
                this._window.set_default_size(width, targetHeight);
            else
                this._finishExpand(width, targetHeight);
        };
        if (!animate || !this._window.get_mapped() || !this._window.get_settings().gtk_enable_animations ||
            from === targetHeight) {
            finish();
            return;
        }
        // Resize the Wayland surface over the same interval as the body reveal.
        // Shell uses each allocation to keep the opposite edge anchored.
        let start = null;
        this._rollupTickId = this._window.add_tick_callback((_window, clock) => {
            const time = clock.get_frame_time();
            start ??= time;
            const progress = Math.min(1, (time - start) / (ROLLUP_DURATION_MS * 1000));
            if (progress === 1) {
                this._rollupTickId = 0;
                finish();
                return GLib.SOURCE_REMOVE;
            }
            const eased = 1 - (1 - progress) ** 3;
            this._window.set_default_size(width, Math.round(from + (targetHeight - from) * eased));
            return GLib.SOURCE_CONTINUE;
        });
    }

    _finishExpand(width, height) {
        this._updateMinimumHeight(false);
        this._window.set_default_size(width, Math.max(height, this._minimumHeight));
        for (const handle of this._resizeHandles)
            handle.set_visible(true);
    }

    _finishCollapse() {
        if (!this._collapsed || !this._body.get_visible() || this._body.get_child_revealed())
            return;
        this._body.set_visible(false);
        this._updateMinimumHeight();
        // The returning header can move under a stationary pointer as Wayland applies
        // the compact size. Wait for that crossing before arming another preview.
        this._hoverRearmId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOVER_REARM_MS, () => {
            this._hoverRearmId = 0;
            this._hoverArmed = !this._pointerOverFrame();
            return GLib.SOURCE_REMOVE;
        });
    }

    _measureHeaderHeight() {
        const [, natural] = this._header.measure(Gtk.Orientation.VERTICAL, -1);
        const margins = this._header.get_margin_top() + this._header.get_margin_bottom();
        return Math.ceil(Math.max(this._header.get_height(), natural) + margins);
    }

    _remainingContentMinimumHeight() {
        let height = 0;
        let count = 0;
        for (let child = this._content.get_first_child(); child; child = child.get_next_sibling()) {
            if (!child.get_visible())
                continue;
            const [minimum] = child.measure(Gtk.Orientation.VERTICAL, -1);
            height += minimum + child.get_margin_top() + child.get_margin_bottom();
            count++;
        }
        height += Math.max(0, count - 1) * this._content.get_spacing();
        return Math.ceil(height);
    }

    _updateMinimumHeight(grow = true, keepNativeMinimum = false) {
        if (!this._header || !this._content)
            return;
        const measuredHeaderHeight = this._measureHeaderHeight();
        if (measuredHeaderHeight > 0)
            this._measuredHeaderHeight = measuredHeaderHeight;
        if (this._collapsed) {
            this._minimumHeight = Math.max(1, this._measuredHeaderHeight);
            this._window.set_size_request(MIN_WIDTH, this._minimumHeight);
            if (!this._body.get_visible() && !this._rollupTickId)
                this._window.set_default_size(this._rolledUpWidth, this._minimumHeight);
            return;
        }
        // The original minimum includes the footer even when GTK skips its box.
        const baseHeight = this._footer.get_visible() ? MIN_HEIGHT : MIN_HEIGHT - FOOTER_HEIGHT;
        const heights = frameMinimumHeights(
            baseHeight, this._measuredHeaderHeight, this._remainingContentMinimumHeight());
        const visible = this._header.get_visible();
        const minimumHeight = visible ? heights.visible : heights.hidden;
        const previousHeight = this._window.get_height();
        this._minimumHeight = minimumHeight;
        if (keepNativeMinimum || this._rollupTickId)
            return;
        this._window.set_size_request(MIN_WIDTH, minimumHeight);
        if (grow && visible && previousHeight > 0 && previousHeight < minimumHeight) {
            const width = Math.max(this._window.get_width(), MIN_WIDTH);
            this._window.set_default_size(width, clampFrameHeight(previousHeight, minimumHeight));
        }
    }

    _trimEmptySpace() {
        if (this._collapsed || this._rollupTickId || this._activeDrag)
            return;
        // Measure the whole grid at the viewport width, including wrapped labels
        // and CSS padding. Only remove spare viewport space, never a scrolled row.
        const viewportWidth = Math.floor(this._itemScroll.get_hadjustment().get_page_size());
        const viewportHeight = this._itemScroll.get_vadjustment().get_page_size();
        if (viewportWidth <= 0 || viewportHeight <= 0)
            return;
        const [, gridHeight] = this._items.measure(Gtk.Orientation.VERTICAL, viewportWidth);
        const [width, height] = this._window.get_default_size();
        const target = Math.max(this._minimumHeight, height - Math.floor(viewportHeight - gridHeight));
        if (target < height)
            this._window.set_default_size(width, target);
    }

    _showTabMenu(button, id, x, y) {
        this._closeContextMenu();
        const index = this._group.tabs.indexOf(id);
        const actions = new Gio.SimpleActionGroup();
        const menu = new Gio.Menu();
        for (const [direction, label, nextIndex] of [
            ['left', 'Move tab left', index - 1],
            ['right', 'Move tab right', index + 1],
        ]) {
            const action = new Gio.SimpleAction({name: direction, enabled: nextIndex >= 0 && nextIndex < this._group.tabs.length});
            action.connect('activate', () => {
                this._closeContextMenu();
                this._owner.moveTab(this._group.hostId, id, nextIndex);
            });
            actions.add_action(action);
            menu.append(label, `tab-menu.${direction}`);
        }
        this._window.insert_action_group('tab-menu', actions);
        const popover = Gtk.PopoverMenu.new_from_model(menu);
        popover.set_has_arrow(false);
        popover.set_parent(button);
        popover.set_pointing_to(new Gdk.Rectangle({x: Math.floor(x), y: Math.floor(y), width: 1, height: 1}));
        this._contextMenu = popover;
        popover.connect('closed', () => {
            if (this._contextMenu === popover)
                this._contextMenu = null;
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                if (popover.get_parent())
                    popover.unparent();
                return GLib.SOURCE_REMOVE;
            });
        });
        popover.popup();
    }

    _trackDrag(source, describe, provide) {
        let payload;
        source.connect('prepare', controller => {
            payload = describe(controller);
            return provide(payload);
        });
        source.connect('drag-begin', (_controller, operation) => {
            this._owner.beginDrag(this, operation, payload);
        });
        source.connect('drag-cancel', (_controller, operation) => {
            this._owner.endDrag(this, operation);
            return false;
        });
        source.connect('drag-end', (_controller, operation) => this._owner.endDrag(this, operation));
    }

    _frameProvider(payload) {
        return Gdk.ContentProvider.new_for_value(JSON.stringify(payload));
    }

    _tabProvider(payload) {
        const json = JSON.stringify(payload);
        const bytes = new GLib.Bytes(new TextEncoder().encode(json));
        return Gdk.ContentProvider.new_union([
            Gdk.ContentProvider.new_for_value(json),
            Gdk.ContentProvider.new_for_bytes(FRAME_TAB_MIME, bytes),
        ]);
    }

    _attachFrameDropTarget(widget, tabId = null) {
        const target = Gtk.DropTarget.new(GObject.TYPE_STRING, Gdk.DragAction.MOVE);
        target.connect('accept', (_target, drop) =>
            this._owner.matchesDrag(drop.get_drag()) && drop.get_formats().contain_gtype(GObject.TYPE_STRING));
        target.set_preload(true);
        const update = () => this._updateFrameDropHint(target, tabId);
        target.connect('enter', () => {
            update();
            return this._owner.canSave ? Gdk.DragAction.MOVE : 0;
        });
        target.connect('notify::value', update);
        target.connect('leave', () => this._clearFrameDropHint());
        target.connect('drop', (_target, value, x) => {
            this._clearFrameDropHint();
            return this._handleFrameDrop(value, tabId, x, _target.get_current_drop()?.get_drag());
        });
        widget.add_controller(target);
    }

    _updateFrameDropHint(target, tabId) {
        const payload = this._owner.localDrag(target.get_current_drop()?.get_drag(), target.get_value());
        const targetId = tabId ?? this._displayId;
        let label = '';
        if (payload?.kind === 'frame' && this._owner.canMerge(payload.id, targetId)) {
            label = 'Drop to add tab';
        } else if (payload?.kind === 'tab' && payload.reorder && this._group.tabs.length > 1 &&
            payload.hostId === this._group.hostId && this._group.tabs.includes(payload.id) && payload.id !== tabId) {
            label = 'Drop to move tab';
        }
        if (label) {
            this._dropHint.set_label(label);
            this._dropHint.set_visible(true);
            this._window.add_css_class('gdf-tab-drop');
            this._tabButtons?.get(tabId)?.add_css_class('gdf-tab-drop-target');
        } else {
            this._clearFrameDropHint();
        }
    }

    _clearFrameDropHint() {
        this._dropHint.set_visible(false);
        this._window.remove_css_class('gdf-tab-drop');
        for (const button of this._tabButtons?.values() ?? [])
            button.remove_css_class('gdf-tab-drop-target');
    }

    _handleFrameDrop(value, tabId, x, operation) {
        const payload = this._owner.localDrag(operation, value, true);
        if (!payload) {
            this._showStatus('');
            return false;
        }
        if (payload.kind === 'frame') {
            if (this._owner.mergeFrames(payload.id, tabId ?? this._displayId))
                return true;
            this._showStatus('');
            return false;
        }
        if (!payload.reorder) {
            this._showStatus('Hold Shift while dragging a tab to reorder it');
            return false;
        }
        if (payload.hostId !== this._group.hostId || !this._group.tabs.includes(payload.id)) {
            this._showStatus('Tabs can only be reordered within the same D-Frame');
            return false;
        }
        const targetIndex = tabId === null
            ? this._group.tabs.length - 1
            : tabDropIndex(this._group.tabs, payload.id, tabId,
                x > (this._tabButtons.get(tabId)?.get_width() ?? 0) / 2);
        if (targetIndex === null || !this._owner.moveTab(this._group.hostId, payload.id, targetIndex)) {
            this._showStatus('Choose a different tab position');
            return false;
        }
        return true;
    }

    _invalidateOptionsMenu() {
        if (!this._frameMenuModel)
            return;
        this._frameMenuModel = null;
        this._window.insert_action_group('frame-options', null);
        for (const button of [this._optionsButton, this._footerOptionsButton])
            button.set_popover(null);
    }

    _ensureOptionsMenu(button) {
        // GTK may request a popup repeatedly. Install the model and closed
        // handler once per gear until the frame state invalidates both.
        if (!this._frameMenuModel)
            this._buildOptionsModel();
        if (button && !button.get_popover()) {
            button.set_menu_model(this._frameMenuModel);
            button.get_popover().connect('closed', () => this._queueHoverLeave());
        }
    }

    _buildOptionsModel() {
        if (!this._optionsButton)
            return;
        const actions = new Gio.SimpleActionGroup();
        const openSettings = new Gio.SimpleAction({name: 'open-settings'});
        openSettings.connect('activate', () => this._openPage('appearance'));
        const help = new Gio.SimpleAction({name: 'help'});
        help.connect('activate', () => this._openPage('getting-started'));
        actions.add_action(help);
        actions.add_action(openSettings);

        const groupAppearance = new Gio.SimpleAction({name: 'group-appearance', enabled: this._owner.canSave});
        groupAppearance.connect('activate', () => {
            if (!this._owner.openGroupCustomization(this._displayId, this._window))
                this._showStatus('Could not open Appearance. Reopen this D-Frame menu and try again.');
        });
        actions.add_action(groupAppearance);

        const frameAppearance = new Gio.SimpleAction({
            name: 'frame-appearance', parameter_type: new GLib.VariantType('s'),
            state: new GLib.Variant('s', this._displayedData.tabAppearanceOverride ?? 'inherit'),
        });
        frameAppearance.connect('activate', (action, value) => {
            if (this._owner.setFrameSettings(this._displayId, {tabAppearanceOverride: value.deep_unpack()}))
                action.set_state(value);
        });
        actions.add_action(frameAppearance);

        const tabsAtBottom = this._tabBar.get_parent() === this._footerTabs;
        const moveTabs = new Gio.SimpleAction({name: 'move-tabs'});
        moveTabs.connect('activate', () => {
            this._closeContextMenu();
            this._owner.setFrameSettings(this._displayId, {tabPosition: tabsAtBottom ? 'top' : 'bottom'});
        });
        actions.add_action(moveTabs);

        const toggleHeader = new Gio.SimpleAction({
            name: 'toggle-header', state: new GLib.Variant('b', this._displayedData.headerVisible !== false),
        });
        toggleHeader.connect('activate', action => {
            const visible = !this._displayedData.headerVisible;
            if (this._owner.setFrameSettings(this._displayId, {headerVisible: visible}))
                action.set_state(new GLib.Variant('b', visible));
        });
        actions.add_action(toggleHeader);

        const trim = new Gio.SimpleAction({name: 'trim-empty-space', enabled: !this._collapsed});
        trim.connect('activate', () => {
            this._closeContextMenu();
            this._trimEmptySpace();
        });
        actions.add_action(trim);

        const collapseEnabled = this._collapseEnabled();
        const toggleCollapseEnabled = new Gio.SimpleAction({name: 'toggle-collapse-enabled', enabled: this._owner.canSave});
        toggleCollapseEnabled.connect('activate', () =>
            this._owner.setFrameSettings(this._displayId, {collapseEnabled: !this._collapseEnabled()}));
        actions.add_action(toggleCollapseEnabled);

        const toggleCollapse = new Gio.SimpleAction({name: 'toggle-collapse', enabled: collapseEnabled});
        toggleCollapse.connect('activate', () => this._setCollapsed(!this._collapsed));
        actions.add_action(toggleCollapse);
        const collapseExpansion = new Gio.SimpleAction({
            name: 'collapse-expansion', parameter_type: new GLib.VariantType('s'),
            state: new GLib.Variant('s', this._displayedData.collapseExpansionOverride ?? 'inherit'),
            enabled: this._owner.canSave,
        });
        collapseExpansion.connect('activate', (action, value) => {
            const mode = value.deep_unpack();
            if (this._owner.setFrameSettings(this._displayId, {collapseExpansionOverride: mode === 'inherit' ? null : mode}))
                action.set_state(value);
        });
        actions.add_action(collapseExpansion);

        const merge = new Gio.SimpleAction({name: 'merge', parameter_type: new GLib.VariantType('u')});
        merge.connect('activate', (_action, value) => this._owner.mergeFrames(value.deep_unpack(), this._displayId));
        actions.add_action(merge);
        const removeFrame = new Gio.SimpleAction({name: 'remove-frame', enabled: this._displayId !== 0});
        removeFrame.connect('activate', () => {
            try {
                this._owner.remove(this._displayId);
            } catch (error) {
                this._showStatus(error.message);
            }
        });
        actions.add_action(removeFrame);
        this._window.insert_action_group('frame-options', actions);

        const menu = new Gio.Menu();
        menu.append('Settings', 'frame-options.open-settings');

        const customize = new Gio.Menu();
        const layout = new Gio.Menu();
        layout.append(this._displayedData.headerVisible === false ? 'Show header' : 'Hide header',
            'frame-options.toggle-header');
        layout.append(tabsAtBottom ? 'Move tabs to top' : 'Move tabs to bottom', 'frame-options.move-tabs');
        layout.append('Trim Empty Space', 'frame-options.trim-empty-space');
        customize.append_submenu('Layout', layout);

        const collapse = new Gio.Menu();
        collapse.append(collapseEnabled ? 'Disable' : 'Enable', 'frame-options.toggle-collapse-enabled');
        if (collapseEnabled)
            collapse.append(this._collapsed ? 'Expand D-Frame' : 'Collapse D-Frame', 'frame-options.toggle-collapse');
        const expansion = new Gio.Menu();
        for (const [mode, label] of [
            ['inherit', 'Use global setting'],
            ['click', 'Click the chevron'],
            ['hover', 'Hover over the header'],
        ]) {
            const item = Gio.MenuItem.new(label, null);
            item.set_action_and_target_value('frame-options.collapse-expansion', new GLib.Variant('s', mode));
            expansion.append_item(item);
        }
        collapse.append_section(null, expansion);
        customize.append_submenu('Collapsible D-Frame', collapse);

        customize.append('Appearance…', 'frame-options.group-appearance');
        const appearance = new Gio.Menu();
        for (const [style, label] of [
            ['inherit', 'Use global setting'],
            ['standard', 'Standard'],
            ['compact', 'Compact'],
        ]) {
            const item = Gio.MenuItem.new(label, null);
            item.set_action_and_target_value('frame-options.frame-appearance', new GLib.Variant('s', style));
            appearance.append_item(item);
        }
        customize.append_submenu('Tab Appearance', appearance);
        menu.append_submenu('Customize', customize);

        menu.append('Getting Started', 'frame-options.help');

        const targets = new Gio.Menu();
        for (const id of this._owner.availableTargets(this._displayId)) {
            const label = this._owner.targetLabel(id);
            const item = Gio.MenuItem.new(label, null);
            item.set_action_and_target_value('frame-options.merge', new GLib.Variant('u', id));
            targets.append_item(item);
        }
        if (targets.get_n_items())
            menu.append_submenu('Add tab to D-Frame', targets);

        if (this._displayId !== 0) {
            const label = this._group?.tabs.length > 1 ? 'Remove tab' : 'Remove D-Frame';
            menu.append(label, 'frame-options.remove-frame');
        }
        this._frameMenuModel = menu;
    }

    _showFrameMenu(widget, x, y) {
        this._closeContextMenu();
        this._ensureOptionsMenu(null);
        const popover = Gtk.PopoverMenu.new_from_model(this._frameMenuModel);
        popover.set_has_arrow(false);
        popover.set_parent(widget);
        popover.set_pointing_to(new Gdk.Rectangle({x: Math.floor(x), y: Math.floor(y), width: 1, height: 1}));
        this._contextMenu = popover;
        popover.connect('closed', () => {
            if (this._contextMenu === popover)
                this._contextMenu = null;
            this._queueHoverLeave();
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                if (popover.get_parent())
                    popover.unparent();
                return GLib.SOURCE_REMOVE;
            });
        });
        popover.popup();
    }

    _addTitleDoubleClick(widget, startEditing) {
        const clicks = new Gtk.GestureClick({
            button: Gdk.BUTTON_PRIMARY, propagation_phase: Gtk.PropagationPhase.CAPTURE,
        });
        clicks.connect('released', (gesture, count) => {
            const state = gesture.get_current_event_state();
            const modifiers = Array.isArray(state) ? state[0] : state;
            if (count === 2 && !(modifiers & Gdk.ModifierType.SHIFT_MASK) && startEditing())
                gesture.set_state(Gtk.EventSequenceState.CLAIMED);
        });
        widget.add_controller(clicks);
    }

    _beginTitleEdit(overlay, label, field, id, returnFocus = null) {
        if (!this._owner.canSave || this._titleEdit)
            return false;
        const initialText = label.get_label();
        const isTabTitle = field === 'tabTitle';
        const entry = new Gtk.Entry({
            text: initialText, max_length: 80,
            width_chars: isTabTitle ? 1 : 8, max_width_chars: isTabTitle ? 1 : 8,
            margin_start: isTabTitle ? 4 : 0,
            margin_end: isTabTitle ? 4 : 0,
            valign: Gtk.Align.CENTER, css_classes: ['gdf-title-editor'],
        });
        entry.update_property([Gtk.AccessibleProperty.LABEL],
            [isTabTitle ? 'Tab title' : 'D-Frame header title']);
        entry.connect('activate', () => this._finishTitleEdit(true, true));

        const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        keys.connect('key-pressed', (_controller, key) => {
            if (key !== Gdk.KEY_Escape)
                return false;
            this._finishTitleEdit(false, true);
            return true;
        });
        entry.add_controller(keys);
        const focus = new Gtk.EventControllerFocus();
        focus.connect('leave', () => this._finishTitleEdit(true));
        entry.add_controller(focus);

        this._titleEdit = {overlay, label, entry, field, id, initialText, returnFocus};
        this._cancelHoverLeave();
        label.set_opacity(0);
        overlay.add_overlay(entry);
        overlay.set_measure_overlay(entry, !isTabTitle);
        entry.grab_focus();
        entry.select_region(0, -1);
        return true;
    }

    _finishTitleEdit(save, restoreFocus = false) {
        const edit = this._titleEdit;
        if (!edit)
            return;
        // Removing the entry can emit another focus-leave signal.
        this._titleEdit = null;
        const value = edit.entry.get_text().trim();
        edit.label.set_opacity(1);
        edit.overlay.remove_overlay(edit.entry);
        if (save && value !== edit.initialText)
            this._owner.setFrameSettings(edit.id, {[edit.field]: value || null});
        if (restoreFocus)
            edit.returnFocus?.grab_focus();
        this._queueHoverLeave();
    }

    destroy() {
        this._owner.endDrag(this);
        this._invalidateOptionsMenu();
        this._clearTileWatches();
        this._tileSlots.length = 0;
        for (const button of [this._optionsButton, this._footerOptionsButton])
            button.set_create_popup_func(null);
        this._finishTitleEdit(false);
        this._cancelHoverTimers();
        this._stopRollupAnimation();
        this._showStatus('');
        this._status = null;
        this._closeContextMenu();
        if (this._mapHandlerId)
            this._window.disconnect(this._mapHandlerId);
        if (this._scaleFactorHandlerId)
            this._window.disconnect(this._scaleFactorHandlerId);
        for (const id of this._settingsHandlers)
            this._desktopSettings.disconnect(id);
        Gtk.StyleContext.remove_provider_for_display(this._appearanceDisplay, this._appearanceProvider);
        this._window.destroy();
    }

    _addResizeEdges(overlay) {
        const {START, END, FILL} = Gtk.Align;
        const edge = Gdk.SurfaceEdge;
        for (const [direction, cursor, halign, valign] of [
            [edge.NORTH, 'n-resize', FILL, START],
            [edge.SOUTH, 's-resize', FILL, END],
            [edge.WEST, 'w-resize', START, FILL],
            [edge.EAST, 'e-resize', END, FILL],
            [edge.NORTH_WEST, 'nw-resize', START, START],
            [edge.NORTH_EAST, 'ne-resize', END, START],
            [edge.SOUTH_WEST, 'sw-resize', START, END],
            [edge.SOUTH_EAST, 'se-resize', END, END],
        ]) {
            const horizontal = halign === FILL;
            const vertical = valign === FILL;
            const size = horizontal || vertical ? RESIZE_EDGE_SIZE : RESIZE_CORNER_SIZE;
            const handle = new Gtk.Box({
                halign, valign,
                width_request: horizontal ? -1 : size,
                height_request: vertical ? -1 : size,
                margin_start: horizontal ? RESIZE_CORNER_SIZE : 0,
                margin_end: horizontal ? RESIZE_CORNER_SIZE : 0,
                margin_top: vertical ? RESIZE_CORNER_SIZE : 0,
                margin_bottom: vertical ? RESIZE_CORNER_SIZE : 0,
                accessible_role: Gtk.AccessibleRole.PRESENTATION,
            });
            // GDK's resize edges refer to physical sides even in RTL layouts.
            handle.set_direction(Gtk.TextDirection.LTR);
            this._addGrab(handle, Gdk.Cursor.new_from_name(cursor, null), direction);
            overlay.add_overlay(handle);
            overlay.set_measure_overlay(handle, false);
            this._resizeHandles.push(handle);
        }
    }

    _makeMoveHandle(cssClass) {
        const handle = new Gtk.Label({
            label: '✥', tooltip_text: 'Drag here to move this D-Frame',
            xalign: 0.5, yalign: 0.5,
            halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER,
            css_classes: [cssClass],
        });
        handle.update_property([Gtk.AccessibleProperty.LABEL], ['Move this D-Frame']);
        this._addGrab(handle, Gdk.Cursor.new_from_name('grab', null));
        return handle;
    }

    _addGrab(widget, cursor, edge = null) {
        widget.set_cursor(cursor);
        const gesture = new Gtk.GestureClick({button: Gdk.BUTTON_PRIMARY});
        gesture.connect('pressed', (controller, presses) => {
            if (presses === 1)
                this._beginGrab(controller, edge);
        });
        widget.add_controller(gesture);
    }

    _addTitleDrag(title) {
        title.set_cursor(Gdk.Cursor.new_from_name('grab', null));
        const drag = new Gtk.GestureDrag({button: Gdk.BUTTON_PRIMARY});
        let moving = false;
        drag.connect('drag-begin', () => { moving = false; });
        drag.connect('drag-update', (controller, x, y) => {
            if (!moving && !this._collapsed && title.drag_check_threshold(0, 0, Math.round(x), Math.round(y)))
                moving = this._beginGrab(controller);
        });
        title.add_controller(drag);
    }

    _beginGrab(controller, edge = null) {
        const event = controller.get_current_event();
        const surface = this._window.get_surface();
        if (!event || !surface)
            return false;
        const [hasPosition, x, y] = event.get_position();
        if (!hasPosition)
            return false;

        const device = event.get_device();
        const timestamp = event.get_time();
        if (edge === null)
            surface.begin_move(device, Gdk.BUTTON_PRIMARY, x, y, timestamp);
        else
            surface.begin_resize(edge, device, Gdk.BUTTON_PRIMARY, x, y, timestamp);
        controller.set_state(Gtk.EventSequenceState.CLAIMED);
        return true;
    }

    _chooseMoveOutFolder(file) {
        if (this._busy)
            return;

        const recordId = this._displayId;
        const dialog = new Gtk.FileDialog({title: 'Restore an item moved by an earlier version of GD Frames'});
        const desktop = desktopFolder();
        if (desktop)
            dialog.set_initial_folder(desktop);
        dialog.select_folder(this._window, null, (source, result) => {
            try {
                const directory = source.select_folder_finish(result);
                if (!this._busy)
                    this._moveFileOut(file, directory, true, recordId);
            } catch (error) {
                if (!error.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED) &&
                    !error.matches(Gtk.DialogError, Gtk.DialogError.CANCELLED))
                    this._showStatus('Could not open the folder picker');
            }
        });
    }

    async _moveFileOut(file, directory, regroup, recordId) {
        if (recordId !== 0 || this._busy)
            return null;
        this._busy = true;
        this._showStatus('Restoring item…');
        let restored;
        try {
            restored = await moveOutOfFrame(file, this._storage, directory);
        } catch (error) {
            console.error('GD Frames could not restore the item.');
            this._finishMove(error.message || 'Could not restore the item');
            return null;
        }
        this._busy = false;
        const uri = restored.get_uri();
        const grouped = regroup && desktopItemUris([uri]).length ? uri : null;
        let message = '';
        try {
            this._owner.completeRestore(recordId, file.get_uri(), grouped);
        } catch (error) {
            console.error('GD Frames restored the file but could not save membership.');
            message = 'Item restored. Could not save D-Frame membership or order.';
        }
        this._showStatus(message);
        return restored;
    }

    async _returnDraggedIcon(uri, wasStored) {
        const desktop = desktopFolder();
        if (!desktop)
            return null;

        const stored = this._storedFiles.find(file => file.get_uri() === uri);
        if (Boolean(stored) !== wasStored)
            return null;
        if (stored) {
            if (this._busy)
                return null;
            const restored = await this._moveFileOut(stored, desktop, false, this._displayId);
            return restored?.get_uri();
        }

        if (!this._uris.includes(uri) || !desktopItemUris([uri], desktop).length)
            return null;
        return this._updateShortcuts(this._uris.filter(item => item !== uri)) ? uri : null;
    }

    _finishMove(message, oldUri = null, newUri = null) {
        this._busy = false;
        try {
            this._storedFiles = this._displayId === 0 ? listStoredItems(this._storage) : [];
            const savedOrder = this._displayedData.iconOrder;
            const orderSaved = this._displayId !== 0 || !savedOrder?.includes(oldUri) ||
                this._saveIconOrder(this._iconOrder(savedOrder.map(uri => uri === oldUri ? newUri : uri)));
            this._renderItems();
            if (orderSaved)
                this._showStatus(message);
        } catch (error) {
            console.error('GD Frames could not refresh D-Frame storage.');
            this._showStatus('Could not read the D-Frame storage folder');
        }
    }

    _addFiles(files) {
        const localUris = files.filter(file => file.is_native() && file.get_path() !== null)
            .map(file => file.get_uri());
        if (localUris.length === 0) {
            this._showStatus('Choose local files or folders');
            return false;
        }

        const next = [...new Set([...this._uris, ...localUris])];
        const grouped = [...new Set([...this._grouped, ...desktopItemUris(localUris)])];
        if (next.length === this._uris.length && grouped.length === this._grouped.length) {
            this._showStatus('Already in this D-Frame');
            return true;
        }
        return this._updateShortcuts(next, grouped);
    }

    _updateShortcuts(uris, grouped, iconOrder = this._displayedData.iconOrder) {
        const retained = new Set(uris);
        grouped ??= this._grouped.filter(uri => retained.has(uri));
        const data = {id: this._displayId, uris, grouped};
        if (iconOrder) {
            const removed = new Set(this._uris.filter(uri => !retained.has(uri)));
            data.iconOrder = iconOrder.filter(uri => !removed.has(uri));
        }
        try {
            this._owner.update(data);
        } catch (error) {
            console.error('GD Frames could not save shortcuts.');
            this._showStatus(error.message);
            return false;
        }

        this._uris = uris;
        this._grouped = grouped;
        this._renderItems();
        this._showStatus('');
        return true;
    }

    _iconOrder(savedOrder = this._displayedData.iconOrder) {
        return orderIcons([...this._storedFiles.map(file => file.get_uri()), ...this._uris], savedOrder);
    }

    _sortIcons(uris) {
        this._iconPositions = new Map(uris.map((uri, index) => [uri, index]));
        this._items.invalidate_sort();
    }

    _saveIconOrder(uris) {
        try {
            this._displayedData = this._owner.setIconOrder(this._displayId, uris);
            return true;
        } catch (error) {
            console.error('GD Frames could not save icon order.');
            this._showStatus(error.message);
            return false;
        }
    }

    _isOwnIconDrag(drop) {
        return this._activeDrag !== null && drop?.get_drag() === this._activeDrag.operation;
    }

    _canDropIcon(drop) {
        return Boolean(this._isOwnIconDrag(drop) && this._owner.canSave &&
            this._activeDrag.frameId === this._displayId && this._owner.matchesDrag(drop.get_drag()));
    }

    _attachIconDropTarget(scroll) {
        const target = Gtk.DropTarget.new(Gtk.FlowBoxChild.$gtype, Gdk.DragAction.COPY);
        target.connect('accept', (_target, drop) => this._canDropIcon(drop) &&
            drop.get_formats().contain_gtype(Gtk.FlowBoxChild.$gtype));
        const update = (controller, x, y) => {
            this._clearIconDropHint();
            if (!this._canDropIcon(controller.get_current_drop()))
                return 0;
            const position = this._getIconDropPosition(scroll, x, y);
            if (position && moveIcon(this._iconOrder(), this._activeDrag.tile.itemUri,
                position.uri, position.after)) {
                this._iconDropTile = position.tile;
                position.tile.add_css_class(position.after ? 'gdf-icon-insert-after' : 'gdf-icon-insert-before');
            }
            return position ? Gdk.DragAction.COPY : 0;
        };
        target.connect('enter', update);
        target.connect('motion', update);
        target.connect('leave', () => this._clearIconDropHint());
        target.connect('drop', (controller, tile, x, y) => {
            this._clearIconDropHint();
            if (!this._canDropIcon(controller.get_current_drop()) || tile !== this._activeDrag.tile)
                return false;
            const position = this._getIconDropPosition(scroll, x, y);
            if (!position)
                return false;
            this._owner.endDrag(this, this._activeDrag.operation);
            const next = moveIcon(this._iconOrder(), tile.itemUri, position.uri, position.after);
            if (!next)
                return true;
            if (!this._saveIconOrder(next))
                return false;
            this._sortIcons(next);
            this._showStatus('');
            return true;
        });
        scroll.add_controller(target);
    }

    _getIconDropPosition(scroll, x, y) {
        const [translated, point] = scroll.compute_point(this._items, new Graphene.Point({x, y}));
        if (!translated)
            return null;
        const tiles = [];
        for (let index = 0; index < this._iconPositions.size; index++) {
            const tile = this._items.get_child_at_index(index);
            if (!tile)
                break;
            const bounds = tile.get_allocation();
            tiles.push({tile, uri: tile.itemUri, x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height});
        }
        const position = iconDropPosition(tiles, point.x, point.y, this._items.get_direction() === Gtk.TextDirection.RTL);
        return position && {...position, tile: tiles.find(tile => tile.uri === position.uri).tile};
    }

    _clearIconDropHint() {
        this._iconDropTile?.remove_css_class('gdf-icon-insert-before');
        this._iconDropTile?.remove_css_class('gdf-icon-insert-after');
        this._iconDropTile = null;
    }

    _renderItems() {
        if (this._activeDrag) {
            this._refreshAfterDrag = true;
            return;
        }
        this._refreshAfterDrag = false;
        this._closeContextMenu();
        // A non-host window represents a saved tab. Only its host needs
        // widgets and live metadata subscriptions until it detaches.
        if (this._group && this._group.hostId !== this._windowId) {
            this._renderedFrameId = null;
            this._clearTileWatches();
            this._items.remove_all();
            this._iconPositions.clear();
            if (this._tileSlots)
                this._tileSlots.length = 0;
            return;
        }
        const iconSize = DESKTOP_ICON_SIZES[this._desktopSettings?.get_string('icon-size')] ?? 64;
        const storedFiles = new Map(this._storedFiles.map(file => [file.get_uri(), file]));
        const uris = this._iconOrder();
        this._syncEmptyHint(uris.length);
        const selectedUri = !this._group || this._group.hostId === this._windowId
            ? this._owner.getSelectedIcon(this._displayId) : null;
        if (selectedUri && !uris.includes(selectedUri))
            this._owner.frameSelectionChanged(this, this._displayId, null);

        // Removing and restoring GTK children is a view update, not an icon selection.
        GObject.signal_handler_block(this._items, this._itemSelectionHandler);
        try {
            this._renderedFrameId = this._displayId;
            // A recycled child must never carry selection to another record.
            if (this._items.get_selected_children?.().length)
                this._items.unselect_all();
            this._clearTileWatches();
            this._items.remove_all();
            this._sortIcons(uris);
            uris.forEach((uri, index) =>
                this._addTile(storedFiles.get(uri) ?? localFile(uri), iconSize, storedFiles.has(uri), selectedUri, index));
            this._releaseUnusedTiles(uris.length);
        } finally {
            GObject.signal_handler_unblock(this._items, this._itemSelectionHandler);
        }
    }

    // Detach from the flow box before rebinding. Keep at most 40 blank
    // spare tiles per host so switching to a smaller tab releases artwork.
    _releaseUnusedTiles(count) {
        const slots = this._tileSlots;
        if (!slots)
            return;
        slots.length = Math.min(slots.length, count + 40);
        for (let i = count; i < slots.length; i++) {
            const slot = slots[i];
            if (!slot.file)
                continue;
            slot.file = null;
            slot.stored = false;
            slot.tile.itemUri = null;
            slot.tile.tooltip_text = null;
            slot.tile.reset_property(Gtk.AccessibleProperty.LABEL);
            slot.label.set_label('');
            slot.icon.clear();
        }
    }

    _addTile(file, iconSize, stored, selectedUri, index) {
        const slot = this._tileSlots[index] ??= this._createTile();
        const {tile, icon, label} = slot;
        const uri = file.get_uri();
        const name = file.get_basename() || file.get_path();
        slot.file = file;
        slot.stored = stored;
        tile.itemUri = uri;
        tile.tooltip_text = file.get_path();
        tile.width_request = Math.max(96, iconSize + 24);
        tile.remove_css_class('gdf-icon-insert-before');
        tile.remove_css_class('gdf-icon-insert-after');
        icon.pixel_size = iconSize;
        icon.set_from_icon_name('text-x-generic');
        label.set_label(name);
        this._loadTileIcon(file, name, icon, label, tile);

        tile.update_property([Gtk.AccessibleProperty.LABEL, Gtk.AccessibleProperty.DESCRIPTION],
            [name, 'Press Enter to open or Shift+F10 for item actions.']);
        this._items.append(tile);
        if (uri === selectedUri)
            this._items.select_child(tile);
    }

    _createTile() {
        const tile = new Gtk.FlowBoxChild({
            css_classes: ['gdf-icon-tile'],
        });
        const label = new Gtk.Label({
            justify: Gtk.Justification.CENTER,
            wrap: true,
            wrap_mode: Pango.WrapMode.WORD_CHAR,
            ellipsize: Pango.EllipsizeMode.END,
            lines: 2,
            max_width_chars: 12,
            yalign: 0,
            css_classes: ['gdf-icon-name'],
        });
        const icon = new Gtk.Image({
            icon_name: 'text-x-generic',
            halign: Gtk.Align.CENTER,
            css_classes: ['gdf-item-icon'],
        });
        const details = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 5, valign: Gtk.Align.START,
        });
        details.append(icon);
        details.append(label);
        tile.set_child(details);
        const slot = {tile, icon, label};
        const click = new Gtk.GestureClick({button: Gdk.BUTTON_SECONDARY});
        click.connect('pressed', (controller, presses, x, y) => {
            if (presses !== 1)
                return;
            this._items.select_child(tile);
            tile.grab_focus();
            this._showContextMenu(tile, slot.file, slot.stored, x, y);
            controller.set_state(Gtk.EventSequenceState.CLAIMED);
        });
        tile.add_controller(click);
        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_controller, key, _code, modifiers) => {
            if (key !== Gdk.KEY_Menu && !(key === Gdk.KEY_F10 && (modifiers & Gdk.ModifierType.SHIFT_MASK)))
                return false;
            this._showContextMenu(tile, slot.file, slot.stored, tile.get_width() / 2, tile.get_height());
            return true;
        });
        tile.add_controller(keys);

        const drag = new Gtk.DragSource({actions: Gdk.DragAction.COPY});
        this._trackDrag(drag, () => ({kind: 'icon', id: this._displayId, uri: tile.itemUri, stored: slot.stored}),
            () => Gdk.ContentProvider.new_union([
                Gdk.ContentProvider.new_for_value(tile),
                this._dragContent(tile.itemUri, slot.stored),
            ]));
        drag.connect('drag-begin', (source, operation) => {
            this._activeDrag = {operation, tile, frameId: this._displayId};
            this._items.select_child(tile);
            source.set_icon(new Gtk.WidgetPaintable({widget: icon}), 0, 0);
        });
        drag.connect('drag-end', (_source, operation) => {
            if (this._activeDrag?.operation !== operation)
                return;
            this._clearIconDropHint();
            this._activeDrag = null;
            if (this._refreshAfterDrag)
                this._renderItems();
            this._queueHoverLeave();
        });
        tile.add_controller(drag);
        return slot;
    }

    _dragContent(uri, stored) {
        const encoder = new TextEncoder();
        if (stored || desktopItemUris([uri]).length > 0) {
            // A plain URI list lets an older renderer copy the original.
            return Gdk.ContentProvider.new_for_bytes(FRAME_ICON_MIME,
                new GLib.Bytes(encoder.encode(JSON.stringify({id: this._displayId, uri}))));
        }
        return Gdk.ContentProvider.new_for_bytes('text/uri-list',
            new GLib.Bytes(encoder.encode(`${uri}\r\n`)));
    }

    _closeContextMenu() {
        this._contextRequest++;
        const menu = this._contextMenu;
        this._contextMenu = null;
        if (menu) {
            menu.popdown();
            if (menu.get_parent())
                menu.unparent();
        }
    }

    async _showContextMenu(tile, file, stored, x, y) {
        this._closeContextMenu();
        const request = this._contextRequest;
        const uri = file.get_uri();
        let nativeMenu = null;
        try {
            nativeMenu = await desktopFileMenu(uri);
        } catch (error) {
            console.warn('GD Frames could not load the desktop menu.');
        }
        if (request !== this._contextRequest || !tile.get_root())
            return;

        const actions = new Gio.SimpleActionGroup();
        let nextAction = 0;
        const addAction = (menu, label, callback, enabled = true) => {
            const name = `item${nextAction++}`;
            const action = new Gio.SimpleAction({name, enabled});
            action.connect('activate', callback);
            actions.add_action(action);
            menu.append(label, `frame-menu.${name}`);
        };
        const buildMenu = entries => {
            const result = new Gio.Menu();
            let section = new Gio.Menu();
            for (const entry of entries) {
                if (entry.separator) {
                    if (section.get_n_items())
                        result.append_section(null, section);
                    section = new Gio.Menu();
                } else if (entry.children?.length && entry.enabled) {
                    section.append_submenu(entry.label, buildMenu(entry.children));
                } else if (entry.label) {
                    addAction(section, entry.label, () => {
                        this._closeContextMenu();
                        if (entry.rename)
                            this._renameItem(file);
                        else
                            this._activateDesktopAction(nativeMenu.token, entry.index);
                    }, entry.enabled && !entry.children);
                }
            }
            if (section.get_n_items())
                result.append_section(null, section);
            return result;
        };

        const model = nativeMenu ? buildMenu(nativeMenu.entries) : new Gio.Menu();
        if (!nativeMenu)
            addAction(model, 'Open', () => {
                this._closeContextMenu();
                this._open(uri);
            });
        const frameActions = new Gio.Menu();
        addAction(frameActions, stored ? 'Restore…' : 'Remove from D-Frame', () => {
            this._closeContextMenu();
            if (stored)
                this._chooseMoveOutFolder(file);
            else
                this._updateShortcuts(this._uris.filter(item => item !== uri));
        });
        model.append_section(null, frameActions);

        const popover = Gtk.PopoverMenu.new_from_model(model);
        // GTK can dismiss a popover before dispatching its menu item action.
        // Keep the action group on the window through dismissal.
        this._window.insert_action_group('frame-menu', actions);
        popover.set_has_arrow(false);
        popover.set_parent(tile);
        popover.set_pointing_to(new Gdk.Rectangle({x: Math.floor(x), y: Math.floor(y), width: 1, height: 1}));
        this._contextMenu = popover;
        popover.connect('closed', () => {
            if (this._contextMenu === popover)
                this._contextMenu = null;
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                if (popover.get_parent())
                    popover.unparent();
                return GLib.SOURCE_REMOVE;
            });
        });
        popover.popup();
    }

    async _activateDesktopAction(token, index) {
        try {
            await activateDesktopMenuItem(token, index);
        } catch (error) {
            console.error('GD Frames desktop menu action failed.');
            this._showStatus('Action unavailable. Reopen the item menu and try again.');
        }
    }

    _renameItem(file) {
        const dialog = new Gtk.Dialog({title: 'Rename', transient_for: this._window, modal: true});
        dialog.add_button('Cancel', Gtk.ResponseType.CANCEL);
        dialog.add_button('Rename', Gtk.ResponseType.ACCEPT);
        dialog.set_default_response(Gtk.ResponseType.ACCEPT);
        const name = file.get_basename();
        const entry = new Gtk.Entry({
            text: name, activates_default: true, margin_top: 12, margin_bottom: 12,
            margin_start: 12, margin_end: 12, width_chars: 30,
        });
        const validate = () => {
            const next = entry.get_text();
            dialog.set_response_sensitive(Gtk.ResponseType.ACCEPT,
                next !== name && next !== '.' && next !== '..' && next.trim() !== '' && !next.includes('/'));
        };
        entry.connect('changed', validate);
        dialog.get_content_area().append(entry);
        dialog.connect('response', (_dialog, response) => {
            if (response === Gtk.ResponseType.ACCEPT) {
                file.set_display_name_async(entry.get_text(), GLib.PRIORITY_DEFAULT, null, (source, result) => {
                    try {
                        const destination = source.set_display_name_finish(result);
                        this._owner.itemMoved(file.get_uri(), destination.get_uri());
                        if (this._storedFiles.some(item => item.equal(file)))
                            this._finishMove('', file.get_uri(), destination.get_uri());
                    } catch (error) {
                        console.error('GD Frames could not rename the item.');
                        this._showStatus('Could not rename the item');
                    }
                });
            }
            dialog.destroy();
        });
        validate();
        dialog.present();
        entry.grab_focus();
        const extensionStart = name.lastIndexOf('.');
        entry.select_region(0, extensionStart > 0 ? [...name.slice(0, extensionStart)].length : -1);
    }

    _clearTileWatches() {
        for (const stop of this._tileWatches.splice(0))
            stop();
    }

    _loadTileIcon(file, name, icon, label, tile) {
        const showLink = this._desktopSettings?.get_boolean('show-link-emblem') ?? true;
        let cancelPreview;
        const stop = this._owner.iconLoader.watch(file, (info, followedLink) => {
            cancelPreview?.();
            cancelPreview = null;
            tile.tooltip_text = info ? file.get_path() : name + ' — unavailable, retrying automatically';
            if (!info) {
                label.set_label(name);
                icon.set_from_icon_name('network-offline-symbolic');
                return;
            }
            label.set_label(info.get_display_name() || name);
            const paint = artwork => {
                if (!artwork)
                    return;
                if (showLink && info.get_is_symlink() && !(artwork instanceof Gio.EmblemedIcon)) {
                    const emblem = Gio.Emblem.new(Gio.ThemedIcon.new('emblem-symbolic-link'));
                    artwork = Gio.EmblemedIcon.new(artwork, emblem);
                }
                icon.set_from_gicon(artwork);
            };
            paint(info.get_icon());
            const entry = trustedLauncher(info);
            if (!entry) {
                if (this._showThumbnails && !followedLink && this._group?.hostId === this._windowId) {
                    cancelPreview = this._owner.thumbnails.request(file, info, pixbuf =>
                        icon.set_from_paintable(Gdk.Texture.new_for_pixbuf(pixbuf)));
                }
                return;
            }
            try {
                label.set_label(entry.get_name() || name);
                const artwork = entry.get_string('Icon');
                if (artwork && !artwork.includes('/'))
                    paint(Gio.ThemedIcon.new(artwork));
            } catch {
                // Keep the file icon if this launcher is incomplete.
            }
        });
        this._tileWatches.push(() => {
            cancelPreview?.();
            stop();
        });
    }

    _open(uri) {
        const context = this._window.get_display().get_app_launch_context();
        Gio.AppInfo.launch_default_for_uri_async(uri, context, null, (_source, result) => {
            try {
                Gio.AppInfo.launch_default_for_uri_finish(result);
                this._showStatus('');
            } catch (error) {
                console.error('GD Frames could not open a shortcut.');
                this._showStatus('Could not open this item. Check its location and default app.');
            }
        });
    }

    _showStatus(message) {
        if (!this._status)
            return;
        if (this._statusTimeoutId) {
            GLib.source_remove(this._statusTimeoutId);
            this._statusTimeoutId = 0;
        }

        const status = message || '';
        this._status.set_label(status);
        if (status && status !== GROUP_HINT)
            this._status.announce(status, Gtk.AccessibleAnnouncementPriority.MEDIUM);
        this._status.set_visible(Boolean(status));
        if (status) {
            this._statusTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, STATUS_TIMEOUT_MS, () => {
                this._statusTimeoutId = 0;
                this._showStatus('');
                return GLib.SOURCE_REMOVE;
            });
        }
    }
}

class FrameWindows {
    constructor(application) {
        this._app = application;
        this._multiple = ARGV.includes('--multiple-frames');
        this._windows = new Map();
        this._selectedIcon = null;
        this._appearanceListeners = new Set();
        this._groupAppearanceFlushers = new Set();
        this._groupCustomizationWindows = new Map();
        try {
            this._frames = new Frames();
        } catch (error) {
            this.loadError = error.message;
            console.error('GD Frames could not load saved D-Frames.');
        }
        this.thumbnails = new FrameThumbnails(() => {
            for (const frame of this._windows.values()) {
                if (frame._showThumbnails)
                    frame._renderItems();
            }
        });
        this.iconLoader = new IconLoader('standard::display-name,standard::icon,standard::is-symlink,' +
            'standard::symlink-target,standard::type,standard::size,standard::fast-content-type,time::modified,time::modified-usec', {checkTrust: true});
        this._deletions = new Map();
        this._icons = new DesktopIconGroups(this._frames?.groupedUris(this._multiple) ?? [], {
            multiple: this._multiple,
            openSettings: () => this.openSettings(),
            createFrame: uris => this.create(uris),
            currentDrag: () => this._drag,
            detachTab: (hostId, id, x, y, drag) => this.detachTab(hostId, id, x, y, drag),
            clearFrameSelections: () => this.clearFrameSelections(),
            returnIcon: (id, uri, drag) => this.returnIcon(id, uri, drag),
        });
        application.connect('shutdown', () => {
            this._desktopMonitor?.cancel();
            for (const cancel of this._deletions.values())
                cancel.cancel();
            this._deletions.clear();
            this._icons.close();
            this._settingsWindow?.destroy();
            this._settingsWindow = null;
            for (const window of this._groupCustomizationWindows.values())
                window.destroy();
            this._groupCustomizationWindows.clear();
            for (const frame of this._windows.values())
                frame.destroy();
            this._windows.clear();
            this.thumbnails.close();
            this.iconLoader.close();
        });

        const data = this._frames?.items ?? new Map([[0, {id: 0, uris: [], grouped: []}]]);
        for (const frame of data.values()) {
            if (frame.id === 0 || this._multiple)
                this._showFrame(frame);
        }
        this._syncGroups();
        this._watchDesktopFiles();
    }

    get canSave() {
        return Boolean(this._frames);
    }

    get collapseExpansion() {
        return this._frames?.collapseExpansion ?? 'click';
    }

    setCollapseExpansion(mode) {
        if (!this.canSave)
            return false;
        try {
            this._frames.setCollapseExpansion(mode);
            return true;
        } catch (error) {
            console.error('GD Frames could not save the expansion behavior.');
            return false;
        }
    }

    reportRollup(id, phase, height) {
        if (ARGV.includes('--rollup-layout'))
            print(`gd-frames-rollup ${id} ${phase} ${height}`);
    }

    get tabAppearance() {
        return this._frames?.tabAppearance ?? 'standard';
    }

    getGlobalAppearance() {
        return this._frames?.getGlobalAppearance() ??
            resolveEffectiveAppearance(0, null, null);
    }

    getEffectiveAppearance(frameId) {
        return this._frames?.getEffectiveAppearance(frameId) ??
            resolveEffectiveAppearance(frameId, null, null);
    }

    getGroupAppearanceOverride(frameId) {
        return this._frames?.getGroupAppearanceOverride(frameId) ?? null;
    }

    getGroupHostId(frameId) {
        return this._frames?.getGroupHostId(frameId) ?? null;
    }

    subscribeAppearanceChanges(listener) {
        this._appearanceListeners.add(listener);
        return () => this._appearanceListeners.delete(listener);
    }

    subscribeGroupAppearanceFlush(flusher) {
        this._groupAppearanceFlushers.add(flusher);
        return () => this._groupAppearanceFlushers.delete(flusher);
    }

    _flushGroupAppearanceEditors() {
        for (const flush of [...this._groupAppearanceFlushers]) {
            try {
                if (flush() === false)
                    return false;
            } catch (error) {
                console.error('GD Frames could not commit group appearance.');
                return false;
            }
        }
        return true;
    }

    _emitAppearanceChanged() {
        for (const listener of [...this._appearanceListeners]) {
            try {
                listener();
            } catch (error) {
                console.error('GD Frames could not refresh group customization.');
            }
        }
    }

    _displayedFrameId(windowId) {
        const group = this._frames?.groups.get(windowId);
        return group?.hostId === windowId ? group.activeId : windowId;
    }

    // Re-resolve by each displayed frame record so hidden tabs stay current;
    // no polling or global-setting reads are needed.
    applyAppearances() {
        for (const [windowId, frame] of this._windows)
            frame.applyAppearance(this.getEffectiveAppearance(this._displayedFrameId(windowId)));
        this._emitAppearanceChanged();
    }

    refreshFrameAppearance(windowId) {
        const frame = this._windows.get(windowId);
        if (!frame)
            return false;
        frame.applyAppearance(this.getEffectiveAppearance(this._displayedFrameId(windowId)));
        return true;
    }

    setGlobalAppearance(patch) {
        if (!this.canSave)
            return false;
        try {
            const changed = this._frames.setGlobalAppearance(patch);
            if (changed)
                this.applyAppearances();
            return true;
        } catch (error) {
            console.error('GD Frames could not save appearance settings.');
            return false;
        }
    }

    previewGlobalAppearance(patch) {
        if (!this.canSave)
            return false;
        const changed = this._frames.previewGlobalAppearance(patch);
        if (changed)
            this.applyAppearances();
        return changed;
    }

    previewResetGlobalAppearance() {
        if (!this.canSave)
            return false;
        const changed = this._frames.previewResetGlobalAppearance();
        if (changed)
            this.applyAppearances();
        return changed;
    }

    persistGlobalAppearance() {
        if (!this.canSave)
            return false;
        try {
            this._frames.persistGlobalAppearance();
            return true;
        } catch (error) {
            console.error('GD Frames could not save appearance settings.');
            return false;
        }
    }

    openSettings(page = null) {
        try {
            this._settingsWindow ??= new SettingsWindow(this._app, this);
            this._settingsWindow.present(page);
            return true;
        } catch (error) {
            console.error('GD Frames could not open Settings.');
            return false;
        }
    }

    openGroupCustomization(frameId, parentWindow) {
        if (!this.canSave)
            return false;
        const requestedGroup = this.getGroupHostId(frameId);
        if (requestedGroup === null)
            return false;
        for (const window of this._groupCustomizationWindows.values()) {
            if (this.getGroupHostId(window.frameId) === requestedGroup) {
                window.present();
                return true;
            }
        }
        try {
            const window = new GroupCustomizationWindow(this._app, this, frameId, parentWindow);
            this._groupCustomizationWindows.set(frameId, window);
            window.present();
            return true;
        } catch (error) {
            console.error('GD Frames could not open group customization.');
            return false;
        }
    }

    setGroupAppearanceOverride(frameId, override) {
        if (!this.canSave)
            return false;
        try {
            this._frames.setGroupAppearanceOverride(frameId, override);
            this.applyAppearances();
            return true;
        } catch (error) {
            console.error('GD Frames could not save group appearance.');
            return false;
        }
    }

    create(uris) {
        if (!this._multiple || !this.canSave)
            throw new Error('GD Frames is not ready to create additional D-Frames');
        const data = this._frames.create(uris);
        try {
            this._showFrame(data);
            this._syncGroups();
        } catch (error) {
            this._windows.get(data.id)?.destroy();
            this._windows.delete(data.id);
            this._frames.remove(data.id);
            throw error;
        }
        this._publish();
    }

    update(data) {
        if (!this.canSave)
            throw new Error('Could not load saved D-Frames');
        this._frames.update(data);
        this._syncGroups();
        this._publish();
    }

    completeRestore(id, oldUri, groupedUri) {
        try {
            this._frames.completeRestore(id, oldUri, groupedUri);
            this._publish();
        } finally {
            // The physical move has committed even if the state save fails.
            this._syncGroups();
        }
    }

    setIconOrder(id, iconOrder) {
        if (!this.canSave)
            throw new Error('Could not load saved D-Frames');
        return this._frames.setIconOrder(id, iconOrder);
    }

    remove(id) {
        if (!this._flushGroupAppearanceEditors())
            throw new Error('Save group appearance changes before removing a D-Frame');
        this._frames.remove(id);
        const frame = this._windows.get(id);
        frame?.destroy();
        this._windows.delete(id);
        this._syncGroups();
        this._publish();
    }

    canMerge(sourceId, targetId) {
        return this._multiple && this.canSave && this._frames.canMerge(sourceId, targetId);
    }

    mergeFrames(sourceId, targetId) {
        if (!this.canMerge(sourceId, targetId))
            return false;
        try {
            if (!this._flushGroupAppearanceEditors())
                return false;
            if (!this._frames.merge(sourceId, targetId))
                return false;
            this._syncGroups();
            this._publish();
            return true;
        } catch (error) {
            console.error('GD Frames could not add a tab.');
            const group = [...this._frames.groups.values()].find(candidate => candidate.tabs.includes(targetId));
            this._windows.get(group?.hostId)?._showStatus(error.message);
            return false;
        }
    }

    beginDrag(view, operation, payload) {
        this._drag = {view, operation, payload, group: view._group};
    }

    endDrag(view, operation = null) {
        if (this._drag?.view === view && (!operation || operation === this._drag.operation))
            this._drag = null;
    }

    matchesDrag(operation) {
        const drag = this._drag;
        return Boolean(drag && operation && drag.operation === operation && drag.group &&
            this._frames?.groups.get(drag.view._windowId) === drag.group &&
            this._windows.get(drag.group.hostId) === drag.view && drag.view._window.get_visible() &&
            drag.group.tabs.includes(drag.payload.id));
    }

    localDrag(operation, text, consume = false) {
        if (!this.matchesDrag(operation))
            return null;
        const {payload} = this._drag;
        if (payload.kind === 'icon' || JSON.stringify(payload) !== text)
            return null;
        if (consume)
            this._drag = null;
        return payload;
    }

    // The verified renderer waits for our reply before finishing the drag.
    // Bind to the exact operation observed before its async owner check.
    takeWallpaperDrag(drag, kind, id, hostId, uri) {
        if (!drag || drag !== this._drag || !this.matchesDrag(drag.operation))
            return null;
        const {payload, view} = drag;
        if (payload.kind !== kind || payload.id !== id || payload.hostId !== hostId ||
            payload.uri !== uri || (kind === 'icon' && view._displayId !== id))
            return null;
        this._drag = null;
        return view;
    }

    returnIcon(id, uri, drag) {
        const view = this.takeWallpaperDrag(drag, 'icon', id, undefined, uri);
        return view?._returnDraggedIcon(uri, drag.payload.stored);
    }

    async detachTab(hostId, id, x, y, drag) {
        if (!this.takeWallpaperDrag(drag, 'tab', id, hostId))
            return false;
        if (!this._multiple || !this.canSave || ![x, y].every(value => Number.isSafeInteger(value) &&
            value >= -0x80000000 && value <= 0x7fffffff))
            return false;
        const item = this._frames.items.get(id);
        if (!item || !this._frames.groups.get(hostId)?.tabs.includes(id) ||
            this._frames.groups.get(hostId).tabs.length < 2)
            return false;
        if (!this._flushGroupAppearanceEditors())
            return false;

        let undoDrop;
        try {
            undoDrop = await this._saveDropPosition(id, x, y);
        } catch (error) {
            console.error('GD Frames could not position the new D-Frame.');
            return false;
        }
        try {
            const latest = this._frames.items.get(id);
            if (!latest || this._frames.groups.get(hostId) !== drag.group || !this._flushGroupAppearanceEditors() ||
                !this._frames.detach(hostId, id, tabTitle(latest))) {
                await undoDrop();
                return false;
            }
        } catch (error) {
            try {
                await undoDrop();
            } catch (restoreError) {
                console.error('GD Frames could not restore the saved layout.');
            }
            console.error('GD Frames could not detach the tab.');
            this._windows.get(hostId)?._showStatus(error.message);
            return false;
        }

        // Force a map cycle so the Shell extension applies the wallpaper drop position,
        // including when the dragged tab was already the visible host window.
        try {
            this._windows.get(id)?.hide();
            this._syncGroups();
            this._publish();
        } catch (error) {
            console.error('GD Frames detached a tab but could not refresh its window.');
        }
        return true;
    }

    _saveDropPosition(id, x, y) {
        const minimumHeight = this._windows.get(id)?._minimumHeight ?? MIN_HEIGHT;
        return stageFrameDrop(id, previous => {
            const size = isGeometry(previous, 1)
                ? {...previous, height: clampFrameHeight(previous.height, minimumHeight)}
                : {width: 340, height: clampFrameHeight(260, minimumHeight)};
            return {...size, x, y};
        });
    }

    selectTab(hostId, id) {
        const frame = this._windows.get(hostId);
        if (!frame)
            return false;
        try {
            if (!this._frames.select(hostId, id))
                return false;
        } catch (error) {
            console.error('GD Frames could not switch tabs.');
            frame._showStatus(error.message);
            return false;
        }
        this._syncFrameGroup(hostId, frame, this._frames.groups.get(hostId), {reuseTabButtons: true});
        return true;
    }

    moveTab(hostId, id, index) {
        if (!this._frames.moveTab(hostId, id, index))
            return false;
        this._syncGroups();
        return true;
    }

    getSelectedIcon(frameId) {
        return this._selectedIcon?.frameId === frameId ? this._selectedIcon.uri : null;
    }

    frameSelectionChanged(source, frameId, uri) {
        if (uri === null) {
            if (this._selectedIcon?.frameId === frameId)
                this._selectedIcon = null;
            return;
        }
        this._selectedIcon = {frameId, uri};
        for (const frame of this._windows.values()) {
            if (frame !== source)
                frame.clearSelection();
        }
        clearDesktopSelection().catch(() => {});
    }

    clearFrameSelections() {
        this._selectedIcon = null;
        for (const frame of this._windows.values())
            frame.clearSelection();
    }

    setTabAppearance(appearance) {
        try {
            if (!this._frames.setTabAppearance(appearance))
                return true;
            this._syncGroups();
            return true;
        } catch (error) {
            console.error('GD Frames could not save tab appearance.');
            this._windows.get(0)?._showStatus(error.message);
            return false;
        }
    }

    setFrameSettings(id, settings) {
        if (!this.canSave) {
            this._windows.get(0)?._showStatus('Could not load saved D-Frames');
            return false;
        }
        try {
            this._frames.updateFrameSettings(id, settings);
            const keys = Object.keys(settings);
            if (keys.length === 1 && (keys[0] === 'headerTitle' || keys[0] === 'tabTitle')) {
                const data = this._frames.items.get(id);
                for (const frame of this._windows.values()) {
                    frame.refreshTitles(data);
                    frame._invalidateOptionsMenu();
                }
            } else {
                this._syncGroups();
            }
            return true;
        } catch (error) {
            console.error('GD Frames could not customize a D-Frame.');
            const group = [...this._frames.groups.values()].find(candidate => candidate.tabs.includes(id));
            this._windows.get(group?.hostId)?._showStatus(error.message);
            return false;
        }
    }

    targetLabel(hostId) {
        const activeId = this._frames.groups.get(hostId)?.activeId ?? hostId;
        const record = this._frames.items.get(activeId);
        const title = record?.headerTitle || record?.tabTitle;
        const name = defaultFrameTitle(hostId);
        if (!title || title === name)
            return name;
        const chars = Array.from(title);
        const short = chars.length > 32 ? chars.slice(0, 31).join('') + '…' : title;
        return short.replaceAll('_', '__') + ' (' + name + ')';
    }

    availableTargets(sourceId) {
        if (!this._multiple || !this.canSave)
            return [];
        return [...this._frames.groups.values()]
            .filter(group => this.canMerge(sourceId, group.hostId))
            .map(group => group.hostId);
    }

    itemMoved(oldUri, newUri) {
        try {
            if (!this._frames?.itemMoved(oldUri, newUri))
                return;
            if (this._selectedIcon?.uri === oldUri)
                this._selectedIcon = newUri ? {...this._selectedIcon, uri: newUri} : null;
            this._publish();
            this._syncGroups();
        } catch (error) {
            console.error('GD Frames could not update a moved shortcut.');
            this._windows.get(0)?._showStatus(error.message);
        }
    }

    _showFrame(data) {
        const frame = new ShortcutFrame(this._app, this, data);
        this._windows.set(data.id, frame);
    }

    _syncFrameGroup(id, frame, group, options) {
        const displayedId = group.hostId === id ? group.activeId : id;
        const displayed = this._frames.items.get(displayedId);
        const tabAppearance = displayed?.tabAppearanceOverride ?? this._frames.tabAppearance;
        frame.setTabGroup(group, this._frames.items, tabAppearance, this.getEffectiveAppearance(displayedId), options);
    }

    _syncGroups() {
        if (!this._frames) {
            this._windows.get(0)?.show();
            return;
        }
        const frames = [...this._windows.entries()];
        const byTab = new Map();
        for (const group of this._frames.groups.values()) {
            for (const id of group.tabs)
                byTab.set(id, group);
        }
        for (const [id, frame] of frames) {
            const group = byTab.get(id);
            if (group)
                this._syncFrameGroup(id, frame, group);
        }
        for (const [id, frame] of frames) {
            const group = byTab.get(id);
            if (group?.hostId === id)
                frame.show();
            else
                frame.hide();
        }
        const groupsWithWindows = new Set();
        for (const [frameId, window] of [...this._groupCustomizationWindows]) {
            const hostId = this.getGroupHostId(frameId);
            if (hostId === null || groupsWithWindows.has(hostId)) {
                window.destroy();
                this._groupCustomizationWindows.delete(frameId);
            } else {
                groupsWithWindows.add(hostId);
            }
        }
        this._emitAppearanceChanged();
    }

    _publish() {
        this._icons.update(this._frames.groupedUris(this._multiple));
    }

    async _confirmRemoval(file) {
        const uri = file.get_uri();
        const cancel = new Gio.Cancellable();
        this._deletions.set(uri, cancel);
        const inspect = target => new Promise((resolve, reject) => {
            target.query_info_async('standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
                GLib.PRIORITY_DEFAULT, cancel, (source, result) => {
                    try {
                        resolve(source.query_info_finish(result));
                    } catch (error) {
                        reject(error);
                    }
                });
        });
        try {
            await inspect(file);
        } catch (error) {
            if (!error.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                return;
            const parent = await inspect(file.get_parent()).catch(() => null);
            if (!cancel.is_cancelled() && parent?.get_file_type() === Gio.FileType.DIRECTORY)
                this.itemMoved(uri, null);
        } finally {
            if (this._deletions.get(uri) === cancel)
                this._deletions.delete(uri);
        }
    }

    _watchDesktopFiles() {
        try {
            this._desktopMonitor = desktopFolder()?.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
            this._desktopMonitor?.connect('changed', (_monitor, file, other, event) => {
                for (const target of [file, other]) {
                    if (target)
                        this._deletions.get(target.get_uri())?.cancel();
                }
                if (event === Gio.FileMonitorEvent.CREATED || event === Gio.FileMonitorEvent.MOVED_IN ||
                    ((event === Gio.FileMonitorEvent.CHANGES_DONE_HINT ||
                        event === Gio.FileMonitorEvent.ATTRIBUTE_CHANGED) && file.get_basename()?.endsWith('.desktop')))
                    this.iconLoader.replaced(file);
                if (event === Gio.FileMonitorEvent.RENAMED && other) {
                    this.iconLoader.replaced(other);
                    this.itemMoved(file.get_uri(), other.get_uri());
                }
                if (event === Gio.FileMonitorEvent.DELETED || event === Gio.FileMonitorEvent.MOVED_OUT) {
                    this._confirmRemoval(file).catch(error =>
                        console.warn('GD Frames could not verify removal.'));
                }
            });
        } catch (error) {
            console.warn('GD Frames could not watch the Desktop folder.');
        }
    }
}

bindRenderer();
GLib.set_application_name('GD Frames');
const application = new Gtk.Application({
    application_id: 'io.github.gdframes.Frame',
    flags: Gio.ApplicationFlags.NON_UNIQUE,
});
let frames;
application.connect('activate', () => {
    if (!frames) {
        const css = new Gtk.CssProvider();
        const directory = Gio.File.new_for_uri(import.meta.url).get_parent();
        css.load_from_file(directory.get_child('frame.css'));
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
        application.connect('shutdown', () =>
            Gtk.StyleContext.remove_provider_for_display(Gdk.Display.get_default(), css));
        frames = new FrameWindows(application);
    }
});
// SIGTERM from Shell should reach the shutdown handlers even during a debounced edit.
const shutdownSignal = GLibUnix.signal_add(GLib.PRIORITY_HIGH, 15, () => {
    application.quit();
    return GLib.SOURCE_CONTINUE;
});
try {
    application.run([]);
} finally {
    GLib.source_remove(shutdownSignal);
}
