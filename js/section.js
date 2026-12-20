// =====================================================================
//  section.js  -  section plane / section box for the 3D tilesets
// ---------------------------------------------------------------------
//  Like the section tools in ACC / Navisworks:
//    Plane : one cut across X, Y or Z, with a Flip button
//    Box   : six cuts (min / max on X, Y and Z) that keep only what is
//            inside the box
//  Move a cut with its slider, or drag its coloured dot on the model.
//
//  Axes: X = East, Y = North, Z = Up, in metres from the centre of the
//  section's target models. Target = the 3D models of the project picked
//  in "Navigate To", or all 3D models when no project is picked.
//
//  How it works: each target tileset gets a Cesium ClippingPlaneCollection.
//  All collections share one East-North-Up frame (the "section frame"),
//  so one set of slider values cuts every model in the same place.
// =====================================================================

import { SECTION } from "./config.js";
import { state, on } from "./state.js";
import { el } from "./utils.js";

const AXES = ["x", "y", "z"];
const AXIS_LABEL = { x: "X (East)", y: "Y (North)", z: "Z (Up)" };
const UNIT = {
    x: new Cesium.Cartesian3(1, 0, 0),
    y: new Cesium.Cartesian3(0, 1, 0),
    z: new Cesium.Cartesian3(0, 0, 1)
};

const toWindow = (scene, position) =>
    (Cesium.SceneTransforms.worldToWindowCoordinates ||
     Cesium.SceneTransforms.wgs84ToWindowCoordinates)(scene, position);

const round = v => Math.round(v * 100) / 100;

