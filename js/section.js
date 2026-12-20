// =====================================================================
//  section.js  -  section tool, modelled on the Autodesk Forma viewer
// ---------------------------------------------------------------------
//  Two tabs; only the open tab cuts the model.
//
//  PLANES (up to 6)
//    Add plane    then click a surface on the model: the plane is placed
//                 on that surface (floor -> plan cut, wall -> vertical
//                 cut parallel to the wall).
//    Quick add    Plan / Section N-S / Section E-W at the model centre.
//    On the model each plane has an arrow. The arrow points at the part
//    that is cut away.  Drag the arrow (or its dot) to move the plane;
//    click it once to flip.  The list has Hide / Flip / Delete per plane
//    and Clear all.
//
//  BOX
//    Fit to model, or Place on model (click a point).  Drag a coloured
//    dot on a face to resize; drag the white centre dot to move the box
//    sideways; the Rotate slider turns it to match a rotated grid.
//
//  Cuts stay when the panel is closed (the frame and handles hide), and
//  are cleared when another project is picked.
//
//  Maths: every target tileset gets a Cesium ClippingPlaneCollection in
//  one shared East-North-Up "section frame" (x = East, y = North, z = Up,
//  metres, origin at the centre of the target models).
// =====================================================================

import { SECTION } from "./config.js";
import { state, on } from "./state.js";
import { el } from "./utils.js";

const C3 = Cesium.Cartesian3;
const v3 = (x, y, z) => new C3(x, y, z);
const add = (a, b) => C3.add(a, b, new C3());
const sub = (a, b) => C3.subtract(a, b, new C3());
const mul = (a, s) => C3.multiplyByScalar(a, s, new C3());
const cross = (a, b) => C3.cross(a, b, new C3());
const norm = a => C3.normalize(a, new C3());
const dot = (a, b) => C3.dot(a, b);
const UP = v3(0, 0, 1);
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

const toWindow = (scene, position) =>
    (Cesium.SceneTransforms.worldToWindowCoordinates ||
     Cesium.SceneTransforms.wgs84ToWindowCoordinates)(scene, position);

