// =====================================================================
//  projects.js  -  turns PROJECTS in config.js into dataset lists, and
//                  groups the loaded datasets back by project
// =====================================================================

import { PROJECTS } from "./config.js";

function datasetName(project, list, i) {
    const item = list[i];
    if (item.name) return item.name;
    return list.length > 1 ? `${project.name} ${i + 1}` : project.name;
}

// Flat lists of tileset and KML settings, each tagged with its project.
export function datasetConfigs() {
    const tilesets = [];
    const kml = [];
    PROJECTS.forEach(project => {
        const t = project.tilesets || [];
        t.forEach((item, i) => tilesets.push({ ...item, name: datasetName(project, t, i), project: project.name }));
        const k = project.kml || [];
        k.forEach((item, i) => kml.push({ ...item, name: datasetName(project, k, i), project: project.name }));
    });
    return { tilesets, kml };
}

// [{ name, adapters: [...], kmlLayers: [...] }] in config order.
// Projects whose datasets all failed to load are left out.
export function groupByProject(adapters, kmlLayers) {
    return PROJECTS.map(project => ({
        name: project.name,
        adapters: adapters.filter(a => a.config.project === project.name),
        kmlLayers: kmlLayers.filter(l => l.config.project === project.name)
    })).filter(p => p.adapters.length || p.kmlLayers.length);
}
