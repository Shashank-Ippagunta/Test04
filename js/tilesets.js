// =====================================================================
//  tilesets.js  -  loads the 3D tilesets and colours them by category
// =====================================================================

import { COLOURING, PERFORMANCE } from "./config.js";
import { createAdapter, classOf } from "./categories.js";
import { state } from "./state.js";

// Loads every tileset (configs come from projects.js). A tileset that fails is reported in
// the console and skipped; the others still load.
// Returns one adapter per loaded tileset (see categories.js).
export async function loadTilesets(viewer, configs) {
    const results = await Promise.allSettled(configs.map(config =>
        config.url
            ? Cesium.Cesium3DTileset.fromUrl(config.url)
            : Cesium.Cesium3DTileset.fromIonAssetId(config.assetId)
    ));

    const adapters = [];
    results.forEach((result, i) => {
        const config = configs[i];
        if (result.status === "rejected") {
            console.error(`[Tileset] "${config.name}" failed to load`, result.reason);
            return;
        }
        const tileset = result.value;
        tileset.maximumScreenSpaceError =
            config.maximumScreenSpaceError ?? PERFORMANCE.maximumScreenSpaceError;
        viewer.scene.primitives.add(tileset);

        if (typeof config.targetHeight === "number") {
            moveToHeight(tileset, config.targetHeight);
        }

        const adapter = createAdapter(config, tileset);
        if (adapter.enabled) {
            tileset.colorBlendMode = Cesium.Cesium3DTileColorBlendMode.HIGHLIGHT;
            tileset.customShader = makeExactColourShader(tileset);
            tileset.style = makeStyle(adapter);
        }
        adapters.push(adapter);
    });
    return adapters;
}

// Re-evaluates colours and visibility after the filter or selection
// changes. Pass the tilesets that changed, or nothing for all.
export function refreshStyles(adapters, onlyTilesets) {
    adapters.forEach(adapter => {
        if (!adapter.enabled) return;
        if (onlyTilesets && !onlyTilesets.includes(adapter.tileset)) return;
        adapter.tileset.makeStyleDirty();
    });
}

// Moves a tileset vertically so its origin sits at targetHeight metres.
function moveToHeight(tileset, targetHeight) {
    let origin = Cesium.Matrix4.getTranslation(
        tileset.root.computedTransform, new Cesium.Cartesian3());
    if (Cesium.Cartesian3.magnitude(origin) < 1000.0) {
        origin = tileset.boundingSphere.center;
    }
    const carto = Cesium.Cartographic.fromCartesian(origin);
    const current = Cesium.Cartesian3.fromRadians(carto.longitude, carto.latitude, carto.height);
    const target = Cesium.Cartesian3.fromRadians(carto.longitude, carto.latitude, targetHeight);
    const translation = Cesium.Cartesian3.subtract(target, current, new Cesium.Cartesian3());
    tileset.modelMatrix = Cesium.Matrix4.fromTranslation(translation);
}

// Style: the same rule on every tileset. Reads the shared state, so a
// change only needs refreshStyles(), not a new style.
const selectedColor = Cesium.Color.fromCssColorString(COLOURING.selectedColor);

function makeStyle(adapter) {
    const style = new Cesium.Cesium3DTileStyle();
    style.show = {
        evaluate: feature =>
            state.classFilter === null ||
            state.classFilter.has(classOf(adapter, feature).name)
    };
    style.color = {
        evaluateColor: (feature, result) => Cesium.Color.clone(
            feature === state.selectedFeature ? selectedColor : classOf(adapter, feature).color,
            result)
    };
    return style;
}

// Shows legend colours exactly (no lighting), with optional light
// shading of vertical faces so the geometry stays readable.
function makeExactColourShader(tileset) {
    const upWC = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(
        tileset.boundingSphere.center, new Cesium.Cartesian3());
    const eastWC = Cesium.Cartesian3.normalize(
        Cesium.Cartesian3.cross(Cesium.Cartesian3.UNIT_Z, upWC, new Cesium.Cartesian3()),
        new Cesium.Cartesian3());

    return new Cesium.CustomShader({
        lightingModel: Cesium.LightingModel.UNLIT,
        uniforms: {
            u_upWC: { type: Cesium.UniformType.VEC3, value: upWC },
            u_eastWC: { type: Cesium.UniformType.VEC3, value: eastWC },
            u_shadeFaces: { type: Cesium.UniformType.BOOL, value: COLOURING.shadeFaces }
        },
        fragmentShaderText: `
            void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material)
            {
                float shade = 1.0;
                if (u_shadeFaces)
                {
                    // Face direction from the geometry itself, so it works
                    // with or without normals.
                    vec3 positionEC = fsInput.attributes.positionEC;
                    vec3 faceCross = cross(dFdx(positionEC), dFdy(positionEC));
                    if (length(faceCross) > 0.0)
                    {
                        vec3 n = normalize(faceCross);
                        vec3 upEC = normalize(czm_viewRotation * u_upWC);
                        vec3 eastEC = normalize(czm_viewRotation * u_eastWC);
                        float up = dot(n, upEC);
                        float east = dot(n, eastEC);
                        float north = max(0.0, 1.0 - up * up - east * east);
                        // Flat faces 100%, east/west about 90%, north/south about 80%.
                        shade = up * up + 0.79 * east * east + 0.61 * north;
                    }
                }
                material.diffuse = vec3(shade);
            }
        `
    });
}
