// SPDX-License-Identifier: MIT

export function orderIcons(uris, savedOrder = []) {
    const remaining = new Set(uris);
    return [...savedOrder.filter(uri => remaining.delete(uri)), ...remaining];
}

export function moveIcon(uris, source, target, after) {
    const from = uris.indexOf(source);
    const to = uris.indexOf(target);
    if (source === target || from < 0 || to < 0)
        return null;

    const boundary = to + Number(after);
    const index = boundary - Number(from < boundary);
    if (index === from)
        return null;

    const next = uris.slice();
    next.splice(from, 1);
    next.splice(index, 0, source);
    return next;
}

export function iconDropPosition(tiles, x, y, rtl) {
    let previous;
    for (const tile of tiles) {
        if (y < tile.y)
            break;
        if (y < tile.y + tile.height && (rtl ? x >= tile.x : x < tile.x + tile.width)) {
            const pastCenter = x >= tile.x + tile.width / 2;
            return {uri: tile.uri, after: rtl ? !pastCenter : pastCenter};
        }
        previous = tile;
    }
    if (previous)
        return {uri: previous.uri, after: true};
    return tiles.length ? {uri: tiles[0].uri, after: false} : null;
}
