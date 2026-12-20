// =====================================================================
//  navigation.js  -  "Navigate To" project list and the 3D | 2D | All
//                    view toggle
// ---------------------------------------------------------------------
//  Projects come from PROJECTS in config.js. Picking one flies to it
//  (to the KML in 2D view, to the 3D models otherwise).
//  The view toggle shows / hides data on the map and sets the legend:
//    3D  -> tilesets only, category legend
//    2D  -> KML only, KML legend
//    All -> both; the legend's own 3D | KML buttons choose the legend
// =====================================================================

import { state, emit } from "./state.js";
import { el } from "./utils.js";

export function createNavigation(viewer, projects, adapters, kmlLayers, legend, onViewChange) {
    const bar = el("div", "cv-toolbar");
    const select = el("select", "cv-control-inline");
    const toggle = el("div", "cv-toggle");
    bar.append(select, toggle);
    viewer.container.append(bar);

    // ---- Project list ---------------------------------------------------
    select.add(new Option("Navigate To...", ""));
    projects.forEach((project, i) => {
        const has = [];
        if (project.adapters.length) has.push("3D");
        if (project.kmlLayers.length) has.push("2D");
        select.add(new Option(`${project.name} (${has.join(" + ")})`, String(i)));
    });

    select.addEventListener("change", () => {
        const project = projects[Number(select.value)];
        state.activeProject = select.value === "" ? null : project;
        legend.projectChanged();
        emit("project", state.activeProject);
        if (project) flyToProject(project);
    });

    function flyToProject(project) {
        const tilesets = project.adapters.map(a => a.tileset);
        const kml = project.kmlLayers[0];
        if (kml && (state.viewMode === "2d" || tilesets.length === 0)) {
            viewer.flyTo(kml.dataSource, { duration: 2.0 });
        } else if (tilesets.length === 1) {
            viewer.flyTo(tilesets[0], { duration: 2.0 });
        } else if (tilesets.length > 1) {
            const sphere = Cesium.BoundingSphere.fromBoundingSpheres(tilesets.map(t => t.boundingSphere));
            viewer.camera.flyToBoundingSphere(sphere, { duration: 2.0 });
        }
    }

    // ---- 3D | 2D | All --------------------------------------------------
    const buttons = {};
    [["3d", "3D"], ["2d", "2D"], ["all", "All"]].forEach(([mode, label]) => {
        const button = el("button", null, label);
        button.addEventListener("click", () => setViewMode(mode));
        buttons[mode] = button;
        toggle.append(button);
    });

    function setViewMode(mode) {
        state.viewMode = mode;
        adapters.forEach(a => { a.tileset.show = mode !== "2d"; });
        kmlLayers.forEach(l => { l.dataSource.show = mode !== "3d"; });
        Object.entries(buttons).forEach(([m, b]) => b.classList.toggle("active", m === mode));

        if (mode === "3d") legend.setLegendMode("3d");
        else if (mode === "2d") legend.setLegendMode("kml");
        else legend.render(); // re-enable both legend buttons

        if (onViewChange) onViewChange(mode);
        emit("view", mode);
    }

    setViewMode(state.viewMode);
}
