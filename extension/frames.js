// SPDX-License-Identifier: MIT
import Gio from 'gi://Gio';
import {desktopItemUris} from './desktop-icons.js';
import {localFile} from './state.js';
import {readState, writeState} from './storage.js';
import {
    getEffectiveAppearance, mergeAppearance, readGlobalAppearance, withGlobalAppearance,
} from './appearance-model.js';
import {
    detachTabGroup, detachedTabRecord, mergeTabGroupsWithItems, moveTab as moveTabGroup, normalizeFrameSettings, reconcileGroupSettings, removeTab, selectTab, tabDropIndex, updateTabSettings,
    tabGroupFor,
} from './tab-model.js';

export {tabDropIndex} from './tab-model.js';

const FILE = 'shortcuts.json';

function singleFrame(id) {
    return {hostId: id, tabs: [id], activeId: id};
}

// GIO keys match monitor and renderer URIs. Remember each field's
// original spelling separately so unrelated saves preserve version-1 data.
function frameData(id, data, spellings) {
    const record = {...data, id, ...normalizeFrameSettings(data)};
    const fields = {};
    for (const key of ['uris', 'grouped', 'iconOrder']) {
        if (key === 'iconOrder' && data[key] === undefined)
            continue;
        const values = key === 'grouped' && data[key] === undefined ? [] : data[key];
        if (!Array.isArray(values))
            throw new Error('Invalid saved D-Frame items');
        const originals = new Map();
        for (const uri of values) {
            const canonical = localFile(uri)?.get_uri();
            if (!canonical)
                throw new Error('Invalid saved D-Frame item');
            if (!originals.has(canonical))
                originals.set(canonical, uri);
        }
        fields[key] = originals;
        record[key] = [...originals.keys()];
    }
    spellings.set(id, fields);
    return record;
}

function savedRecord(record, spellings) {
    const fields = spellings.get(record.id);
    const saved = {...record};
    for (const key of ['uris', 'grouped', 'iconOrder']) {
        if (record[key])
            saved[key] = record[key].map(uri => fields?.[key]?.get(uri) ?? uri);
    }
    return saved;
}

function checkGroupedOwners(items) {
    const owners = new Map();
    for (const {id, grouped} of items.values()) {
        for (const value of grouped) {
            const uri = localFile(value)?.get_uri();
            if (!uri)
                throw new Error('Invalid grouped item');
            if (owners.has(uri))
                throw new Error(`D-Frames ${owners.get(uri)} and ${id} both group the same Desktop item. Check shortcuts.json.`);
            owners.set(uri, id);
        }
    }
}

export class Frames {
    constructor({saveRepairs = true} = {}) {
        const saved = readState(FILE, {uris: []});
        const {frames, tabGroups, nextId, tabAppearance, appearance, collapseExpansion, version, ...primary} = saved;
        this._spellings = new Map();
        this.items = new Map([[0, frameData(0, primary, this._spellings)]]);
        if (saved.frames !== undefined && !Array.isArray(saved.frames))
            throw new Error('Invalid saved D-Frames');
        for (const data of saved.frames ?? []) {
            if (!Number.isInteger(data?.id) || data.id < 1 || data.id > 0xffffffff || this.items.has(data.id))
                throw new Error('Invalid saved D-Frame identifier');
            this.items.set(data.id, frameData(data.id, data, this._spellings));
        }
        // Reject ambiguous ownership before startup repairs can write the file.
        checkGroupedOwners(this.items);
        for (const frame of this.items.values()) {
            const shortcuts = new Set(frame.uris);
            frame.grouped = desktopItemUris(frame.grouped).filter(uri => shortcuts.has(uri));
        }
        this.groups = new Map();
        const assigned = new Set();
        if (tabGroups !== undefined && !Array.isArray(tabGroups))
            throw new Error('Invalid saved D-Frame tabs');
        for (const group of tabGroups ?? []) {
            if (!Array.isArray(group?.tabs) || group.tabs.length < 2 ||
                new Set(group.tabs).size !== group.tabs.length || !group.tabs.includes(group.hostId) ||
                !group.tabs.includes(group.activeId) ||
                group.tabs.some(id => !this.items.has(id) || assigned.has(id)))
                throw new Error('Invalid saved D-Frame tabs');
            this.groups.set(group.hostId, group);
            group.tabs.forEach(id => assigned.add(id));
        }
        for (const id of this.items.keys()) {
            if (!assigned.has(id))
                this.groups.set(id, singleFrame(id));
        }
        this.nextId = Math.max(0, ...this.items.keys()) + 1;
        if (Number.isSafeInteger(nextId) && nextId > this.nextId)
            this.nextId = nextId;
        this.tabAppearance = ['standard', 'compact'].includes(tabAppearance) ? tabAppearance : 'standard';
        this.appearance = readGlobalAppearance({appearance});
        this.collapseExpansion = collapseExpansion === 'hover' ? 'hover' : 'click';

        const reconciledItems = reconcileGroupSettings(this.items, this.groups);
        if (reconciledItems !== this.items) {
            this.items = reconciledItems;
            if (!saveRepairs)
                return;
            try {
                this._save(this.items, this.groups);
            } catch (error) {
                console.error(`GD Frames repaired inconsistent group settings in memory but could not save them: ${error.message}`);
            }
        }
    }