export function createSectionTool(viewer, adapters) {
    const scene = viewer.scene;
    const camera = scene.screenSpaceCameraController;

    const S = {
        tab: "planes",          // "planes" | "box"
        planes: [],             // { id, name, dir, point, visible, color }
        box: null,              // { center, half: [u, v, w], angle (deg) }
        nextId: 1,
        frame: null, frameRot: null, inverse: null,
        extent: null,           // { min, max } of the target models, section frame
        targets: [],
        dirty: true,            // targets changed: recompute the frame
        panelOpen: false,
        showVisuals: true,
        placing: null,          // "plane" | "box" while waiting for a click
        hover: null,            // handle under the mouse
        cutting: false
    };

    // ---- Section frame -----------------------------------------------
    const toWorld = p => Cesium.Matrix4.multiplyByPoint(S.frame, p, new C3());
    const dirToWorld = d => Cesium.Matrix4.multiplyByPointAsVector(S.frame, d, new C3());
    const toFrame = p => Cesium.Matrix4.multiplyByPoint(S.inverse, p, new C3());
    const dirToFrame = d => Cesium.Matrix4.multiplyByPointAsVector(S.inverse, d, new C3());

    function targetAdapters() {
        const project = state.activeProject;
        if (project && project.adapters.length) return project.adapters;
        return adapters;
    }

    function ensureFrame() {
        if (!S.dirty && S.frame) return true;
        S.targets = targetAdapters();
        if (S.targets.length === 0) return false;

        const center = Cesium.BoundingSphere.fromBoundingSpheres(
            S.targets.map(a => a.tileset.boundingSphere)).center;
        S.frame = Cesium.Transforms.eastNorthUpToFixedFrame(center);
        S.frameRot = Cesium.Matrix4.getMatrix3(S.frame, new Cesium.Matrix3());
        S.inverse = Cesium.Matrix4.inverse(S.frame, new Cesium.Matrix4());

        const min = v3(Infinity, Infinity, Infinity);
        const max = v3(-Infinity, -Infinity, -Infinity);
        const include = p => {
            C3.minimumByComponent(min, p, min);
            C3.maximumByComponent(max, p, max);
        };
        const includeVolume = bv => {
            if (bv && bv.halfAxes) {
                const axes = [0, 1, 2].map(i => Cesium.Matrix3.getColumn(bv.halfAxes, i, new C3()));
                for (const a of [-1, 1]) for (const b of [-1, 1]) for (const c of [-1, 1]) {
                    include(toFrame(add(add(add(bv.center, mul(axes[0], a)), mul(axes[1], b)), mul(axes[2], c))));
                }
            } else if (bv && bv.radius !== undefined) {
                const c = toFrame(bv.center);
                include(sub(c, v3(bv.radius, bv.radius, bv.radius)));
                include(add(c, v3(bv.radius, bv.radius, bv.radius)));
            }
        };
        S.targets.forEach(({ tileset }) => {
            const volumes = contentVolumes(tileset);
            if (volumes.length) volumes.forEach(includeVolume);
            else includeVolume(tileset.root && tileset.root.boundingVolume && tileset.root.boundingVolume.boundingVolume);
        });
        S.extent = { min, max };
        S.dirty = false;
        return true;
    }

    // Volumes around the model's real geometry. The tileset's own boxes
    // are often much larger than the building (Cesium ion tiles models in
    // a grid of cubes, e.g. 2048 m), so use, in this order:
    //   1. the geometry bounds of every tile that has loaded
    //   2. the content boxes of leaf tiles (and "add" tiles)
    //   3. the root box (caller's fallback)
    function contentVolumes(tileset) {
        const geometry = [];
        const boxes = [];
        const stack = tileset.root ? [tileset.root] : [];
        let visited = 0;
        while (stack.length && visited < 20000) {
            const tile = stack.pop();
            visited++;
            const children = tile.children || [];
            const model = tile.contentReady && tile.content && tile.content._model;
            if (model && model.ready) {
                try { geometry.push(model.boundingSphere); } catch (e) { /* not ready */ }
            }
            const isLeaf = children.length === 0;
            const isAdd = tile.refine === 0; // Cesium3DTileRefine.ADD
            if (tile.hasRenderableContent && (isLeaf || isAdd)) {
                const v = tile.contentBoundingVolume;
                if (v && v.boundingVolume) boxes.push(v.boundingVolume);
            }
            children.forEach(c => stack.push(c));
        }
        return geometry.length ? geometry : boxes;
    }

    const extentCenter = () => mul(add(S.extent.min, S.extent.max), 0.5);
    const extentSize = () => sub(S.extent.max, S.extent.min);
    const modelSize = () => C3.magnitude(extentSize());
    function extentCorners() {
        const { min, max } = S.extent;
        const out = [];
        for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) out.push(v3(x, y, z));
        return out;
    }

    // ---- Clipping ------------------------------------------------------
    // A ClippingPlane keeps the side where dot(normal, p) + distance >= 0.
    // All collections use "union": anything cut by ANY plane is removed.
    function boxAxes(box) {
        const a = Cesium.Math.toRadians(box.angle);
        return [v3(Math.cos(a), Math.sin(a), 0), v3(-Math.sin(a), Math.cos(a), 0), v3(0, 0, 1)];
    }

    function currentSpecs() {
        if (!S.frame) return [];
        if (S.tab === "planes") {
            // The arrow (dir) points at the removed side: keep dot(dir, p - point) <= 0
            return S.planes.filter(p => p.visible)
                .map(p => [mul(p.dir, -1), dot(p.dir, p.point)]);
        }
        if (!S.box) return [];
        const specs = [];
        boxAxes(S.box).forEach((e, i) => {
            const h = S.box.half[i];
            specs.push([e, -dot(e, S.box.center) + h]);            // keep dot(e, p - c) >= -h
            specs.push([mul(e, -1), dot(e, S.box.center) + h]);    // keep dot(e, p - c) <= h
        });
        return specs;
    }

    // Each tileset gets ONE ClippingPlaneCollection with a fixed set of
    // planes, assigned once and never replaced or removed. (Replacing or
    // removing a tileset's clipping planes makes Cesium destroy them while
    // loaded tiles still use them, which stops rendering.) Unused planes
    // are parked far away where they cut nothing, and the collection is
    // switched off with "enabled" when there is nothing to cut.
    const NEUTRAL = [v3(0, 0, 1), 1.0e7]; // keeps everything within 10,000 km
    const collections = new Map();        // tileset -> { collection, planes }

    function collectionFor(tileset) {
        let entry = collections.get(tileset);
        if (!entry) {
            const planes = [];
            for (let i = 0; i < SECTION.maxPlanes; i++) {
                planes.push(new Cesium.ClippingPlane(C3.clone(NEUTRAL[0]), NEUTRAL[1]));
            }
            const collection = new Cesium.ClippingPlaneCollection({
                planes,
                unionClippingRegions: true, // anything cut by ANY plane is removed
                enabled: false,
                edgeColor: Cesium.Color.fromCssColorString(SECTION.edgeColor),
                edgeWidth: SECTION.edgeWidth
            });
            tileset.clippingPlanes = collection;
            entry = { collection, planes };
            collections.set(tileset, entry);
        }
        return entry;
    }

    // Cesium normally builds a collection's plane texture just before it
    // draws a frame. Picking (hover, clicks, drag handles) draws without
    // that step, so a cut switched on just before a pick had no texture
    // yet and rendering stopped. Building it here, after every change,
    // means it always exists.
    function buildTexture(collection) {
        if (!scene.frameState || !scene.frameState.context) return;
        try {
            collection.update(scene.frameState);
        } catch (e) {
            console.warn("[Section] could not prepare clipping planes", e);
        }
    }

    function applyClipping() {
        const specs = currentSpecs().slice(0, SECTION.maxPlanes);
        adapters.forEach(({ tileset }) => {
            const isTarget = S.targets.some(a => a.tileset === tileset);
            const use = isTarget ? specs : [];
            if (!collections.has(tileset) && use.length === 0) return; // never cut: leave untouched
            const { collection, planes } = collectionFor(tileset);
            if (isTarget && S.frame) {
                // world = originMatrix * modelMatrix * plane  ->  modelMatrix = originMatrix^-1 * frame
                collection.modelMatrix = Cesium.Matrix4.multiply(
                    Cesium.Matrix4.inverse(tileset.clippingPlanesOriginMatrix, new Cesium.Matrix4()),
                    S.frame, new Cesium.Matrix4());
            }
            planes.forEach((plane, i) => {
                const [n, d] = use[i] || NEUTRAL;
                plane.normal = n;
                plane.distance = d;
            });
            collection.enabled = use.length > 0;
            buildTexture(collection);
        });
        S.cutting = specs.length > 0;
    }

    // ---- Planes ----------------------------------------------------------
    function addPlane(dir, point) {
        if (S.planes.length >= SECTION.maxPlanes) return;
        const plane = {
            id: S.nextId++,
            dir: norm(dir),
            point,
            visible: true,
            color: SECTION.planeColors[(S.nextId - 2) % SECTION.planeColors.length]
        };
        plane.name = `Plane ${plane.id}`;
        S.planes.push(plane);
        createPlaneVisuals(plane);
        changed();
    }

    function removePlane(plane) {
        S.planes = S.planes.filter(p => p !== plane);
        (plane.entities || []).forEach(e => viewer.entities.remove(e));
        changed();
    }

    function clampPlane(plane) {
        const ts = extentCorners().map(c => dot(c, plane.dir));
        const t = dot(plane.point, plane.dir);
        const clamped = Math.min(Math.max(...ts), Math.max(Math.min(...ts), t));
        plane.point = add(plane.point, mul(plane.dir, clamped - t));
    }

    function describePlane(plane) {
        if (Math.abs(plane.dir.z) > 0.9) {
            const height = plane.point.z - S.extent.min.z;
            return `Plan cut, ${height.toFixed(1)} m above base (removes ${plane.dir.z > 0 ? "above" : "below"})`;
        }
        const azimuth = (Cesium.Math.toDegrees(Math.atan2(plane.dir.x, plane.dir.y)) + 360) % 360;
        return `Vertical cut (removes ${COMPASS[Math.round(azimuth / 45) % 8]} side)`;
    }

    // Rectangle of a plane, sized to the model: centre, axes and size.
    function planeRect(plane) {
        const n = plane.dir;
        const t1 = Math.abs(n.z) > 0.9 ? v3(1, 0, 0) : norm(cross(UP, n));
        const t2 = cross(n, t1); // right-handed: t1 x t2 = n
        let min1 = Infinity, max1 = -Infinity, min2 = Infinity, max2 = -Infinity;
        extentCorners().forEach(c => {
            const r = sub(c, plane.point);
            min1 = Math.min(min1, dot(r, t1)); max1 = Math.max(max1, dot(r, t1));
            min2 = Math.min(min2, dot(r, t2)); max2 = Math.max(max2, dot(r, t2));
        });
        const center = add(plane.point, add(mul(t1, (min1 + max1) / 2), mul(t2, (min2 + max2) / 2)));
        return { center, t1, t2, n, size1: max1 - min1, size2: max2 - min2 };
    }

    function orientationOf(columns) {
        const m = Cesium.Matrix3.fromColumnMajorArray(columns.flatMap(c => [c.x, c.y, c.z]));
        return Cesium.Quaternion.fromRotationMatrix(Cesium.Matrix3.multiply(S.frameRot, m, new Cesium.Matrix3()));
    }

    const arrowLength = () => Math.max(2, modelSize() * 0.08);
    const handleSize = key => (S.hover === key ? SECTION.handleSize * 1.5 : SECTION.handleSize);

    function createPlaneVisuals(plane) {
        const color = Cesium.Color.fromCssColorString(plane.color);
        const shown = () => visualsOn() && S.tab === "planes" && plane.visible;
        const key = `plane-${plane.id}`;

        const fill = viewer.entities.add({
            show: new Cesium.CallbackProperty(shown, false),
            position: new Cesium.CallbackProperty(() => toWorld(planeRect(plane).center), false),
            orientation: new Cesium.CallbackProperty(() => {
                const r = planeRect(plane);
                return orientationOf([r.t1, r.t2, r.n]);
            }, false),
            box: {
                dimensions: new Cesium.CallbackProperty(() => {
                    const r = planeRect(plane);
                    return v3(r.size1, r.size2, 0.02);
                }, false),
                material: color.withAlpha(SECTION.planeFillAlpha),
                outline: true,
                outlineColor: color
            }
        });
        fill.cvSection = { kind: "fill" };

        const arrowMaterial = new Cesium.PolylineArrowMaterialProperty(color);
        const arrow = viewer.entities.add({
            show: new Cesium.CallbackProperty(shown, false),
            polyline: {
                positions: new Cesium.CallbackProperty(() => {
                    const c = planeRect(plane).center;
                    return [toWorld(c), toWorld(add(c, mul(plane.dir, arrowLength())))];
                }, false),
                width: new Cesium.CallbackProperty(() => (S.hover === key ? 22 : 16), false),
                material: arrowMaterial,
                depthFailMaterial: arrowMaterial, // visible through the model
                arcType: Cesium.ArcType.NONE
            }
        });
        arrow.cvSection = { kind: "plane", plane, key };

        const dotHandle = viewer.entities.add({
            show: new Cesium.CallbackProperty(shown, false),
            position: new Cesium.CallbackProperty(() => toWorld(planeRect(plane).center), false),
            point: {
                pixelSize: new Cesium.CallbackProperty(() => handleSize(key), false),
                color: Cesium.Color.WHITE,
                outlineColor: color,
                outlineWidth: 3,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
        dotHandle.cvSection = { kind: "plane", plane, key };

        plane.entities = [fill, arrow, dotHandle];
    }

    // ---- Box -------------------------------------------------------------
    function fitBox() {
        const size = extentSize();
        S.box = { center: extentCenter(), half: [size.x / 2, size.y / 2, size.z / 2], angle: S.box ? S.box.angle : 0 };
        changed();
    }

    function placeBox(point) {
        const size = extentSize();
        const f = SECTION.boxStartFraction / 2;
        S.box = {
            center: point,
            half: [Math.max(2.5, size.x * f), Math.max(2.5, size.y * f), Math.max(2.5, size.z * f)],
            angle: S.box ? S.box.angle : 0
        };
        changed();
    }

    const boxShown = () => visualsOn() && S.tab === "box" && !!S.box;
    const boxColor = Cesium.Color.fromCssColorString(SECTION.boxColor);

    const boxFill = viewer.entities.add({
        show: new Cesium.CallbackProperty(boxShown, false),
        position: new Cesium.CallbackProperty(() => S.box && toWorld(S.box.center), false),
        orientation: new Cesium.CallbackProperty(() => S.box && orientationOf(boxAxes(S.box)), false),
        box: {
            dimensions: new Cesium.CallbackProperty(() => S.box && v3(S.box.half[0] * 2, S.box.half[1] * 2, S.box.half[2] * 2), false),
            material: boxColor.withAlpha(SECTION.boxFillAlpha),
            outline: true,
            outlineColor: boxColor
        }
    });
    boxFill.cvSection = { kind: "fill" };

    const AXIS_KEYS = ["x", "y", "z"];
    [0, 1, 2].forEach(axis => [-1, 1].forEach(sign => {
        const key = `face-${axis}-${sign}`;
        const handle = viewer.entities.add({
            show: new Cesium.CallbackProperty(boxShown, false),
            position: new Cesium.CallbackProperty(() => {
                if (!S.box) return undefined;
                const e = boxAxes(S.box)[axis];
                return toWorld(add(S.box.center, mul(e, sign * S.box.half[axis])));
            }, false),
            point: {
                pixelSize: new Cesium.CallbackProperty(() => handleSize(key), false),
                color: Cesium.Color.fromCssColorString(SECTION.axisColors[AXIS_KEYS[axis]]),
                outlineColor: Cesium.Color.WHITE,
                outlineWidth: 2,
                disableDepthTestDistance: Number.POSITIVE_INFINITY
            }
        });
        handle.cvSection = { kind: "face", axis, sign, key };
    }));

    const moveHandle = viewer.entities.add({
        show: new Cesium.CallbackProperty(boxShown, false),
        position: new Cesium.CallbackProperty(() => S.box && toWorld(S.box.center), false),
        point: {
            pixelSize: new Cesium.CallbackProperty(() => handleSize("move") + 4, false),
            color: Cesium.Color.WHITE,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY
        }
    });
    moveHandle.cvSection = { kind: "move", key: "move" };

    function describeBox() {
        if (!S.box) return "No box yet";
        const [u, v, w] = S.box.half.map(h => (h * 2).toFixed(1));
        return `${u} \u00D7 ${v} \u00D7 ${w} m, rotated ${S.box.angle}\u00B0`;
    }

    // ---- Mouse: placing, hover, drag -------------------------------------
    function visualsOn() {
        return S.panelOpen && S.showVisuals && !!S.frame;
    }

    // Metres moved along a section-frame direction for a mouse movement.
    function metresAlong(dir, framePoint, start, end) {
        const world = toWorld(framePoint);
        const a = toWindow(scene, world);
        const b = toWindow(scene, add(world, dirToWorld(dir)));
        if (!a || !b) return 0;
        const sx = b.x - a.x, sy = b.y - a.y;
        const lengthSq = sx * sx + sy * sy; // (pixels per metre)^2
        if (lengthSq < 1e-6) return 0;
        return ((end.x - start.x) * sx + (end.y - start.y) * sy) / lengthSq;
    }

    // Where the mouse ray meets the horizontal plane z = height (frame).
    function groundPoint(windowPos, height) {
        const ray = scene.camera.getPickRay(windowPos);
        if (!ray) return undefined;
        const o = toFrame(ray.origin), d = dirToFrame(ray.direction);
        if (Math.abs(d.z) < 1e-6) return undefined;
        const t = (height - o.z) / d.z;
        return t > 0 ? add(o, mul(d, t)) : undefined;
    }

    // The section handle under a screen position (ignores plane / box fills).
    function handleAt(position) {
        const picks = scene.drillPick(position, 6);
        const hit = picks.find(p => p && p.id && p.id.cvSection && p.id.cvSection.kind !== "fill");
        return hit ? hit.id.cvSection : undefined;
    }

    // A surface point and its facing direction, from depth picking.
    function surfaceAt(position) {
        if (!scene.pickPositionSupported) return undefined;
        const p = scene.pickPosition(position);
        if (!p) return undefined;
        const px = scene.pickPosition(new Cesium.Cartesian2(position.x + 4, position.y));
        const py = scene.pickPosition(new Cesium.Cartesian2(position.x, position.y + 4));
        let normal;
        if (px && py) {
            const c = cross(sub(px, p), sub(py, p));
            if (C3.magnitude(c) > 1e-9) normal = dirToFrame(norm(c));
        }
        return { point: toFrame(p), normal };
    }

    function finishPlacing(position) {
        const mode = S.placing;
        S.placing = null;
        state.sectionPlacing = false;
        scene.canvas.style.cursor = "";
        const hit = surfaceAt(position);
        if (!hit) { setHint("No model surface there. Try again on the model."); render(); return; }
        if (mode === "box") { placeBox(hit.point); return; }

        // The arrow points at the camera side of the clicked surface, so
        // a floor clicked from above becomes a plan cut. Snap to a
        // horizontal plane or to a vertical plane facing the same way.
        const toCamera = sub(toFrame(scene.camera.positionWC), hit.point);
        let n = hit.normal || v3(0, 0, Math.sign(toCamera.z) || 1);
        if (dot(n, toCamera) < 0) n = mul(n, -1);
        const dir = Math.abs(n.z) > 0.7 ? v3(0, 0, Math.sign(n.z)) : norm(v3(n.x, n.y, 0));
        addPlane(dir, hit.point);
    }

    let drag = null;
    let lastHover = 0;
    const handler = new Cesium.ScreenSpaceEventHandler(scene.canvas);
    const block = () => { state.ignoreClickUntil = performance.now() + 300; };

    handler.setInputAction(click => {
        if (!S.placing) return;
        block();
        finishPlacing(click.position);
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    handler.setInputAction(down => {
        if (S.placing || !visualsOn()) return;
        const face = handleAt(down.position);
        if (!face) return;
        drag = { face, start: Cesium.Cartesian2.clone(down.position), moved: false };
        camera.enableInputs = false;
        scene.canvas.style.cursor = "grabbing";
    }, Cesium.ScreenSpaceEventType.LEFT_DOWN);

    handler.setInputAction(move => {
        if (drag) {
            if (Cesium.Cartesian2.distance(drag.start, move.endPosition) > 3) drag.moved = true;
            if (drag.moved) dragBy(drag.face, move.startPosition, move.endPosition);
            return;
        }
        // Hover feedback, at most every 80 ms.
        if (!visualsOn() || S.placing) return;
        const now = performance.now();
        if (now - lastHover < 80) return;
        lastHover = now;
        const face = handleAt(move.endPosition);
        const key = face ? face.key : null;
        if (key !== S.hover) {
            S.hover = key;
            scene.canvas.style.cursor = key ? "grab" : "";
        }
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    handler.setInputAction(() => {
        if (!drag) return;
        if (!drag.moved && drag.face.kind === "plane") {
            drag.face.plane.dir = mul(drag.face.plane.dir, -1); // click on the arrow: flip
            changed();
        }
        drag = null;
        block();
        camera.enableInputs = true;
        scene.canvas.style.cursor = S.hover ? "grab" : "";
    }, Cesium.ScreenSpaceEventType.LEFT_UP);

    function dragBy(face, start, end) {
        if (face.kind === "plane") {
            const plane = face.plane;
            plane.point = add(plane.point, mul(plane.dir, metresAlong(plane.dir, plane.point, start, end)));
            clampPlane(plane);
        } else if (face.kind === "face" && S.box) {
            const e = mul(boxAxes(S.box)[face.axis], face.sign); // outward
            const facePoint = add(S.box.center, mul(e, S.box.half[face.axis]));
            const delta = metresAlong(e, facePoint, start, end);
            const half = Math.max(SECTION.minGap / 2, S.box.half[face.axis] + delta / 2);
            const applied = (half - S.box.half[face.axis]) * 2;
            S.box.half[face.axis] = half;
            S.box.center = add(S.box.center, mul(e, applied / 2)); // opposite face stays put
        } else if (face.kind === "move" && S.box) {
            const a = groundPoint(start, S.box.center.z);
            const b = groundPoint(end, S.box.center.z);
            if (a && b) S.box.center = add(S.box.center, v3(b.x - a.x, b.y - a.y, 0));
        }
        changed();
    }

    // ---- Panel -------------------------------------------------------------
    const toolbar = viewer.container.querySelector(".cv-toolbar");
    const openButton = el("button", "cv-tool-button", "Section");
    openButton.title = "Section planes and section box";
    (toolbar || viewer.container).append(openButton);

    const panel = el("div", "cv-panel cv-section-panel");
    panel.style.display = "none";
    viewer.container.append(panel);

    const header = el("div", "cv-section-header");
    const closeButton = el("button", "cv-info-close", "\u00D7");
    closeButton.title = "Close (cuts stay on)";
    header.append(el("span", "cv-section-title", "Section"), closeButton);

    const tabs = el("div", "cv-section-tabs");
    const tabPlanes = el("button", null, "Planes");
    const tabBox = el("button", null, "Box");
    tabs.append(tabPlanes, tabBox);

    // Planes tab
    const planesTab = el("div", "cv-section-body");
    const addPlaneButton = el("button", "cv-primary-button", "+ Add plane");
    addPlaneButton.title = "Then click a floor or wall on the model";
    const quick = el("div", "cv-section-quick");
    quick.append(el("span", "cv-muted-small", "Quick add:"));
    const quickButtons = [
        ["Plan", "Horizontal cut through the middle, removes the top half", () => addPlane(v3(0, 0, 1), extentCenter())],
        ["Section N\u2013S", "Vertical cut running north-south, removes the east half", () => addPlane(v3(1, 0, 0), extentCenter())],
        ["Section E\u2013W", "Vertical cut running east-west, removes the north half", () => addPlane(v3(0, 1, 0), extentCenter())]
    ].map(([label, tip, action]) => {
        const b = el("button", "cv-small-button", label);
        b.title = tip;
        b.addEventListener("click", () => { if (ensureFrame()) action(); });
        quick.append(b);
        return b;
    });
    const planeList = el("div", "cv-plane-list");
    const clearPlanes = el("button", "cv-link", "Clear all");
    clearPlanes.addEventListener("click", () => {
        [...S.planes].forEach(p => (p.entities || []).forEach(e => viewer.entities.remove(e)));
        S.planes = [];
        changed();
    });
    planesTab.append(addPlaneButton, quick, planeList, clearPlanes);

    // Box tab
    const boxTab = el("div", "cv-section-body");
    const boxButtons = el("div", "cv-section-quick");
    const fitButton = el("button", "cv-primary-button", "Fit to model");
    fitButton.title = "A box around the whole model; then drag its faces inwards";
    const placeButton = el("button", "cv-small-button", "Place on model");
    placeButton.title = "Then click a point on the model; a smaller box is centred there";
    boxButtons.append(fitButton, placeButton);
    const rotateRow = el("div", "cv-section-row");
    const rotate = el("input", "cv-slider");
    rotate.type = "range"; rotate.min = "-90"; rotate.max = "90"; rotate.step = "1"; rotate.value = "0";
    const rotateValue = el("span", "cv-muted-small", "0\u00B0");
    rotateRow.append(el("span", "cv-muted-small", "Rotate"), rotate, rotateValue);
    const boxInfo = el("div", "cv-muted-small cv-box-info");
    const clearBox = el("button", "cv-link", "Remove box");
    boxTab.append(boxButtons, rotateRow, boxInfo, clearBox);

    // Footer
    const footer = el("div", "cv-section-footer");
    const showLabel = el("label", "cv-check");
    const showCheck = el("input");
    showCheck.type = "checkbox";
    showCheck.checked = true;
    showLabel.append(showCheck, document.createTextNode(" Show frame and handles"));
    const hint = el("div", "cv-section-hint");
    footer.append(showLabel, hint);

    panel.append(header, tabs, planesTab, boxTab, footer);

    function setHint(text) { hint.textContent = text; }

    function defaultHint() {
        if (S.placing === "plane") return "Click a floor or wall on the model to place the plane. Esc to cancel.";
        if (S.placing === "box") return "Click a point on the model to centre the box. Esc to cancel.";
        if (S.tab === "planes") {
            return S.planes.length
                ? "Drag an arrow to move its plane. Click an arrow to flip it. The arrow points at the part that is cut away."
                : "Add a plane by clicking the model, or use Quick add.";
        }
        return S.box
            ? "Drag a coloured dot to move that face. Drag the white dot to move the box."
            : "Start with Fit to model, then drag the faces inwards.";
    }

    function startPlacing(mode) {
        if (!ensureFrame()) return;
        S.placing = S.placing === mode ? null : mode;
        state.sectionPlacing = !!S.placing;
        scene.canvas.style.cursor = S.placing ? "crosshair" : "";
        render();
    }

    addPlaneButton.addEventListener("click", () => startPlacing("plane"));
    placeButton.addEventListener("click", () => startPlacing("box"));
    fitButton.addEventListener("click", () => { if (ensureFrame()) fitBox(); });
    clearBox.addEventListener("click", () => { S.box = null; changed(); });
    rotate.addEventListener("input", () => {
        if (!S.box) return;
        S.box.angle = Number(rotate.value);
        changed();
    });
    tabPlanes.addEventListener("click", () => { S.tab = "planes"; cancelPlacing(); changed(); });
    tabBox.addEventListener("click", () => { S.tab = "box"; cancelPlacing(); changed(); });
    showCheck.addEventListener("change", () => { S.showVisuals = showCheck.checked; render(); });
    openButton.addEventListener("click", () => setPanelOpen(!S.panelOpen));
    closeButton.addEventListener("click", () => setPanelOpen(false));
    document.addEventListener("keydown", e => { if (e.key === "Escape" && S.placing) { cancelPlacing(); render(); } });

    function cancelPlacing() {
        S.placing = null;
        state.sectionPlacing = false;
        scene.canvas.style.cursor = "";
    }

    function setPanelOpen(open) {
        S.panelOpen = open;
        panel.style.display = open ? "" : "none";
        if (!open) cancelPlacing();
        render();
    }

    function renderPlaneList() {
        planeList.replaceChildren();
        if (S.planes.length === 0) {
            planeList.append(el("div", "cv-muted-small", "No planes yet."));
            return;
        }
        S.planes.forEach(plane => {
            const row = el("div", "cv-plane-row" + (plane.visible ? "" : " off"));
            const swatch = el("span", "cv-swatch");
            swatch.style.background = plane.color;
            const text = el("div", "cv-plane-text");
            text.append(el("div", "cv-plane-name", plane.name), el("div", "cv-muted-small", describePlane(plane)));
            const hide = el("button", "cv-small-button", plane.visible ? "Hide" : "Show");
            hide.title = "Turn this cut off / on";
            hide.addEventListener("click", () => { plane.visible = !plane.visible; changed(); });
            const flip = el("button", "cv-small-button", "Flip");
            flip.title = "Cut away the other side";
            flip.addEventListener("click", () => { plane.dir = mul(plane.dir, -1); changed(); });
            const del = el("button", "cv-small-button", "\u00D7");
            del.title = "Delete plane";
            del.addEventListener("click", () => removePlane(plane));
            row.append(swatch, text, hide, flip, del);
            planeList.append(row);
        });
    }

    function render() {
        tabPlanes.classList.toggle("active", S.tab === "planes");
        tabBox.classList.toggle("active", S.tab === "box");
        planesTab.style.display = S.tab === "planes" ? "" : "none";
        boxTab.style.display = S.tab === "box" ? "" : "none";

        const full = S.planes.length >= SECTION.maxPlanes;
        addPlaneButton.disabled = full;
        quickButtons.forEach(b => { b.disabled = full; });
        addPlaneButton.classList.toggle("active", S.placing === "plane");
        addPlaneButton.textContent = S.placing === "plane" ? "Click the model\u2026" :
            (full ? `Maximum ${SECTION.maxPlanes} planes` : "+ Add plane");
        placeButton.classList.toggle("active", S.placing === "box");
        clearPlanes.style.display = S.planes.length ? "" : "none";
        if (S.frame) renderPlaneList(); else planeList.replaceChildren(el("div", "cv-muted-small", "No planes yet."));

        rotate.disabled = !S.box;
        rotate.value = String(S.box ? S.box.angle : 0);
        rotateValue.textContent = `${S.box ? S.box.angle : 0}\u00B0`;
        boxInfo.textContent = describeBox();
        clearBox.style.display = S.box ? "" : "none";

        setHint(defaultHint());

        const cutting = S.cutting;
        openButton.classList.toggle("active", cutting);
        openButton.classList.toggle("open", S.panelOpen);
        openButton.textContent = cutting ? "Section \u25CF" : "Section";
        scene.requestRender();
    }

    function changed() {
        applyClipping();
        render();
    }

    // A different project: its models need a new frame, so start clean.
    on("project", () => {
        S.planes.forEach(p => (p.entities || []).forEach(e => viewer.entities.remove(e)));
        S.planes = [];
        S.box = null;
        S.dirty = true;
        cancelPlacing();
        changed();
    });

    render();
    return { setPanelOpen };
}

