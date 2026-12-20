// =====================================================================
//  state.js  -  what the user has currently chosen, shared by all modules
// =====================================================================

import { DEFAULT_VIEW_MODE } from "./config.js";

export const state = {
    viewMode: DEFAULT_VIEW_MODE, // "3d" | "2d" | "all"  (what is shown on the map)
    legendMode: DEFAULT_VIEW_MODE === "2d" ? "kml" : "3d", // which legend is shown
    activeProject: null,         // project picked in "Navigate To"
    // Legend filters: null = everything shown, otherwise a Set of what is shown.
    classFilter: null,           // 3D: standard class names
    kmlFilter: null,             // KML: "<layer index>::<style key>"
    selectedFeature: null,       // clicked 3D object
    selectedEntity: null         // clicked KML object
};

// New categories appear while tiles stream in. Modules call
// requestRefresh(); listeners run once, 300 ms later.
const listeners = [];
let timer;

export function onRefresh(listener) {
    listeners.push(listener);
}

export function requestRefresh() {
    if (timer !== undefined) return;
    timer = setTimeout(() => {
        timer = undefined;
        listeners.forEach(fn => fn());
    }, 300);
}

// Simple events between modules:
//   "project" (project or null)  a project was picked in "Navigate To"
//   "view"    ("3d"|"2d"|"all")  the view toggle changed
const events = {};

export function on(name, listener) {
    (events[name] = events[name] || []).push(listener);
}

export function emit(name, ...args) {
    (events[name] || []).forEach(fn => fn(...args));
}