    // A group host may display another tab, leaving its own record without
    // a corresponding view. Reconcile all records in one save.
    itemMoved(oldUri, newUri) {
        if (oldUri === newUri)
            return false;
        if (newUri !== null && !localFile(newUri))
            throw new Error('Invalid shortcut destination');
        const replace = values => [...new Set(values.map(uri => uri === oldUri ? newUri : uri).filter(Boolean))];
        const next = new Map(this.items);
        let changed = false;
        for (const [id, frame] of this.items) {
            if (!frame.uris.includes(oldUri) && !frame.iconOrder?.includes(oldUri))
                continue;
            const updated = {...frame, uris: replace(frame.uris),
                grouped: desktopItemUris(replace(frame.grouped))};
            if (frame.iconOrder)
                updated.iconOrder = replace(frame.iconOrder);
            next.set(id, updated);
            changed = true;
        }
        if (changed)
            this._save(next);
        return changed;
    }

    update(frame) {
        const previous = this.items.get(frame.id);
        if (!previous)
            throw new Error('The D-Frame no longer exists');
        if (Object.hasOwn(frame, 'appearanceOverride'))
            throw new Error('Use group customization to change a D-Frame appearance override');
        const assignedElsewhere = new Set([...this.items.values()]
            .filter(other => other.id !== frame.id).flatMap(other => other.grouped));
        if (frame.grouped.some(uri => assignedElsewhere.has(uri)))
            throw new Error('An icon already belongs to another D-Frame');
        const updated = {...previous, ...frame};
        const next = new Map(this.items);
        next.set(frame.id, {...updated, ...normalizeFrameSettings(updated)});
        this._save(next);
    }

    // A Restore belongs to the primary record even while another tab
    // occupies its window. Use current membership and order in one save.
    completeRestore(id, oldUri, groupedUri) {
        const frame = this.items.get(id);
        if (!frame || id !== 0)
            throw new Error('The original D-Frame is unavailable');
        const data = {id, uris: frame.uris, grouped: frame.grouped};
        if (groupedUri) {
            if (!desktopItemUris([groupedUri]).length)
                throw new Error('Restored item is outside the Desktop');
            data.uris = [...new Set([...frame.uris, groupedUri])];
            data.grouped = [...new Set([...frame.grouped, groupedUri])];
        }
        if (frame.iconOrder?.includes(oldUri))
            data.iconOrder = [...new Set(frame.iconOrder.map(uri => uri === oldUri ? groupedUri : uri).filter(Boolean))];
        if (groupedUri || data.iconOrder)
            this.update(data);
    }

    setIconOrder(id, iconOrder) {
        const frame = this.items.get(id);
        if (!frame)
            throw new Error('The D-Frame no longer exists');
        const updated = {...frame, iconOrder};
        const next = new Map(this.items);
        next.set(id, updated);
        this._save(next);
        return updated;
    }

    updateFrameSettings(id, settings) {
        const previous = this.items.get(id);
        if (!previous)
            throw new Error('The D-Frame no longer exists');
        const supported = new Set([
            'tabTitle', 'headerTitle', 'headerVisible', 'tabAppearanceOverride', 'tabPosition', 'appearanceOverride',
            'collapseEnabled', 'collapseExpansionOverride',
        ]);
        if (Object.keys(settings).some(name => !supported.has(name)))
            throw new Error('This D-Frame setting is not supported');
        const items = updateTabSettings(this.items, this.groups, id, settings);
        if (!items)
            throw new Error('The D-Frame no longer exists');
        this._save(items);
    }

    create(uris) {
        // Only an explicit empty array from the wallpaper requests a blank frame.
        if (!Array.isArray(uris))
            throw new Error('Invalid D-Frame selection');
        const selected = [...new Set(uris)];
        const grouped = desktopItemUris(selected);
        if (selected.length === 1 || grouped.length !== selected.length)
            throw new Error('Select at least two files or folders from the desktop');
        if (grouped.some(uri => localFile(uri).query_file_type(Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null) ===
            Gio.FileType.UNKNOWN))
            throw new Error('A selected desktop item is no longer available');
        const assigned = new Set(this.groupedUris());
        if (grouped.some(uri => assigned.has(uri)))
            throw new Error('An icon in the selection already belongs to a D-Frame');

        if (this.nextId > 0xffffffff)
            throw new Error('No more D-Frame identifiers are available');
        const frame = {id: this.nextId, uris: grouped, grouped};
        const next = new Map(this.items);
        next.set(frame.id, frame);
        const groups = new Map(this.groups);
        groups.set(frame.id, singleFrame(frame.id));
        this._save(next, groups, frame.id + 1);
        return frame;
    }

