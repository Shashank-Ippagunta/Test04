// =====================================================================
//  utils.js  -  small helpers shared by every module (no Cesium code)
//  Non-ASCII characters are written as \u escapes on purpose.
// =====================================================================

// Makes property and category names comparable:
// "OST_Walls" -> "walls", "Revit Element ID" -> "revitelementid"
export function normaliseName(name) {
    return String(name)
        .toLowerCase()
        .replace(/^ost_/, "")
        .replace(/_x[0-9a-f]{4}_/g, "")
        .replace(/[^a-z0-9]/g, "");
}

export function isBlank(value) {
    return value === undefined || value === null ||
        (typeof value === "string" && value.trim() === "");
}

// joinParts(["Floor", "", "300 THK"], " / ") -> "Floor / 300 THK"
export function joinParts(parts, separator = " ") {
    return parts.filter(p => !isBlank(p)).map(String).join(separator);
}

// Number + unit, e.g. formatMeasure("m")(12.345) -> "12.35 m".
// Text that is not a plain number (e.g. "12.3 sq m") is shown as-is.
export function formatMeasure(unit) {
    return value => {
        const n = typeof value === "number" ? value : Number(String(value).trim());
        if (isNaN(n)) return String(value);
        return `${n.toFixed(2)} ${unit}`;
    };
}

export const formatVolume = formatMeasure("m\u00B3");

export function displayValue(value) {
    if (isBlank(value)) return "";
    if (typeof value === "object") {
        try { return JSON.stringify(value); } catch (e) { return String(value); }
    }
    return String(value);
}

export function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

// Plain text from description HTML.
export function htmlToText(html, maxLength = 1000) {
    if (isBlank(html)) return "";
    const doc = new DOMParser().parseFromString(String(html), "text/html");
    const text = (doc.body.textContent || "").replace(/\s+/g, " ").trim();
    return text.length > maxLength ? text.slice(0, maxLength) + "\u2026" : text;
}

// Two-column table rows in description HTML -> [[name, value], ...]
// (ArcGIS, FME and Cesium all write attributes this way.)
export function htmlTableFields(html) {
    if (isBlank(html)) return [];
    const doc = new DOMParser().parseFromString(String(html), "text/html");
    const rows = [];
    doc.querySelectorAll("tr").forEach(tr => {
        const cells = tr.querySelectorAll("th, td");
        if (cells.length !== 2) return;
        const name = cells[0].textContent.trim();
        const value = cells[1].textContent.trim();
        if (name) rows.push([name, value]);
    });
    return rows;
}
