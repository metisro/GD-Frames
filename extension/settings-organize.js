// SPDX-License-Identifier: MIT
import Gio from 'gi://Gio';
import {openDesktopIconSettings} from './desktop-icons.js';
import Gtk from 'gi://Gtk?version=4.0';

// Read the same bundled schema as the GTK 3 desktop. Preserve 0.70 settings.
export function desktopIconSettings() {
    const directory = Gio.File.new_for_uri(import.meta.url).get_parent().get_child('schemas');
    try {
        const source = Gio.SettingsSchemaSource.new_from_directory(directory.get_path(),
            Gio.SettingsSchemaSource.get_default(), false);
        const schema = source.lookup('org.gnome.shell.extensions.gdframes-integrated', false);
        return schema ? Gio.Settings.new_full(schema, null, null) : null;
    } catch (error) {
        console.warn('GD Frames desktop settings unavailable: ' + error.message);
        return null;
    }
}

export function buildFrameBehaviorPage({coordinator}) {
    const page = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL, spacing: 12,
        margin_top: 24, margin_bottom: 24, margin_start: 24, margin_end: 24,
    });
    page.append(new Gtk.Label({label: 'D-Frame Behavior', xalign: 0, css_classes: ['title-1']}));
    page.append(new Gtk.Label({label: 'Expand collapsed D-Frames', xalign: 0}));
    const modes = ['click', 'hover'];
    const choice = Gtk.DropDown.new_from_strings(['Click the chevron', 'Hover over the header']);
    choice.update_property([Gtk.AccessibleProperty.LABEL], ['Expand collapsed D-Frames']);
    choice.set_halign(Gtk.Align.START);
    choice.set_selected(modes.indexOf(coordinator.collapseExpansion));
    choice.set_sensitive(coordinator.canSave);
    page.append(choice);
    page.append(new Gtk.Label({
        label: 'Tab groups can override this default under Customize → Collapsible D-Frame.',
        xalign: 0, wrap: true, css_classes: ['dim-label'],
    }));
    const error = new Gtk.Label({label: 'Could not save this setting. Check folder permissions and try again.', xalign: 0, wrap: true, visible: false, css_classes: ['error']});
    page.append(error);
    let restoring = false;
    choice.connect('notify::selected', () => {
        if (restoring)
            return;
        const saved = coordinator.setCollapseExpansion(modes[choice.get_selected()]);
        error.set_visible(!saved);
        if (!saved) {
            restoring = true;
            choice.set_selected(modes.indexOf(coordinator.collapseExpansion));
            restoring = false;
        }
    });
    return {widget: new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER, child: page})};
}

// These are DING's existing preferences. Keep shared Files options in its own
// window and never copy any of these values into a D-Frame record.
const DESKTOP_SECTIONS = [
    ['Appearance', [
        ['icon-size', 'Icon size', {tiny: 'Tiny', small: 'Small', standard: 'Standard', large: 'Large'}],
        ['show-link-emblem', 'Show an emblem on symbolic links'],
        ['dark-text-in-labels', 'Use dark text for desktop labels'],
    ]],
    ['Show on the desktop', [
        ['show-home', 'Home folder'],
        ['show-trash', 'Trash'],
        ['show-volumes', 'External drives'],
        ['show-network-volumes', 'Network drives'],
    ]],
    ['Placement and behavior', [
        ['start-corner', 'Place new icons from', {
            'top-left': 'Top left', 'top-right': 'Top right',
            'bottom-left': 'Bottom left', 'bottom-right': 'Bottom right',
        }],
        ['add-volumes-opposite', 'Place new drives on the opposite side'],
        ['show-drop-place', 'Highlight the drop location while dragging'],
        ['use-nemo', 'Open folders with Nemo'],
    ]],
];

