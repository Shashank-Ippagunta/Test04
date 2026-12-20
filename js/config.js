// =====================================================================
//  config.js  -  THE ONLY FILE YOU NORMALLY NEED TO EDIT
// ---------------------------------------------------------------------
//  Everything project-specific lives here: the Cesium ion token, the
//  projects and their datasets, the category classes and the info box
//  fields. The other modules contain no project names or asset IDs.
//
//  Special characters (m2, m3, x) are written as \u escapes so they
//  display correctly whatever encoding the web server sends.
// =====================================================================

import { joinParts, formatVolume, formatMeasure } from "./utils.js";

// ---------------------------------------------------------------------
// 1. CESIUM ION TOKEN
// ---------------------------------------------------------------------
// Visible to anyone who opens the page. In your Cesium ion account
// (Access Tokens), limit it to these assets and your site's URL.
export const CESIUM_ION_TOKEN =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJqdGkiOiJmYTk3MGNmYy0xOTM3LTQ3NDctYjNmOS1jNTRmMmNiMTMyNWEiLCJpZCI6MTg1MzUyLCJpYXQiOjE3MDI5OTc5OTh9.ugcyQ7GxmVYUf1r9tYRs9oQH2-_WluiNUCyCX43agHo";

// ---------------------------------------------------------------------
// 2. BASE MAP AND START-UP VIEW
// ---------------------------------------------------------------------
export const BASEMAP = "world";        // "world" (Cesium World Imagery) or "osm"
export const DEFAULT_VIEW_MODE = "all"; // "3d", "2d" or "all"

// ---------------------------------------------------------------------
// 3. PROJECTS  -  one entry per project, each with its own datasets
// ---------------------------------------------------------------------
// A project can have any number of 3D tilesets and KML datasets; they
// can sit in the same place. The "Navigate To" list shows project names.
//
// Tileset options:
//   assetId  OR url   Cesium ion asset ID, or a URL to a tileset.json.
//   name              Label in the info box (default: the project name).
//   colourByCategory  false = keep the model's own materials.
//   targetHeight      Moves the model so its origin sits at this height (m).
//   classProperty     Property holding the category, if detection is wrong.
//   sourceSystem      "Revit" (default), "IFC", ... shown with the category.
//   elementLookup     false = don't fetch element details from Cesium ion.
//   maximumScreenSpaceError   Detail vs speed.
//
// KML options:
//   assetId  OR url   Cesium ion asset ID, or a URL to a .kml / .kmz.
//   name              Label in the legend (default: the project name).
//   clampToGround     true = drape polygons/lines on the terrain.
//   styleLabels       Rename legend rows; keys are printed in the console.
export const PROJECTS = [
    {
        name: "Saadiyat",
        tilesets: [{ assetId: 6246644 }],
        kml: [{ assetId: 6262313, styleLabels: {} }]
    },
    {
        name: "Fountain",
        tilesets: [{ assetId: 6246535 }],
        kml: []
    },
    {
        name: "Diriyah",
        tilesets: [{ assetId: 6216139, targetHeight: -18 }],
        kml: []
    },
    {
        name: "NISI",
        tilesets: [{ assetId: 6247704 }],
        kml: []
    },
    {
        name: "Oxagon",
        tilesets: [],
        kml: [{ assetId: 6195061, styleLabels: {} }]
    }
    // Example of a project with both, in the same place:
    // {
    //     name: "New Project",
    //     tilesets: [{ assetId: 1111111 }],
    //     kml: [{ assetId: 2222222, name: "New Project site plan" }]
    // }
];

// ---------------------------------------------------------------------
// 4. STANDARD CATEGORY CLASSES (3D colouring)
// ---------------------------------------------------------------------
// A source category goes into the first class whose keyword appears in
// its name. Order matters.
export const STANDARD_CLASSES = [
    { name: "Walls",              color: "red",     keywords: ["wall"] },
    { name: "Floors and Slabs",   color: "orange",  keywords: ["floor", "flor", "slab"] },
    { name: "Columns",            color: "cyan",    keywords: ["column", "cols"] },
    { name: "Structural Framing", color: "blue",    keywords: ["framing", "beam", "girder", "brace", "truss"] },
    { name: "Topography",         color: "green",   keywords: ["topo", "terrain"] },
    { name: "Stairs",             color: "yellow",  keywords: ["stair", "strs"] },
    { name: "Ramps",              color: "magenta", keywords: ["ramp"] }
];

export const OTHER_CLASS = { name: "Other", color: "lightgrey" };

// Per tileset name: { "Saadiyat": { "OST_GenericModel": "Walls" } }
export const CATEGORY_OVERRIDES = {};

// Properties that may hold the category, tried in order.
export const CLASS_PROPERTY_CANDIDATES = [
    "category", "categoryname", "revitcategory", "builtincategory",
    "ifcclass", "ifcclassname", "ifctype", "ifcentity",
    "class", "classname", "objecttype", "type", "layer"
];

// ---------------------------------------------------------------------
// 5. COLOURS AND PERFORMANCE
// ---------------------------------------------------------------------
export const COLOURING = {
    alpha: 1.0,
    shadeFaces: true,
    selectedColor: "white"
};

export const PERFORMANCE = {
    maximumScreenSpaceError: 32,
    maxDetectionTries: 500
};

// ---------------------------------------------------------------------
// 6. ELEMENT DETAILS FROM CESIUM ION
// ---------------------------------------------------------------------
// Revit models tiled by Cesium ion carry only an element id on each
// object; the full properties are fetched from Cesium ion on click.
// The token above needs the "assets:read" scope.
// Switch off for one tileset with  elementLookup: false  in PROJECTS.
export const ION_ELEMENTS = {
    enabled: true,
    idProperty: "element",           // property holding the element id
    apiUrl: "https://api.cesium.com"
};