export function createSectionTool(viewer, adapters) {
    // ---- Section state --------------------------------------------------
    const S = {
        mode: "off",          // "off" | "plane" | "box"
        axis: "z",            // plane mode axis
        flip: false,          // plane mode: keep the other side
        plane: 0,             // plane mode position (m)
        box: { x: [0, 0], y: [0, 0], z: [0, 0] },   // box mode [min, max] (m)
        range: { x: [0, 0], y: [0, 0], z: [0, 0] }, // model extent (m)
        frame: null,          // section frame (East-North-Up matrix)
        orientation: null,    // its rotation, for the outline entity
        targets: [],          // adapters being cut
        planes: [],           // ClippingPlane objects, shared layout per tileset
        panelOpen: false,
        dirty: true           // target changed: recompute frame and extent
    };

    // ---- Target and section frame -------------------------------------
    function targetAdapters() {
        const project = state.activeProject;
        if (project && project.adapters.length) return project.adapters;
        return adapters;
    }

    // Model extent in the section frame, from each tileset's root
    // bounding box (or sphere when there is no box).
    function computeFrame() {
        S.targets = targetAdapters();
        if (S.targets.length === 0) return false;

        const spheres = S.targets.map(a => a.tileset.boundingSphere);
        const center = Cesium.BoundingSphere.fromBoundingSpheres(spheres).center;
        S.frame = Cesium.Transforms.eastNorthUpToFixedFrame(center);
        S.orientation = Cesium.Quaternion.fromRotationMatrix(
            Cesium.Matrix4.getMatrix3(S.frame, new Cesium.Matrix3()));
        const inverse = Cesium.Matrix4.inverse(S.frame, new Cesium.Matrix4());

        const min = [Infinity, Infinity, Infinity];
        const max = [-Infinity, -Infinity, -Infinity];
        const include = world => {
            const p = Cesium.Matrix4.multiplyByPoint(inverse, world, new Cesium.Cartesian3());
            [p.x, p.y, p.z].forEach((v, i) => { min[i] = Math.min(min[i], v); max[i] = Math.max(max[i], v); });
        };

        S.targets.forEach(({ tileset }) => {
            const bv = tileset.root && tileset.root.boundingVolume && tileset.root.boundingVolume.boundingVolume;
            if (bv && bv.halfAxes) {
                const axes = [0, 1, 2].map(i => Cesium.Matrix3.getColumn(bv.halfAxes, i, new Cesium.Cartesian3()));
                for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
                    const c = Cesium.Cartesian3.clone(bv.center);
                    Cesium.Cartesian3.add(c, Cesium.Cartesian3.multiplyByScalar(axes[0], sx, new Cesium.Cartesian3()), c);
                    Cesium.Cartesian3.add(c, Cesium.Cartesian3.multiplyByScalar(axes[1], sy, new Cesium.Cartesian3()), c);
                    Cesium.Cartesian3.add(c, Cesium.Cartesian3.multiplyByScalar(axes[2], sz, new Cesium.Cartesian3()), c);
                    include(c);
                }
            } else {
                const s = tileset.boundingSphere;
                const local = Cesium.Matrix4.multiplyByPoint(inverse, s.center, new Cesium.Cartesian3());
                [local.x, local.y, local.z].forEach((v, i) => {
                    min[i] = Math.min(min[i], v - s.radius);
                    max[i] = Math.max(max[i], v + s.radius);
                });
            }
        });

        AXES.forEach((a, i) => {
            S.range[a] = [Math.floor(min[i] * 10) / 10, Math.ceil(max[i] * 10) / 10];
        });
        S.dirty = false;
        return true;
    }

    function resetValues() {
        AXES.forEach(a => { S.box[a] = [S.range[a][0], S.range[a][1]]; });
        S.plane = round((S.range[S.axis][0] + S.range[S.axis][1]) / 2);
    }

    // ---- Clipping planes ----------------------------------------------
    // A ClippingPlane keeps the side where dot(normal, p) + distance >= 0.
    function planeSpecs() {
        if (S.mode === "box") {
            const specs = [];
            AXES.forEach(a => {
                specs.push([UNIT[a], -S.box[a][0]]);                                          // keep >= min
                specs.push([Cesium.Cartesian3.negate(UNIT[a], new Cesium.Cartesian3()), S.box[a][1]]); // keep <= max
            });
            return specs;
        }
        if (S.mode === "plane") {
            return S.flip
                ? [[UNIT[S.axis], -S.plane]]                                                   // keep >= value
                : [[Cesium.Cartesian3.negate(UNIT[S.axis], new Cesium.Cartesian3()), S.plane]]; // keep <= value
        }
        return [];
    }

    // Removes all clipping, then (if a mode is on) gives every target
    // tileset a fresh collection in the shared section frame.
    function rebuildClipping() {
        adapters.forEach(({ tileset }) => {
            if (tileset.clippingPlanes) tileset.clippingPlanes = undefined;
        });
        S.planes = [];
        if (S.mode === "off" || !S.frame) return;

        const edgeColor = Cesium.Color.fromCssColorString(SECTION.edgeColor);
        S.targets.forEach(({ tileset }) => {
            const planes = planeSpecs().map(([n, d]) => new Cesium.ClippingPlane(Cesium.Cartesian3.clone(n), d));
            // world = originMatrix * modelMatrix * plane  ->  modelMatrix = originMatrix^-1 * frame
            const toFrame = Cesium.Matrix4.multiply(
                Cesium.Matrix4.inverse(tileset.clippingPlanesOriginMatrix, new Cesium.Matrix4()),
                S.frame, new Cesium.Matrix4());
            tileset.clippingPlanes = new Cesium.ClippingPlaneCollection({
                planes,
                modelMatrix: toFrame,
                unionClippingRegions: S.mode === "box", // box: cut away what is outside ANY face
                edgeColor,
                edgeWidth: SECTION.edgeWidth
            });
            S.planes.push(planes);
        });
    }

    // Moves the existing planes to the current values.
    function updatePlanes() {
        const specs = planeSpecs();
        S.planes.forEach(planes => planes.forEach((plane, i) => {
            if (!specs[i]) return;
            plane.normal = specs[i][0];
            plane.distance = specs[i][1];
        }));
    }

    // ---- On-model visuals: outline + drag handles ---------------------
    const local = (x, y, z) => Cesium.Matrix4.multiplyByPoint(S.frame, new Cesium.Cartesian3(x, y, z), new Cesium.Cartesian3());
    const mid = a => (S.box[a][0] + S.box[a][1]) / 2;

    // Centre and size of the outline, in the section frame.
    function outlineShape() {
        if (S.mode === "box") {
            return {
                center: [mid("x"), mid("y"), mid("z")],
                size: AXES.map(a => Math.max(S.box[a][1] - S.box[a][0], 0.01))
            };
        }
        const center = AXES.map(a => (S.range[a][0] + S.range[a][1]) / 2);
        const size = AXES.map(a => S.range[a][1] - S.range[a][0]);
        const i = AXES.indexOf(S.axis);
        center[i] = S.plane;
        size[i] = 0.01;
        return { center, size };
    }

    const outline = viewer.entities.add({
        show: false,
        position: new Cesium.CallbackProperty(() => S.frame && local(...outlineShape().center), false),
        orientation: new Cesium.CallbackProperty(() => S.orientation, false),
        box: {
            dimensions: new Cesium.CallbackProperty(() => {
                const s = outlineShape().size;
                return new Cesium.Cartesian3(s[0], s[1], s[2]);
            }, false),
            fill: false,
            outline: true,
            outlineColor: Cesium.Color.fromCssColorString(SECTION.boxColor)
        }
    });
    outline.cvSection = { kind: "outline" };

    // Handle position in the section frame.
    function handlePoint(face) {
        if (face.kind === "plane") {
            const p = AXES.map(a => (S.range[a][0] + S.range[a][1]) / 2);
            p[AXES.indexOf(S.axis)] = S.plane;
            return p;
        }
        const p = [mid("x"), mid("y"), mid("z")];
        p[AXES.indexOf(face.axis)] = S.box[face.axis][face.side];
        return p;
    }

    function makeHandle(face, colorFn) {
        const entity = viewer.entities.add({
            show: false,
            position: new Cesium.CallbackProperty(() => S.frame && local(...handlePoint(face)), false),
            point: {
                pixelSize: SECTION.handleSize,
                color: new Cesium.CallbackProperty(colorFn, false),
                outlineColor: Cesium.Color.WHITE,
                outlineWidth: 2,
                disableDepthTestDistance: Number.POSITIVE_INFINITY // visible through the model
            }
        });
        entity.cvSection = face;
        return entity;
    }

    const axisColor = a => Cesium.Color.fromCssColorString(SECTION.axisColors[a]);
    const boxHandles = [];
    AXES.forEach(a => [0, 1].forEach(side => {
        boxHandles.push(makeHandle({ kind: "box", axis: a, side }, () => axisColor(a)));
    }));
    const planeHandle = makeHandle({ kind: "plane" }, () => axisColor(S.axis));

    function updateVisuals() {
        const visible = S.panelOpen && S.mode !== "off" && !!S.frame;
        outline.show = visible;
        boxHandles.forEach(h => { h.show = visible && S.mode === "box"; });
        planeHandle.show = visible && S.mode === "plane";
    }

    // ---- Dragging handles on the model --------------------------------
    // Mouse movement is converted to metres along the handle's axis by
    // projecting that axis onto the screen.
    function metresAlong(axis, worldPoint, start, end) {
        const dir = Cesium.Matrix4.multiplyByPointAsVector(S.frame, UNIT[axis], new Cesium.Cartesian3());
        const a = toWindow(viewer.scene, worldPoint);
        const b = toWindow(viewer.scene, Cesium.Cartesian3.add(worldPoint, dir, new Cesium.Cartesian3()));
        if (!a || !b) return 0;
        const sx = b.x - a.x, sy = b.y - a.y;
        const lengthSq = sx * sx + sy * sy; // (pixels per metre)^2
        if (lengthSq < 1e-6) return 0;      // axis points straight at the camera
        return ((end.x - start.x) * sx + (end.y - start.y) * sy) / lengthSq;
    }

    function moveFace(face, delta) {
        if (face.kind === "plane") {
            const [lo, hi] = S.range[S.axis];
            S.plane = round(Math.min(hi, Math.max(lo, S.plane + delta)));
        } else {
            const [lo, hi] = S.range[face.axis];
            const b = S.box[face.axis];
            if (face.side === 0) b[0] = round(Math.max(lo, Math.min(b[0] + delta, b[1] - SECTION.minGap)));
            else b[1] = round(Math.min(hi, Math.max(b[1] + delta, b[0] + SECTION.minGap)));
        }
        updatePlanes();
        syncControls();
    }

    let dragging = null;
    const dragHandler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    const camera = viewer.scene.screenSpaceCameraController;

    dragHandler.setInputAction(click => {
        if (!outline.show) return;
        const picked = viewer.scene.pick(click.position);
        const face = picked && picked.id && picked.id.cvSection;
        if (!face || face.kind === "outline") return;
        dragging = face;
        camera.enableInputs = false; // stop the camera moving while dragging
        viewer.scene.canvas.style.cursor = "grabbing";
    }, Cesium.ScreenSpaceEventType.LEFT_DOWN);

    dragHandler.setInputAction(movement => {
        if (!dragging) return;
        const axis = dragging.kind === "plane" ? S.axis : dragging.axis;
        const world = local(...handlePoint(dragging));
        moveFace(dragging, metresAlong(axis, world, movement.startPosition, movement.endPosition));
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    dragHandler.setInputAction(() => {
        if (!dragging) return;
        dragging = null;
        camera.enableInputs = true;
        viewer.scene.canvas.style.cursor = "";
    }, Cesium.ScreenSpaceEventType.LEFT_UP);

    // ---- Panel ----------------------------------------------------------
    const toolbar = viewer.container.querySelector(".cv-toolbar");
    const openButton = el("button", "cv-tool-button", "Section");
    openButton.title = "Section plane / section box";
    (toolbar || viewer.container).append(openButton);

    const panel = el("div", "cv-panel cv-section-panel");
    panel.style.display = "none";
    viewer.container.append(panel);

    const header = el("div", "cv-section-header");
    const closeButton = el("button", "cv-info-close", "\u00D7");
    closeButton.title = "Close";
    header.append(el("span", "cv-section-title", "Section"), closeButton);

    function segmented(options, onPick) {
        const group = el("div", "cv-toggle");
        const buttons = {};
        options.forEach(([value, label]) => {
            const b = el("button", null, label);
            b.addEventListener("click", () => onPick(value));
            buttons[value] = b;
            group.append(b);
        });
        return { group, buttons };
    }

    const modeToggle = segmented([["off", "Off"], ["plane", "Plane"], ["box", "Box"]], setMode);
    const modeRow = el("div", "cv-section-row");
    modeRow.append(modeToggle.group);

    // Plane controls
    const planeBox = el("div", "cv-section-group");
    const axisToggle = segmented(AXES.map(a => [a, a.toUpperCase()]), a => {
        S.axis = a;
        S.plane = round((S.range[a][0] + S.range[a][1]) / 2);
        rebuildClipping();
        syncControls();
    });
    const flipButton = el("button", "cv-small-button", "Flip");
    flipButton.title = "Keep the other side of the cut";
    flipButton.addEventListener("click", () => { S.flip = !S.flip; updatePlanes(); syncControls(); });
    const axisRow = el("div", "cv-section-row");
    axisRow.append(axisToggle.group, flipButton);
    const planeSlider = slider(v => { S.plane = v; updatePlanes(); syncControls(); });
    const planeValue = el("span", "cv-section-value");
    const planeRow = el("div", "cv-section-row");
    planeRow.append(planeSlider, planeValue);
    planeBox.append(axisRow, planeRow);

    // Box controls
    const boxBox = el("div", "cv-section-group");
    const boxInputs = {};
    AXES.forEach(a => {
        const label = el("div", "cv-section-axis", AXIS_LABEL[a]);
        label.style.borderLeftColor = SECTION.axisColors[a];
        const minSlider = slider(v => { S.box[a][0] = Math.min(v, S.box[a][1] - SECTION.minGap); updatePlanes(); syncControls(); });
        const maxSlider = slider(v => { S.box[a][1] = Math.max(v, S.box[a][0] + SECTION.minGap); updatePlanes(); syncControls(); });
        const value = el("span", "cv-section-value");
        const r1 = el("div", "cv-section-row");
        r1.append(el("span", "cv-section-minmax", "min"), minSlider);
        const r2 = el("div", "cv-section-row");
        r2.append(el("span", "cv-section-minmax", "max"), maxSlider);
        boxBox.append(label, r1, r2, value);
        boxInputs[a] = { minSlider, maxSlider, value };
    });

    const resetButton = el("button", "cv-small-button", "Reset");
    resetButton.title = "Back to the full model extent";
    resetButton.addEventListener("click", () => { resetValues(); rebuildClipping(); syncControls(); });
    const footer = el("div", "cv-section-row");
    footer.append(resetButton);
    const targetNote = el("div", "cv-section-note");
    const help = el("div", "cv-section-note",
        "Metres from the model centre. Drag the coloured dots on the model to move a cut.");

    panel.append(header, modeRow, planeBox, boxBox, footer, targetNote, help);

    function slider(onInput) {
        const input = el("input", "cv-slider");
        input.type = "range";
        input.step = String(SECTION.step);
        input.addEventListener("input", () => onInput(round(Number(input.value))));
        return input;
    }

    function setRange(input, a) {
        input.min = String(S.range[a][0]);
        input.max = String(S.range[a][1]);
    }

    function syncControls() {
        Object.entries(modeToggle.buttons).forEach(([m, b]) => b.classList.toggle("active", m === S.mode));
        Object.entries(axisToggle.buttons).forEach(([a, b]) => b.classList.toggle("active", a === S.axis));
        flipButton.classList.toggle("active", S.flip);
        planeBox.style.display = S.mode === "plane" ? "" : "none";
        boxBox.style.display = S.mode === "box" ? "" : "none";
        footer.style.display = S.mode === "off" ? "none" : "";

        setRange(planeSlider, S.axis);
        planeSlider.value = String(S.plane);
        planeValue.textContent = `${S.plane.toFixed(1)} m (keeps ${S.flip ? "above / after" : "below / before"})`;

        AXES.forEach(a => {
            const ui = boxInputs[a];
            setRange(ui.minSlider, a);
            setRange(ui.maxSlider, a);
            ui.minSlider.value = String(S.box[a][0]);
            ui.maxSlider.value = String(S.box[a][1]);
            ui.value.textContent = `${S.box[a][0].toFixed(1)} to ${S.box[a][1].toFixed(1)} m`;
        });

        const names = S.targets.map(t => t.name);
        targetNote.textContent = S.mode === "off" ? "" :
            (names.length ? `Cutting: ${names.join(", ")}` : "No 3D models to cut");
        openButton.classList.toggle("active", S.mode !== "off");
        updateVisuals();
    }

    // ---- Mode and target changes --------------------------------------
    function setMode(mode) {
        if (mode !== "off" && (S.dirty || !S.frame)) {
            if (!computeFrame()) mode = "off";
            else resetValues();
        }
        S.mode = mode;
        rebuildClipping();
        syncControls();
    }

    function setPanelOpen(open) {
        S.panelOpen = open;
        panel.style.display = open ? "" : "none";
        openButton.classList.toggle("open", open);
        updateVisuals();
    }

    openButton.addEventListener("click", () => setPanelOpen(!S.panelOpen));
    closeButton.addEventListener("click", () => setPanelOpen(false));

    // A new project means new target models: re-fit the section to them.
    on("project", () => {
        S.dirty = true;
        if (S.mode === "off") return;
        if (!computeFrame()) { S.mode = "off"; } else { resetValues(); }
        rebuildClipping();
        syncControls();
    });

    syncControls();
    return { setMode, setPanelOpen };
}
