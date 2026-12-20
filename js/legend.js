// =====================================================================
//  legend.js  -  legend panel with a 3D | KML toggle, and the filter
// ---------------------------------------------------------------------
//  3D legend : standard category classes across all tilesets.
//  KML legend: style groups of the KML in the project picked in
//              "Navigate To" (all KML when no project is picked).
//
//  Filtering (works the same in both legends):
//    click a row         show / hide that category
//    double-click a row  show only that category
//    Show all / Hide all links above the rows
//    the dropdown        "All", one category only, or "Custom" when
//                        several are picked in the legend
//  The 3D | 2D | All view toggle (navigation.js) also sets the legend:
//  3D -> 3D legend, 2D -> KML legend, All -> use these buttons.
// =====================================================================

import { state, onRefresh } from "./state.js";
import { classesInUse, otherClass } from "./categories.js";
import { refreshStyles } from "./tilesets.js";
import { applyKmlFilter, kmlGroupId } from "./kml.js";
import { el } from "./utils.js";

export function createLegend(viewer, adapters, kmlLayers) {
    const filter = el("select", "cv-control cv-filter");

    const panel = el("div", "cv-panel cv-legend");
    const header = el("div", "cv-legend-header");
    const title = el("span", "cv-legend-title");
    const toggle = el("div", "cv-toggle");
    const btn3d = el("button", null, "3D");
    const btnKml = el("button", null, "KML");
    toggle.append(btn3d, btnKml);
    header.append(title, toggle);

    const actions = el("div", "cv-legend-actions");
    const showAll = el("button", "cv-link", "Show all");
    const hideAll = el("button", "cv-link", "Hide all");
    const status = el("span", "cv-legend-status");
    actions.append(showAll, hideAll, status);

    const list = el("div", "cv-legend-list");
    const hint = el("div", "cv-legend-hint", "Click: show / hide \u00B7 Double-click: only this");
    panel.append(header, actions, list, hint);
    viewer.container.append(filter, panel);

    btn3d.addEventListener("click", () => setLegendMode("3d"));
    btnKml.addEventListener("click", () => setLegendMode("kml"));

    // ---- The two legends, described the same way ----------------------
    // items(): [{ id, label, swatch() }]; filter get/set; apply() redraws the map.
    const modes = {
        "3d": {
            title: "Category Legend",
            allLabel: "All Categories",
            empty: "No categories found yet",
            items: () => classesInUse(adapters).map(({ cls, count }) => ({
                id: cls.name,
                label: cls === otherClass ? `Other categories (${count})` : cls.name,
                optionLabel: cls.name,
                swatch: () => colourSwatch(cls.color)
            })),
            getFilter: () => state.classFilter,
            setFilter: f => { state.classFilter = f; },
            apply: () => refreshStyles(adapters)
        },
        "kml": {
            title: "KML Legend",
            allLabel: "All Styles",
            empty: "No KML loaded",
            items: () => {
                const layers = legendKmlLayers();
                const out = [];
                layers.forEach(layer => layer.groups.forEach(group => out.push({
                    id: kmlGroupId(layer, group),
                    heading: layers.length > 1 ? layer.name : undefined,
                    label: `${group.label} (${group.entities.length})`,
                    optionLabel: layers.length > 1 ? `${layer.name}: ${group.label}` : group.label,
                    swatch: () => groupSwatch(group)
                })));
                return out;
            },
            getFilter: () => state.kmlFilter,
            setFilter: f => { state.kmlFilter = f; },
            apply: () => applyKmlFilter(kmlLayers, state.kmlFilter)
        }
    };

    const current = () => modes[state.legendMode === "kml" ? "kml" : "3d"];

    // KML layers the legend describes.
    function legendKmlLayers() {
        const project = state.activeProject;
        if (project && project.kmlLayers.length) return project.kmlLayers;
        return kmlLayers;
    }

    // ---- Filter changes -----------------------------------------------
    function isShown(mode, id) {
        const f = mode.getFilter();
        return f === null || f.has(id);
    }

    function setShown(mode, shownIds) {
        const allIds = mode.items().map(i => i.id);
        const everything = allIds.every(id => shownIds.has(id));
        mode.setFilter(everything ? null : shownIds);
        mode.apply();
        render();
    }

    function toggleItem(id) {
        const mode = current();
        const ids = mode.items().map(i => i.id);
        const shown = new Set(ids.filter(i => isShown(mode, i)));
        if (shown.has(id)) shown.delete(id); else shown.add(id);
        setShown(mode, shown);
    }

    function onlyItem(id) {
        setShown(current(), new Set([id]));
    }

    showAll.addEventListener("click", () => {
        const mode = current();
        mode.setFilter(null);
        mode.apply();
        render();
    });
    hideAll.addEventListener("click", () => setShown(current(), new Set()));

    filter.addEventListener("change", () => {
        if (filter.value === "ALL") showAll.click();
        else if (filter.value !== "CUSTOM") onlyItem(filter.value);
    });

    // ---- Rendering ------------------------------------------------------
    function colourSwatch(color, kind) {
        const s = el("span", "cv-swatch" + (kind === "Line" ? " cv-swatch-line" : ""));
        s.style.background = color ? color.withAlpha(1.0).toCssColorString() : "transparent";
        return s;
    }

    function groupSwatch(group) {
        if (!group.image) return colourSwatch(group.color, group.kind);
        const img = el("img", "cv-swatch cv-swatch-icon");
        img.src = group.image;
        img.alt = "";
        return img;
    }

    function updateButtons() {
        btn3d.disabled = state.viewMode === "2d" || adapters.length === 0;
        btnKml.disabled = state.viewMode === "3d" || kmlLayers.length === 0;
        btn3d.classList.toggle("active", state.legendMode === "3d");
        btnKml.classList.toggle("active", state.legendMode === "kml");
    }

    function render() {
        updateButtons();
        const mode = current();
        const items = mode.items();
        title.textContent = mode.title;
        list.replaceChildren();

        if (items.length === 0) list.append(el("div", "cv-muted", mode.empty));

        let lastHeading;
        items.forEach(item => {
            if (item.heading && item.heading !== lastHeading) {
                list.append(el("div", "cv-legend-subtitle", item.heading));
                lastHeading = item.heading;
            }
            const row = el("div", "cv-legend-row" + (isShown(mode, item.id) ? "" : " off"));
            row.title = "Click to show / hide. Double-click to show only this.";
            row.append(item.swatch(), el("span", "cv-legend-label", item.label));
            row.addEventListener("click", () => toggleItem(item.id));
            row.addEventListener("dblclick", () => onlyItem(item.id));
            list.append(row);
        });

        // Dropdown in step with the legend.
        const shownIds = items.filter(i => isShown(mode, i.id)).map(i => i.id);
        const options = [[mode.allLabel, "ALL"], ...items.map(i => [i.optionLabel, i.id])];
        let value = "ALL";
        if (mode.getFilter() !== null) {
            if (shownIds.length === 1) value = shownIds[0];
            else {
                value = "CUSTOM";
                options.push([`Custom (${shownIds.length} of ${items.length} shown)`, "CUSTOM"]);
            }
        }
        filter.replaceChildren(...options.map(([text, v]) => new Option(text, v)));
        filter.value = value;

        status.textContent = mode.getFilter() === null ? "" : `${shownIds.length} of ${items.length} shown`;
    }

    // ---- Public ---------------------------------------------------------

    // Shows every KML object again, so nothing stays hidden by a filter
    // that is no longer on screen.
    function resetKmlFilter() {
        state.kmlFilter = null;
        applyKmlFilter(kmlLayers, null);
    }

    function setLegendMode(mode) {
        if (mode === "kml" && kmlLayers.length === 0) mode = "3d";
        if (mode === "3d" && adapters.length === 0 && kmlLayers.length) mode = "kml";
        if (state.legendMode === "kml" && mode !== "kml") resetKmlFilter();
        state.legendMode = mode;
        render();
    }

    // Called when a different project is picked in "Navigate To".
    function projectChanged() {
        resetKmlFilter();
        render();
    }

    onRefresh(render);
    setLegendMode(state.legendMode);
    return { render, setLegendMode, projectChanged };
}
