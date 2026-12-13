import { canonicalFeatureKey } from "./slugs.mjs";

export function defaultFeatureDefenseModifier(nameOrSlug = "") {
  return ["scalyhide", "scaleyhide"].includes(canonicalFeatureKey(nameOrSlug)) ? 1 : 0;
}

export function featureDefenseModifier(item = {}) {
  const explicit = Number(item.system?.defenseModifier ?? 0);
  if (explicit) return explicit;
  const bySlug = item.system?.slug ? defaultFeatureDefenseModifier(item.system.slug) : 0;
  return bySlug || defaultFeatureDefenseModifier(item.name);
}
