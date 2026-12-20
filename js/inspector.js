// =====================================================================
//  inspector.js  -  click to select; the info box
// ---------------------------------------------------------------------
//  3D objects : INFO_PANEL_3D fields, Shared parameters (or NA), then
//               all remaining properties (collapsible). Details come from
//               the tile and from Cesium ion (ionElements.js).
//  KML objects: INFO_PANEL_KML fields, then all remaining KML data
//               (collapsible).
//  Missing values show MISSING_VALUE ("NA").
// =====================================================================

import { INFO_PANEL_3D, INFO_PANEL_KML, MISSING_VALUE } from "./config.js";
import { state } from "./state.js";
import { sourceNameOf, classify } from "./categories.js";
import { refreshStyles } from "./tilesets.js";
import { findKmlLayer, highlightKmlEntity, clearKmlHighlight, kmlContext } from "./kml.js";
import { elementIdOf, lookupEnabled, fetchElement } from "./ionElements.js";
import { el, normaliseName, isBlank, displayValue } from "./utils.js";

export function createInspector(viewer, adapters, kmlLayers) {
    const adapterByTileset = new Map(adapters.map(a => [a.tileset, a]));

    // ---- Panel ---------------------------------------------------------
    const panel = el("div", "cv-panel cv-info");
    const header = el("div", "cv-info-header");
    const title = el("span", "cv-info-title", "Select an object");
    const close = el("button", "cv-info-close", "\u00D7"); // multiplication sign
    close.title = "Close";
    close.setAttribute("aria-label", "Close");
    const body = el("div", "cv-info-body");
    header.append(title, close);
    panel.append(header, body);
    viewer.container.append(panel);

    function showMessage(text) {
        title.textContent = text;
        body.replaceChildren();
    }

    function addRow(container, label, value, mono) {
        const row = el("div", "cv-row");
        const text = displayValue(value);
        row.append(
            el("div", "cv-label", label),
            el("div", "cv-value" + (mono ? " cv-mono" : "") + (text ? "" : " cv-na"), text || MISSING_VALUE));
        container.append(row);
    }

    function addSection(rows, subtitle) {
        if (subtitle) body.append(el("div", "cv-subtitle", subtitle));
        const section = el("div", "cv-section");
        rows.forEach(([label, value, mono]) => addRow(section, label, value, mono));
        body.append(section);
    }

    function addCollapsible(summary, rows, max) {
        if (rows.length === 0) return;
        const details = el("details", "cv-details");
        details.append(el("summary", null, `${summary} (${rows.length})`));
        rows.slice(0, max).forEach(([label, value]) => addRow(details, label, value));
        if (rows.length > max) addRow(details, "More", `${rows.length - max} not shown`);
        body.append(details);
    }

    // Evaluates config field definitions against a context.
    function fieldRows(fields, ctx) {
        return fields.map(field => {
            let value = field.value ? field.value(ctx) : ctx.get(field.properties);
            if (isBlank(value) && field.fallback) value = field.fallback(ctx);
            if (!isBlank(value) && field.format) value = field.format(value);
            return [field.label, value, field.mono];
        });
    }

    // ---- Selection -----------------------------------------------------
    function clearSelection() {
        const previous = state.selectedFeature;
        state.selectedFeature = null;
        if (previous) refreshStyles(adapters, [previous.tileset]);
        if (state.selectedEntity) {
            clearKmlHighlight();
            state.selectedEntity = null;
        }
    }

    close.addEventListener("click", () => {
        clearSelection();
        showMessage("Select an object");
    });

    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction(movement => {
        // The section tool uses this click (placing a plane, ending a drag).
        if (state.sectionPlacing || performance.now() < (state.ignoreClickUntil || 0)) return;
        // Look through see-through section fills to the object behind;
        // a click on a section handle selects nothing.
        const picks = viewer.scene.drillPick(movement.position, 5);
        if (picks[0] && picks[0].id && picks[0].id.cvSection && picks[0].id.cvSection.kind !== "fill") return;
        const picked = picks.find(p => !(p && p.id && p.id.cvSection));
        clearSelection();
        if (picked && picked.tileset && typeof picked.getProperty === "function") {
            select3d(picked);
        } else if (picked && picked.id instanceof Cesium.Entity) {
            selectKml(picked.id);
        } else {
            showMessage("No object selected");
        }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    // ---- 3D object -----------------------------------------------------
    // The box opens at once with what the tile itself holds, then fills
    // in when the element details arrive from Cesium ion.
    function select3d(feature) {
        const adapter = adapterByTileset.get(feature.tileset);
        if (!adapter) {
            showMessage("No metadata");
            return;
        }
        state.selectedFeature = feature;
        refreshStyles(adapters, [feature.tileset]);

        const elementId = elementIdOf(feature);
        if (!elementId || !lookupEnabled(adapter)) {
            render3d(adapter, feature, null, null);
            return;
        }

        render3d(adapter, feature, null, "Loading details from Cesium ion\u2026");
        fetchElement(adapter.config.assetId, elementId)
            .then(element => {
                if (state.selectedFeature === feature) render3d(adapter, feature, element, null);
            })
            .catch(error => {
                console.warn("[Element properties] lookup failed", error);
                if (state.selectedFeature === feature) {
                    render3d(adapter, feature, null,
                        `Details could not be loaded from Cesium ion (${error.message}).`);
                }
            });
    }

    function render3d(adapter, feature, element, note) {
        const ctx = build3dContext(adapter, feature, element);
        title.textContent = displayValue(INFO_PANEL_3D.title(ctx)) || "Object";
        body.replaceChildren();
        if (note) body.append(el("div", "cv-note", note));

        addSection(fieldRows(INFO_PANEL_3D.fields, ctx));

        const shared = [];
        (INFO_PANEL_3D.sharedParameters || []).forEach(name => {
            const value = ctx.get([name]);
            if (!isBlank(value)) shared.push([name, value]);
        });
        if (shared.length) {
            addSection(shared, "Shared parameters");
        } else {
            body.append(el("div", "cv-subtitle", "Shared parameters"));
            body.append(el("div", "cv-row cv-na", MISSING_VALUE));
        }

        const rest = ctx.allProperties.filter(p => !ctx.used.has(p)).map(p => [p.label, p.value]);
        addCollapsible("All properties", rest, INFO_PANEL_3D.maxAllProperties);
    }

    // Everything the 3D field definitions in config.js can use.
    // Properties come from the tile first, then from the ion element.
    function build3dContext(adapter, feature, element) {
        const allProperties = [];
        const byFull = new Map();  // normalised full name -> property
        const byShort = new Map(); // normalised part after the last "." -> property
        const used = new Set();

        function addProperty(key, value) {
            const p = { key, label: key, value };
            allProperties.push(p);
            const full = normaliseName(key);
            const short = normaliseName(String(key).split(".").pop());
            if (!byFull.has(full)) byFull.set(full, p);
            if (!byShort.has(short)) byShort.set(short, p);
        }

        // Tile properties, with ids turned into names where a list exists.
        let ids = [];
        try { ids = feature.getPropertyIds() || []; } catch (e) { ids = []; }
        ids.forEach(id => {
            let value;
            try { value = feature.getProperty(id); } catch (e) { value = undefined; }
            const lookup = adapter.idLookups[id];
            if (lookup && lookup[String(value)] !== undefined) value = lookup[String(value)];
            addProperty(id, value);
        });

        if (element) element.properties.forEach(p => addProperty(p.key, p.value));

        function get(names) {
            for (const name of [].concat(names || [])) {
                const n = normaliseName(name);
                const p = byFull.get(n) || byShort.get(n);
                if (p && !isBlank(p.value)) {
                    used.add(p);
                    return p.value;
                }
            }
            return undefined;
        }

        // Already shown as the Category row.
        [adapter.classProperty, "Category"].forEach(name => {
            if (!name) return;
            allProperties.forEach(p => { if (normaliseName(p.key) === normaliseName(name)) used.add(p); });
        });

        const sourceName = sourceNameOf(adapter, feature);
        return {
            feature, adapter, element, allProperties, used, get,
            tilesetName: adapter.name,
            projectName: adapter.config.project,
            assetId: adapter.config.assetId,
            elementLabel: element ? element.label : undefined,
            sourceSystem: adapter.sourceSystem,
            sourceName,
            className: classify(adapter, sourceName).name,
            get modelName() {
                return get(["model", "Model Name", "Document", "File Name", "Source File"]);
            }
        };
    }

    // ---- KML object ----------------------------------------------------
    function selectKml(entity) {
        const layer = findKmlLayer(kmlLayers, entity);
        if (!layer) {
            showMessage("No metadata");
            return;
        }
        state.selectedEntity = entity;
        highlightKmlEntity(entity);

        const ctx = kmlContext(layer, entity);
        title.textContent = displayValue(INFO_PANEL_KML.title(ctx)) || "KML object";
        body.replaceChildren();

        addSection(fieldRows(INFO_PANEL_KML.fields, ctx));

        const rest = [
            ["Dataset", ctx.datasetName],
            ["Legend", ctx.legendLabel],
            ["Folder", ctx.folderPath],
            ...ctx.fields.filter(f => !ctx.used.has(f)).map(f => [f.label, f.value])
        ].filter(([, v]) => !isBlank(v));
        addCollapsible("All KML data", rest, 100);
    }

    // Clears the selection when its data is hidden by the view toggle.
    function viewChanged(mode) {
        const hide3d = mode === "2d" && state.selectedFeature;
        const hideKml = mode === "3d" && state.selectedEntity;
        if (hide3d || hideKml) {
            clearSelection();
            showMessage("Select an object");
        }
    }

    return { viewChanged };
}
