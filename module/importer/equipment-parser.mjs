import { normalizeSlug } from "../rules/slugs.mjs";
import { recoveryResource } from "../rules/recovery-items.mjs";
import {
  alignCellsToHeader,
  extractContentRoot,
  extractHtmlTableGrid,
  isHtmlDocument,
  parseHtmlDom
} from "./html-utils.mjs";

const clean = value => String(value ?? "")
  .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
  .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
  .replace(/<[^>]+>/g, " ")
  .replace(/[*_`]/g, "")
  .replace(/\bGrapplers\b/gi, "Martial Artists")
  .replace(/\bGrappler\b/gi, "Martial Artist")
  .replace(/\s+/g, " ")
  .trim();

const PRICE = String.raw`\d[\d,]*(?:\/[\d,]+)*(?:\s*[–â€“-]\s*\d[\d,]*)?\+?(?:\s*\+\s*\d+\s+reputation)?`;

const splitPrice = value => {
  const text = clean(value);
  const match = text.match(new RegExp(`^(${PRICE})(?:\\s+|(?=[A-Za-z+]))?(.*)$`, "i"));
  if (!match) return null;
  return { priceText:match[1].trim(), notes:match[2].trim() };
};

const CLASS_SPECIFIC_PRICE = String.raw`(?:\d[\d,]*(?:\/[\d,]+)*(?:\s*[–â€“-]\s*\d[\d,]*)?\+?(?:\s+per\s+point)?(?:\s+or\s+(?:weapon|staff)\s+price\s*\+\s*\d[\d,]*)?(?:\s*\+\s*\d+\s+reputation)?|(?:weapon(?:\s+price)?|spear|shield)\s*\+\s*\d[\d,]*(?:\s*\+\s*\d+\s+reputation)?)`;
const CLASS_SPECIFIC_STANCE = String.raw`(?:1H(?:\s+or\s+as\s+staff)?(?:\s*,\s*2H)?(?:\s*,\s*R Hand)?(?:\s*,\s*L Hand)?(?:\s*,\s*Other)?|2H(?:\s*,\s*Back)?|Any|Back(?:\s*,\s*Waist)?(?:\s*,\s*Feet)?(?:\s*,\s*Other)?|Feet(?:\s*,\s*Other)?|R Hand\s*,\s*L Hand\s*,\s*Waist\s*,\s*Other|Head\s*,\s*Neck\s*,\s*Back\s*,\s*R Hand\s*,\s*L Hand\s*,\s*Waist|As weapon|As spear|As shield)`;

function resolveRecoveryResource(name = "", notes = "", hasPowerTable = false) {
  const combined = `${name} ${notes}`;
  if (!hasPowerTable && !/(?:restore|recover|回復|恢復)[^.!。\n]*\b(?:HP|MP)\b/i.test(combined)) {
    return "";
  }
  return recoveryResource({ name, system: { slug: normalizeSlug(name), notes } });
}

function buildEquipmentItem({
  name,
  category,
  stance = "-",
  consumable = false,
  priceText = "",
  notes = "",
  powerData = null,
  sourceUrl = ""
}) {
  const cleanName = clean(name);
  const cleanPriceText = clean(priceText);
  const cleanNotes = clean(notes);
  return {
    slug: normalizeSlug(cleanName),
    name: cleanName,
    category,
    stance: clean(stance) || "-",
    consumable: Boolean(consumable),
    recoveryResource: resolveRecoveryResource(cleanName, cleanNotes, Boolean(powerData)),
    price: Number(cleanPriceText.replace(/,/g, "").match(/\d+/)?.[0] || 0),
    priceText: cleanPriceText,
    reputationRequirement: Number(cleanPriceText.match(/\+\s*(\d+)\s+reputation/i)?.[1] || 0),
    notes: cleanNotes,
    hasPowerTable: Boolean(powerData),
    power: powerData?.power ?? 0,
    powerTable: powerData?.powerTable ?? {},
    critical: powerData?.critical ?? 0,
    additionalDamage: powerData?.additionalDamage ?? 0,
    sourceUrl
  };
}

function normalizeHeaderCell(value = "") {
  return clean(value)
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function parseClassSpecificHtml(input = "", sourceUrl = "") {
  const doc = parseHtmlDom(input);
  const content = extractContentRoot(doc);
  if (!content) return [];

  const rows = [];
  for (const table of [...content.querySelectorAll("table")]) {
    const grid = extractHtmlTableGrid(table, clean);
    const headerAt = grid.findIndex(row => {
      const joined = row.map(normalizeHeaderCell).join(" ");
      return /\bname\b/.test(joined) && /\bstance\b/.test(joined) && /\bprice\b/.test(joined);
    });
    if (headerAt < 0) continue;
    const headers = grid[headerAt].map(normalizeHeaderCell);
    const nameIndex = headers.findIndex(h => /^name$/.test(h));
    const stanceIndex = headers.findIndex(h => /^stance$/.test(h));
    const priceIndex = headers.findIndex(h => /^price$/.test(h));
    const notesIndex = headers.findIndex(h => /^notes?$/.test(h));
    if ([nameIndex, stanceIndex, priceIndex].some(idx => idx < 0)) continue;

    for (const rawRow of grid.slice(headerAt + 1)) {
      const cells = alignCellsToHeader(rawRow, headers.length);
      const name = clean(cells[nameIndex]);
      const priceText = clean(cells[priceIndex]);
      if (!name || !priceText || /^name$/i.test(name)) continue;
      rows.push(buildEquipmentItem({
        name,
        category: "Class-Specific Items",
        stance: clean(cells[stanceIndex]) || "-",
        consumable: false,
        priceText,
        notes: notesIndex >= 0 ? clean(cells[notesIndex]) : "",
        sourceUrl
      }));
    }
  }
  return rows.length ? [{ name: "Class-Specific Items", items: rows }] : [];
}

function parseEquipmentHtml(input = "", sourceUrl = "", options = {}) {
  const doc = parseHtmlDom(input);
  const content = extractContentRoot(doc);
  if (!content) return [];

  const tables = [];
  let currentTable = options.defaultCategory ? { name: options.defaultCategory, items: [] } : null;
  if (currentTable) tables.push(currentTable);

  const ignoredHeading = /^(?:general equipment|site navigation|create a page|return to list|table of contents)$/i;
  for (const node of [...content.querySelectorAll("h1, h2, h3, h4, h5, h6, table")]) {
    if (/^H[1-6]$/.test(node.tagName)) {
      const headingText = clean(node.textContent);
      if (!headingText || ignoredHeading.test(headingText)) continue;
      if (/^H[12]$/.test(node.tagName)) {
        if (!options.defaultCategory) currentTable = null;
        continue;
      }
      if (/^H3$/i.test(node.tagName)) {
        currentTable = { name: headingText, items: [] };
        tables.push(currentTable);
      }
      continue;
    }

    const grid = extractHtmlTableGrid(node, clean);
    if (!grid.length) continue;

    const headerAt = grid.findIndex(row => {
      const joined = row.map(normalizeHeaderCell).join(" ");
      return /\bname\b/.test(joined) && /\bprice\b/.test(joined);
    });
    if (headerAt < 0) continue;

    const headers = grid[headerAt].map(normalizeHeaderCell);
    const nameIndex = headers.findIndex(h => /^(?:item )?name$/.test(h));
    const stanceIndex = headers.findIndex(h => /^stance$/.test(h));
    const powerIndex = headers.findIndex(h => /^power$/.test(h));
    const critIndex = headers.findIndex(h => /^crit(?:ical)?$/.test(h));
    const addDmgIndex = headers.findIndex(h => /^add(?:itional|l)?\s*dmg$|^additional damage$/.test(h));
    const priceIndex = headers.findIndex(h => /^price$/.test(h));
    const notesIndex = headers.findIndex(h => /^notes?|remarks?$/.test(h));
    if (nameIndex < 0 || priceIndex < 0) continue;

    if (!currentTable) {
      let headingText = options.defaultCategory || "";
      let prev = node.previousElementSibling;
      while (prev && !headingText) {
        if (/^H[1-6]$/.test(prev.tagName)) {
          const text = clean(prev.textContent);
          if (text && !ignoredHeading.test(text)) headingText = text;
        }
        prev = prev.previousElementSibling;
      }
      currentTable = { name: headingText || `Equipment Table ${tables.length + 1}`, items: [] };
      tables.push(currentTable);
    }

    const isPowerTable = powerIndex >= 0 && critIndex >= powerIndex + 11;
    for (const rawRow of grid.slice(headerAt + 1)) {
      const cells = alignCellsToHeader(rawRow, headers.length);
      const name = clean(cells[nameIndex]);
      const priceText = clean(cells[priceIndex]);
      if (!name || !priceText || /^name$/i.test(name)) continue;

      let powerData = null;
      if (isPowerTable) {
        const tableValues = {};
        let validTable = true;
        for (let result = 3; result <= 12; result++) {
          const rawVal = clean(cells[powerIndex + (result - 2)]);
          if (!/^-?\d+$/.test(rawVal)) {
            validTable = false;
            break;
          }
          tableValues[String(result)] = Number(rawVal);
        }
        const rawPower = clean(cells[powerIndex]);
        if (validTable && /^\d+$/.test(rawPower)) {
          const rawCrit = clean(cells[critIndex]);
          const rawAddDmg = addDmgIndex >= 0 ? clean(cells[addDmgIndex]) : "-";
          powerData = {
            power: Number(rawPower),
            powerTable: tableValues,
            critical: /^none$|^[-—–]$/i.test(rawCrit) ? 0 : (Number(rawCrit.match(/\d+/)?.[0] || 0)),
            additionalDamage: /^none$|^[-—–]$/i.test(rawAddDmg) ? 0 : (Number(rawAddDmg.replace(/[＋+]/g, "+")) || 0)
          };
        }
      }

      const stance = stanceIndex >= 0 ? (clean(cells[stanceIndex]) || "-") : "-";
      const notes = notesIndex >= 0 ? clean(cells[notesIndex]) : "";
      currentTable.items.push(buildEquipmentItem({
        name,
        category: currentTable.name,
        stance,
        consumable: Boolean(options.consumable),
        priceText,
        notes,
        powerData,
        sourceUrl
      }));
    }
  }

  return tables.filter(entry => entry.items.length);
}

export function parseClassSpecificItems(input = "", sourceUrl = "") {
  if (isHtmlDocument(input)) {
    const htmlParsed = parseClassSpecificHtml(input, sourceUrl);
    if (htmlParsed.length) return htmlParsed;
  }

  const rows = [];
  let readingRows = false;
  for (const raw of String(input ?? "").replace(/\r/g, "").split("\n")) {
    const line = clean(raw);
    if (/^Name\s+Stance\s+Price\s+Notes$/i.test(line)) {
      readingRows = true;
      continue;
    }
    if (!readingRows) continue;
    if (/^(?:※1:|#{1,6}\s|\*\s*\*\s*\*)/i.test(raw.trim())) break;
    if (!line) continue;

    let name = "";
    let stance = "-";
    let priceText = "";
    let notes = "";
    const withStance = line.match(new RegExp(`^(.+?)\\s*(${CLASS_SPECIFIC_STANCE})\\s+(${CLASS_SPECIFIC_PRICE})(?:\\s+|(?=[A-Za-z\"'])|$)(.*)$`, "i"));
    if (withStance) {
      name = clean(withStance[1]);
      stance = clean(withStance[2]);
      priceText = clean(withStance[3]);
      notes = clean(withStance[4]);
    } else {
      const flat = line.match(new RegExp(`^(.+?)-(${CLASS_SPECIFIC_PRICE})(?:\\s+|(?=[A-Za-z\"'])|$)(.*)$`, "i"));
      if (!flat) continue;
      name = clean(flat[1]);
      priceText = clean(flat[2]);
      notes = clean(flat[3]);
    }
    if (!name || !priceText) continue;
    rows.push(buildEquipmentItem({
      name,
      category: "Class-Specific Items",
      stance,
      consumable: false,
      priceText,
      notes,
      sourceUrl
    }));
  }
  return rows.length ? [{ name: "Class-Specific Items", items: rows }] : [];
}

export function parseEquipmentTables(input = "", sourceUrl = "", options = {}) {
  if (isHtmlDocument(input)) {
    const htmlParsed = parseEquipmentHtml(input, sourceUrl, options);
    if (htmlParsed.length) return htmlParsed;
  }

  const lines = String(input ?? "").replace(/\r/g, "").split("\n").map(line => line.trim()).filter(Boolean);
  const tables = [];
  let table = options.defaultCategory ? { name:options.defaultCategory, items:[] } : null;
  if (table) tables.push(table);
  let readingRows = false;
  let rowFormat = "standard";

  for (const raw of lines) {
    const heading = raw.match(/^###\s+(.+)$/);
    if (heading) {
      const name = clean(heading[1]);
      if (/^General Equipment/i.test(name)) continue;
      table = { name, items:[] };
      tables.push(table);
      readingRows = false;
      continue;
    }
    if (/^#{1,2}\s+/.test(raw)) {
      table = null;
      readingRows = false;
      continue;
    }
    if (!table) continue;

    const line = clean(raw);
    if (/^Name(?:\s+Stance)?\s+Power\s+.+\s+Crit\s+Add'l Dmg\s+Price\s+Notes$/i.test(line)) {
      readingRows = true;
      rowFormat = "power";
      continue;
    }
    if (/^Name(?:\s+Stance)?\s+Price\s+Notes$/i.test(line)) {
      readingRows = true;
      rowFormat = "standard";
      continue;
    }
    if (/^\*\s*\*\s*\*$/.test(raw) || /^#{4,6}\s/.test(raw)) { readingRows = false; continue; }
    if (!readingRows || !line) continue;

    let name = "";
    let stance = "-";
    let priceData = null;
    let powerData = null;
    if (rowFormat === "power") {
      const powerMatch = line.match(new RegExp(`^(.+?)-(\\d+)\\s+(-?\\d+(?:\\s+-?\\d+){9})\\s+(None|\\d+)\\s*(None|\\+\\d+|-)\\s*(${PRICE})(?:\\s+|(?=[A-Za-z]))?(.*)$`, "i"));
      if (powerMatch) {
        name = clean(powerMatch[1]);
        const results = powerMatch[3].split(/\s+/).map(Number);
        powerData = {
          power:Number(powerMatch[2]),
          powerTable:Object.fromEntries(results.map((result, index) => [String(index + 3), result])),
          critical:/^none$/i.test(powerMatch[4]) ? 0 : Number(powerMatch[4]),
          additionalDamage:/^none$|^-$/i.test(powerMatch[5]) ? 0 : Number(powerMatch[5])
        };
        priceData = { priceText:powerMatch[6].trim(), notes:clean(powerMatch[7]) };
      }
    }
    const stanceMatch = line.match(/^(.+?)\s+(1H|2H)\s+(.+)$/i);
    if (!powerData && stanceMatch) {
      name = clean(stanceMatch[1]);
      stance = stanceMatch[2].toUpperCase();
      priceData = splitPrice(stanceMatch[3]);
    } else if (!powerData) {
      const flatMatch = line.match(new RegExp(`^(.+?)-(${PRICE})(.*)$`, "i"));
      if (flatMatch) {
        name = clean(flatMatch[1]);
        priceData = { priceText:flatMatch[2].trim(), notes:clean(flatMatch[3]) };
      } else {
        const spacedMatch = line.match(new RegExp(`^(.+?)\\s+(${PRICE})(?:\\s+|(?=[A-Za-z+]))?(.*)$`, "i"));
        if (spacedMatch) {
          name = clean(spacedMatch[1]);
          priceData = { priceText:spacedMatch[2].trim(), notes:clean(spacedMatch[3]) };
        }
      }
    }
    if (!name || !priceData) continue;

    table.items.push(buildEquipmentItem({
      name,
      category: table.name,
      stance,
      consumable: Boolean(options.consumable),
      priceText: priceData.priceText,
      notes: priceData.notes,
      powerData,
      sourceUrl
    }));
  }
  return tables.filter(entry => entry.items.length);
}
