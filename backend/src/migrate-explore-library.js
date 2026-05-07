import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import {
  buildExploreCardRecord,
  buildExploreIndexEntry,
  ensureExploreLibraryDirs,
  getExploreImageDiskPath,
  getExploreOriginalDiskPath,
  getExploreThumbDiskPath,
  writeExploreCardRecord,
  writeExploreLibraryIndex
} from "./explore-library.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const legacyExploreDir = path.join(rootDir, "fixtures", "explore-cache");
const legacyIndexPath = path.join(legacyExploreDir, "index.json");
const legacyThumbDir = path.join(legacyExploreDir, "thumbs");
const legacyFullDir = path.join(legacyExploreDir, "full");

const encodeCacheKey = (value) => Buffer.from(value, "utf8").toString("base64url");

const fileExists = async (targetPath) => {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
};

const renderFull = (buffer) =>
  sharp(buffer, { animated: false })
    .rotate()
    .resize({ width: 960, height: 1280, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 84 })
    .toBuffer();

const readLegacyManifest = async () => {
  const raw = await fs.readFile(legacyIndexPath, "utf8");
  const parsed = JSON.parse(raw);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
};

const readLegacyImage = async (source, id) => {
  const fullPath = path.join(legacyFullDir, `${encodeCacheKey(`source:${source}:${id}:full`)}.webp`);
  const thumbPath = path.join(legacyThumbDir, `${encodeCacheKey(`source:${source}:${id}:thumb`)}.webp`);
  return {
    full: (await fileExists(fullPath)) ? await fs.readFile(fullPath) : null,
    thumb: (await fileExists(thumbPath)) ? await fs.readFile(thumbPath) : null
  };
};

const main = async () => {
  const legacyManifest = await readLegacyManifest();
  await ensureExploreLibraryDirs();

  const cards = [];
  const entries = Object.entries(legacyManifest);
  for (const [key, entry] of entries) {
    if (!entry || typeof entry !== "object") continue;
    const source = String(entry.source ?? key.split(":")[0] ?? "").trim();
    const id = String(entry.id ?? key.split(":").slice(1).join(":") ?? "").trim();
    if (!source || !id) continue;
    const card = buildExploreCardRecord({
      source,
      id,
      type: entry.type === "worldbook" ? "worldbook" : "character",
      sourceLabel: String(entry.sourceLabel ?? "").trim() || source,
      name: String(entry.name ?? "").trim(),
      author: String(entry.author ?? "").trim(),
      description: String(entry.description ?? "").trim(),
      originalDescription: String(entry.originalDescription ?? entry.description ?? "").trim(),
      personality: String(entry.personality ?? "").trim(),
      scenario: String(entry.scenario ?? "").trim(),
      firstMessage: String(entry.firstMessage ?? "").trim(),
      tags: Array.isArray(entry.tags) ? entry.tags : [],
      adult: entry.adult === true,
      warnings: Array.isArray(entry.warnings) ? entry.warnings : [],
      license: String(entry.license ?? "").trim(),
      sourceUrl: String(entry.sourceUrl ?? "").trim(),
      downloadUrl: String(entry.downloadUrl ?? "").trim(),
      imported: false
    });
    await writeExploreCardRecord(card);

    const imageBuffers = await readLegacyImage(source, id);
    if (imageBuffers.full) {
      await fs.writeFile(getExploreImageDiskPath(source, id), await renderFull(imageBuffers.full));
      await fs.writeFile(getExploreOriginalDiskPath(source, id), imageBuffers.full);
    } else if (imageBuffers.thumb) {
      await fs.writeFile(getExploreImageDiskPath(source, id), await renderFull(imageBuffers.thumb));
    }
    if (imageBuffers.thumb) {
      await fs.writeFile(getExploreThumbDiskPath(source, id), imageBuffers.thumb);
    }

    cards.push(buildExploreIndexEntry(card));
  }

  cards.sort((left, right) => left.name.localeCompare(right.name, "zh-Hans-CN"));
  await writeExploreLibraryIndex({
    version: 2,
    total: cards.length,
    cards
  });

  console.log(JSON.stringify({
    migratedCards: cards.length,
    outputIndex: path.relative(process.cwd(), path.join(legacyExploreDir, "index.json")),
    outputCardsDir: path.relative(process.cwd(), path.join(legacyExploreDir, "cards")),
    outputImagesDir: path.relative(process.cwd(), path.join(legacyExploreDir, "images"))
  }, null, 2));
};

await main();
