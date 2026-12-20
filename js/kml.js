// =====================================================================
//  kml.js  -  loads KML/KMZ datasets, builds their style legend,
//             highlights clicked KML objects and reads their fields
// ---------------------------------------------------------------------
//  Legend: Cesium does not keep KML <Style> names after loading, so
//  objects are grouped by how they look (geometry + colour / icon).
//  Rows are named by styleLabels in config.js, else by the KML folder
//  most of the group sits in, else "Polygon style 1" etc.
//
//  Fields: Cesium ignores <SchemaData> (the format most CAD/GIS exports
//  use). Before loading, SchemaData is rewritten as <Data> so every
//  attribute reaches the info box. KMZ files are unpacked with JSZip
//  only when needed.
// =====================================================================

import { COLOURING, INFO_PANEL_KML } from "./config.js";
import { htmlToText, htmlTableFields, isBlank, normaliseName } from "./utils.js";

const JSZIP_URL = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm";
const now = () => Cesium.JulianDate.now();

function propValue(property, time) {
    if (property === undefined || property === null) return undefined;
    return typeof property.getValue === "function" ? property.getValue(time) : property;
}

function materialColor(material, time) {
    if (!material) return undefined;
    if (material.color !== undefined) return propValue(material.color, time);
    const value = propValue(material, time);
    return value && value.color;
}

function hex(color) {
    return color ? color.toCssHexString() : "none";
}

function imageUrl(image) {
    if (typeof image === "string") return image;
    if (image && typeof image.url === "string") return image.url;
    return "";
}

// ---- Loading ---------------------------------------------------------

// <SchemaData><SimpleData name="Layer">A-WALL</SimpleData></SchemaData>
//   -> <Data name="Layer"><value>A-WALL</value></Data>
// Returns the new KML text, or undefined when nothing needed changing.
export function convertSchemaData(text) {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) return undefined;
    const schemaNodes = [...doc.getElementsByTagNameNS("*", "SchemaData")];
    if (schemaNodes.length === 0) return undefined;

    schemaNodes.forEach(schemaData => {
        const parent = schemaData.parentNode;
        const ns = schemaData.namespaceURI || doc.documentElement.namespaceURI;
        [...schemaData.getElementsByTagNameNS("*", "SimpleData")].forEach(simple => {
            const data = doc.createElementNS(ns, "Data");
            data.setAttribute("name", simple.getAttribute("name") || "");
            const value = doc.createElementNS(ns, "value");
            value.textContent = simple.textContent;
            data.appendChild(value);
            parent.insertBefore(data, schemaData);
        });
        parent.removeChild(schemaData);
    });
    return new XMLSerializer().serializeToString(doc);
}

// Downloads the KML/KMZ once and returns what to hand to Cesium.
async function prepareKml(resource) {
    try {
        const buffer = await resource.fetchArrayBuffer();
        const bytes = new Uint8Array(buffer);
        const isKmz = bytes[0] === 0x50 && bytes[1] === 0x4B; // "PK" = zip

        if (isKmz) {
            const JSZip = (await import(JSZIP_URL)).default;
            const zip = await JSZip.loadAsync(buffer);
            const kmlFile = zip.file("doc.kml") || zip.file(/\.kml$/i)[0];
            if (kmlFile) {
                const fixed = convertSchemaData(await kmlFile.async("string"));
                if (fixed !== undefined) {
                    zip.file(kmlFile.name, fixed);
                    return await zip.generateAsync({ type: "blob" });
                }
            }
            return new Blob([buffer]);
        }

        const fixed = convertSchemaData(new TextDecoder().decode(bytes));
        return new Blob([fixed !== undefined ? fixed : buffer]);
    } catch (e) {
        console.warn("[KML] Could not pre-process, loading as-is", e);
        return resource;
    }
}

// Loads every KML (configs come from projects.js). Returns one "layer"
// per dataset: { index, name, config, dataSource, groups, ... }
export async function loadKmlDatasets(viewer, configs) {
    const results = await Promise.allSettled(configs.map(async config => {
        const resource = config.url
            ? new Cesium.Resource({ url: config.url })
            : await Cesium.IonResource.fromAssetId(config.assetId);
        const data = await prepareKml(resource);
        const dataSource = await Cesium.KmlDataSource.load(data, {
            camera: viewer.scene.camera,
            canvas: viewer.scene.canvas,
            clampToGround: !!config.clampToGround,
            sourceUri: resource // for relative links (icons, network links)
        });
        await viewer.dataSources.add(dataSource);
        return buildLayer(config, dataSource);
    }));

    const layers = [];
    results.forEach((result, i) => {
        if (result.status === "rejected") {
            console.error(`[KML] "${configs[i].name}" failed to load`, result.reason);
            return;
        }
        const layer = result.value;
        layer.index = layers.length;
        layers.push(layer);
        reportLegend(layer);
        reportFields(layer);
    });
    return layers;
}

