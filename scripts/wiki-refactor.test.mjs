import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { SW25Importer } from "../module/importer/sw25-importer.mjs";
import { parseClassSpecificItems, parseEquipmentTables } from "../module/importer/equipment-parser.mjs";
import {
  canonicalClassSlug,
  classTypeForSlug,
  inferMagicSchool,
  matchesExistingItem,
  normalizeNameForDedup,
  normalizeSlug
} from "../module/rules/slugs.mjs";
import { isGunWeapon, isWarriorClass } from "../module/rules/weapon-damage.mjs";
import { resolveAttackingClass } from "../module/rules/weapon-roll.mjs";
import { isMartialArtistClass, missingMartialArtistGrantDocuments } from "../module/rules/class-grants.mjs";
import { defaultFeatureDefenseModifier, featureDefenseModifier } from "../module/rules/feature-defense.mjs";
import { isDoubleStomp, isNaturalPower, isNatureMagic, specialDamageBands } from "../module/rules/spell-damage.mjs";
import { isExhaustiveSucking, regenerationSpellData } from "../module/rules/spell-effects.mjs";
import { magicHerbSystemPatch, recoveryResource } from "../module/rules/recovery-items.mjs";

// Minimal DOMParser shim for Node.js so real HTML DOM parser branches run in unit tests.
function createMiniDom(html = "") {
  const decodeEntities = value => String(value ?? "")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"');

  class MiniNode {
    constructor(tagName = "#text", attrs = {}, text = "") {
      this.tagName = tagName.toUpperCase();
      this.attrs = { ...attrs };
      this.children = [];
      this.parentNode = null;
      this._text = text;
    }
    get id() { return this.attrs.id || ""; }
    get className() { return this.attrs.class || ""; }
    getAttribute(name) { return this.attrs[name.toLowerCase()] ?? null; }
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (!this.parentNode) return;
      this.parentNode.children = this.parentNode.children.filter(c => c !== this);
      this.parentNode = null;
    }
    replaceWith(node) {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) {
        node.parentNode = this.parentNode;
        this.parentNode.children.splice(idx, 1, node);
      }
      this.parentNode = null;
    }
    cloneNode(deep = false) {
      const copy = new MiniNode(this.tagName, this.attrs, this._text);
      if (deep) {
        for (const child of this.children) copy.appendChild(child.cloneNode(true));
      }
      return copy;
    }
    get previousElementSibling() {
      if (!this.parentNode) return null;
      const siblings = this.parentNode.children.filter(c => c.tagName !== "#TEXT");
      const idx = siblings.indexOf(this);
      return idx > 0 ? siblings[idx - 1] : null;
    }
    get textContent() {
      if (this.tagName === "#TEXT") return this._text;
      return this.children.map(c => c.textContent).join("");
    }
    set textContent(value) {
      this.children = [new MiniNode("#text", {}, String(value ?? ""))];
    }
    get innerHTML() {
      if (this.tagName === "#TEXT") return this._text;
      return this.children.map(c => {
        if (c.tagName === "#TEXT") return c._text;
        const attrs = Object.entries(c.attrs).map(([k, v]) => ` ${k}="${v}"`).join("");
        return `<${c.tagName.toLowerCase()}${attrs}>${c.innerHTML}</${c.tagName.toLowerCase()}>`;
      }).join("");
    }
    matchesSelector(selector) {
      const parts = selector.trim().split(",").map(s => s.trim()).filter(Boolean);
      return parts.some(sel => {
        if (sel.startsWith("#")) return this.id === sel.slice(1);
        if (sel.startsWith(".")) return this.className.split(/\s+/).includes(sel.slice(1));
        const attrMatch = sel.match(/^([a-z0-9*]+)?(?:#([a-z0-9_-]+))?(?:\[([^=\]]+)=["']?([^"'\]]+)["']?\])?$/i);
        if (!attrMatch) return false;
        const [, tag, id, attrName, attrVal] = attrMatch;
        if (tag && tag !== "*" && this.tagName !== tag.toUpperCase()) return false;
        if (id && this.id !== id) return false;
        if (attrName && this.getAttribute(attrName) !== attrVal) return false;
        return Boolean(tag || id || attrName);
      });
    }
    querySelectorAll(selector) {
      const results = [];
      const walk = node => {
        for (const child of node.children) {
          if (child.tagName !== "#TEXT" && child.matchesSelector(selector)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
  }

  const root = new MiniNode("document");
  const stack = [root];
  const voidTags = new Set(["IMG", "BR", "HR", "INPUT", "META", "LINK"]);
  const tokenRegex = /<!--[\s\S]*?-->|<\/?([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g;
  let match;
  while ((match = tokenRegex.exec(String(html))) !== null) {
    if (match[3]) {
      const text = decodeEntities(match[3]);
      stack[stack.length - 1].appendChild(new MiniNode("#text", {}, text));
      continue;
    }
    if (!match[1]) continue;
    const rawTag = match[0];
    const tag = match[1].toUpperCase();
    if (rawTag.startsWith("</")) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === tag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const attrs = {};
    for (const attrMatch of (match[2] || "").matchAll(/([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attrs[attrMatch[1].toLowerCase()] = decodeEntities(attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? "");
    }
    const node = new MiniNode(tag, attrs);
    stack[stack.length - 1].appendChild(node);
    if (!voidTags.has(tag) && !rawTag.endsWith("/>")) {
      stack.push(node);
    }
  }

  return {
    body: root.querySelector("body") || root,
    documentElement: root,
    title: root.querySelector("title")?.textContent || "",
    createElement: tag => new MiniNode(tag),
    querySelector: sel => root.querySelector(sel),
    querySelectorAll: sel => root.querySelectorAll(sel)
  };
}

class MiniDOMParser {
  parseFromString(html) {
    return createMiniDom(html);
  }
}

const previousDOMParser = globalThis.DOMParser;
globalThis.DOMParser = MiniDOMParser;

try {
  // 1. template.json schema validation
  const template = JSON.parse(await readFile(new URL("../template.json", import.meta.url), "utf8"));
  assert.equal(template.Actor.monster.slug, "");
  assert.equal(template.Item.class.slug, "");
  assert.equal(template.Item.class.backgroundImported, false);
  assert.equal(template.Item.class.sourceBackground, "");
  assert.equal(template.Item.class.sourceRace, "");
  assert.equal(template.Item.ability.sourceRace, "");
  assert.equal(template.Item.spell.magicSchool, "");
  assert.equal(template.Item.equipment.recoveryResource, "");
  for (const type of ["race", "class", "feat", "ability", "weapon", "armour", "skill", "spell", "equipment"]) {
    assert.equal(template.Item[type].slug, "", `Item.${type} must define slug`);
  }

  // 2. slugs.mjs & Unicode-safe deduplication
  assert.equal(normalizeSlug("Wolf's Bite"), "wolfs-bite");
  assert.equal(canonicalClassSlug("Grappler"), "martial-artist");
  assert.equal(canonicalClassSlug("Abyss Gaer"), "abyss-gazer");
  assert.equal(canonicalClassSlug("Dark Hunter"), "dark-hunter");
  assert.equal(classTypeForSlug("artificer"), "Wizard");
  assert.equal(inferMagicSchool({ requirement: "森羅魔法", school: "Druid" }), "nature");

  assert.equal(normalizeNameForDedup("火球術"), "火球術");
  assert.equal(
    matchesExistingItem({ name: "火球術", system: {} }, { name: "冰箭術" }),
    false,
    "Distinct Chinese names must never collide to empty string"
  );
  assert.equal(
    matchesExistingItem({ name: "戰士", system: { slug: "fighter" } }, { name: "Fighter", slug: "fighter" }),
    true
  );

  // 3. Rule decoupling with Chinese-named items + system.slug
  const zhWarrior = { type: "class", name: "戰士", system: { slug: "fighter", level: 4 } };
  const zhArtificer = { type: "class", name: "魔動機師", system: { slug: "artificer", level: 3 } };
  const zhMartialArtist = { type: "class", name: "格鬥家", system: { slug: "martial-artist", level: 2 } };
  assert.equal(isWarriorClass(zhWarrior), true);
  assert.equal(isMartialArtistClass(zhMartialArtist), true);
  assert.equal(isGunWeapon({ name: "火繩槍", system: { artificerPowered: true } }), true);
  assert.equal(resolveAttackingClass({ items: [zhWarrior, zhArtificer] }, { name: "火繩槍", system: { artificerPowered: true } }), zhArtificer);
  assert.equal(missingMartialArtistGrantDocuments([
    { type: "feat", name: "連續攻擊", system: { slug: "chain-attack" } }
  ]).map(g => g.name).join(","), "Throw");

  assert.equal(defaultFeatureDefenseModifier("scalyhide"), 1);
  assert.equal(featureDefenseModifier({ name: "鱗甲皮膚", system: { slug: "scalyhide" } }), 1);

  assert.equal(specialDamageBands({ name: "狼噬", system: { slug: "wolfs-bite" } }).length, 3);
  assert.equal(isDoubleStomp({ name: "雙重踐踏", system: { slug: "double-stomp" } }), true);
  assert.equal(isNaturalPower({ name: "自然魔力", system: { slug: "natural-power" } }), true);
  assert.equal(isNatureMagic({ name: "森之息", system: { magicSchool: "nature", requirement: "森羅魔法 12 級" } }), true);
  assert.deepEqual(
    regenerationSpellData({ name: "再生血瓣", system: { slug: "reproducer-bloody-petal" } }),
    { sourceKey: "reproducer-bloody-petal", healing: 5, turns: 6 }
  );
  assert.equal(isExhaustiveSucking({ name: "竭力吸取", system: { slug: "exhaustive-sucking" } }), true);

  assert.equal(
    recoveryResource({ name: "魔力草", system: { slug: "magic-herb", recoveryResource: "mp", notes: "回復威力 0 的魔力" } }),
    "mp"
  );
  assert.equal(
    recoveryResource({ name: "治療藥水", system: { notes: "回復 MP 10" } }),
    "mp"
  );
  assert.equal(magicHerbSystemPatch({ type: "equipment", name: "魔力草", system: { slug: "magic-herb" } })["system.recoveryResource"], "mp");

  // 4. Wikidot raw HTML DOM parsing
  const weaponHtml = `
    <div id="page-content">
      <h3>B-Rank Swords</h3>
      <table>
        <tr><th></th><th>Name</th><th>Stance</th><th>Min STR</th><th>Acc.</th><th>Power</th><th>③</th><th>④</th><th>⑤</th><th>⑥</th><th>⑦</th><th>⑧</th><th>⑨</th><th>⑩</th><th>⑪</th><th>⑫</th><th>Crit</th><th>Add'l Dmg</th><th>Price</th><th>Notes</th></tr>
        <tr><td><img src="swordicon.png"></td><td rowspan="2">Long Sword</td><td>1H</td><td>13</td><td>0</td><td>13</td><td>1</td><td>2</td><td>3</td><td>3</td><td>4</td><td>5</td><td>5</td><td>6</td><td>7</td><td>8</td><td>⑩</td><td>-</td><td>440</td><td>Standard blade</td></tr>
        <tr><td><img src="swordicon.png"></td><td>2H</td><td>13</td><td>0</td><td>23</td><td>2</td><td>2</td><td>3</td><td>5</td><td>6</td><td>7</td><td>7</td><td>8</td><td>9</td><td>10</td><td>⑩</td><td>-</td><td>440</td><td></td></tr>
      </table>
      <h3>A-Rank Guns</h3>
      <table>
        <tr><th>Name</th><th>Stance</th><th>Min STR</th><th>Max Magazine</th><th>Accuracy</th><th>Crit</th><th>Add'l Dmg</th><th>Range</th><th>Price</th><th>Notes</th></tr>
        <tr><td>Derringer</td><td>1H</td><td>1</td><td>2</td><td>+1</td><td>⑨</td><td>-</td><td>1(10m)</td><td>600</td><td>Compact</td></tr>
      </table>
    </div>`;
  const parsedWeapons = SW25Importer.parseWeaponTables(weaponHtml, "https://sw25.wikidot.com/items:swords");
  assert.equal(parsedWeapons.length, 3);
  assert.equal(parsedWeapons[0].slug, "long-sword");
  assert.equal(parsedWeapons[1].name, "Long Sword");
  assert.equal(parsedWeapons[1].stance, "2H");
  assert.equal(parsedWeapons[1].power, 23);
  assert.equal(parsedWeapons[2].artificerPowered, true);
  assert.deepEqual(Object.values(parsedWeapons[2].powerTable), Array(10).fill(0));

  const equipmentHtml = `
    <div id="page-content">
      <h3>Herbs</h3>
      <table>
        <tr><th>Name</th><th>Stance</th><th>Power</th><th>③</th><th>④</th><th>⑤</th><th>⑥</th><th>⑦</th><th>⑧</th><th>⑨</th><th>⑩</th><th>⑪</th><th>⑫</th><th>Crit</th><th>Add'l Dmg</th><th>Price</th><th>Notes</th></tr>
        <tr><td>Magic Herb</td><td>-</td><td>0</td><td>0</td><td>0</td><td>0</td><td>1</td><td>2</td><td>2</td><td>3</td><td>3</td><td>4</td><td>4</td><td>None</td><td>-</td><td>100</td><td>Restores Power 0 MP</td></tr>
      </table>
      <h3>Potions</h3>
      <table>
        <tr><th>Name</th><th>Stance</th><th>Price</th><th>Notes</th></tr>
        <tr><td>Awake Potion</td><td>-</td><td>100</td><td>Wakes target</td></tr>
      </table>
    </div>`;
  const parsedEquip = parseEquipmentTables(equipmentHtml, "https://sw25.wikidot.com/items:herbs-potions-chemicals", { consumable: true });
  assert.equal(parsedEquip.length, 2);
  assert.equal(parsedEquip[0].items[0].slug, "magic-herb");
  assert.equal(parsedEquip[0].items[0].recoveryResource, "mp");
  assert.equal(parsedEquip[0].items[0].hasPowerTable, true);
  assert.equal(parsedEquip[1].items[0].slug, "awake-potion");

  const classSpecificHtml = `
    <div id="page-content">
      <table>
        <tr><th>Name</th><th>Stance</th><th>Price</th><th>Notes</th></tr>
        <tr><td>Magisphere (Small)</td><td>Any</td><td>200</td><td>Used to cast Magitech</td></tr>
      </table>
    </div>`;
  const parsedClassSpecific = parseClassSpecificItems(classSpecificHtml, "https://sw25.wikidot.com/items:class-specific");
  assert.equal(parsedClassSpecific.length, 1);
  assert.equal(parsedClassSpecific[0].items[0].slug, "magisphere-small");

  const spellHtml = `
    <html>
      <head><title>Energy Bolt - Sword World 2.5 Reference Wiki</title></head>
      <body>
        <div id="side-bar"><p>Site Navigation Sidebar Noise</p></div>
        <div id="page-content">
          <p>Truespeech Spell, Level 1 Sorcerer Required</p>
          <p>MP: 5</p>
          <p>Target: 1 character</p>
          <table>
            <tr><th>Power</th><th>③</th><th>④</th><th>⑤</th><th>⑥</th><th>⑦</th><th>⑧</th><th>⑨</th><th>⑩</th><th>⑪</th><th>⑫</th><th>Crit</th></tr>
            <tr><td>10</td><td>1</td><td>1</td><td>2</td><td>3</td><td>3</td><td>4</td><td>5</td><td>5</td><td>6</td><td>7</td><td>⑩</td></tr>
          </table>
          <p>Creates an arrow of mana.</p>
        </div>
      </body>
    </html>`;
  const parsedSpell = SW25Importer.parseClassFeature(spellHtml, "https://sw25.wikidot.com/spell:energy-bolt", {
    classId: "sorc-1",
    className: "Sorcerer",
    featureType: "spell"
  });
  assert.equal(parsedSpell.name, "Energy Bolt");
  assert.equal(parsedSpell.slug, "energy-bolt");
  assert.equal(parsedSpell.magicSchool, "truespeech");
  assert.equal(parsedSpell.hasPowerTable, true);
  assert.equal(parsedSpell.power, 10);
  assert.equal(parsedSpell.description.includes("Sidebar Noise"), false);
  assert.match(parsedSpell.description, /Creates an arrow of mana\./);

  // 5. Dual-site settings & JSON channel + foundry.utils.cleanHTML
  const prevGame = globalThis.game;
  const prevFoundry = globalThis.foundry;
  let cleanCalls = 0;
  globalThis.game = {
    settings: {
      get: (_ns, key) => {
        if (key === "allowedWikiDomains") return "sw25.wikidot.com, https://zh-wiki.example.org/wiki";
        if (key === "corsProxyUrl") return "https://proxy.example/?url={url}";
        return "";
      }
    }
  };
  globalThis.foundry = {
    utils: {
      deepClone: obj => structuredClone(obj),
      cleanHTML: html => {
        cleanCalls += 1;
        return String(html).replace(/<script[\s\S]*?<\/script>/gi, "");
      }
    }
  };

  try {
    assert.equal(SW25Importer.normalizeUrl("https://zh-wiki.example.org/spell/fireball"), "https://zh-wiki.example.org/spell/fireball");
    assert.throws(() => SW25Importer.normalizeUrl("https://evil.invalid/spell:x"));
    assert.equal(SW25Importer.buildProxyUrl("https://proxy.example/?url={url}", "https://a.test/x"), "https://proxy.example/?url=https%3A%2F%2Fa.test%2Fx");

    const payloadJson = JSON.stringify({
      type: "spell",
      name: "火球術",
      slug: "fireball",
      system: {
        level: 6,
        mpCost: 8,
        magicSchool: "truespeech",
        description: "<p>造成火焰傷害</p><script>alert(1)</script>"
      }
    }).replace(/</g, "\\u003c");
    const scriptHtml = `<html><body><script id="sw25-entry" type="application/json">${payloadJson}</script></body></html>`;
    const extracted = SW25Importer.extractJsonEntry(scriptHtml, "https://zh-wiki.example.org/spell/fireball");
    assert.equal(extracted.name, "火球術");
    assert.equal(extracted.slug, "fireball");

    const directJson = SW25Importer.extractJsonEntry(
      JSON.stringify({ type: "equipment", name: "魔力草", slug: "magic-herb", system: { recoveryResource: "mp", description: "<p>回復魔力</p>" } }),
      "https://zh-wiki.example.org/items/magic-herb.json"
    );
    assert.equal(directJson.slug, "magic-herb");

    const createdDocs = [];
    const fakeActor = {
      items: [],
      createEmbeddedDocuments: async (_docType, docs) => {
        createdDocs.push(...docs);
        return docs.map((d, i) => ({ id: `id-${i}`, ...d }));
      }
    };
    const importedSpell = await SW25Importer.importJsonEntry(extracted, "https://zh-wiki.example.org/spell/fireball", fakeActor, {
      classId: "sorc-zh",
      className: "真語魔法師"
    });
    assert.equal(importedSpell.name, "火球術");
    assert.equal(createdDocs[0].system.slug, "fireball");
    assert.equal(createdDocs[0].system.magicSchool, "truespeech");
    assert.equal(createdDocs[0].system.description, "<p>造成火焰傷害</p>");
    assert.ok(cleanCalls >= 1, "foundry.utils.cleanHTML must be called on imported descriptions");

    assert.equal(SW25Importer.describeImportResult(null), "");
    assert.equal(SW25Importer.describeImportResult([]), "");
    assert.equal(SW25Importer.describeImportResult([{ name: "A" }, { name: "B" }]), "2 items");
  } finally {
    globalThis.game = prevGame;
    globalThis.foundry = prevFoundry;
  }

  // 6. Localization key parity check (en.json vs zh-TW.json)
  const en = JSON.parse(await readFile(new URL("../lang/en.json", import.meta.url), "utf8"));
  const zhTw = JSON.parse(await readFile(new URL("../lang/zh-TW.json", import.meta.url), "utf8"));
  const flattenKeys = (obj, prefix = "") => Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === "object" && !Array.isArray(v) ? flattenKeys(v, prefix ? `${prefix}.${k}` : k) : [prefix ? `${prefix}.${k}` : k]
  );
  assert.deepEqual(flattenKeys(en).sort(), flattenKeys(zhTw).sort(), "en.json and zh-TW.json keys must match");

  console.log("Wiki refactor regression tests passed.");
} finally {
  globalThis.DOMParser = previousDOMParser;
}
