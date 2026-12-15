// SPDX-License-Identifier: MIT
import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';
import {
    appearanceCssVariables, DEFAULT_APPEARANCE, LIGHT_COLORS, updateAppearanceOverrideField,
} from './appearance-model.js';

// Color values are #RRGGBB in the approved schema; all current roles use the
// separate frameOpacity control, so no ColorDialogButton enables alpha.
const COLOR_ALPHA_KEYS = new Set();
let previewNumber = 0;

const COLOR_LABELS = {
    frameBackground: 'D-Frame background',
    frameBorder: 'D-Frame border',
    frameText: 'D-Frame text',
    headerBackground: 'Header background',
    headerText: 'Header text',
    headerDivider: 'Header divider',
    dragHandleText: 'Drag handle',
    dropBackground: 'D-Frame drop background',
    accent: 'D-Frame drop border',
    tabDropBackground: 'Tab drop background',
    tabDropAccent: 'Tab drop border',
    buttonHoverBackground: 'Button hover fill',
    tabBackground: 'Tab strip background',
    tabText: 'Tab text',
    tabSelectedBackground: 'Selected tab fill',
    tabSelectedText: 'Selected tab text',
    dropHintBackground: 'Drop hint fill',
    dropHintText: 'Drop hint text',
    bodyText: 'Body text',
    itemLabelText: 'Item label text',
    itemHoverBackground: 'Item hover fill',
    itemSelectedBackground: 'Selected item fill',
    itemSelectedText: 'Selected item text',
    footerHandleText: 'Footer handle',
    footerHandleHoverBackground: 'Footer handle hover fill',
    statusText: 'Status text',
};

const COLOR_SECTIONS = [
    ['D-Frame & Header', [
        'frameBackground', 'frameBorder', 'frameText', 'headerBackground', 'headerText', 'headerDivider',
        'bodyText', 'dragHandleText', 'buttonHoverBackground', 'footerHandleText', 'footerHandleHoverBackground',
    ]],
    ['Tabs', ['tabBackground', 'tabText', 'tabSelectedBackground', 'tabSelectedText']],
    ['Icons & Selection', ['itemLabelText', 'itemHoverBackground', 'itemSelectedBackground', 'itemSelectedText']],
    ['Drag & Drop Feedback', [
        'dropBackground', 'accent', 'tabDropBackground', 'tabDropAccent',
        'dropHintBackground', 'dropHintText', 'statusText',
    ]],
];

function buildColorSections(addRow, {lazy = false} = {}) {
    const sections = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 10});
    sections.append(new Gtk.Label({label: 'Colors', xalign: 0, css_classes: ['title-3']}));
    for (const [label, keys] of COLOR_SECTIONS) {
        const grid = new Gtk.Grid({column_spacing: 10, row_spacing: 7, margin_top: 8, hexpand: true});
        const expander = new Gtk.Expander({label, child: grid});
        const populate = () => keys.forEach((key, row) => addRow(grid, row, key));
        if (lazy) {
            // Keep edits across collapse/reopen. No row widgets until first use.
            const handler = expander.connect('notify::expanded', () => {
                if (expander.get_expanded()) {
                    expander.disconnect(handler);
                    populate();
                }
            });
        } else {
            populate();
        }
        sections.append(expander);
    }
    return sections;
}

function buildAppearanceLayout(title, description, preview, saveStatus, content) {
    const page = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
    const intro = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL, spacing: 8, vexpand: false,
        margin_top: 20, margin_start: 20, margin_end: 20,
    });
    intro.append(new Gtk.Label({label: title, xalign: 0, css_classes: ['title-1']}));
    intro.append(new Gtk.Label({label: description, xalign: 0, wrap: true}));
    intro.append(preview.root);
    intro.append(saveStatus);
    page.append(intro);
    page.append(content);
    return new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.AUTOMATIC, vexpand: true, child: page});
}

function colorToRgba(value) {
    const rgba = new Gdk.RGBA();
    if (!rgba.parse(value))
        return null;
    return rgba;
}

function rgbaToHex(rgba) {
    const channel = value => Math.max(0, Math.min(255, Math.round(value * 255)))
        .toString(16).padStart(2, '0');
    return `#${channel(rgba.red)}${channel(rgba.green)}${channel(rgba.blue)}`;
}