function desktopControl(settings, key, labels, cleanups) {
    const schema = settings.settings_schema;
    if (!schema.has_key(key))
        return null;
    const entry = schema.get_key(key);
    if (!labels) {
        if (entry.get_value_type().dup_string() !== 'b')
            return null;
        const toggle = new Gtk.Switch({valign: Gtk.Align.CENTER});
        settings.bind(key, toggle, 'active', Gio.SettingsBindFlags.DEFAULT);
        cleanups.push(() => Gio.Settings.unbind(toggle, 'active'));
        return toggle;
    }

    // DING's enum numbers aren't in display order. Bind by the stored names.
    const [kind, range] = entry.get_range().deep_unpack();
    if (kind !== 'enum')
        return null;
    const values = range.deep_unpack();
    const choice = Gtk.DropDown.new_from_strings(values.map(value => labels[value] ?? value));
    const sync = () => choice.set_selected(values.indexOf(settings.get_string(key)));
    const changed = settings.connect(`changed::${key}`, sync);
    sync();
    settings.bind_writable(key, choice, 'sensitive', false);
    const selected = choice.connect('notify::selected', () => {
        const value = values[choice.get_selected()];
        if (value && value !== settings.get_string(key) && !settings.set_string(key, value))
            sync();
    });
    cleanups.push(() => {
        settings.disconnect(changed);
        choice.disconnect(selected);
        Gio.Settings.unbind(choice, 'sensitive');
    });
    return choice;
}

export function buildDesktopIconsPage() {
    const page = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL, spacing: 12,
        margin_top: 24, margin_bottom: 24, margin_start: 24, margin_end: 24,
    });
    page.append(new Gtk.Label({label: 'Desktop Icons', xalign: 0, css_classes: ['title-1']}));
    const settings = desktopIconSettings();
    const cleanups = [];
    page.append(new Gtk.Label({
        label: settings
            ? 'Changes apply immediately to the GD Frames desktop. Icon size and link emblems also apply inside D-Frames.'
            : 'Desktop preferences are unavailable here. Try opening Desktop Icons Settings.',
        xalign: 0, wrap: true, css_classes: ['dim-label'],
    }));
    if (settings) {
        for (const [heading, rows] of DESKTOP_SECTIONS) {
            let first = true;
            for (const [key, label, labels] of rows) {
                const control = desktopControl(settings, key, labels, cleanups);
                if (!control)
                    continue;
                if (first) {
                    page.append(new Gtk.Label({label: heading, xalign: 0, margin_top: 6, css_classes: ['title-3']}));
                    first = false;
                }
                const row = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL, spacing: 12});
                row.append(new Gtk.Label({label, xalign: 0, wrap: true, hexpand: true}));
                control.update_property([Gtk.AccessibleProperty.LABEL], [label]);
                row.append(control);
                page.append(row);
            }
        }
        page.append(new Gtk.Separator({orientation: Gtk.Orientation.HORIZONTAL}));
        page.append(new Gtk.Label({
            label: 'Open Desktop Icons Settings for options shared with Files, including click behavior and thumbnails.',
            xalign: 0, wrap: true, css_classes: ['dim-label'],
        }));
    }

    const cancel = new Gio.Cancellable();
    const open = new Gtk.Button({label: 'Open Desktop Icons Settings', halign: Gtk.Align.START});
    const error = new Gtk.Label({
        label: 'Could not open settings. Check that the GD Frames desktop is running and try again.',
        xalign: 0, wrap: true, visible: false, css_classes: ['error'],
    });
    open.connect('clicked', async () => {
        open.set_sensitive(false);
        error.set_visible(false);
        try {
            await openDesktopIconSettings(cancel);
        } catch {
            if (!cancel.is_cancelled())
                error.set_visible(true);
        } finally {
            if (!cancel.is_cancelled())
                open.set_sensitive(true);
        }
    });
    page.append(open);
    page.append(error);
    return {
        widget: new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER, child: page}),
        cleanup() {
            cancel.cancel();
            for (const cleanup of cleanups)
                cleanup();
        },
    };
}
