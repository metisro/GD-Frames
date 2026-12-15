// SPDX-License-Identifier: MIT
import Gtk from 'gi://Gtk?version=4.0';

export function buildGettingStartedPage({openPage}) {
    const page = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL, spacing: 18,
        margin_top: 24, margin_bottom: 24, margin_start: 24, margin_end: 24,
    });
    page.append(new Gtk.Label({label: 'Getting Started', xalign: 0, css_classes: ['title-1']}));
    const section = (title, text) => {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 5});
        box.append(new Gtk.Label({label: title, xalign: 0, wrap: true, css_classes: ['title-3']}));
        box.append(new Gtk.Label({label: text, xalign: 0, wrap: true}));
        page.append(box);
    };
    section('Start with one desktop',
        'GD Frames includes Desktop Icons NG. In Extensions, turn off other desktop icon providers, including the separate Desktop Icons NG (DING) extension. Keep GD Frames enabled.');
    section('Group your first files',
        'Right-click the wallpaper and choose New D-Frame. Drag files or folders into it. To group existing icons, select at least two desktop items, right-click one and choose Create D-Frame.');
    section('Keep the originals in place',
        'Grouping leaves files at their original paths. Drag a grouped icon back to the wallpaper to release it. Rename and Move to Trash affect the actual file. Restore moves a stored file to the folder you choose.');
    section('Move, resize and collapse',
        'Drag ✥ or the title to move a D-Frame. Drag an edge or corner to resize it. Use the chevron to collapse or expand. Customize → Layout lets you hide the header or move the tabs.');
    section('Work with tabs',
        'Drag ⣿ onto another D-Frame to combine them. Hold Shift and drag a tab to reorder it, or right-click for move options. Drag a tab onto empty wallpaper to detach it.');
    section('Personalize a group',
        'Choose Customize → Appearance for one D-Frame or tab group. Settings → Appearance changes the defaults. Image thumbnails are off by default and follow the limits in Files.');
    const actions = new Gtk.Box({spacing: 8});
    for (const [label, id] of [['Appearance', 'appearance'], ['Desktop Icons', 'desktop-icons']]) {
        const button = new Gtk.Button({label});
        button.connect('clicked', () => openPage(id));
        actions.append(button);
    }
    page.append(actions);
    section('Keyboard shortcuts',
        'F1 opens this guide. Ctrl+, opens Settings. Shift+F10 opens the focused tab or item menu. Use F2 on a focused tab to rename it. Double-click a title to edit it. Press Enter to save or Escape to cancel.');
    return {widget: new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER, child: page})};
}
