// SPDX-License-Identifier: MIT
import {normalizeAppearanceOverride} from './appearance-model.js';

export function tabGroupFor(groups, id) {
    return [...groups.values()].find(group => group.tabs.includes(id)) ?? null;
}

export function frameMinimumHeights(visibleMinimumHeight, headerHeight, remainingContentFloor) {
    const pixels = value => Number.isFinite(value) && value > 0 ? Math.ceil(value) : 0;
    const header = pixels(headerHeight);
    const contentFloor = pixels(remainingContentFloor);
    const visible = Math.max(pixels(visibleMinimumHeight), contentFloor + header);
    return {
        visible,
        hidden: Math.max(contentFloor, visible - header),
    };
}

export function clampFrameHeight(height, minimumHeight) {
    const minimum = pixels => Number.isFinite(pixels) && pixels > 0 ? Math.ceil(pixels) : 0;
    const min = minimum(minimumHeight);
    return Math.max(min, minimum(height));
}

export function normalizeFrameSettings(settings = {}) {
    const normalizeTitle = value => {
        if (value === undefined || value === null || value === '')
            return null;
        if (typeof value !== 'string' || value.trim().length > 80 || /[\r\n]/.test(value))
            throw new Error('D-Frame titles must be 80 characters or fewer');
        return value.trim() || null;
    };
    if (settings.headerVisible !== undefined && typeof settings.headerVisible !== 'boolean')
        throw new Error('D-Frame header visibility must be on or off');
    if (settings.collapseEnabled !== undefined && typeof settings.collapseEnabled !== 'boolean')
        throw new Error('D-Frame collapsing must be on or off');
    const override = settings.tabAppearanceOverride ?? null;
    if (![null, 'inherit', 'standard', 'compact'].includes(override))
        throw new Error('Choose a supported D-Frame tab appearance');
    const tabPosition = settings.tabPosition ?? 'top';
    if (!['top', 'bottom'].includes(tabPosition))
        throw new Error('Choose a supported D-Frame tab position');
    return {
        tabTitle: normalizeTitle(settings.tabTitle),
        headerTitle: normalizeTitle(settings.headerTitle),
        headerVisible: settings.headerVisible ?? true,
        tabAppearanceOverride: override === 'inherit' ? null : override,
        tabPosition,
        collapseEnabled: settings.collapseEnabled ?? true,
        collapseExpansionOverride: ['click', 'hover'].includes(settings.collapseExpansionOverride)
            ? settings.collapseExpansionOverride : null,
        appearanceOverride: normalizeAppearanceOverride(settings.appearanceOverride),
    };
}

// The host supplies shared settings when records in a saved group disagree.
export function reconcileGroupSettings(items, groups) {
    let nextItems = items;
    for (const group of groups.values()) {
        const host = items.get(group.hostId);
        if (!host)
            throw new Error('A D-Frame tab group has no host record');
        const hostOverride = normalizeAppearanceOverride(host.appearanceOverride);
        const serializedHostOverride = JSON.stringify(hostOverride);
        const headerVisible = host.headerVisible ?? true;
        const collapseEnabled = host.collapseEnabled ?? true;
        for (const id of group.tabs) {
            const frame = items.get(id);
            if (!frame)
                throw new Error('A D-Frame tab group refers to a missing frame record');
            if (JSON.stringify(frame.appearanceOverride ?? null) === serializedHostOverride &&
                (frame.headerVisible ?? true) === headerVisible &&
                (frame.collapseEnabled ?? true) === collapseEnabled)
                continue;
            if (nextItems === items)
                nextItems = new Map(items);
            nextItems.set(id, {
                ...frame,
                headerVisible,
                collapseEnabled,
                appearanceOverride: normalizeAppearanceOverride(hostOverride),
            });
        }
    }
    return nextItems;
}

export function detachedTabRecord(frame, tabLabel) {
    return {...frame, ...normalizeFrameSettings({...frame, headerTitle: tabLabel})};
}

export function updateTabSettings(items, groups, id, settings) {
    if (!items.has(id))
        return null;
    const groupSettings = Object.fromEntries([
        'headerVisible', 'tabPosition', 'appearanceOverride', 'collapseEnabled', 'collapseExpansionOverride',
    ]
        .filter(key => settings[key] !== undefined)
        .map(key => [key, settings[key]]));
    const ids = Object.keys(groupSettings).length
        ? (tabGroupFor(groups, id)?.tabs ?? [id])
        : [id];
    const next = new Map(items);
    for (const frameId of ids) {
        const frame = items.get(frameId);
        if (!frame)
            return null;
        const changes = frameId === id ? settings : groupSettings;
        const updated = {...frame, ...changes};
        next.set(frameId, {...updated, ...normalizeFrameSettings(updated)});
    }
    return next;
}

