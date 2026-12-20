// =====================================================================
//  categories.js  -  works out the standard class of each 3D object
// ---------------------------------------------------------------------
//  Tilesets store categories in one of three ways ("structures"):
//   A  Category ids on each object, with the id -> name lists in the
//      tileset metadata (categoryIds / categoryNames).
//   B  The category name written on each object (a property such as
//      "Category" or "IfcClass"), found automatically or set with
//      classProperty in config.js.
//   C  No category information: everything is coloured "Other".
//  An "adapter" per tileset hides these differences from the rest of
//  the code.
// =====================================================================

import {
    STANDARD_CLASSES, OTHER_CLASS, CATEGORY_OVERRIDES,
    CLASS_PROPERTY_CANDIDATES, COLOURING, PERFORMANCE
} from "./config.js";
import { normaliseName, isBlank } from "./utils.js";
import { requestRefresh } from "./state.js";

function makeClass(name, css) {
    return {
        name,
        color: Cesium.Color.fromCssColorString(css).withAlpha(COLOURING.alpha)
    };
}

export const classList = STANDARD_CLASSES.map(c => ({
    ...makeClass(c.name, c.color),
    keywords: c.keywords.map(normaliseName)
}));

export const otherClass = makeClass(OTHER_CLASS.name, OTHER_CLASS.color);

const classByName = {};
[...classList, otherClass].forEach(c => { classByName[c.name] = c; });

// Source category name -> standard class.
function matchClass(tilesetName, sourceName) {
    const overrides = CATEGORY_OVERRIDES[tilesetName];
    if (overrides && overrides[sourceName] !== undefined) {
        return classByName[overrides[sourceName]] || otherClass;
    }
    const key = normaliseName(sourceName);
    return classList.find(c => c.keywords.some(k => key.includes(k))) || otherClass;
}

// ---- Structure A: id lists stored in the tileset metadata -----------

function readTilesetList(tileset, propertyId) {
    try {
        const md = tileset.metadata;
        if (!Cesium.defined(md) || !md.hasProperty(propertyId)) return undefined;
        return md.getProperty(propertyId);
    } catch (e) {
        return undefined;
    }
}

function buildIdLookup(tileset, idProperty, nameProperty) {
    const ids = readTilesetList(tileset, idProperty);
    const names = readTilesetList(tileset, nameProperty);
    if (!ids || !names || ids.length === 0) return undefined;
    const lookup = {};
    for (let i = 0; i < ids.length; i++) lookup[String(ids[i])] = names[i];
    return lookup;
}

// ---- Adapter: one per tileset ---------------------------------------

export function createAdapter(config, tileset) {
    const adapter = {
        name: config.name,
        config,
        tileset,
        enabled: config.colourByCategory !== false,
        sourceSystem: config.sourceSystem || "Revit",
        structure: "C - no category information found yet",
        classProperty: config.classProperty, // undefined = detect
        detectionTries: 0,
        idLookups: {},   // property id -> { id: name }
        classCache: {},  // source name -> standard class
        sourceNames: {}  // source name -> standard class name
    };

    // Model names are useful in the info box whatever the structure.
    const modelLookup = buildIdLookup(tileset, "modelIds", "modelNames");
    if (modelLookup) adapter.idLookups.model = modelLookup;

    const categoryLookup = buildIdLookup(tileset, "categoryIds", "categoryNames");
    if (categoryLookup && !config.classProperty) {
        adapter.structure = "A - ids in tileset metadata";
        adapter.classProperty = "category";
        adapter.idLookups.category = categoryLookup;
        const subLookup = buildIdLookup(tileset, "subcategoryIds", "subcategoryNames");
        if (subLookup) adapter.idLookups.subcategory = subLookup;
        // All categories are known up front for this structure.
        Object.values(categoryLookup).forEach(name => classify(adapter, name));
    } else if (config.classProperty) {
        adapter.structure = "B - name on each object (classProperty in config.js)";
    }
    return adapter;
}

// Structure B: find which property holds the category name.
function detectClassProperty(adapter, feature) {
    if (adapter.detectionTries >= PERFORMANCE.maxDetectionTries) {
        adapter.classProperty = null; // give up: Structure C
        return;
    }
    adapter.detectionTries++;
    let ids;
    try { ids = feature.getPropertyIds(); } catch (e) { return; }
    if (!ids || ids.length === 0) return;

    const byNormalised = {};
    ids.forEach(id => { byNormalised[normaliseName(id)] = id; });

    for (const candidate of CLASS_PROPERTY_CANDIDATES) {
        const id = byNormalised[normaliseName(candidate)];
        if (id === undefined) continue;
        if (isBlank(feature.getProperty(id))) continue;
        adapter.classProperty = id;
        adapter.structure = "B - name on each object";
        requestRefresh();
        return;
    }
}

// Category name of one object, as written in its own tileset.
export function sourceNameOf(adapter, feature) {
    if (!feature || typeof feature.getProperty !== "function") return undefined;
    if (adapter.classProperty === undefined) detectClassProperty(adapter, feature);
    if (!adapter.classProperty) return undefined;

    let value;
    try { value = feature.getProperty(adapter.classProperty); } catch (e) { return undefined; }
    if (isBlank(value)) return undefined;

    const key = String(value);
    const lookup = adapter.idLookups[adapter.classProperty];
    return lookup ? (lookup[key] || key) : key;
}

// Source category name -> standard class (remembered per tileset).
export function classify(adapter, sourceName) {
    if (sourceName === undefined) return otherClass;
    let cls = adapter.classCache[sourceName];
    if (cls === undefined) {
        cls = matchClass(adapter.name, sourceName);
        adapter.classCache[sourceName] = cls;
        adapter.sourceNames[sourceName] = cls.name;
        requestRefresh(); // a new category appeared
    }
    return cls;
}

export function classOf(adapter, feature) {
    return classify(adapter, sourceNameOf(adapter, feature));
}

// Standard classes found so far across all tilesets, in config order,
// "Other" last. count = number of source categories in the class.
export function classesInUse(adapters) {
    const counts = {};
    adapters.forEach(adapter => {
        if (!adapter.enabled) return;
        Object.values(adapter.sourceNames).forEach(name => {
            counts[name] = (counts[name] || 0) + 1;
        });
    });
    const ordered = classList
        .filter(c => counts[c.name])
        .map(c => ({ cls: c, count: counts[c.name] }));
    if (counts[otherClass.name]) {
        ordered.push({ cls: otherClass, count: counts[otherClass.name] });
    }
    return ordered;
}

// Console report: which source categories went into which class.
// Use it to tune keywords and CATEGORY_OVERRIDES in config.js.
const lastReport = {};
export function reportMapping(adapters) {
    adapters.forEach(adapter => {
        const groups = {};
        Object.entries(adapter.sourceNames).forEach(([source, className]) => {
            (groups[className] = groups[className] || []).push(source);
        });
        const lines = Object.keys(groups).sort().map(className =>
            "    " + className + " <- " + groups[className].sort().join(", "));
        const report =
            "[Colour mapping] " + adapter.name +
            "\n  structure: " + adapter.structure +
            "\n  property : " + (adapter.classProperty || "(none)") +
            (adapter.enabled ? "" : "\n  colourByCategory is false - original materials kept") +
            (lines.length ? "\n" + lines.join("\n") : "");
        if (lastReport[adapter.name] !== report) {
            lastReport[adapter.name] = report;
            console.log(report);
        }
    });
}