    remove(id) {
        const group = tabGroupFor(this.groups, id);
        if (id === 0 || !this.items.has(id) || !group)
            throw new Error('This D-Frame cannot be removed');
        const next = new Map(this.items);
        next.delete(id);
        const groups = removeTab(this.groups, id);
        this._save(reconcileGroupSettings(next, groups), groups);
    }

    merge(sourceId, targetId) {
        const merged = mergeTabGroupsWithItems(this.items, this.groups, sourceId, targetId);
        if (!merged)
            return false;
        this._save(merged.items, merged.groups);
        return true;
    }

    canMerge(sourceId, targetId) {
        const source = tabGroupFor(this.groups, sourceId);
        const target = tabGroupFor(this.groups, targetId);
        return Boolean(source && target && source.hostId !== target.hostId);
    }

    select(hostId, id) {
        const groups = selectTab(this.groups, hostId, id);
        if (!groups)
            return false;
        this._save(this.items, groups);
        return true;
    }

    moveTab(hostId, id, index) {
        const groups = moveTabGroup(this.groups, hostId, id, index);
        if (!groups)
            return false;
        this._save(this.items, groups);
        return true;
    }

    detach(hostId, id, detachedHeaderTitle) {
        const groups = detachTabGroup(this.groups, hostId, id);
        const item = this.items.get(id);
        if (!groups || !item)
            return false;
        const items = new Map(this.items);
        items.set(id, detachedTabRecord(item, detachedHeaderTitle));
        this._save(reconcileGroupSettings(items, groups), groups);
        return true;
    }

    groupedUris(multiple = true) {
        const frames = multiple ? [...this.items.values()] : [this.items.get(0)];
        return [...new Set(frames.flatMap(frame => frame.grouped))];
    }

    getEffectiveAppearance(frameId) {
        return getEffectiveAppearance(frameId, this.appearance, this.items);
    }

    getGroupAppearanceOverride(frameId) {
        return this.items.get(frameId)?.appearanceOverride ?? null;
    }

    getGroupHostId(frameId) {
        return tabGroupFor(this.groups, frameId)?.hostId ?? null;
    }

    getGlobalAppearance() {
        return getEffectiveAppearance(0, this.appearance, null);
    }

    previewGlobalAppearance(patch) {
        const appearance = mergeAppearance(this.appearance, patch);
        if (JSON.stringify(appearance) === JSON.stringify(this.appearance))
            return false;
        this.appearance = appearance;
        return true;
    }

    previewResetGlobalAppearance() {
        if (this.appearance === null)
            return false;
        this.appearance = null;
        return true;
    }

    persistGlobalAppearance() {
        this._save(this.items, this.groups, this.nextId, this.tabAppearance, this.appearance);
        return true;
    }

    setGlobalAppearance(patch) {
        if (!this.previewGlobalAppearance(patch))
            return false;
        this.persistGlobalAppearance();
        return true;
    }

    resetGlobalAppearance() {
        if (!this.previewResetGlobalAppearance())
            return false;
        this.persistGlobalAppearance();
        return true;
    }

    setGroupAppearanceOverride(id, override) {
        if (!this.items.has(id))
            throw new Error('The D-Frame no longer exists');
        this.updateFrameSettings(id, {appearanceOverride: override});
        return true;
    }

    _save(items, groups = this.groups, nextId = this.nextId, tabAppearance = this.tabAppearance,
        appearance = this.appearance, collapseExpansion = this.collapseExpansion) {
        checkGroupedOwners(items);
        const {id, ...primary} = savedRecord(items.get(0), this._spellings);
        const frames = [...items.values()].filter(frame => frame.id !== 0)
            .map(frame => savedRecord(frame, this._spellings));
        const tabGroups = [...groups.values()].filter(group => group.tabs.length > 1);
        const saved = withGlobalAppearance(
            {...primary, frames, tabGroups, nextId, tabAppearance, collapseExpansion}, appearance);
        writeState(FILE, saved);
        this.items = items;
        this.groups = groups;
        this.nextId = nextId;
        this.tabAppearance = tabAppearance;
        this.appearance = readGlobalAppearance(saved);
        this.collapseExpansion = collapseExpansion;
    }

    setTabAppearance(appearance) {
        if (!['standard', 'compact'].includes(appearance))
            throw new Error('Choose a supported D-Frame tab appearance');
        if (this.tabAppearance === appearance)
            return false;
        this._save(this.items, this.groups, this.nextId, appearance);
        return true;
    }

    setCollapseExpansion(mode) {
        if (!['click', 'hover'].includes(mode))
            throw new Error('Choose a supported frame expansion behavior');
        if (this.collapseExpansion !== mode)
            this._save(this.items, this.groups, this.nextId, this.tabAppearance, this.appearance, mode);
    }
}
