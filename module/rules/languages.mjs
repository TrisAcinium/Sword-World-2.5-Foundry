import { normalizeSlug } from "./slugs.mjs";
import { localize } from "../i18n.mjs";

function translateKey(key, fallback) {
  const value = localize(key, fallback);
  return value && value !== key ? value : fallback;
}

export const LANGUAGE_CATALOG = [
  { slug: "trade-common", name: "Trade Common", i18nKey: "SW25.Languages.Catalog.trade-common", speakOnly: false, readOnly: false, aliases: ["Common", "通用語"] },
  { slug: "dwarven", name: "Dwarven", i18nKey: "SW25.Languages.Catalog.dwarven", speakOnly: false, readOnly: false, aliases: ["Dwarf", "Dwarvish"] },
  { slug: "elvish", name: "Elvish", i18nKey: "SW25.Languages.Catalog.elvish", speakOnly: false, readOnly: false, aliases: ["Elven", "Elf"] },
  { slug: "grassrunner", name: "Grassrunner", i18nKey: "SW25.Languages.Catalog.grassrunner", speakOnly: false, readOnly: false, aliases: [] },
  { slug: "regional-dialect", name: "Regional Dialect", i18nKey: "SW25.Languages.Catalog.regional-dialect", speakOnly: false, readOnly: false, aliases: ["Local Dialect"] },
  { slug: "magitech", name: "Magitech", i18nKey: "SW25.Languages.Catalog.magitech", speakOnly: false, readOnly: false, aliases: ["魔動機文明語", "魔動機語"] },
  { slug: "dragonic", name: "Dragonic", i18nKey: "SW25.Languages.Catalog.dragonic", speakOnly: false, readOnly: false, aliases: ["Draconic"] },
  { slug: "lykant", name: "Lykant", i18nKey: "SW25.Languages.Catalog.lykant", speakOnly: false, readOnly: false, aliases: ["Lycant"] },
  { slug: "sylvan", name: "Sylvan", i18nKey: "SW25.Languages.Catalog.sylvan", speakOnly: true, readOnly: false, aliases: ["Fairy"] },
  { slug: "ancient-celestial", name: "Ancient Celestial", i18nKey: "SW25.Languages.Catalog.ancient-celestial", speakOnly: false, readOnly: true, aliases: ["Celestial", "古代神語"] },
  { slug: "daemonic", name: "Daemonic", i18nKey: "SW25.Languages.Catalog.daemonic", speakOnly: true, readOnly: false, aliases: ["Demonic"] },
  { slug: "barbaric", name: "Barbaric", i18nKey: "SW25.Languages.Catalog.barbaric", speakOnly: false, readOnly: false, aliases: ["蠻族語", "蠻族共通語"] },
  { slug: "miakisian", name: "Miakisian", i18nKey: "SW25.Languages.Catalog.miakisian", speakOnly: false, readOnly: false, aliases: ["Miakis"] },
  { slug: "arcana", name: "Arcana", i18nKey: "SW25.Languages.Catalog.arcana", speakOnly: false, readOnly: false, aliases: ["Arcane"] },
  { slug: "shadow", name: "Shadow", i18nKey: "SW25.Languages.Catalog.shadow", speakOnly: false, readOnly: false, aliases: [] },
  { slug: "soleilian", name: "Soleilian", i18nKey: "SW25.Languages.Catalog.soleilian", speakOnly: false, readOnly: false, aliases: ["Soleil"] },
  { slug: "giantish", name: "Giantish", i18nKey: "SW25.Languages.Catalog.giantish", speakOnly: false, readOnly: false, aliases: ["Giant"] },
  { slug: "drakish", name: "Drakish", i18nKey: "SW25.Languages.Catalog.drakish", speakOnly: false, readOnly: false, aliases: ["Drake"] },
  { slug: "youma", name: "Youma", i18nKey: "SW25.Languages.Catalog.youma", speakOnly: true, readOnly: false, aliases: ["Yoma"] },
  { slug: "centaurian", name: "Centaurian", i18nKey: "SW25.Languages.Catalog.centaurian", speakOnly: false, readOnly: false, aliases: ["Centaur"] },
  { slug: "vulcan", name: "Vulcan", i18nKey: "SW25.Languages.Catalog.vulcan", speakOnly: false, readOnly: false, aliases: [] },
  { slug: "androscorpion", name: "Androscorpion", i18nKey: "SW25.Languages.Catalog.androscorpion", speakOnly: false, readOnly: false, aliases: ["Scissorscorpion"] },
  { slug: "lycanthrope", name: "Lycanthrope", i18nKey: "SW25.Languages.Catalog.lycanthrope", speakOnly: false, readOnly: false, aliases: [] },
  { slug: "lizardman", name: "Lizardman", i18nKey: "SW25.Languages.Catalog.lizardman", speakOnly: false, readOnly: false, aliases: [] }
];

