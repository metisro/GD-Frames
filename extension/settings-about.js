// SPDX-License-Identifier: MIT
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk?version=4.0';

export function buildAboutPage({parentWindow, openPage}) {
    const page = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        margin_top: 24, margin_bottom: 24, margin_start: 24, margin_end: 24,
    });
    page.append(new Gtk.Label({label: 'About GD Frames', xalign: 0, css_classes: ['title-1']}));
    const directory = Gio.File.new_for_uri(import.meta.url).get_parent();
    const [, bytes] = directory.get_child('metadata.json').load_contents(null);
    const metadata = JSON.parse(new TextDecoder().decode(bytes));
    page.append(new Gtk.Label({label: `Version ${metadata['version-name']} · Release Candidate`, xalign: 0}));
    page.append(new Gtk.Label({
        label: `GNOME Shell ${metadata['shell-version'].join(', ')} on Ubuntu 26.04 (Wayland)`,
        xalign: 0, wrap: true, css_classes: ['dim-label'],
    }));

    page.append(new Gtk.Label({
        label: 'Includes Desktop Icons NG by Sergio Costas and contributors, based on work by Carlos Soriano. Distributed under GPL version 3.',
        xalign: 0, wrap: true,
    }));
    const gettingStarted = new Gtk.Button({label: 'Getting Started', halign: Gtk.Align.START});
    gettingStarted.connect('clicked', () => openPage('getting-started'));
    page.append(gettingStarted);

    const bundledGuide = directory.get_child('README.md');
    const guide = bundledGuide.query_exists(null) ? bundledGuide : directory.get_parent().get_child('README.md');
    const openGuide = new Gtk.Button({label: 'Open the GD Frames guide', halign: Gtk.Align.START});
    const error = new Gtk.Label({label: 'Could not open the guide. Check your default Markdown viewer.', xalign: 0, visible: false});
    openGuide.connect('clicked', () => {
        error.set_visible(false);
        const launcher = new Gtk.FileLauncher({file: guide});
        launcher.launch(parentWindow(), null, (source, result) => {
            try {
                source.launch_finish(result);
            } catch (failure) {
                if (!failure.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                    error.set_visible(true);
            }
        });
    });
    page.append(openGuide);
    page.append(error);

    page.append(new Gtk.Separator({orientation: Gtk.Orientation.HORIZONTAL}));
    for (const [label, uri] of [
        ['GD Frames on GitHub', metadata.url],
        ['Report an issue', metadata.url + '/issues'],
    ]) {
        page.append(new Gtk.LinkButton({label, uri, halign: Gtk.Align.START}));
    }
    const support = new Gtk.LinkButton({
        uri: 'https://ko-fi.com/' + metadata.donations.kofi,
        label: '☕  Support GD Frames on Ko-fi',
        halign: Gtk.Align.START,
    });
    support.update_property([Gtk.AccessibleProperty.LABEL], ['Support GD Frames on Ko-fi']);
    page.append(support);
    return {widget: new Gtk.ScrolledWindow({hscrollbar_policy: Gtk.PolicyType.NEVER, child: page})};
}
