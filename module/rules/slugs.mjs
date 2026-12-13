/**
 * Language-independent slug, alias, school inference, and deduplication helpers.
 * Pure JS (Node-safe, no Foundry globals required).
 */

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
  "ranger",
  "rider",
  "sage",
  "scout",
  "tactician"
]);

export const CLASS_ALIASES = new Map([
  // Warriors
  ["fighter", "fighter"],
  ["ファイター", "fighter"],
  ["fencer", "fencer"],
  ["フェンサー", "fencer"],
  ["martial-artist", "martial-artist"],
  ["martial artist", "martial-artist"],
  ["grappler", "martial-artist"],
  ["グラップラー", "martial-artist"],
  ["marksman", "marksman"],
  ["shooter", "marksman"],
  ["シューター", "marksman"],
  ["battle-dancer", "battle-dancer"],
  ["battle dancer", "battle-dancer"],
  // Wizards
  ["abyss-gazer", "abyss-gazer"],
  ["abyss gazer", "abyss-gazer"],
  ["abyss-gaer", "abyss-gazer"],
  ["abyss gaer", "abyss-gazer"],
  ["artificer", "artificer"],
  ["マギテック", "artificer"],
  ["bibliomancer", "bibliomancer"],
  ["conjurer", "conjurer"],
  ["daemonologist", "daemonologist"],
  ["druid", "druid"],
  ["fairy-tamer", "fairy-tamer"],
  ["fairy tamer", "fairy-tamer"],
  ["priest", "priest"],
  ["sorcerer", "sorcerer"],
  // Others
  ["alchemist", "alchemist"],
  ["bard", "bard"],
  ["dark-hunter", "dark-hunter"],
  ["dark hunter", "dark-hunter"],
  ["enhancer", "enhancer"],
  ["geomancer", "geomancer"],
  ["heritor", "heritor"],
  ["ranger", "ranger"],
  ["rider", "rider"],
  ["sage", "sage"],
  ["scout", "scout"],
  ["tactician", "tactician"],
  ["warleader", "tactician"]
]);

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
