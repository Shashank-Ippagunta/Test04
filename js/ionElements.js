// =====================================================================
//  ionElements.js  -  full Revit properties of a 3D element, read live
//                     from the Cesium ion Asset Elements API
// ---------------------------------------------------------------------
//  Revit models tiled by Cesium ion keep only a few properties on each
//  3D object (element id, category, model). Everything else (Family,
//  Type, Revit Element ID, IfcGUID, Level, Volume, shared parameters)
//  is held by Cesium ion and fetched here when an element is clicked:
//    GET https://api.cesium.com/v1/assets/<assetId>/elements/<elementId>
//  Results are cached, so clicking the same element again is instant.
// =====================================================================

import { CESIUM_ION_TOKEN, ION_ELEMENTS } from "./config.js";
import { isBlank } from "./utils.js";

const cache = new Map();          // "<assetId>:<elementId>" -> Promise
const reportedAssets = new Set(); // assets whose property names were logged

// The element id stored on a 3D object, or undefined.
export function elementIdOf(feature) {
    try {
        const value = feature.getProperty(ION_ELEMENTS.idProperty);
        return isBlank(value) ? undefined : String(value);
    } catch (e) {
        return undefined;
    }
}

// Can this tileset use the lookup? (Cesium ion asset, not switched off)
export function lookupEnabled(adapter) {
    return ION_ELEMENTS.enabled &&
        adapter.config.elementLookup !== false &&
        !adapter.config.url &&
        adapter.config.assetId !== undefined;
}

// Resolves to { label, properties: [{ key, label, value }] }.
// key is the full name, e.g. "IFC Parameters.IfcGUID".
export function fetchElement(assetId, elementId) {
    const cacheKey = `${assetId}:${elementId}`;
    if (!cache.has(cacheKey)) {
        const url = `${ION_ELEMENTS.apiUrl}/v1/assets/${assetId}/elements/${encodeURIComponent(elementId)}`;
        const request = fetch(url, { headers: { Authorization: "Bearer " + CESIUM_ION_TOKEN } })
            .then(response => {
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                return response.json();
            })
            .then(data => toElement(assetId, data))
            .catch(error => {
                cache.delete(cacheKey); // allow a retry on the next click
                throw error;
            });
        cache.set(cacheKey, request);
    }
    return cache.get(cacheKey);
}

function toElement(assetId, data) {
    const raw = (data && data.properties) || {};
    const properties = Object.entries(raw).map(([key, item]) => {
        let value = item;
        if (item && typeof item === "object") {
            value = item.displayValue !== undefined ? item.displayValue : item.value;
        }
        return { key, label: key, value };
    });

    if (!reportedAssets.has(assetId)) {
        reportedAssets.add(assetId);
        console.log(`[Element properties] ion asset ${assetId} - names available for the info box:\n    ` +
            properties.map(p => p.key).join("\n    "));
    }
    return { label: data && data.label, properties };
}
