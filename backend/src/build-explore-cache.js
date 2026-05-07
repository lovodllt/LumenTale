import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  builtinExploreSources,
  extractBackgroundSummary,
  fetchExploreImageAsset,
  searchExploreItems
} from "./explore.js";
import { dedupePreviewEntries, finalizePreviewTags } from "./explore-cache.js";
import { normalizeExploreOriginalFileName, normalizeExploreThumbFileName } from "./explore-library.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const dataDir = path.join(rootDir, "data", "explore-cache");
const thumbDir = path.join(dataDir, "thumbs");
const fullDir = path.join(dataDir, "full");
const manifestPath = path.join(dataDir, "manifest.json");
const characterSources = builtinExploreSources.filter((source) => source.type === "character");

const normalizeExploreImageVariant = (value) => (value === "full" ? "full" : "thumb");
const exploreImageDiskPath = (entry, variant) =>
  path.join(
    normalizeExploreImageVariant(variant) === "full" ? fullDir : thumbDir,
    normalizeExploreImageVariant(variant) === "full"
      ? normalizeExploreOriginalFileName(entry.source, entry.id)
      : normalizeExploreThumbFileName(entry.source, entry.id)
  );

const renderExploreImage = async (buffer, variant) => {
  const pipeline = sharp(buffer, { animated: false }).rotate();
  if (variant === "thumb") {
    return pipeline.resize({ width: 220, height: 300, fit: "cover", position: "attention" }).webp({ quality: 68 }).toBuffer();
  }
  return pipeline.resize({ width: 960, height: 1280, fit: "inside", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const requestTimeoutMs = 30_000;

const decodeIdPath = (id) => Buffer.from(String(id), "base64url").toString("utf8");

const runWithConcurrency = async (items, limit, worker) => {
  const results = new Array(items.length);
  let nextIndex = 0;

  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, async () => {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current], current);
    }
  });

  await Promise.all(runners);
  return results;
};

const resilientFetch = async (url, options = {}, retries = 5) => {
  let lastError = null;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      return await fetch(url, {
        ...options,
        signal: controller.signal
      });
    } catch (error) {
      lastError = error;
      if (attempt >= retries) break;
      await sleep(1200 * attempt);
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError;
};

const collectCandidates = async () => {
  const collected = [];

  for (const source of characterSources) {
    const result = await searchExploreItems({
      baseUrl: "",
      source: source.id,
      query: "",
      page: 1,
      perPage: 1000,
      includeAdult: false,
      fetchImpl: resilientFetch
    });

    for (const item of result.items) {
      if (!item.thumbnailUrl) continue;
      const description = String(item.description || item.originalDescription || "").trim();
      collected.push({
        source: item.source,
        id: item.id,
        type: item.type,
        sourceLabel: item.sourceLabel,
        rawName: item.name,
        name: item.name,
        author: item.author,
        description,
        originalDescription: String(item.originalDescription || "").trim(),
        tags: item.tags,
        adult: item.adult === true,
        warnings: item.warnings ?? [],
        license: item.license,
        sourceUrl: item.sourceUrl,
        path: decodeIdPath(item.id),
        hasImage: Boolean(item.thumbnailUrl)
      });
    }
  }

  return collected;
};