// ---- Style groups (legend rows) --------------------------------------

function appearanceOf(entity, time) {
    if (entity.polygon) {
        const p = entity.polygon;
        const fill = propValue(p.fill, time) !== false ? materialColor(p.material, time) : undefined;
        const outline = propValue(p.outline, time) ? propValue(p.outlineColor, time) : undefined;
        return { kind: "Polygon", color: fill || outline, key: `Polygon fill ${hex(fill)} outline ${hex(outline)}` };
    }
    if (entity.polyline) {
        const c = materialColor(entity.polyline.material, time);
        return { kind: "Line", color: c, key: `Line ${hex(c)}` };
    }
    if (entity.billboard) {
        const url = imageUrl(propValue(entity.billboard.image, time));
        const file = url.startsWith("blob:") ? url : url.split("/").pop();
        const tint = propValue(entity.billboard.color, time);
        const tintKey = tint && !tint.equals(Cesium.Color.WHITE) ? ` ${hex(tint)}` : "";
        return { kind: "Icon", image: url, color: tint, key: `Icon ${file}${tintKey}` };
    }
    if (entity.point) {
        const c = propValue(entity.point.color, time);
        return { kind: "Point", color: c, key: `Point ${hex(c)}` };
    }
    if (entity.model) return { kind: "Model", key: "Model" };
    return undefined;
}

function mostCommon(values) {
    const counts = {};
    let best, bestCount = 0;
    values.forEach(v => {
        if (isBlank(v)) return;
        counts[v] = (counts[v] || 0) + 1;
        if (counts[v] > bestCount) { best = v; bestCount = counts[v]; }
    });
    return best;
}

function buildLayer(config, dataSource) {
    const time = now();
    const byKey = new Map();
    const groupOfEntity = new Map();
    const originalShow = new Map();

    dataSource.entities.values.forEach(entity => {
        const look = appearanceOf(entity, time);
        if (!look) return;
        let group = byKey.get(look.key);
        if (!group) {
            group = { ...look, entities: [] };
            byKey.set(look.key, group);
        }
        group.entities.push(entity);
        groupOfEntity.set(entity, group);
        originalShow.set(entity, entity.show);
    });

    const labels = config.styleLabels || {};
    const used = new Set();
    const kindCount = {};
    const groups = [...byKey.values()];
    groups.forEach(group => {
        kindCount[group.kind] = (kindCount[group.kind] || 0) + 1;
        let label = labels[group.key] ||
            mostCommon(group.entities.map(e => e.parent && e.parent.name)) ||
            `${group.kind} style ${kindCount[group.kind]}`;
        if (used.has(label)) label = `${label} (${group.kind}, ${hex(group.color)})`;
        used.add(label);
        group.label = label;
    });
    groups.sort((a, b) => a.label.localeCompare(b.label));

    return { name: config.name, project: config.project, config, dataSource, groups, groupOfEntity, originalShow };
}

function reportLegend(layer) {
    const lines = layer.groups.map(g => `    "${g.key}"  ->  ${g.label} (${g.entities.length})`);
    console.log(`[KML legend] ${layer.name}\n` + lines.join("\n"));
}

// ---- Filter -----------------------------------------------------------

// Style group id used by the legend filter.
export function kmlGroupId(layer, group) {
    return `${layer.index}::${group.key}`;
}

// shown: null = everything, otherwise a Set of kmlGroupId values.
export function applyKmlFilter(layers, shown) {
    layers.forEach(layer => {
        layer.groups.forEach(group => {
            const visible = shown === null || shown.has(kmlGroupId(layer, group));
            group.entities.forEach(entity => {
                entity.show = layer.originalShow.get(entity) !== false && visible;
            });
        });
    });
}

// ---- Picking and highlight -------------------------------------------

export function findKmlLayer(layers, entity) {
    return layers.find(layer => layer.dataSource.entities.contains(entity));
}

let highlighted = null;