function parseColorEntry(text) {
    const value = text.trim();
    if (!(value.length === 7 && /^#[\da-f]{6}$/i.test(value)) && !/^rgba?\(/i.test(value))
        return null;
    const rgba = colorToRgba(value);
    if (!rgba || rgba.alpha < 0.99999)
        return null;
    return rgbaToHex(rgba);
}

function buildPreview() {
    const cssClass = `gdf-settings-preview-${++previewNumber}`;
    const root = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        css_classes: ['gdf-frame', cssClass],
    });
    root.set_size_request(286, 172);
    root.set_can_target(false);
    root.update_property([Gtk.AccessibleProperty.LABEL], ['D-Frame appearance preview']);

    const header = new Gtk.CenterBox({css_classes: ['gdf-header']});
    header.set_center_widget(new Gtk.Label({label: 'Sample D-Frame'}));
    header.set_end_widget(new Gtk.Label({label: '⣿', css_classes: ['gdf-drag-handle']}));
    root.append(header);

    const tabs = new Gtk.Box({spacing: 4, css_classes: ['gdf-tab-bar']});
    tabs.append(new Gtk.ToggleButton({focusable: false, label: 'Files', active: true, css_classes: ['gdf-tab-button']}));
    tabs.append(new Gtk.ToggleButton({focusable: false, label: 'Projects', css_classes: ['gdf-tab-button']}));
    root.append(tabs);

    const surface = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        vexpand: true,
        css_classes: ['gdf-item-scroll'],
    });
    const items = new Gtk.FlowBox({
        selection_mode: Gtk.SelectionMode.NONE,
        hexpand: true,
        vexpand: true,
        css_classes: ['gdf-items'],
    });
    const tile = new Gtk.FlowBoxChild({focusable: false, css_classes: ['gdf-icon-tile']});
    const tileContent = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 5});
    tileContent.append(new Gtk.Image({
        icon_name: 'folder-symbolic',
        pixel_size: 42,
        halign: Gtk.Align.CENTER,
        css_classes: ['gdf-item-icon'],
    }));
    tileContent.append(new Gtk.Label({label: 'Project files', css_classes: ['gdf-icon-name']}));
    tile.set_child(tileContent);
    items.append(tile);
    surface.append(items);
    root.append(surface);

    const display = Gdk.Display.get_default();
    const provider = new Gtk.CssProvider();
    Gtk.StyleContext.add_provider_for_display(
        display, provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION + 1);
    let activeCss = null;
    const apply = appearance => {
        const css = `.${cssClass} {\n${appearanceCssVariables(appearance)}\n}`;
        if (css === activeCss)
            return;
        provider.load_from_data(css, -1);
        activeCss = css;
    };

    return {
        root,
        setAppearance: apply,
        cleanup: () => Gtk.StyleContext.remove_provider_for_display(display, provider),
    };
}

function addThumbnailRow(content, widget, title) {
    content.append(new Gtk.Label({label: 'Icons', xalign: 0, css_classes: ['title-3']}));
    const row = new Gtk.Box({spacing: 12});
    row.append(new Gtk.Label({label: title, xalign: 0, wrap: true, hexpand: true}));
    widget.update_property([Gtk.AccessibleProperty.LABEL], [title]);
    row.append(widget);
    content.append(row);
    content.append(new Gtk.Label({
        label: 'Local images only. Files privacy and size limits still apply.',
        xalign: 0, wrap: true, css_classes: ['dim-label'],
    }));
}

