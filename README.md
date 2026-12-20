# Cesium Projects Viewer - structure and editing guide

## Files

```
index.html          Page shell: loads Cesium, viewer.css and js/main.js
css/viewer.css      Look of the toolbar, toggles, legend and info box
js/config.js        * ALL project settings - the file you normally edit
js/main.js          Starts the viewer and wires the modules together
js/projects.js      Turns PROJECTS into dataset lists and back
js/state.js         Shared view / legend / selection state
js/utils.js         Small helpers (name matching, formatting)
js/categories.js    Works out each 3D object's standard class
js/tilesets.js      Loads 3D tilesets, colouring shader and style
js/kml.js           Loads KML/KMZ, style legend groups, KML fields
js/ionElements.js   Fetches full Revit properties of a clicked element from Cesium ion
js/legend.js        Legend panel with 3D | KML toggle + filter dropdown
js/navigation.js    "Navigate To" project list + 3D | 2D | All toggle
js/inspector.js     Click selection and the info box
js/section.js       Section plane / section box tool
```

The files are ES modules, so the page must be served over http(s).
All JS files are plain ASCII (symbols like x, m2, m3 are \u escapes), so
they display correctly whatever encoding the web server sends.

## On screen

- **Top left:** "Navigate To" lists projects, e.g. "Saadiyat (3D)",
  "New Project (3D + 2D)". Next to it, **3D | 2D | All**:
  - 3D: tilesets only, category legend
  - 2D: KML only, KML legend
  - All: both; the legend's own 3D | KML buttons choose the legend
- **Below it:** filter dropdown for the legend that is showing: "All",
  one category only, or "Custom" when several are picked in the legend.
- **Top right:** legend with a **3D | KML** toggle. Legend rows filter
  the map: click a row to show / hide it, double-click to show only it,
  or use Show all / Hide all. Hidden rows are greyed and struck through.
  The KML filter resets when you leave the KML legend or change project. The KML legend shows
  the KML of the selected project (all KML if none is selected).
- **Section button (toolbar):** works like the Autodesk Forma viewer.
  Two tabs; only the open tab cuts the model.
  - **Planes** (up to 6): "+ Add plane", then click a floor (plan cut) or
    a wall (vertical cut parallel to it). Or Quick add: Plan, Section N-S,
    Section E-W. Each plane has an arrow on the model that points at the
    part being cut away: drag it to move the plane, click it to flip.
    The list has Hide / Flip / Delete per plane, and Clear all.
  - **Box**: "Fit to model" (then drag faces inwards) or "Place on model"
    (click a point). Drag a coloured dot to move that face, drag the
    white dot to move the box, use Rotate to match a rotated grid.
  - Closing the panel keeps the cuts (button shows "Section" with a dot);
    picking another project clears them. Cut edges are outlined in yellow.
    You can still click elements through the see-through plane fills.
  - Cesium shows cut objects hollow (no solid fill on the cut face).
  - Colours, handle size, max planes: `SECTION` in config.js.
- **Bottom left:** info box; x closes it and clears the selection.

## Common edits (all in js/config.js)

**Add a project, or add data to one:** edit `PROJECTS`.

```js
{
    name: "New Project",
    tilesets: [{ assetId: 1111111 }, { assetId: 1111112, name: "New Project MEP" }],
    kml: [{ assetId: 2222222, name: "New Project site plan" }]
}
```

Tilesets and KML of one project can sit in the same place. Each tileset
or KML takes the project name unless you give it a `name`.

**Start-up view:** `DEFAULT_VIEW_MODE = "all"` (or "3d" / "2d").

**Where 3D details come from:** Revit models tiled by Cesium ion keep
only an element id, category and model on each 3D object. On click, the
viewer asks the Cesium ion Asset Elements API for that element's full
properties (`ION_ELEMENTS` in config.js; the token needs the
`assets:read` scope). The first click on each model prints every
available property name in the console as `[Element properties]`. Copy
names from there into the field lists or `sharedParameters`. Names match
the full ion name ("IFC Parameters.IfcGUID") or just the last part
("IfcGUID").

**3D info box:** `INFO_PANEL_3D`. Fields: Model name, Family / Type,
Category, Revit Element ID, IfcGUID, Level name, Volume. Then
"Shared parameters": list yours in `sharedParameters`; if an object has
none of them it shows NA. Every other property is in "All properties".

**KML info box:** `INFO_PANEL_KML`. Fields: DWG Name, Layer, Type, Area,
Length. Each tries a list of attribute names; DWG Name, Layer and Type
then fall back to the KML document name, the KML folder and the geometry
type. Area and Length come only from the KML, otherwise NA. Units are in
`KML_UNITS`.

KML attributes are read from ExtendedData (`<Data>` and `<SchemaData>`,
which the code converts because Cesium ignores it) and from name/value
tables in the description.

**Check the KML field match:** open the browser console (F12):

```
[KML fields] Oxagon
  attributes found: Layer, Shape_Area, Entity, ...
    DWG Name <- no match: uses fallback
    Layer <- Layer
    Area <- Shape_Area
    Length <- no match: shows NA
```

If a field shows NA but the attribute exists under another name, add that
name to the field's `properties` list.

**Missing value text:** `MISSING_VALUE = "NA"`.

**Rename KML legend rows:** copy a key from the console's
`[KML legend]` lines into `styleLabels` of that KML.

**Category colours / rules:** `STANDARD_CLASSES`, `CATEGORY_OVERRIDES`
(see the `[Colour mapping]` console lines).

## Field definition format

```js
{ label: "Pour", properties: ["Pour Number", "Pour_No"] }
{ label: "Layer", properties: ["Layer"], fallback: ctx => ctx.folderName }
{ label: "Area", properties: ["Area"], format: formatMeasure("m\u00B2") }
{ label: "Model name", value: ctx => ctx.tilesetName + " / " + ctx.modelName }
```

Name matching ignores case, spaces and underscores.

## Hooks for the 4D dashboard

Add schedule fields to `INFO_PANEL_3D.fields` as `value` functions that
look up the schedule by `ctx.get(["IfcGUID"])` or the Revit Element ID.
No other file needs to change.
