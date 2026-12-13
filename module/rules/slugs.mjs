/**
 * Language-independent slug, alias, school inference, and deduplication helpers.
 * Pure JS (Node-safe, no Foundry globals required).
 */
import { localize } from "../i18n.mjs";

export function normalizeSlug(value = "") {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function slugFromUrl(url = "") {
  const raw = String(url ?? "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    const decoded = decodeURIComponent(parsed.pathname).replace(/\/+$/, "");
    const lastSegment = decoded.split("/").pop() || "";
    const afterColon = lastSegment.includes(":")
      ? lastSegment.split(":").slice(1).join(":")
      : lastSegment;
    const withoutExt = afterColon.replace(/\.(?:json|html?)$/i, "");
    return normalizeSlug(withoutExt);
  } catch {
    return "";
  }
}

export function canonicalFeatureKey(value = "") {
  return String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

export const WARRIOR_CLASS_SLUGS = new Set([
  "battle-dancer",
  "fencer",
  "fighter",
  "marksman",
  "martial-artist"
]);

export const WIZARD_CLASS_SLUGS = new Set([
  "abyss-gazer",
  "artificer",
  "bibliomancer",
  "conjurer",
  "daemonologist",
  "druid",
  "fairy-tamer",
  "priest",
  "sorcerer"
]);

export const OTHER_CLASS_SLUGS = new Set([
  "alchemist",
  "bard",
  "dark-hunter",
  "enhancer",
  "geomancer",
  "heritor",
  "mystic",
  "ranger",
  "rider",
  "sage",
  "scout",
  "tactician"
]);

export const CLASS_CATALOG_SLUGS = [
  ...WARRIOR_CLASS_SLUGS,
  ...WIZARD_CLASS_SLUGS,
  ...OTHER_CLASS_SLUGS
];

export const CLASS_CANONICAL_NAMES = new Map([
  ["battle-dancer", "Battle Dancer"],
  ["fencer", "Fencer"],
  ["fighter", "Fighter"],
  ["marksman", "Marksman"],
  ["martial-artist", "Martial Artist"],
  ["abyss-gazer", "Abyss Gazer"],
  ["artificer", "Artificer"],
  ["bibliomancer", "Bibliomancer"],
  ["conjurer", "Conjurer"],
  ["daemonologist", "Daemonologist"],
  ["druid", "Druid"],
  ["fairy-tamer", "Fairy Tamer"],
  ["priest", "Priest"],
  ["sorcerer", "Sorcerer"],
  ["alchemist", "Alchemist"],
  ["bard", "Bard"],
  ["dark-hunter", "Dark Hunter"],
  ["enhancer", "Enhancer"],
  ["geomancer", "Geomancer"],
  ["heritor", "Heritor"],
  ["mystic", "Mystic"],
  ["ranger", "Ranger"],
  ["rider", "Rider"],
  ["sage", "Sage"],
  ["scout", "Scout"],
  ["tactician", "Tactician"]
]);

export const CLASS_ALIASES = new Map([
  // Warriors
  ["fighter", "fighter"],
  ["ファイター", "fighter"],
  ["戰士", "fighter"],
  ["fencer", "fencer"],
  ["フェンサー", "fencer"],
  ["輕戰士", "fencer"],
  ["martial-artist", "martial-artist"],
  ["martial artist", "martial-artist"],
  ["martialartist", "martial-artist"],
  ["grappler", "martial-artist"],
  ["グラップラー", "martial-artist"],
  ["拳鬥士", "martial-artist"],
  ["marksman", "marksman"],
  ["shooter", "marksman"],
  ["シューター", "marksman"],
  ["射手", "marksman"],
  ["battle-dancer", "battle-dancer"],
  ["battle dancer", "battle-dancer"],
  ["battledancer", "battle-dancer"],
  ["戰舞者", "battle-dancer"],
  // Wizards
  ["abyss-gazer", "abyss-gazer"],
  ["abyss gazer", "abyss-gazer"],
  ["abyssgazer", "abyss-gazer"],
  ["abyss-gaer", "abyss-gazer"],
  ["abyss gaer", "abyss-gazer"],
  ["深淵凝視者", "abyss-gazer"],
  ["artificer", "artificer"],
  ["magitech", "artificer"],
  ["マギテック", "artificer"],
  ["魔動機師", "artificer"],
  ["bibliomancer", "bibliomancer"],
  ["秘奧魔法師", "bibliomancer"],
  ["conjurer", "conjurer"],
  ["操靈術師", "conjurer"],
  ["daemonologist", "daemonologist"],
  ["召異術師", "daemonologist"],
  ["druid", "druid"],
  ["德魯伊", "druid"],
  ["fairy-tamer", "fairy-tamer"],
  ["fairy tamer", "fairy-tamer"],
  ["fairytamer", "fairy-tamer"],
  ["妖精使", "fairy-tamer"],
  ["priest", "priest"],
  ["神官", "priest"],
  ["sorcerer", "sorcerer"],
  ["魔術師", "sorcerer"],
  // Others
  ["alchemist", "alchemist"],
  ["鍊金術師", "alchemist"],
  ["bard", "bard"],
  ["吟遊詩人", "bard"],
  ["dark-hunter", "dark-hunter"],
  ["dark hunter", "dark-hunter"],
  ["darkhunter", "dark-hunter"],
  ["暗黑獵手", "dark-hunter"],
  ["enhancer", "enhancer"],
  ["練體士", "enhancer"],
  ["geomancer", "geomancer"],
  ["相域師", "geomancer"],
  ["heritor", "heritor"],
  ["傳承者", "heritor"],
  ["mystic", "mystic"],
  ["ミスティック", "mystic"],
  ["占瞳術師", "mystic"],
  ["ranger", "ranger"],
  ["遊俠", "ranger"],
  ["rider", "rider"],
  ["騎手", "rider"],
  ["sage", "sage"],
  ["賢者", "sage"],
  ["scout", "scout"],
  ["斥候", "scout"],
  ["tactician", "tactician"],
  ["warleader", "tactician"],
  ["軍師", "tactician"]
]);

export function localizeClassName(slugOrName = "", fallback = "") {
  const slug = canonicalClassSlug(slugOrName);
  const defaultName = fallback || CLASS_CANONICAL_NAMES.get(slug) || String(slugOrName ?? "").trim();
  if (!slug) return defaultName;
  const key = `SW25.Classes.Catalog.${slug}`;
  const value = localize(key, defaultName);
  return value && value !== key ? value : defaultName;
}

export function canonicalClassSlug(value = "") {
  const raw = String(value ?? "").normalize("NFKC").trim().toLowerCase();
  if (!raw) return "";
  if (CLASS_ALIASES.has(raw)) return CLASS_ALIASES.get(raw);
  const normalized = normalizeSlug(raw);
  if (normalized && CLASS_ALIASES.has(normalized)) return CLASS_ALIASES.get(normalized);
  return normalized;
}

export function classTypeForSlug(slug = "") {
  const canonical = canonicalClassSlug(slug);
  if (!canonical) return "";
  if (WARRIOR_CLASS_SLUGS.has(canonical)) return "Warrior";
  if (WIZARD_CLASS_SLUGS.has(canonical)) return "Wizard";
  if (OTHER_CLASS_SLUGS.has(canonical)) return "Other";
  return "";
}

export function resolveClassSlug(item) {
  const explicit = canonicalClassSlug(item?.system?.slug || "");
  if (explicit) return explicit;
  return canonicalClassSlug(item?.name || "");
}

export function isArtificerClass(item) {
  return item?.type === "class" && resolveClassSlug(item) === "artificer";
}

export function isWizardClass(item) {
  if (!item || item.type !== "class") return false;
  if (WIZARD_CLASS_SLUGS.has(resolveClassSlug(item))) return true;
  return /wizard/i.test(String(item.system?.classType ?? ""));
}

export function inferMagicSchool({ magicSchool, requirement, school, className, metadata, url } = {}) {
  const explicit = normalizeSlug(magicSchool || "");
  if (explicit) return explicit;

  const haystack = [requirement, school, className, metadata, url]
    .filter(Boolean)
    .join(" ");
  if (!haystack) return "";

  if (/\b(?:nature|druidic|druid)\b/i.test(haystack)) return "nature";
  if (/\b(?:truespeech|sorcerer)\b/i.test(haystack)) return "truespeech";
  if (/\b(?:spiritualism|conjurer)\b/i.test(haystack)) return "spiritualism";
  if (/\b(?:divine|priest)\b/i.test(haystack)) return "divine";
  if (/\b(?:magitech|artificer)\b/i.test(haystack)) return "magitech";
  if (/\b(?:fairy|fairy[\s-]*tamer)\b/i.test(haystack)) return "fairy";
  if (/\b(?:daemon(?:ology|ologist)?)\b/i.test(haystack)) return "daemon";
  if (/\b(?:abyss(?:al)?|abyss[\s-]*gazer)\b/i.test(haystack)) return "abyss";
  if (/\b(?:biblio(?:mancy|mancer)?)\b/i.test(haystack)) return "biblio";
  return "";
}

export function normalizeNameForDedup(value = "") {
  return String(value ?? "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function normalizeUrlForDedup(url = "") {
  return String(url ?? "")
    .trim()
    .replace(/^http:/i, "https:")
    .replace(/#.*$/, "");
}

export function matchesExistingItem(existing, candidate) {
  const existingSlug = normalizeSlug(existing?.system?.slug || "");
  const candidateSlug = normalizeSlug(candidate?.slug ?? candidate?.system?.slug ?? "");
  if (existingSlug && candidateSlug) return existingSlug === candidateSlug;

  const existingUrl = normalizeUrlForDedup(existing?.system?.sourceUrl);
  const candidateUrl = normalizeUrlForDedup(candidate?.sourceUrl ?? candidate?.system?.sourceUrl);
  if (existingUrl && candidateUrl) return existingUrl === candidateUrl;

  const existingName = normalizeNameForDedup(existing?.name);
  const candidateName = normalizeNameForDedup(candidate?.name);
  return Boolean(existingName && candidateName && existingName === candidateName);
}