export function tabDropIndex(tabs, draggedId, targetId, after) {
    const from = tabs.indexOf(draggedId);
    const target = tabs.indexOf(targetId);
    if (from < 0 || target < 0)
        return null;
    const boundary = target + Number(after);
    return boundary - Number(from < boundary);
}

export function mergeTabGroups(groups, sourceId, targetId) {
    const source = tabGroupFor(groups, sourceId);
    const target = tabGroupFor(groups, targetId);
    if (!source || !target || source.hostId === target.hostId)
        return null;

    const tabs = [...target.tabs, ...source.tabs];
    const hostId = tabs.includes(0) ? 0 : target.hostId;
    const merged = {hostId, tabs, activeId: source.activeId};
    const next = new Map(groups);
    next.delete(source.hostId);
    next.delete(target.hostId);
    next.set(hostId, merged);
    return next;
}

export function mergeTabGroupsWithItems(items, groups, sourceId, targetId) {
    const nextGroups = mergeTabGroups(groups, sourceId, targetId);
    const destination = items.get(targetId);
    if (!nextGroups || !destination)
        return null;

    const group = tabGroupFor(nextGroups, targetId);
    if (!group || group.tabs.some(id => !items.has(id)))
        return null;

    const override = normalizeAppearanceOverride(destination.appearanceOverride);
    const nextItems = new Map(items);
    for (const id of group.tabs) {
        nextItems.set(id, {
            ...items.get(id),
            appearanceOverride: normalizeAppearanceOverride(override),
            headerVisible: destination.headerVisible ?? true,
            tabPosition: destination.tabPosition ?? 'top',
            collapseEnabled: destination.collapseEnabled ?? true,
            collapseExpansionOverride: destination.collapseExpansionOverride ?? null,
        });
    }
    return {items: nextItems, groups: nextGroups};
}

export function selectTab(groups, hostId, id) {
    const group = groups.get(hostId);
    if (!group?.tabs.includes(id) || group.activeId === id)
        return null;
    const next = new Map(groups);
    next.set(hostId, {...group, activeId: id});
    return next;
}

export function moveTab(groups, hostId, id, index) {
    const group = groups.get(hostId);
    const from = group?.tabs.indexOf(id) ?? -1;
    if (from < 0 || !Number.isInteger(index) || index < 0 || index >= group.tabs.length || index === from)
        return null;
    const tabs = group.tabs.slice();
    tabs.splice(from, 1);
    tabs.splice(index, 0, id);
    const next = new Map(groups);
    next.set(hostId, {...group, tabs});
    return next;
}

export function detachTabGroup(groups, hostId, id) {
    const group = groups.get(hostId);
    const from = group?.tabs.indexOf(id) ?? -1;
    if (from < 0 || group.tabs.length < 2)
        return null;

    const tabs = group.tabs.filter(tab => tab !== id);
    const nearby = tabs[Math.min(from, tabs.length - 1)];
    const nextHostId = group.hostId === id ? (tabs.includes(0) ? 0 : tabs[0]) : group.hostId;
    const next = new Map(groups);
    next.delete(group.hostId);
    next.set(nextHostId, {
        ...group,
        hostId: nextHostId,
        tabs,
        activeId: group.activeId === id ? nearby : group.activeId,
    });
    next.set(id, {hostId: id, tabs: [id], activeId: id});
    return next;
}

export function removeTab(groups, id) {
    const group = tabGroupFor(groups, id);
    if (!group || id === 0)
        return null;
    const tabs = group.tabs.filter(tab => tab !== id);
    const next = new Map(groups);
    next.delete(group.hostId);
    if (tabs.length === 0) {
        return next;
    } else if (tabs.length === 1) {
        next.set(tabs[0], {hostId: tabs[0], tabs, activeId: tabs[0]});
    } else {
        const hostId = group.hostId === id ? tabs[0] : group.hostId;
        const nearby = tabs[Math.min(group.tabs.indexOf(id), tabs.length - 1)];
        next.set(hostId, {
            ...group,
            hostId,
            tabs,
            activeId: group.activeId === id ? nearby : group.activeId,
        });
    }
    return next;
}
