// =====================================================================
//  main.js  -  starts the viewer and wires the modules together
// ---------------------------------------------------------------------
//  You should not need to edit this file to add data: use config.js.
// =====================================================================

import { CESIUM_ION_TOKEN, BASEMAP } from "./config.js";
import { onRefresh } from "./state.js";
import { datasetConfigs, groupByProject } from "./projects.js";
import { reportMapping } from "./categories.js";
import { loadTilesets } from "./tilesets.js";
import { loadKmlDatasets } from "./kml.js";
import { createLegend } from "./legend.js";
import { createNavigation } from "./navigation.js";
import { createInspector } from "./inspector.js";
import { createSectionTool } from "./section.js";

Cesium.Ion.defaultAccessToken = CESIUM_ION_TOKEN;

const baseLayer = BASEMAP === "osm"
    ? new Cesium.ImageryLayer(new Cesium.OpenStreetMapImageryProvider({ url: "https://tile.openstreetmap.org/" }))
    : Cesium.ImageryLayer.fromWorldImagery();

const viewer = new Cesium.Viewer("cesiumContainer", {
    animation: false,
    timeline: false,
    infoBox: false,            // replaced by inspector.js
    selectionIndicator: false,
    baseLayerPicker: false,
    geocoder: false,
    baseLayer
});

try {
    const configs = datasetConfigs();

    // Tilesets and KML load in parallel.
    const [adapters, kmlLayers] = await Promise.all([
        loadTilesets(viewer, configs.tilesets),
        loadKmlDatasets(viewer, configs.kml)
    ]);
    const projects = groupByProject(adapters, kmlLayers);

    const legend = createLegend(viewer, adapters, kmlLayers);
    const inspector = createInspector(viewer, adapters, kmlLayers);
    createNavigation(viewer, projects, adapters, kmlLayers, legend, inspector.viewChanged);
    createSectionTool(viewer, adapters); // adds the "Section" button to the toolbar

    onRefresh(() => reportMapping(adapters));
    reportMapping(adapters);
} catch (error) {
    console.error(error);
}
