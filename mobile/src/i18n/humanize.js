/**
 * Readable words for a translation key the catalog does not have, so the app never shows a raw key such as
 * `mobile.enums.stage.ComposeBriefing`. Takes the last segment and splits camelCase and PascalCase:
 * `previousPage` becomes "Previous page", `ComposeBriefing` becomes "Compose briefing". Tests keep the catalog complete;
 * this only guards a value a newer server sends before the app knows it.
 */
export function humanizeKey(key) {
  const last = String(key == null ? '' : key).split('.').filter(Boolean).pop() || '';
  const words = last
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => (i === 0 ? w : /^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase()));
  if (!words.length) return '';
  return words[0].charAt(0).toUpperCase() + words[0].slice(1) + (words.length > 1 ? ' ' + words.slice(1).join(' ') : '');
}