const CATALOG_BY_SLUG = new Map(LANGUAGE_CATALOG.map(entry => [entry.slug, entry]));
const CATALOG_BY_ALIAS = new Map();
for (const entry of LANGUAGE_CATALOG) {
  CATALOG_BY_ALIAS.set(entry.name.normalize("NFKC").trim().toLowerCase(), entry);
  for (const alias of entry.aliases) {
    CATALOG_BY_ALIAS.set(String(alias).normalize("NFKC").trim().toLowerCase(), entry);
  }
}

export function stripLanguageQualifier(raw = "") {
  return String(raw ?? "").replace(/\s*\((?:speak|conversation|read)\s+only\)\s*/ig, "").trim();
}

export function resolveLanguageEntry(raw) {
  if (!raw) return null;
  if (typeof raw === "object") {
    if (raw.slug && CATALOG_BY_SLUG.has(raw.slug)) return CATALOG_BY_SLUG.get(raw.slug);
    return resolveLanguageEntry(raw.name);
  }
  const cleaned = stripLanguageQualifier(raw).normalize("NFKC").trim();
  if (!cleaned) return null;

  const normalizedSlug = normalizeSlug(cleaned);
  if (normalizedSlug && CATALOG_BY_SLUG.has(normalizedSlug)) {
    return CATALOG_BY_SLUG.get(normalizedSlug);
  }

  const lower = cleaned.toLowerCase();
  if (CATALOG_BY_ALIAS.has(lower)) {
    return CATALOG_BY_ALIAS.get(lower);
  }

  for (const entry of LANGUAGE_CATALOG) {
    const localized = translateKey(entry.i18nKey, entry.name).normalize("NFKC").trim().toLowerCase();
    if (localized && localized === lower) return entry;
  }
  return null;
}

export function localizeLanguageName(entryOrName) {
  const meta = resolveLanguageEntry(entryOrName);
  if (meta) return translateKey(meta.i18nKey, meta.name);
  if (typeof entryOrName === "object" && entryOrName !== null) {
    return String(entryOrName.name ?? "");
  }
  return String(entryOrName ?? "");
}

export function buildLanguageRecord(raw, overrides = {}) {
  const rawText = typeof raw === "object" && raw !== null ? String(raw.name ?? "") : String(raw ?? "");
  const cleaned = stripLanguageQualifier(rawText);
  const meta = resolveLanguageEntry(raw);
  const speakOnly = /(?:speak|conversation)\s+only/i.test(rawText) || Boolean(meta?.speakOnly);
  const readOnly = /read\s+only/i.test(rawText) || Boolean(meta?.readOnly);

  if (meta) {
    return {
      slug: meta.slug,
      name: meta.name,
      talk: overrides.talk ?? !readOnly,
      read: overrides.read ?? !speakOnly
    };
  }
  return {
    name: cleaned,
    talk: overrides.talk ?? !readOnly,
    read: overrides.read ?? !speakOnly
  };
}

export function extractKnownLanguagesText(text = "") {
  const source = String(text ?? "");
  const found = LANGUAGE_CATALOG.filter(entry => {
    const escaped = entry.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|[^A-Za-z])${escaped}(?:$|[^A-Za-z])`, "i").test(source);
  });
  return found.map(entry => {
    if (entry.speakOnly) return `${entry.name} (speak only)`;
    if (entry.readOnly) return `${entry.name} (read only)`;
    return entry.name;
  }).join(", ");
}

export function parseKnownLanguages(text = "") {
  return extractKnownLanguagesText(text)
    .split(/[,;\n]+/)
    .map(value => value.trim())
    .filter(Boolean)
    .map(raw => buildLanguageRecord(raw));
}

const SORTED_BY_NAME_LENGTH = [...LANGUAGE_CATALOG].sort((a, b) => b.name.length - a.name.length);

export function localizeLanguageListText(text = "") {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.toLowerCase() === "none") return translateKey("SW25.Common.None", "None");

  let result = trimmed;
  for (const entry of SORTED_BY_NAME_LENGTH) {
    const escaped = entry.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const localized = translateKey(entry.i18nKey, entry.name);
    result = result.replace(
      new RegExp(`(^|[^A-Za-z])(${escaped})(?=$|[^A-Za-z])`, "ig"),
      `$1${localized}`
    );
  }

  result = result
    .replace(/\(\s*(?:speak|conversation)\s+only\s*\)/ig, `(${translateKey("SW25.Languages.SpeakOnly", "speak only")})`)
    .replace(/\(\s*read\s+only\s*\)/ig, `(${translateKey("SW25.Languages.ReadOnly", "read only")})`);

  return result;
}
