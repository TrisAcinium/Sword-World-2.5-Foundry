import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  LANGUAGE_CATALOG,
  buildLanguageRecord,
  extractKnownLanguagesText,
  localizeLanguageListText,
  localizeLanguageName,
  parseKnownLanguages,
  resolveLanguageEntry
} from "../module/rules/languages.mjs";
import {
  CLASS_CATALOG_SLUGS,
  canonicalClassSlug,
  localizeClassName
} from "../module/rules/slugs.mjs";
import { SW25Importer } from "../module/importer/sw25-importer.mjs";

const enDict = JSON.parse(await readFile(new URL("../lang/en.json", import.meta.url), "utf8"));
const zhTwDict = JSON.parse(await readFile(new URL("../lang/zh-TW.json", import.meta.url), "utf8"));

function lookupKey(dict, key) {
  let current = dict;
  for (const part of String(key).split(".")) {
    if (!current || typeof current !== "object" || !(part in current)) return key;
    current = current[part];
  }
  return typeof current === "string" ? current : key;
}

function withLocale(dict, fn) {
  const prevGame = globalThis.game;
  globalThis.game = {
    ...(prevGame || {}),
    i18n: {
      localize: key => lookupKey(dict, key),
      format: (key, data = {}) => {
        let text = lookupKey(dict, key);
        for (const [k, v] of Object.entries(data)) {
          text = text.replaceAll(`{${k}}`, String(v));
        }
        return text;
      }
    }
  };
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prevGame === undefined) delete globalThis.game;
      else globalThis.game = prevGame;
    });
}

// 1. Catalog completeness across en.json and zh-TW.json
assert.equal(LANGUAGE_CATALOG.length, 24, "Expected 24 official SW2.5 languages.");
for (const entry of LANGUAGE_CATALOG) {
  const enVal = lookupKey(enDict, entry.i18nKey);
  const zhVal = lookupKey(zhTwDict, entry.i18nKey);
  assert.notEqual(enVal, entry.i18nKey, `Missing en.json key: ${entry.i18nKey}`);
  assert.notEqual(zhVal, entry.i18nKey, `Missing zh-TW.json key: ${entry.i18nKey}`);
}
assert.notEqual(lookupKey(enDict, "SW25.Languages.SpeakOnly"), "SW25.Languages.SpeakOnly");
assert.notEqual(lookupKey(enDict, "SW25.Languages.ReadOnly"), "SW25.Languages.ReadOnly");
assert.notEqual(lookupKey(zhTwDict, "SW25.Languages.SpeakOnly"), "SW25.Languages.SpeakOnly");
assert.notEqual(lookupKey(zhTwDict, "SW25.Languages.ReadOnly"), "SW25.Languages.ReadOnly");

assert.equal(CLASS_CATALOG_SLUGS.length, 26, "Expected 26 official SW2.5 classes.");
for (const slug of CLASS_CATALOG_SLUGS) {
  const key = `SW25.Classes.Catalog.${slug}`;
  assert.notEqual(lookupKey(enDict, key), key, `Missing en.json class key: ${key}`);
  assert.notEqual(lookupKey(zhTwDict, key), key, `Missing zh-TW.json class key: ${key}`);
}

// 2. Bidirectional language mapping under zh-TW
await withLocale(zhTwDict, async () => {
  assert.equal(localizeLanguageName("Trade Common"), "交易共通語");
  assert.equal(localizeLanguageName("Shadow"), "影人語");
  assert.equal(localizeLanguageName({ slug: "ancient-celestial", name: "Ancient Celestial" }), "神紀文明語");

  assert.equal(resolveLanguageEntry("影人語")?.name, "Shadow");
  assert.equal(resolveLanguageEntry("shadow")?.slug, "shadow");
  assert.equal(resolveLanguageEntry("交易共通語")?.name, "Trade Common");
  assert.equal(resolveLanguageEntry("魔動機文明語")?.slug, "magitech");
  assert.equal(resolveLanguageEntry("魔動機語")?.slug, "magitech");
  assert.equal(resolveLanguageEntry("蠻族語")?.slug, "barbaric");
  assert.equal(resolveLanguageEntry("蠻族共通語")?.slug, "barbaric");

  assert.equal(resolveLanguageEntry("地方語（阿爾弗雷姆）"), null);
  assert.equal(localizeLanguageName("地方語（阿爾弗雷姆）"), "地方語（阿爾弗雷姆）");
  assert.deepEqual(buildLanguageRecord("地方語（阿爾弗雷姆）"), {
    name: "地方語（阿爾弗雷姆）",
    talk: true,
    read: true
  });

  assert.equal(localizeLanguageListText("Trade Common, Shadow"), "交易共通語, 影人語");
  assert.equal(
    localizeLanguageListText("Barbaric, Youma (speak only)"),
    "蠻族共通語, 妖魔語 (僅會話)"
  );
  assert.equal(
    localizeLanguageListText("Trade Common, Ancient Celestial (read only)"),
    "交易共通語, 神紀文明語 (僅讀寫)"
  );
});

// 3. English locale preview stays identical to raw text (so UI hides duplicate preview)
await withLocale(enDict, async () => {
  assert.equal(localizeLanguageListText("Trade Common, Shadow"), "Trade Common, Shadow");
  assert.equal(localizeLanguageName("Trade Common"), "Trade Common");
});

