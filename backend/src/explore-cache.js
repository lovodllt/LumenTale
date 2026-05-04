import { normalizeTags, suggestCharacterTags } from "./importers.js";

const revisionMarkerPattern =
  /\b(?:fix(?:ed|up)?|revision|revised|updated|update|patch(?:ed)?|cleanup|polish|refined|v(?:er(?:sion)?)?\s*\d+)\b/gi;
const quotePattern = /["'`“”‘’]/g;
const punctuationPattern = /[^a-z0-9\u3400-\u9fff]+/gi;
const fandomPattern =
  /\b(?:umamusume|uma musume|zenless zone zero|\bzzz\b|honkai|star rail|genshin|vocaloid|demon slayer|kimetsu|tracen|blazewood|outer ring|lumina square)\b/i;

const cleanWhitespace = (value = "") => String(value ?? "").replace(/\s+/g, " ").trim();

const titleCaseAsciiWords = (value = "") =>
  cleanWhitespace(value)
    .split(" ")
    .map((part) => {
      if (!/^[a-z][a-z0-9'’-]*$/i.test(part)) return part;
      if (/[A-Z]/.test(part.slice(1))) return part;
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(" ");

export const hasRevisionMarker = (value = "") => revisionMarkerPattern.test(String(value ?? ""));

export const cleanupPreviewName = (value = "") => {
  const withoutMarkers = cleanWhitespace(String(value ?? "").replace(revisionMarkerPattern, " "));
  const withoutTrailingJunk = withoutMarkers.replace(/[\s\-_:|()[\]{}]+$/g, "").trim();
  return titleCaseAsciiWords(withoutTrailingJunk);
};

export const canonicalizePreviewName = (value = "") =>
  cleanupPreviewName(value)
    .replace(quotePattern, "")
    .replace(punctuationPattern, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const previewEntryScore = (entry = {}) => {
  const descriptionScore = Math.min(cleanWhitespace(entry.description ?? entry.originalDescription).length, 360) / 12;
  const tagScore = normalizeTags(entry.tags ?? []).length * 3;
  const revisionScore = hasRevisionMarker(entry.rawName ?? entry.name) ? 50 : 0;
  const imageScore = entry.hasImage ? 20 : 0;
  return revisionScore + descriptionScore + tagScore + imageScore;
};

export const dedupePreviewEntries = (entries = []) => {
  const groups = new Map();
  for (const entry of entries) {
    const canonical = `${entry.source}:${canonicalizePreviewName(entry.name || entry.rawName)}`;
    const bucket = groups.get(canonical) ?? [];
    bucket.push(entry);
    groups.set(canonical, bucket);
  }

  const kept = [];
  const removed = [];

  for (const bucket of groups.values()) {
    if (bucket.length === 1) {
      kept.push({
        ...bucket[0],
        name: cleanupPreviewName(bucket[0].name || bucket[0].rawName)
      });
      continue;
    }

    const ranked = [...bucket].sort((left, right) => {
      const scoreDelta = previewEntryScore(right) - previewEntryScore(left);
      if (scoreDelta !== 0) return scoreDelta;
      const nameDelta = cleanWhitespace(right.name || right.rawName).length - cleanWhitespace(left.name || left.rawName).length;
      if (nameDelta !== 0) return nameDelta;
      return cleanWhitespace(left.id).localeCompare(cleanWhitespace(right.id), "en");
    });

    const winner = {
      ...ranked[0],
      name: cleanupPreviewName(ranked[0].name || ranked[0].rawName)
    };
    kept.push(winner);
    removed.push(...ranked.slice(1));
  }

  return {
    kept,
    removed
  };
};

export const shouldMarkAsFandom = (entry = {}) => {
  const haystack = [
    entry.source,
    entry.name,
    entry.rawName,
    entry.path,
    entry.sourceUrl,
    entry.description,
    entry.originalDescription,
    ...(entry.tags ?? [])
  ]
    .filter(Boolean)
    .join("\n");

  if (fandomPattern.test(haystack)) return true;
  if (entry.source === "github-st-presets" && entry.path && !String(entry.path).startsWith("Original Content/")) {
    return true;
  }
  return false;
};

export const finalizePreviewTags = (entry = {}) => {
  const suggested = suggestCharacterTags({
    name: entry.name,
    description: entry.description,
    scenario: entry.originalDescription,
    tags: entry.tags
  });

  const tags = normalizeTags([...suggested, ...(entry.tags ?? [])]);
  if (shouldMarkAsFandom(entry) && !tags.includes("同人")) {
    tags.unshift("同人");
  }
  return normalizeTags(tags).slice(0, 8);
};