export function highlightKmlEntity(entity) {
    clearKmlHighlight();
    const c = Cesium.Color.fromCssColorString(COLOURING.selectedColor);
    const saved = {};
    if (entity.polygon) {
        saved.polygonMaterial = entity.polygon.material;
        entity.polygon.material = new Cesium.ColorMaterialProperty(c.withAlpha(0.85));
    }
    if (entity.polyline) {
        saved.polylineMaterial = entity.polyline.material;
        entity.polyline.material = new Cesium.ColorMaterialProperty(c);
    }
    if (entity.point) {
        saved.pointColor = entity.point.color;
        entity.point.color = new Cesium.ConstantProperty(c);
    }
    if (entity.billboard) {
        saved.billboardScale = entity.billboard.scale;
        const scale = propValue(saved.billboardScale, now()) ?? 1.0;
        entity.billboard.scale = new Cesium.ConstantProperty(scale * 1.4);
    }
    highlighted = { entity, saved };
}

export function clearKmlHighlight() {
    if (!highlighted) return;
    const { entity, saved } = highlighted;
    if ("polygonMaterial" in saved) entity.polygon.material = saved.polygonMaterial;
    if ("polylineMaterial" in saved) entity.polyline.material = saved.polylineMaterial;
    if ("pointColor" in saved) entity.point.color = saved.pointColor;
    if ("billboardScale" in saved) entity.billboard.scale = saved.billboardScale;
    highlighted = null;
}

// ---- Fields (info box) -------------------------------------------------

// All attributes of a placemark: ExtendedData first, then name/value
// rows from tables in its description. [{ key, label, value }]
function collectFields(entity, time) {
    const fields = [];
    const seen = new Set();
    const add = (key, label, value) => {
        const n = normaliseName(key);
        if (seen.has(n)) return;
        seen.add(n);
        fields.push({ key, label, value });
    };

    const extended = entity.kml && entity.kml.extendedData;
    if (extended) {
        Object.entries(extended).forEach(([key, item]) => {
            add(key, (item && item.displayName) || key, item ? item.value : "");
        });
    }

    const description = propValue(entity.description, time);
    const tableRows = htmlTableFields(description);
    tableRows.forEach(([name, value]) => add(name, name, value));
    if (tableRows.length === 0 && fields.length === 0) {
        const text = htmlToText(description);
        if (text) add("Description", "Description", text);
    }
    return fields;
}

// Everything the KML field definitions in config.js can use.
export function kmlContext(layer, entity) {
    const time = now();
    const fields = collectFields(entity, time);
    const byNormalised = new Map();
    fields.forEach(f => {
        [f.key, f.label].forEach(name => {
            const n = normaliseName(name);
            if (!byNormalised.has(n)) byNormalised.set(n, f);
        });
    });
    const used = new Set();

    function get(names) {
        for (const name of [].concat(names || [])) {
            const field = byNormalised.get(normaliseName(name));
            if (field && !isBlank(field.value)) {
                used.add(field);
                return field.value;
            }
        }
        return undefined;
    }

    const ancestors = [];
    for (let p = entity.parent; p; p = p.parent) ancestors.unshift(p);
    const folderNames = ancestors.map(a => a.name).filter(n => !isBlank(n));
    const parent = entity.parent;
    const group = layer.groupOfEntity.get(entity);

    return {
        entity, layer, fields, used, get,
        entityName: entity.name,
        documentName: ancestors.length ? ancestors[0].name : undefined,
        // The direct folder, unless the object sits straight in the document.
        folderName: parent && parent.parent ? parent.name : undefined,
        folderPath: folderNames.join(" \u203A "),
        geometryType: group ? (group.kind === "Icon" ? "Point" : group.kind) : undefined,
        legendLabel: group ? group.label : undefined,
        datasetName: layer.name,
        projectName: layer.project
    };
}

// Console: which attribute names this KML has, and which ones the
// info box fields matched. Use it to tune INFO_PANEL_KML in config.js.
function reportFields(layer) {
    const time = now();
    const names = new Map();
    layer.dataSource.entities.values.slice(0, 500).forEach(entity => {
        if (!layer.groupOfEntity.has(entity)) return;
        collectFields(entity, time).forEach(f => {
            if (!names.has(normaliseName(f.key))) names.set(normaliseName(f.key), f.label);
        });
    });

    const matches = INFO_PANEL_KML.fields.map(field => {
        const candidates = field.properties || [];
        const hit = candidates.find(c => names.has(normaliseName(c)));
        if (hit) return `    ${field.label} <- ${names.get(normaliseName(hit))}`;
        if (field.value) return `    ${field.label} <- (value function)`;
        return `    ${field.label} <- ${field.fallback ? "no match: uses fallback" : "no match: shows NA"}`;
    });

    console.log(
        `[KML fields] ${layer.name}\n  attributes found: ` +
        (names.size ? [...names.values()].join(", ") : "(none)") +
        "\n" + matches.join("\n"));
}