const readExistingManifest = async () => {
  try {
    const raw = await fs.readFile(manifestPath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const fileExists = async (targetPath) => {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
};

const fetchImageWithRetry = async (entry, retries = 4) => {
  let lastError = null;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      return await fetchExploreImageAsset({
        baseUrl: "",
        source: entry.source,
        id: entry.id,
        fetchImpl: resilientFetch
      });
    } catch (error) {
      lastError = error;
      if (attempt >= retries) break;
      await sleep(800 * attempt);
    }
  }

  throw lastError;
};

const buildManifest = (entries = []) =>
  Object.fromEntries(
    entries.map((entry) => [
      `${entry.source}:${entry.id}`,
      {
        source: entry.source,
        id: entry.id,
        type: entry.type,
        sourceLabel: entry.sourceLabel,
        name: entry.name,
        author: entry.author,
        description: entry.description,
        originalDescription: entry.originalDescription,
        cardSummary: extractBackgroundSummary(entry.description || entry.originalDescription, 120),
        tags: entry.tags,
        adult: entry.adult === true,
        warnings: entry.warnings,
        license: entry.license,
        sourceUrl: entry.sourceUrl,
        path: entry.path
      }
    ])
  );

const cleanupImageDirectory = async (directory, keepFiles) => {
  await fs.mkdir(directory, { recursive: true });
  const currentFiles = await fs.readdir(directory);
  await Promise.all(
    currentFiles
      .filter((file) => file.endsWith(".webp") && !keepFiles.has(file))
      .map((file) => fs.unlink(path.join(directory, file)))
  );
};

const main = async () => {
  await fs.mkdir(thumbDir, { recursive: true });
  await fs.mkdir(fullDir, { recursive: true });

  const candidates = await collectCandidates();
  const { kept, removed } = dedupePreviewEntries(candidates);
  const finalized = kept
    .map((entry) => ({
      ...entry,
      tags: finalizePreviewTags(entry)
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "zh-Hans-CN"));

  console.log(`Collected ${candidates.length} candidates.`);
  console.log(`Removed ${removed.length} duplicate or superseded entries.`);
  console.log(`Keeping ${finalized.length} local preview entries.`);

  const existingManifest = await readExistingManifest();
  const keepThumbFiles = new Set();
  const keepFullFiles = new Set();
  const successfulEntries = [];
  let skippedCount = 0;

  await runWithConcurrency(finalized, 3, async (entry, index) => {
    const thumbPath = exploreImageDiskPath(entry, "thumb");
    const fullPath = exploreImageDiskPath(entry, "full");
    const thumbFile = path.basename(thumbPath);
    const fullFile = path.basename(fullPath);

    try {
      const hasThumb = await fileExists(thumbPath);
      const hasFull = await fileExists(fullPath);

      if (!hasThumb || !hasFull) {
        const { buffer } = await fetchImageWithRetry(entry);
        const [thumbBuffer, fullBuffer] = await Promise.all([
          hasThumb ? null : renderExploreImage(buffer, "thumb"),
          hasFull ? null : renderExploreImage(buffer, "full")
        ]);

        await Promise.all([
          hasThumb ? Promise.resolve() : fs.writeFile(thumbPath, thumbBuffer),
          hasFull ? Promise.resolve() : fs.writeFile(fullPath, fullBuffer)
        ]);
      }

      keepThumbFiles.add(thumbFile);
      keepFullFiles.add(fullFile);
      successfulEntries.push(entry);
    } catch (error) {
      skippedCount += 1;
      const previous = existingManifest[`${entry.source}:${entry.id}`];
      if (previous && (await fileExists(thumbPath))) {
        keepThumbFiles.add(thumbFile);
        if (await fileExists(fullPath)) keepFullFiles.add(fullFile);
        successfulEntries.push(entry);
        console.warn(`Keeping existing cached preview for ${entry.name}`);
      } else {
        console.warn(`Skipping ${entry.name}: ${error?.message ?? error}`);
      }
    }

    if ((index + 1) % 10 === 0 || index === finalized.length - 1) {
      console.log(`Processed ${index + 1}/${finalized.length} previews...`);
    }
  });

  const successfulManifestEntries = successfulEntries.sort((left, right) => left.name.localeCompare(right.name, "zh-Hans-CN"));
  await fs.writeFile(manifestPath, `${JSON.stringify(buildManifest(successfulManifestEntries), null, 2)}\n`, "utf8");
  await cleanupImageDirectory(thumbDir, keepThumbFiles);
  await cleanupImageDirectory(fullDir, keepFullFiles);

  console.log(`Wrote manifest to ${manifestPath}`);
  console.log(`Thumbnail cache: ${thumbDir}`);
  console.log(`Full preview cache: ${fullDir}`);
  console.log(`Final manifest entries: ${successfulManifestEntries.length}`);
  console.log(`Skipped during fetch: ${skippedCount}`);
};

await main();