function buildGroupAppearancePage({frameId, coordinator, parentWindow}) {
    let syncing = 0;
    let disposed = false;
    let groupCommitSource = 0;
    const colorControls = new Map();
    const opacityControls = new Map();
    const editingKeys = new Set();
    const dirtyColorKeys = new Set();
    const pendingChanges = new Map();
    const preview = buildPreview();

    const getEffective = () => coordinator.getEffectiveAppearance(frameId);
    const getOverride = () => coordinator.getGroupAppearanceOverride(frameId);
    const hasOverride = (key, override = getOverride()) => key in DEFAULT_APPEARANCE.colors
        ? Object.hasOwn(override?.colors ?? {}, key)
        : Object.hasOwn(override ?? {}, key);

    const content = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 16,
        margin_top: 20,
        margin_bottom: 20,
        margin_start: 20,
        margin_end: 20,
    });
    const saveStatus = new Gtk.Label({label: '', xalign: 0, wrap: true, visible: false, css_classes: ['error']});

    const setSaveStatus = saved => {
        saveStatus.set_label(saved ? '' :
            'Could not save this group appearance. Check the GD Frames configuration folder.');
        saveStatus.set_visible(!saved);
    };

    const syncStatus = (key, control, override = getOverride()) => {
        const overridden = hasOverride(key, override) || pendingChanges.has(key);
        control.source.set_label(overridden ? 'Overridden for tab group' : 'Using global');
        control.source.set_tooltip_text(overridden
            ? 'This value applies to every tab in this D-Frame group.'
            : 'This value follows Settings → Appearance.');
        control.reset.set_sensitive(overridden);
    };

    const syncColor = (key, color) => {
        const control = colorControls.get(key);
        if (!control || editingKeys.has(key) || dirtyColorKeys.has(key) || pendingChanges.has(key))
            return;
        syncing++;
        try {
            control.entry.set_text(color);
            const rgba = colorToRgba(color);
            if (rgba)
                control.button.set_rgba(rgba);
            control.entry.remove_css_class('error');
            control.entry.set_tooltip_text('Use #RRGGBB or opaque rgba(R, G, B, 1).');
        } finally {
            syncing--;
        }
    };

    const syncOpacity = (key, value) => {
        const control = opacityControls.get(key);
        if (!control || editingKeys.has(key) || pendingChanges.has(key))
            return;
        syncing++;
        try {
            control.scale.set_value(value);
            control.value.set_label(`${Math.round(value)}%`);
        } finally {
            syncing--;
        }
    };

    const updatePreview = () => {
        const effective = getEffective();
        const current = {...effective, colors: {...effective.colors}};
        for (const [key, value] of pendingChanges) {
            if (key in DEFAULT_APPEARANCE.colors)
                current.colors[key] = value;
            else
                current[key] = value;
        }
        preview.setAppearance(current);
    };

    const choices = [null, true, false];
    const thumbnails = new Gtk.DropDown({
        model: Gtk.StringList.new(['Use global setting', 'Always show', 'Never show']),
        selected: choices.indexOf(getOverride()?.imageThumbnails ?? null),
    });
    addThumbnailRow(content, thumbnails, 'Image thumbnails');
    const refreshFromModel = () => {
        if (disposed)
            return;
        const effective = getEffective();
        const override = getOverride();
        syncing++;
        thumbnails.set_selected(choices.indexOf(override?.imageThumbnails ?? null));
        syncing--;
        for (const [key, control] of colorControls) {
            syncStatus(key, control, override);
            syncColor(key, effective.colors[key]);
        }
        for (const [key, control] of opacityControls) {
            syncStatus(key, control, override);
            syncOpacity(key, effective[key]);
        }
        updatePreview();
    };

    const flushPendingChanges = () => {
        if (groupCommitSource) {
            GLib.source_remove(groupCommitSource);
            groupCommitSource = 0;
        }
        if (pendingChanges.size === 0)
            return true;
        const changes = new Map(pendingChanges);
        pendingChanges.clear();
        let nextOverride = getOverride();
        for (const [key, value] of changes)
            nextOverride = updateAppearanceOverrideField(nextOverride, key, value);
        if (JSON.stringify(nextOverride) === JSON.stringify(getOverride())) {
            refreshFromModel();
            return true;
        }
        const saved = coordinator.setGroupAppearanceOverride(frameId, nextOverride);
        if (!saved) {
            for (const [key, value] of changes)
                pendingChanges.set(key, value);
        }
        setSaveStatus(saved);
        refreshFromModel();
        return saved;
    };

    const schedulePendingChanges = () => {
        if (groupCommitSource)
            GLib.source_remove(groupCommitSource);
        groupCommitSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            groupCommitSource = 0;
            flushPendingChanges();
            return GLib.SOURCE_REMOVE;
        });
    };

    const setGroupField = (key, value) => {
        if (!flushPendingChanges())
            return false;
        const override = getOverride();
        const effective = getEffective();
        if (key !== 'imageThumbnails' && !hasOverride(key, override) && Object.is(effective[key] ?? effective.colors?.[key], value)) {
            refreshFromModel();
            return true;
        }
        const nextOverride = updateAppearanceOverrideField(override, key, value);
        if (JSON.stringify(nextOverride) === JSON.stringify(override)) {
            refreshFromModel();
            return true;
        }
        const saved = coordinator.setGroupAppearanceOverride(frameId, nextOverride);
        setSaveStatus(saved);
        refreshFromModel();
        return saved;
    };

    const commitColor = (key, text) => {
        const color = parseColorEntry(text);
        const control = colorControls.get(key);
        if (!color) {
            control.entry.add_css_class('error');
            control.entry.set_tooltip_text(
                'Enter #RRGGBB or opaque rgba(R, G, B, 1). Per-color alpha is controlled with D-Frame transparency.');
            return false;
        }
        const saved = setGroupField(key, color);
        if (saved) {
            dirtyColorKeys.delete(key);
            control.entry.remove_css_class('error');
            control.entry.set_tooltip_text('Use #RRGGBB or opaque rgba(R, G, B, 1).');
        } else {
            syncing++;
            try {
                control.entry.set_text(color);
            } finally {
                syncing--;
            }
            dirtyColorKeys.add(key);
        }
        return saved;
    };

    thumbnails.connect('notify::selected', () => {
        if (!syncing && !disposed && !setGroupField('imageThumbnails', choices[thumbnails.get_selected()]))
            refreshFromModel();
    });

    const resetField = key => setGroupField(key, null);

    const addFocusTracking = (widget, key, onLeave = null) => {
        const focus = new Gtk.EventControllerFocus();
        focus.connect('enter', () => editingKeys.add(key));
        focus.connect('leave', () => {
            editingKeys.delete(key);
            onLeave?.();
            refreshFromModel();
        });
        widget.add_controller(focus);
    };

    const initial = getEffective();
    const colors = buildColorSections((grid, row, key) => {
        // Global colors or group overrides may have changed since page creation.
        const color = getEffective().colors[key];
        const label = COLOR_LABELS[key] ?? key;
        const name = new Gtk.Label({label, xalign: 0, width_chars: 18});
        const button = new Gtk.ColorDialogButton({dialog: new Gtk.ColorDialog({with_alpha: false})});
        button.update_property([Gtk.AccessibleProperty.LABEL], [`Choose ${label} color`]);
        const entry = new Gtk.Entry({text: color, placeholder_text: '#RRGGBB', width_chars: 13, hexpand: true});
        entry.update_property([Gtk.AccessibleProperty.LABEL], [`${label} color value`]);
        const source = new Gtk.Label({label: '', xalign: 0});
        const reset = new Gtk.Button({label: 'Use global', tooltip_text: `Use the global ${label.toLowerCase()} color`});
        reset.update_property([Gtk.AccessibleProperty.LABEL], [`Use global ${label.toLowerCase()} for every tab in this group`]);
        colorControls.set(key, {button, entry, source, reset});
        syncColor(key, color);
        syncStatus(key, colorControls.get(key));
        button.connect('notify::rgba', () => {
            if (syncing)
                return;
            const rgba = button.get_rgba();
            if (rgba.alpha >= 0.99999)
                commitColor(key, rgbaToHex(rgba));
        });
        entry.connect('changed', () => {
            if (!syncing)
                dirtyColorKeys.add(key);
        });
        entry.connect('activate', () => {
            if (dirtyColorKeys.has(key))
                commitColor(key, entry.get_text());
            else
                refreshFromModel();
        });
        addFocusTracking(entry, key, () => {
            if (dirtyColorKeys.has(key))
                commitColor(key, entry.get_text());
            else if (pendingChanges.has(key))
                flushPendingChanges();
        });
        addFocusTracking(button, key, () => {
            if (dirtyColorKeys.has(key))
                commitColor(key, entry.get_text());
        });
        reset.connect('clicked', () => resetField(key));
        grid.attach(name, 0, row, 1, 1);
        grid.attach(button, 1, row, 1, 1);
        grid.attach(entry, 2, row, 1, 1);
        grid.attach(source, 3, row, 1, 1);
        grid.attach(reset, 4, row, 1, 1);
    }, {lazy: true});
    content.append(new Gtk.Label({label: 'Transparency', xalign: 0, css_classes: ['title-3']}));
    content.append(new Gtk.Label({
        label: 'D-Frame and item icon transparency are independent. Text, controls, and borders stay opaque.',
        xalign: 0,
        wrap: true,
    }));

    for (const [key, title] of [
        ['frameOpacity', 'D-Frame transparency'],
        ['iconOpacity', 'Icon transparency'],
    ]) {
        const section = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 4});
        section.append(new Gtk.Label({label: title, xalign: 0}));
        section.append(new Gtk.Label({label: '100% = fully visible', xalign: 0, css_classes: ['dim-label']}));
        const row = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL, spacing: 10});
        const scale = new Gtk.Scale({
            orientation: Gtk.Orientation.HORIZONTAL,
            adjustment: new Gtk.Adjustment({lower: 0, upper: 100, step_increment: 1, page_increment: 10, value: initial[key]}),
            draw_value: false,
            hexpand: true,
        });
        scale.update_property([Gtk.AccessibleProperty.LABEL], [title]);
        const value = new Gtk.Label({label: `${initial[key]}%`, width_chars: 5, xalign: 1});
        const source = new Gtk.Label({label: '', xalign: 0});
        const reset = new Gtk.Button({label: 'Use global', tooltip_text: `Use global ${title.toLowerCase()}`});
        reset.update_property([Gtk.AccessibleProperty.LABEL], [`Use global ${title.toLowerCase()} for every tab in this group`]);
        opacityControls.set(key, {scale, value, source, reset});
        syncStatus(key, opacityControls.get(key));
        scale.connect('value-changed', () => {
            if (syncing)
                return;
            const next = Math.round(scale.get_value());
            value.set_label(`${next}%`);
            if (Object.is(getEffective()[key], next))
                pendingChanges.delete(key);
            else
                pendingChanges.set(key, next);
            syncStatus(key, opacityControls.get(key));
            if (pendingChanges.size)
                schedulePendingChanges();
            else if (groupCommitSource) {
                GLib.source_remove(groupCommitSource);
                groupCommitSource = 0;
            }
            updatePreview();
        });
        addFocusTracking(scale, key, () => {
            if (pendingChanges.has(key))
                flushPendingChanges();
        });
        reset.connect('clicked', () => resetField(key));
        row.append(scale);
        row.append(value);
        row.append(source);
        row.append(reset);
        section.append(row);
        content.append(section);
    }

    content.append(new Gtk.Separator({orientation: Gtk.Orientation.HORIZONTAL}));
    content.append(colors);
    const resetAll = new Gtk.Button({label: 'Reset all to global', halign: Gtk.Align.START});
    resetAll.update_property([Gtk.AccessibleProperty.LABEL], ['Reset all color, transparency and thumbnail overrides for this tab group to global']);
    resetAll.connect('clicked', () => {
        const dialog = new Gtk.AlertDialog({
            message: 'Reset this tab group to global appearance?',
            detail: 'Every color, transparency and thumbnail override in the group will be cleared.',
            buttons: ['Cancel', 'Reset to global'],
            cancel_button: 0,
            default_button: 0,
            modal: true,
        });
        dialog.choose(parentWindow(), null, (source, result) => {
            try {
                if (disposed || source.choose_finish(result) !== 1)
                    return;
                if (groupCommitSource) {
                    GLib.source_remove(groupCommitSource);
                    groupCommitSource = 0;
                }
                pendingChanges.clear();
                editingKeys.clear();
                dirtyColorKeys.clear();
                const saved = coordinator.setGroupAppearanceOverride(frameId, null);
                setSaveStatus(saved);
                refreshFromModel();
            } catch (error) {
                console.error(`GD Frames could not reset group appearance: ${error.message}`);
            }
        });
    });
    content.append(resetAll);

    const page = buildAppearanceLayout('Group Appearance',
        'Changes apply to every tab in this group. Each setting can follow the global value.',
        preview, saveStatus, content);
    updatePreview();
    const unsubscribe = coordinator.subscribeAppearanceChanges(refreshFromModel);
    const unsubscribeFlush = coordinator.subscribeGroupAppearanceFlush(flushPendingChanges);
    return {
        widget: page,
        cleanup: () => {
            unsubscribe();
            unsubscribeFlush();
            if (groupCommitSource) {
                GLib.source_remove(groupCommitSource);
                groupCommitSource = 0;
            }
            if (pendingChanges.size)
                flushPendingChanges();
            disposed = true;
            preview.cleanup();
        },
    };
}

