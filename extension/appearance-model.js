// SPDX-License-Identifier: MIT

// The header and tab surfaces inherit the frame colors in the current UI.
// Their explicit defaults make each role independently customizable later.
export const DEFAULT_APPEARANCE = Object.freeze({
    colors: Object.freeze({
        frameBackground: '#232831',
        frameBorder: '#495463',
        frameText: '#f0f3f8',
        headerBackground: '#232831',
        headerText: '#f0f3f8',
        headerDivider: '#414750',
        dragHandleText: '#a7b5c8',
        dropBackground: '#2a384c',
        accent: '#9ac4ff',
        tabDropBackground: '#293b34',
        tabDropAccent: '#b6e3a8',
        buttonHoverBackground: '#ebf4ff',
        tabBackground: '#232831',
        tabText: '#b0b2b8',
        tabSelectedBackground: '#342f35',
        tabSelectedText: '#ffffff',
        dropHintBackground: '#31503a',
        dropHintText: '#f2ffe9',
        bodyText: '#f0f3f8',
        itemLabelText: '#f0f3f8',
        itemHoverBackground: '#ebf4ff',
        itemSelectedBackground: '#425f88',
        itemSelectedText: '#ffffff',
        footerHandleText: '#a7b5c8',
        footerHandleHoverBackground: '#ebf4ff',
        statusText: '#c4cfdd',
    }),
    frameOpacity: 100,
    iconOpacity: 100,
    imageThumbnails: false,
});

// Presets only replace global colors. All values use the existing v1 fields.
export const LIGHT_COLORS = Object.freeze({
    frameBackground: '#f6f7fa',
    frameBorder: '#8794a8',
    frameText: '#1b2739',
    headerBackground: '#edf1f7',
    headerText: '#162235',
    headerDivider: '#ccd4e0',
    dragHandleText: '#425775',
    dropBackground: '#daeaff',
    accent: '#145cb0',
    tabDropBackground: '#d8efdf',
    tabDropAccent: '#18653a',
    buttonHoverBackground: '#345881',
    tabBackground: '#edf1f7',
    tabText: '#40516a',
    tabSelectedBackground: '#caddf8',
    tabSelectedText: '#112f58',
    dropHintBackground: '#225939',
    dropHintText: '#ffffff',
    bodyText: '#263850',
    itemLabelText: '#1b2739',
    itemHoverBackground: '#345881',
    itemSelectedBackground: '#245b9d',
    itemSelectedText: '#ffffff',
    footerHandleText: '#425775',
    footerHandleHoverBackground: '#345881',
    statusText: '#40516a',
});

// The current CSS uses alpha for hover fills. Keep those baseline state
// strengths while frameOpacity scales all surface fills together.
export const DEFAULT_SURFACE_ALPHA = Object.freeze({
    buttonHoverBackground: 0.13,
    itemHoverBackground: 0.13,
    footerHandleHoverBackground: 0.28,
});

const COLOR_KEYS = Object.keys(DEFAULT_APPEARANCE.colors);
const OPACITY_KEYS = ['frameOpacity', 'iconOpacity'];
const SURFACE_KEYS = new Set([
    'frameBackground', 'headerBackground', 'dropBackground', 'tabDropBackground',
    'buttonHoverBackground', 'tabBackground', 'tabSelectedBackground', 'dropHintBackground',
    'itemHoverBackground', 'itemSelectedBackground',
    'footerHandleHoverBackground',
]);

function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasValues(appearance) {
    return Boolean(appearance && (
        Object.keys(appearance).some(key => key !== 'colors') ||
        Object.keys(appearance.colors ?? {}).length > 0
    ));
}

export function validateAppearance(value) {
    if (!isRecord(value))
        return {};

    const result = {};
    if (isRecord(value.colors)) {
        const colors = {};
        for (const key of COLOR_KEYS) {
            if (!Object.hasOwn(value.colors, key))
                continue;
            const color = value.colors[key];
            colors[key] = typeof color === 'string' && color.length === 7 && /^#[\da-f]{6}$/i.test(color)
                ? color.toLowerCase()
                : DEFAULT_APPEARANCE.colors[key];
        }
        if (Object.keys(colors).length)
            result.colors = colors;
    }

    if (typeof value.imageThumbnails === 'boolean')
        result.imageThumbnails = value.imageThumbnails;
    for (const key of OPACITY_KEYS) {
        if (!Object.hasOwn(value, key))
            continue;
        const opacity = value[key];
        result[key] = typeof opacity === 'number' && Number.isFinite(opacity)
            ? Math.max(0, Math.min(100, Math.round(opacity)))
            : DEFAULT_APPEARANCE[key];
    }
    return result;
}