// ---------------------------------------------------------------------
// 7. SECTION TOOL (section plane / section box)
// ---------------------------------------------------------------------
export const SECTION = {
    maxPlanes: 6,
    planeColors: ["#ff8c1a", "#2fb5ff", "#b06cff", "#38d27a", "#ff5c8a", "#ffd23f"],
    planeFillAlpha: 0.12,  // see-through fill of a plane
    boxColor: "#ffffff",
    boxFillAlpha: 0.05,
    axisColors: { x: "#ff5555", y: "#55dd55", z: "#5599ff" }, // box face handles
    handleSize: 14,        // drag handles, pixels
    edgeColor: "yellow",   // outline where a cut meets the model
    edgeWidth: 1.0,
    boxStartFraction: 0.35, // "Place on model": box size as a share of the model
    minGap: 0.5            // smallest box size along an axis, metres
};

// ---------------------------------------------------------------------
// 8. INFO BOX
// ---------------------------------------------------------------------
// Each field has a label and EITHER
//   properties: [...]   names to try, first non-empty wins
//                       (case, spaces and underscores are ignored)
//   value: ctx => ...   a function for combined values
// Optional: fallback: ctx => ...  used when no property has a value
//           format: v => text,  mono: true (monospace)
// A field with no value shows MISSING_VALUE.
export const MISSING_VALUE = "NA";

// ---- 3D objects -------------------------------------------------------
// ctx.get([...]) looks in the object's own properties and in the element
// details from Cesium ion. Names match either the full ion name
// ("IFC Parameters.IfcGUID") or the part after the last dot ("IfcGUID").
// The console prints every available name ("[Element properties]") the
// first time you click an element of each model.
// ctx also has: tilesetName, projectName, assetId, modelName, elementLabel,
//      className, sourceName, sourceSystem
export const INFO_PANEL_3D = {
    title: ctx =>
        ctx.get(["Family", "Family Name"]) || ctx.elementLabel ||
        (ctx.sourceName ? String(ctx.sourceName).replace(/^OST_/i, "") : ctx.className),

    fields: [
        {
            label: "Model name",
            value: ctx => {
                const name = joinParts([ctx.tilesetName, ctx.modelName], " / ");
                return ctx.assetId ? `${name} (ion asset ${ctx.assetId})` : name;
            }
        },
        {
            label: "Family / Type",
            value: ctx => joinParts([
                ctx.get(["Family", "Family Name"]),
                ctx.get(["Type", "Type Name", "Family and Type"])
            ], " / ")
        },
        {
            label: "Category",
            value: ctx => ctx.sourceName
                ? `${ctx.className} (${ctx.sourceSystem}: ${String(ctx.sourceName).replace(/^OST_/i, "")})`
                : ctx.className
        },
        { label: "Revit Element ID", properties: ["Revit.Element Identifier", "Element Identifier", "Revit Element ID", "ElementId", "Element ID", "Element_ID"] },
        { label: "IfcGUID", properties: ["IFC Parameters.IfcGUID", "IfcGUID", "IFC GUID", "IfcGlobalId", "GlobalId", "GUID"], mono: true },
        { label: "Level name", properties: ["Level", "Level Name", "Reference Level", "Base Constraint", "Base Level", "Schedule Level"] },
        { label: "Volume", properties: ["Volume"], format: formatVolume }
    ],

    // Your Revit shared parameters, as named in the model (copy the names
    // from the "[Element properties]" console list).
    // If the object has none of them, the section shows "NA"; all other
    // properties are always listed in the collapsible list below it.
    sharedParameters: [
        // "Member Mark",
        // "Pour Number",
        // "Zone"
    ],

    maxAllProperties: 200
};

// ---- KML objects ------------------------------------------------------
// Values are read from the placemark's ExtendedData (including
// SchemaData) and from tables in its description.
// ctx: get([...]), entityName, documentName, folderName, folderPath,
//      geometryType, datasetName, projectName
// The browser console prints "[KML fields]" with the field names each
// KML really has; add them to the lists below if a value shows NA.
export const KML_UNITS = { area: "m\u00B2", length: "m" };

export const INFO_PANEL_KML = {
    title: ctx => ctx.entityName || ctx.get(["Layer", "LayerName"]) || "KML object",

    fields: [
        {
            label: "DWG Name",
            properties: [
                "DWG Name", "DWGName", "DWG", "DocName", "DocPath", "Drawing", "Drawing Name",
                "DrawingName", "Source File", "SourceFile", "File Name", "FileName", "Document",
                "autocad_source_file", "fme_basename", "fme_dataset"
            ],
            fallback: ctx => ctx.documentName // the KML document name
        },
        {
            label: "Layer",
            properties: ["Layer", "LayerName", "Layer Name", "CAD Layer", "autocad_layer", "dwg_layer"],
            fallback: ctx => ctx.folderName   // CAD exports usually make one folder per layer
        },
        {
            label: "Type",
            properties: [
                "Type", "Entity", "EntityType", "Entity Type", "autocad_entity", "fme_type",
                "fme_geometry", "SubClasses", "ObjectType", "Geometry"
            ],
            fallback: ctx => ctx.geometryType // Polygon / Line / Point
        },
        {
            label: "Area",
            properties: ["Area", "Shape_Area", "ShapeArea", "Area_m2", "AreaM2", "autocad_area", "Calc_Area"],
            format: formatMeasure(KML_UNITS.area)
        },
        {
            label: "Length",
            properties: ["Length", "Shape_Length", "ShapeLength", "Perimeter", "Length_m", "autocad_length", "Calc_Length"],
            format: formatMeasure(KML_UNITS.length)
        }
    ]
};