export function buildAppearancePage({scope, coordinator, parentWindow}) {
    const groupMatch = /^group:(0|[1-9]\d*)$/.exec(scope ?? '');
    if (groupMatch) {
        const frameId = Number(groupMatch[1]);
        if (!Number.isSafeInteger(frameId) || coordinator.getGroupHostId(frameId) === null)
            throw new Error(`Unknown D-Frame group: ${scope}`);
        return buildGroupAppearancePage({frameId, coordinator, parentWindow});
    }
    if (scope !== 'global')
        throw new Error(`Unsupported D-Frame appearance scope: ${scope}`);

    let appearance = coordinator.getGlobalAppearance();
    let syncing = 0;
    let disposed = false;
    let persistenceSource = 0;
    const colorControls = new Map();
    const opacityControls = new Map();
    const preview = buildPreview();

    const content = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 16,
        margin_top: 20,
        margin_bottom: 20,
        margin_start: 20,
        margin_end: 20,
    });
    const saveStatus = new Gtk.Label({
        label: '',
        xalign: 0,
        wrap: true,
        visible: false,
        css_classes: ['error'],
    });

    const presets = new Gtk.Box({spacing: 8});
    for (const [name, palette] of [['Light', LIGHT_COLORS], ['Dark', DEFAULT_APPEARANCE.colors]]) {
        const button = new Gtk.Button({label: name, tooltip_text: 'Replace global colors with the ' + name + ' palette'});
        button.connect('clicked', () => {
            const dialog = new Gtk.AlertDialog({
                message: 'Apply the ' + name + ' palette?',
                detail: 'This replaces all global colors. Group overrides, transparency and thumbnail settings stay the same.',
                buttons: ['Cancel', 'Apply colors'], cancel_button: 0, default_button: 0, modal: true,
            });
            dialog.choose(parentWindow(), null, (source, result) => {
                if (disposed || source.choose_finish(result) !== 1)
                    return;
                const changed = coordinator.previewGlobalAppearance({colors: palette});
                for (const [key, color] of Object.entries(palette))
                    syncColorControl(key, color);
                updatePreview();
                if (changed)
                    schedulePersistence();
            });
        });
        presets.append(button);
    }
    content.append(new Gtk.Label({label: 'Color presets', xalign: 0, css_classes: ['title-3']}));
    content.append(presets);
    const tabStyleRow = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL, spacing: 12});
    tabStyleRow.append(new Gtk.Label({label: 'Default tab appearance', xalign: 0, wrap: true, hexpand: true}));
    const tabStyle = new Gtk.DropDown({
        model: Gtk.StringList.new(['Standard', 'Compact']),
        selected: coordinator.tabAppearance === 'compact' ? 1 : 0,
    });
    tabStyle.update_property([Gtk.AccessibleProperty.LABEL], ['Default tab appearance']);
    tabStyle.connect('notify::selected', () => {
        if (syncing)
            return;
        if (!coordinator.setTabAppearance(tabStyle.get_selected() === 1 ? 'compact' : 'standard')) {
            syncing++;
            tabStyle.set_selected(coordinator.tabAppearance === 'compact' ? 1 : 0);
            syncing--;
        }
        updatePreview();
    });
    tabStyleRow.append(tabStyle);
    content.append(tabStyleRow);
    const thumbnails = new Gtk.Switch({active: appearance.imageThumbnails, valign: Gtk.Align.CENTER});
    addThumbnailRow(content, thumbnails, 'Show image thumbnails');
    thumbnails.connect('notify::active', () => {
        if (!syncing && !disposed && coordinator.previewGlobalAppearance({imageThumbnails: thumbnails.active}))
            schedulePersistence();
    });
    content.append(new Gtk.Separator({orientation: Gtk.Orientation.HORIZONTAL}));

    const schedulePersistence = () => {
        if (disposed)
            return;
        if (persistenceSource)
            GLib.source_remove(persistenceSource);
        persistenceSource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            persistenceSource = 0;
            const persisted = coordinator.persistGlobalAppearance();
            saveStatus.set_label(persisted ? '' :
                'Could not save these settings. Check the GD Frames configuration folder.');
            saveStatus.set_visible(!persisted);
            return GLib.SOURCE_REMOVE;
        });
    };

    const syncColorControl = (key, color) => {
        const control = colorControls.get(key);
        if (!control)
            return;
        syncing++;
        control.entry.set_text(color);
        const rgba = colorToRgba(color);
        if (rgba)
            control.button.set_rgba(rgba);
        control.entry.remove_css_class('error');
        control.entry.set_tooltip_text('Use #RRGGBB or opaque rgba(R, G, B, 1).');
        syncing--;
    };

    const updatePreview = () => {
        appearance = coordinator.getGlobalAppearance();
        preview.setAppearance(appearance);
        preview.root.remove_css_class('gdf-tabs-compact');
        if (coordinator.tabAppearance === 'compact')
            preview.root.add_css_class('gdf-tabs-compact');
    };

    const commitColor = (key, input) => {
        const color = parseColorEntry(input);
        const control = colorControls.get(key);
        if (!color) {
            control.entry.add_css_class('error');
            control.entry.set_tooltip_text(
                'Enter #RRGGBB or opaque rgba(R, G, B, 1). Per-color alpha is not stored; use D-Frame transparency.');
            return false;
        }
        control.entry.remove_css_class('error');
        control.entry.set_tooltip_text('Use #RRGGBB or opaque rgba(R, G, B, 1).');
        const changed = coordinator.previewGlobalAppearance({colors: {[key]: color}});
        appearance = coordinator.getGlobalAppearance();
        syncColorControl(key, appearance.colors[key]);
        updatePreview();
        if (changed)
            schedulePersistence();
        return true;
    };

    const colors = buildColorSections((grid, row, key) => {
        const label = COLOR_LABELS[key] ?? key;
        const name = new Gtk.Label({label, xalign: 0, width_chars: 18});
        const dialog = new Gtk.ColorDialog({with_alpha: COLOR_ALPHA_KEYS.has(key)});
        const button = new Gtk.ColorDialogButton({dialog});
        button.update_property([Gtk.AccessibleProperty.LABEL], [`Choose ${label} color`]);
        const entry = new Gtk.Entry({
            text: appearance.colors[key],
            placeholder_text: '#RRGGBB',
            width_chars: 13,
            hexpand: true,
        });
        entry.update_property([Gtk.AccessibleProperty.LABEL], [`${label} color value`]);
        entry.set_tooltip_text('Use #RRGGBB or opaque rgba(R, G, B, 1).');
        const reset = new Gtk.Button({label: 'Reset', tooltip_text: `Reset ${label} to its default color`});
        reset.update_property([Gtk.AccessibleProperty.LABEL], [`Reset ${label} color`]);
        colorControls.set(key, {button, entry});
        syncColorControl(key, appearance.colors[key]);

        button.connect('notify::rgba', () => {
            if (syncing)
                return;
            const rgba = button.get_rgba();
            if (rgba.alpha < 0.99999)
                return;
            commitColor(key, rgbaToHex(rgba));
        });
        entry.connect('activate', () => commitColor(key, entry.get_text()));
        const focus = new Gtk.EventControllerFocus();
        focus.connect('leave', () => commitColor(key, entry.get_text()));
        entry.add_controller(focus);
        reset.connect('clicked', () => commitColor(key, DEFAULT_APPEARANCE.colors[key]));

        grid.attach(name, 0, row, 1, 1);
        grid.attach(button, 1, row, 1, 1);
        grid.attach(entry, 2, row, 1, 1);
        grid.attach(reset, 3, row, 1, 1);
    });

    content.append(new Gtk.Label({label: 'Transparency', xalign: 0, css_classes: ['title-3']}));
    content.append(new Gtk.Label({
        label: 'D-Frame and item icon transparency are independent. Text, controls, and borders stay opaque.',
        xalign: 0,
        wrap: true,
    }));

    const addOpacityScale = (key, title, description) => {
        const section = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 4});
        section.append(new Gtk.Label({label: title, xalign: 0}));
        section.append(new Gtk.Label({label: description, xalign: 0, css_classes: ['dim-label']}));
        const row = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL, spacing: 10});
        const adjustment = new Gtk.Adjustment({
            lower: 0,
            upper: 100,
            step_increment: 1,
            page_increment: 10,
            value: appearance[key],
        });
        const scale = new Gtk.Scale({
            orientation: Gtk.Orientation.HORIZONTAL,
            adjustment,
            draw_value: false,
            hexpand: true,
        });
        scale.update_property([Gtk.AccessibleProperty.LABEL], [title]);
        const value = new Gtk.Label({label: `${Math.round(appearance[key])}%`, width_chars: 5, xalign: 1});
        opacityControls.set(key, {scale, value});
        scale.connect('value-changed', () => {
            if (syncing)
                return;
            const next = Math.round(scale.get_value());
            value.set_label(`${next}%`);
            const changed = coordinator.previewGlobalAppearance({[key]: next});
            updatePreview();
            if (changed)
                schedulePersistence();
        });
        row.append(scale);
        row.append(value);
        section.append(row);
        content.append(section);
    };

    addOpacityScale('frameOpacity', 'D-Frame transparency', '100% = fully visible');
    addOpacityScale('iconOpacity', 'Icon transparency', '100% = fully visible');

    content.append(new Gtk.Separator({orientation: Gtk.Orientation.HORIZONTAL}));
    content.append(colors);

    const resetAll = new Gtk.Button({label: 'Reset appearance to defaults', halign: Gtk.Align.START});
    resetAll.update_property([Gtk.AccessibleProperty.LABEL], ['Reset all global appearance settings to defaults']);
    resetAll.connect('clicked', () => {
        const dialog = new Gtk.AlertDialog({
            message: 'Reset global appearance to defaults?',
            detail: 'Thumbnails, colors, transparency and global tab appearance will return to their defaults.',
            buttons: ['Cancel', 'Reset appearance'],
            cancel_button: 0,
            default_button: 0,
            modal: true,
        });
        dialog.choose(parentWindow(), null, (source, result) => {
            try {
                if (disposed)
                    return;
                if (source.choose_finish(result) !== 1)
                    return;
                coordinator.previewResetGlobalAppearance();
                coordinator.setTabAppearance('standard');
                syncing++;
                appearance = coordinator.getGlobalAppearance();
                for (const [key, color] of Object.entries(appearance.colors))
                    syncColorControl(key, color);
                for (const [key, control] of opacityControls) {
                    control.scale.set_value(appearance[key]);
                    control.value.set_label(`${appearance[key]}%`);
                }
                thumbnails.active = appearance.imageThumbnails;
                tabStyle.set_selected(0);
                syncing--;
                updatePreview();
                schedulePersistence();
            } catch (error) {
                console.error(`GD Frames could not reset appearance settings: ${error.message}`);
            }
        });
    });
    content.append(resetAll);

    updatePreview();

    const page = buildAppearanceLayout('Appearance',
        'Defaults for frames and tabs that follow global settings.',
        preview, saveStatus, content);
    if (!coordinator.canSave) {
        content.prepend(new Gtk.Label({
            label: 'GD Frames could not load your saved data. Appearance settings are read-only.',
            xalign: 0,
            wrap: true,
            margin_top: 10,
            margin_start: 16,
            margin_end: 16,
            css_classes: ['warning'],
        }));
        content.set_sensitive(false);
    }
    return {
        widget: page,
        cleanup: () => {
            disposed = true;
            if (persistenceSource) {
                GLib.source_remove(persistenceSource);
                persistenceSource = 0;
                coordinator.persistGlobalAppearance();
            }
            preview.cleanup();
        },
    };
}