// 4. Language parsing and speakOnly / readOnly enforcement
assert.equal(
  extractKnownLanguagesText("Starting Languages: Trade Common, Shadow, Sylvan, Ancient Celestial"),
  "Trade Common, Sylvan (speak only), Ancient Celestial (read only), Shadow"
);
const parsedLangs = parseKnownLanguages("Trade Common, Shadow, Sylvan, Ancient Celestial");
assert.deepEqual(parsedLangs, [
  { slug: "trade-common", name: "Trade Common", talk: true, read: true },
  { slug: "sylvan", name: "Sylvan", talk: true, read: false },
  { slug: "ancient-celestial", name: "Ancient Celestial", talk: false, read: true },
  { slug: "shadow", name: "Shadow", talk: true, read: true }
]);

// 5. Class slug aliases and zh-TW localization
await withLocale(zhTwDict, async () => {
  assert.equal(canonicalClassSlug("FairyTamer"), "fairy-tamer");
  assert.equal(canonicalClassSlug("Magitech"), "artificer");
  assert.equal(canonicalClassSlug("BattleDancer"), "battle-dancer");
  assert.equal(canonicalClassSlug("Warleader"), "tactician");
  assert.equal(canonicalClassSlug("Mystic"), "mystic");
  assert.equal(localizeClassName("Grappler"), "拳鬥士");
  assert.equal(localizeClassName("Sorcerer"), "魔術師");
});

// 6. applyBackground under zh-TW creates localized class Item with canonical slug
function createMockActor(initialItems = []) {
  const items = [...initialItems];
  const updates = [];
  let nextId = 1;
  return {
    id: "actor-1",
    name: "Test PC",
    items,
    updates,
    async update(patch) {
      updates.push(patch);
      return this;
    },
    async deleteEmbeddedDocuments(docType, ids) {
      assert.equal(docType, "Item");
      for (const id of ids) {
        const idx = items.findIndex(item => item.id === id);
        if (idx >= 0) items.splice(idx, 1);
      }
      return ids;
    },
    async createEmbeddedDocuments(docType, docs) {
      assert.equal(docType, "Item");
      const created = docs.map(doc => {
        const item = {
          id: `item-${nextId++}`,
          ...doc,
          async update(patch) {
            if (patch["system.slug"] !== undefined) {
              item.system.slug = patch["system.slug"];
            }
            return item;
          }
        };
        items.push(item);
        return item;
      });
      return created;
    }
  };
}

await withLocale(zhTwDict, async () => {
  const actor = createMockActor();
  await SW25Importer.applyBackground(actor, "影人", {
    name: "魔術師",
    startingClasses: ["Sorcerer"],
    startingClassesText: "Sorcerer",
    skill: 6,
    body: 5,
    mind: 8,
    experience: 2000
  });
  const classItems = actor.items.filter(item => item.type === "class");
  assert.equal(classItems.length, 1);
  assert.equal(classItems[0].name, "魔術師");
  assert.equal(classItems[0].system.slug, "sorcerer");
  assert.equal(classItems[0].system.category, "A");
  assert.equal(classItems[0].system.classType, "Wizard");
  assert.equal(classItems[0].system.level, 1);
  assert.equal(classItems[0].system.backgroundImported, true);
  assert.equal(
    SW25Importer.formatStartingClassesDisplay({ startingClasses: ["Sorcerer"], startingClassesText: "Sorcerer" }),
    "魔術師"
  );
  assert.equal(
    SW25Importer.formatStartingClassesDisplay({ startingClasses: ["Fighter", "Martial Artist"], startingClassesText: "Fighter or Grappler" }),
    "戰士 or 拳鬥士"
  );

  // 7. Deduplication when non-backgroundImported class already exists (English or Chinese name)
  const actorWithExistingEn = createMockActor([
    { id: "cls-1", type: "class", name: "Sorcerer", system: { slug: "sorcerer", level: 2, backgroundImported: false } }
  ]);
  await SW25Importer.applyBackground(actorWithExistingEn, "影人", {
    name: "魔術師",
    startingClasses: ["Sorcerer"],
    startingClassesText: "Sorcerer",
    skill: 6,
    body: 5,
    mind: 8,
    experience: 2000
  });
  assert.equal(actorWithExistingEn.items.filter(i => i.type === "class").length, 1);
  assert.equal(actorWithExistingEn.items[0].system.level, 2);

  const actorWithExistingZhNoSlug = createMockActor([
    {
      id: "cls-2",
      type: "class",
      name: "魔術師",
      system: { slug: "", level: 3, backgroundImported: false },
      async update(patch) {
        if (patch["system.slug"] !== undefined) this.system.slug = patch["system.slug"];
        return this;
      }
    }
  ]);
  await SW25Importer.applyBackground(actorWithExistingZhNoSlug, "影人", {
    name: "魔術師",
    startingClasses: ["Sorcerer"],
    startingClassesText: "Sorcerer",
    skill: 6,
    body: 5,
    mind: 8,
    experience: 2000
  });
  assert.equal(actorWithExistingZhNoSlug.items.filter(i => i.type === "class").length, 1);
  assert.equal(actorWithExistingZhNoSlug.items[0].system.slug, "sorcerer");
  assert.equal(actorWithExistingZhNoSlug.items[0].system.level, 3);
});

console.log("Language and starting-class i18n tests passed.");
