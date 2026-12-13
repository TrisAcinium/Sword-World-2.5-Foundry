export const localize = (key, fallback = key) => globalThis.game?.i18n?.localize?.(key) ?? fallback;

export const format = (key, data = {}, fallback = key) => globalThis.game?.i18n?.format?.(key, data) ?? fallback;
