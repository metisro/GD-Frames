// SPDX-License-Identifier: MIT
import Gtk from 'gi://Gtk?version=4.0';
import {buildAboutPage} from './settings-about.js';
import {buildAppearancePage} from './settings-customization.js';
import {buildDesktopIconsPage, buildFrameBehaviorPage} from './settings-organize.js';
import {buildGettingStartedPage} from './settings-welcome.js';

const SETTINGS_PAGES = [
    {id: 'appearance', label: 'Appearance', builder: buildAppearancePage},
    {id: 'frame-behavior', label: 'D-Frame Behavior', builder: buildFrameBehaviorPage},
    {id: 'desktop-icons', label: 'Desktop Icons', builder: buildDesktopIconsPage},
    {id: 'getting-started', label: 'Getting Started', builder: buildGettingStartedPage},
    {id: 'about', label: 'About', builder: buildAboutPage},
];

export class SettingsWindow {
    constructor(application, coordinator) {
        this._cleanups = [];
        this.window = new Gtk.ApplicationWindow({
            application,
            title: 'GD Frames Settings',
            default_width: 800,
            default_height: 620,
            resizable: true,
            modal: false,
        });
        this.window.connect('close-request', () => {
            this.window.set_visible(false);
            return true;
        });

        const layout = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL});
        const stack = new Gtk.Stack({
            hexpand: true,
            vexpand: true,
            transition_type: Gtk.StackTransitionType.CROSSFADE,
        });
        this._stack = stack;

        const sidebar = new Gtk.StackSidebar({stack});
        sidebar.set_size_request(176, -1);
        sidebar.update_property([Gtk.AccessibleProperty.LABEL], ['Settings pages']);
        layout.append(sidebar);
        layout.append(new Gtk.Separator({orientation: Gtk.Orientation.VERTICAL}));
        layout.append(stack);

        for (const page of SETTINGS_PAGES) {
            const built = page.builder({
                scope: 'global',
                coordinator,
                parentWindow: () => this.window,
                openPage: id => stack.set_visible_child_name(id),
            });
            stack.add_titled(built.widget, page.id, page.label);
            if (built.cleanup)
                this._cleanups.push(built.cleanup);
        }

        this.window.set_child(layout);
        stack.set_visible_child_name('appearance');
    }

    present(page = null) {
        if (page)
            this._stack.set_visible_child_name(page);
        else if (!this.window.get_visible())
            this._stack.set_visible_child_name('appearance');
        this.window.present();
    }

    destroy() {
        for (const cleanup of this._cleanups)
            cleanup();
        this._cleanups = [];
        this.window.destroy();
    }
}

export class GroupCustomizationWindow {
    constructor(application, coordinator, frameId, parentWindow) {
        this.frameId = frameId;
        this.window = new Gtk.ApplicationWindow({
            application,
            title: 'D-Frame Group Appearance',
            default_width: 760,
            default_height: 640,
            resizable: true,
            modal: false,
            transient_for: parentWindow,
        });
        this.window.connect('close-request', () => {
            this.window.set_visible(false);
            return true;
        });
        const built = buildAppearancePage({
            scope: `group:${frameId}`,
            coordinator,
            parentWindow: () => this.window,
        });
        this._cleanup = built.cleanup ?? (() => {});
        this.window.set_child(built.widget);
    }

    present() {
        this.window.present();
    }

    destroy() {
        this._cleanup();
        this._cleanup = () => {};
        this.window.destroy();
    }
}
