import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const tagLibraryPath = path.resolve(__dirname, "..", "fixtures", "tag-library.json");

const blockedTags = new Set(["原创", "原创内容"]);

const cleanString = (value = "") => String(value ?? "").trim();
const normalizeLookupKey = (value = "") => cleanString(value).toLowerCase();
const splitTags = (value = "") =>
  cleanString(value)
    .split(/[,\u3001\uff0c]/)
    .map((tag) => cleanString(tag))
    .filter(Boolean);

const readLibrary = () => {
  const raw = fs.readFileSync(tagLibraryPath, "utf8");
  const parsed = JSON.parse(raw);
  const tags = Array.isArray(parsed?.tags) ? parsed.tags : [];
  return {
    version: Number(parsed?.version) || 1,
    tags: tags
      .map((entry) => ({
        canonical: cleanString(entry?.canonical),
        aliases: Array.isArray(entry?.aliases) ? entry.aliases.map(cleanString).filter(Boolean) : []
      }))
      .filter((entry) => entry.canonical && !blockedTags.has(entry.canonical))
  };
};

const config = readLibrary();
const canonicalTags = [];
const canonicalLookup = new Set();
const aliasToCanonical = new Map();

for (const entry of config.tags) {
  const canonicalKey = normalizeLookupKey(entry.canonical);
  if (!canonicalKey || canonicalLookup.has(canonicalKey)) continue;
  canonicalLookup.add(canonicalKey);
  canonicalTags.push(entry.canonical);
  aliasToCanonical.set(canonicalKey, entry.canonical);
  for (const alias of entry.aliases) {
    const aliasKey = normalizeLookupKey(alias);
    if (aliasKey) aliasToCanonical.set(aliasKey, entry.canonical);
  }
}

export const getTagLibraryVersion = () => config.version;
export const getCanonicalTagList = () => [...canonicalTags];
export const getTagLibraryEntries = () => config.tags.map((entry) => ({ canonical: entry.canonical, aliases: [...entry.aliases] }));

export const canonicalizeTag = (value = "") => {
  const key = normalizeLookupKey(value);
  if (!key) return "";
  return aliasToCanonical.get(key) || cleanString(value);
};

export const isLibraryTag = (value = "") => aliasToCanonical.has(normalizeLookupKey(value));

export const normalizeTags = (tags = []) => {
  const seen = new Set();
  const result = [];
  for (const tag of Array.isArray(tags) ? tags : [tags]) {
    for (const chunk of splitTags(tag)) {
      const canonical = canonicalizeTag(chunk);
      const key = normalizeLookupKey(canonical);
      if (!canonical || blockedTags.has(canonical) || seen.has(key)) continue;
      seen.add(key);
      result.push(canonical);
    }
  }
  return result;
};

export const normalizeTagLibrary = (tags = []) => normalizeTags([...getCanonicalTagList(), ...(Array.isArray(tags) ? tags : [tags])]);
