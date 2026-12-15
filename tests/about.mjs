import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk?version=4.0';

function check(value, message) {
    if (!value) throw new Error(message);
}
check(GLib.getenv('GD_FRAMES_TEST_HOME') === GLib.get_home_dir(), 'Use test_beta.py');
const root = Gio.File.new_for_path(ARGV[0]);
const {buildAboutPage} = await import(root.get_child('settings-about.js').get_uri());
class Widget {
    constructor(opts) { Object.assign(this, opts); this.children = []; }
    append(child) { this.children.push(child); }
    connect(signal, callback) { this[signal] = callback; }
    update_property(keys, values) { this.accessible = values[keys.indexOf(Gtk.AccessibleProperty.LABEL)]; }
}
for (const name of ['Box', 'Button', 'Label', 'ScrolledWindow', 'Separator'])
    Gtk[name] = Widget;
Gtk.LinkButton = class extends Widget {};
let page;
const {widget} = buildAboutPage({openPage: id => page = id});
const rows = widget.child.children;
const links = rows.filter(row => row instanceof Gtk.LinkButton);
check(links.length === 3, 'Expected project, issues and support links');
const [project, issues, link] = links;
check(project.uri === 'https://github.com/metisro/GD-Frames', 'Unexpected repository');
check(issues.uri === project.uri + '/issues', 'Unexpected issue tracker');
check(links.every(row => !row.clicked && !row['activate-link']), 'Use native GTK activation');
check(link.uri === 'https://ko-fi.com/metisro', 'Unexpected support address');
check(link.label.includes('☕') && link.label.includes('Ko-fi'), 'Missing coffee cup or Ko-fi label');
check(link.accessible === 'Support GD Frames on Ko-fi', 'Missing accessible name');
check(rows.some(row => row.label === 'Version 0.99 · Release Candidate'), 'Incorrect build label');
check(rows.some(row => row.label?.includes('Desktop Icons NG')), 'Missing credits');
check(rows.some(row => row.label === 'Open the GD Frames guide' && row.clicked), 'Missing guide');
rows.find(row => row.label === 'Getting Started').clicked();
check(page === 'getting-started', 'Broken navigation');
