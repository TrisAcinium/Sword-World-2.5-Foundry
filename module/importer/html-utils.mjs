/**
 * Shared HTML DOM helpers for Wikidot and external page parsing.
 */

export function isHtmlDocument(input = "") {
  return /<(?:html|body|div|table|tr|h[1-6]|section|article|main|script)[\s>]/i.test(String(input ?? ""));
}

export function parseHtmlDom(html = "") {
  if (typeof DOMParser === "undefined") return null;
  try {
    return new DOMParser().parseFromString(String(html ?? ""), "text/html");
  } catch {
    return null;
  }
}

export function extractContentRoot(doc) {
  if (!doc) return null;
  const root = doc.querySelector?.("#page-content, .page-content, main") || doc.body || doc.documentElement;
  if (!root) return null;
  const cloned = typeof root.cloneNode === "function" ? root.cloneNode(true) : root;
  cloned.querySelectorAll?.(
    "script, style, .page-tags, .printuser, #side-bar, #header, #footer, #action-area, .page-options-bottom"
  ).forEach?.(node => node.remove?.());
  return cloned;
}

function cellTextWithBreaks(cell, cleanTextFn) {
  if (!cell) return "";
  if (typeof cell.cloneNode === "function") {
    const clone = cell.cloneNode(true);
    clone.querySelectorAll?.("img").forEach?.(img => img.remove?.());
    clone.querySelectorAll?.("br").forEach?.(br => br.replaceWith?.(" "));
    return cleanTextFn(clone.textContent ?? "");
  }
  return cleanTextFn(cell.textContent ?? "");
}

export function extractHtmlTableGrid(table, cleanTextFn = value => String(value ?? "").trim()) {
  if (!table?.querySelectorAll) return [];
  const grid = [];
  const spans = [];
  for (const tr of [...table.querySelectorAll("tr")]) {
    const row = [];
    let col = 0;
    const fillPendingSpans = () => {
      while (spans[col]?.remaining > 0) {
        row.push(spans[col].text);
        spans[col].remaining -= 1;
        col += 1;
      }
    };
    fillPendingSpans();
    for (const cell of [...tr.querySelectorAll("th, td")]) {
      fillPendingSpans();
      const text = cellTextWithBreaks(cell, cleanTextFn);
      const rowspan = Math.max(1, Number.parseInt(cell.getAttribute?.("rowspan") || "1", 10) || 1);
      const colspan = Math.max(1, Number.parseInt(cell.getAttribute?.("colspan") || "1", 10) || 1);
      for (let offset = 0; offset < colspan; offset++) {
        row.push(text);
        if (rowspan > 1) spans[col] = { remaining: rowspan - 1, text };
        col += 1;
      }
    }
    fillPendingSpans();
    if (row.some(Boolean)) grid.push(row);
  }
  return grid;
}

export function alignCellsToHeader(cells = [], headerLength = 0) {
  const aligned = [...cells];
  while (aligned.length > headerLength && !aligned[0]) aligned.shift();
  while (aligned.length > headerLength && !aligned[aligned.length - 1]) aligned.pop();
  while (aligned.length > headerLength) {
    const emptyAt = aligned.findIndex(cell => !cell);
    if (emptyAt < 0) break;
    aligned.splice(emptyAt, 1);
  }
  return aligned;
}