export function normalizeAppearanceOverride(value) {
    const normalized = validateAppearance(value);
    return hasValues(normalized) ? normalized : null;
}

export function readGlobalAppearance(savedState) {
    if (!isRecord(savedState))
        return null;
    return normalizeAppearanceOverride(savedState.appearance);
}

export function withGlobalAppearance(savedState, appearance) {
    const result = isRecord(savedState) ? {...savedState} : {};
    delete result.appearance;
    const normalized = normalizeAppearanceOverride(appearance);
    if (normalized)
        result.appearance = normalized;
    return result;
}

export function mergeAppearance(current, patch) {
    const base = validateAppearance(current);
    const changes = validateAppearance(patch);
    const merged = {...base, ...changes};
    if (base.colors || changes.colors) {
        merged.colors = {...(base.colors ?? {}), ...(changes.colors ?? {})};
    }
    return normalizeAppearanceOverride(merged);
}

export function updateAppearanceOverrideField(current, key, value) {
    const updated = validateAppearance(current);
    if (COLOR_KEYS.includes(key)) {
        const colors = {...(updated.colors ?? {})};
        if (value === null) {
            delete colors[key];
        } else {
            colors[key] = validateAppearance({colors: {[key]: value}}).colors[key];
        }
        if (Object.keys(colors).length)
            updated.colors = colors;
        else
            delete updated.colors;
    } else if (key === 'imageThumbnails') {
        if (typeof value === 'boolean')
            updated[key] = value;
        else
            delete updated[key];
    } else if (OPACITY_KEYS.includes(key)) {
        if (value === null) {
            delete updated[key];
        } else {
            updated[key] = validateAppearance({[key]: value})[key];
        }
    } else {
        throw new Error(`Unknown D-Frame appearance field: ${key}`);
    }
    return normalizeAppearanceOverride(updated);
}

export function getEffectiveAppearance(frameId, globalAppearance, frameRecords) {
    const record = typeof frameRecords?.get === 'function'
        ? frameRecords.get(frameId)
        : frameRecords?.[frameId];
    const global = validateAppearance(globalAppearance);
    const override = validateAppearance(record?.appearanceOverride);
    return {
        colors: {
            ...DEFAULT_APPEARANCE.colors,
            ...(global.colors ?? {}),
            ...(override.colors ?? {}),
        },
        frameOpacity: override.frameOpacity ?? global.frameOpacity ?? DEFAULT_APPEARANCE.frameOpacity,
        imageThumbnails: override.imageThumbnails ?? global.imageThumbnails ?? DEFAULT_APPEARANCE.imageThumbnails,
        iconOpacity: override.iconOpacity ?? global.iconOpacity ?? DEFAULT_APPEARANCE.iconOpacity,
    };
}

function colorWithAlpha(color, alpha) {
    if (alpha >= 1)
        return color;
    const components = color.slice(1).match(/.{2}/g).map(component => Number.parseInt(component, 16));
    return `rgba(${components.join(', ')}, ${Number(alpha.toFixed(4))})`;
}

// Surface alpha is encoded in background colors; opacity is never applied to
// the D-Frame root, so labels and controls stay opaque. Icon opacity is
// a separate value consumed only by the .gdf-item-icon CSS rule.
export function appearanceCssVariables(value) {
    const appearance = validateAppearance(value);
    const colors = {...DEFAULT_APPEARANCE.colors, ...(appearance.colors ?? {})};
    const frameAlpha = (appearance.frameOpacity ?? DEFAULT_APPEARANCE.frameOpacity) / 100;
    const declarations = Object.entries(colors).map(([key, color]) => {
        const baseAlpha = DEFAULT_SURFACE_ALPHA[key] ?? 1;
        const alpha = SURFACE_KEYS.has(key) ? baseAlpha * frameAlpha : 1;
        const cssKey = key.replace(/[A-Z]/g, character => `-${character.toLowerCase()}`);
        return `--gdf-${cssKey}: ${colorWithAlpha(color, alpha)};`;
    });
    declarations.push('--gdf-icon-opacity: ' +
        `${(appearance.iconOpacity ?? DEFAULT_APPEARANCE.iconOpacity) / 100};`);
    // The content sections carry their own alpha backgrounds. Keeping the
    // window and duplicate footer track transparent avoids stacking alpha.
    declarations.push('--gdf-window-background: transparent;');
    return declarations.join('\n');
}
