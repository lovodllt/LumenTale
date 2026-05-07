import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import { parsePngCharacterCard } from "./importers.js";
import {
  buildCardDisplayFields,
  buildExploreCardRecord,
  ensureExploreLibraryDirs,
  exploreLibraryCardsPath,
  exploreLibraryIndexPath,
  exploreLibraryImagesPath,
  getExploreImageDiskPath,
  normalizeExploreSourceUrl,
  writeExploreCardRecord,
  writeExploreLibraryIndex
} from "./explore-library.js";
import { buildCharavaultSlug, sanitizeFileSegment } from "./charavault-test-utils.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const legacyExploreDir = path.join(rootDir, "fixtures", "explore-cache");
const legacyIndexPath = path.join(legacyExploreDir, "index.json");
const legacyThumbDir = path.join(legacyExploreDir, "thumbs");
const legacyFullDir = path.join(legacyExploreDir, "full");

const usage = `Usage:
  node backend/src/import-charavault-to-explore.js --file <png> [options]

Options:
  --file <path>         Local downloaded PNG card
  --source-url <url>    Original download/detail URL
  --name <text>         Override display name
  --author <text>       Override author
  --adult               Force NSFW flag
`;

const encodeCacheKey = (value) => Buffer.from(value, "utf8").toString("base64url");

const renderFull = (buffer) =>
  sharp(buffer, { animated: false })
    .rotate()
    .resize({ width: 960, height: 1280, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 84 })
    .toBuffer();

const parseArgs = (argv) => {
  const options = {
    file: "",
    sourceUrl: "",
    name: "",
    author: "",
    adult: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--file") {
      options.file = path.resolve(argv[++index] ?? "");
    } else if (arg === "--source-url") {
      options.sourceUrl = String(argv[++index] ?? "").trim();
    } else if (arg === "--name") {
      options.name = String(argv[++index] ?? "").trim();
    } else if (arg === "--author") {
      options.author = String(argv[++index] ?? "").trim();
    } else if (arg === "--adult") {
      options.adult = true;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
};

const loadLegacyManifest = async () => {
  try {
    const raw = await fs.readFile(legacyIndexPath, "utf8");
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

const readLegacyImage = async (source, id) => {
  const thumbPath = path.join(legacyThumbDir, `${encodeCacheKey(`source:${source}:${id}:thumb`)}.webp`);
  const fullPath = path.join(legacyFullDir, `${encodeCacheKey(`source:${source}:${id}:full`)}.webp`);
  if (await fileExists(fullPath)) {
    return fs.readFile(fullPath);
  }
  if (await fileExists(thumbPath)) {
    return fs.readFile(thumbPath);
  }
  return null;
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || !options.file) {
    console.log(usage);
    process.exit(options.help ? 0 : 1);
  }

  const buffer = await fs.readFile(options.file);
  const payload = parsePngCharacterCard(buffer);
  const data = payload.data ?? payload;
  const name = options.name || String(data.name ?? "").trim() || path.basename(options.file, path.extname(options.file));
  const author = options.author || String(data.creator ?? data.author ?? "").trim();
  const description = String(data.description ?? "").trim();
  const personality = String(data.personality ?? "").trim();
  const scenario = String(data.scenario ?? data.world_scenario ?? "").trim();
  const firstMessage = String(data.first_mes ?? data.firstMessage ?? "").trim();
  const rawTags = Array.isArray(data.tags) ? data.tags : Array.isArray(payload.tags) ? payload.tags : [];
  const tags = rawTags.map((tag) => String(tag ?? "").trim()).filter(Boolean);
  const adult = options.adult || tags.some((tag) => /nsfw|18\+|adult|explicit/i.test(tag));
  const source = "charavault";
  const sourceUrl = normalizeExploreSourceUrl(options.sourceUrl || "");
  const id = encodeCacheKey(buildCharavaultSlug({ url: options.sourceUrl || options.file, title: name }));
  const legacyManifest = await loadLegacyManifest();
  const legacyKey = `${source}:${id}`;
  const legacyEntry = legacyManifest[legacyKey] && typeof legacyManifest[legacyKey] === "object" ? legacyManifest[legacyKey] : {};
  const displayFields = buildCardDisplayFields({
    name,
    cardName: name,
    description: String(legacyEntry.description ?? description).trim(),
    originalDescription: String(legacyEntry.originalDescription ?? description).trim(),
    type: "character",
    summaryLimit: 92
  });
  const card = buildExploreCardRecord({
    source,
    id,
    type: "character",
    sourceLabel: String(legacyEntry.sourceLabel ?? "CharaVault 角色卡").trim(),
    name: displayFields.name,
    author,
    description: String(legacyEntry.description ?? description).trim(),
    originalDescription: String(legacyEntry.originalDescription ?? description).trim(),
    personality: String(legacyEntry.personality ?? personality).trim(),
    scenario: String(legacyEntry.scenario ?? scenario).trim(),
    firstMessage: String(legacyEntry.firstMessage ?? firstMessage).trim(),
    tags: Array.isArray(legacyEntry.tags) && legacyEntry.tags.length > 0 ? legacyEntry.tags : tags,
    adult,
    warnings: Array.isArray(legacyEntry.warnings) && legacyEntry.warnings.length > 0 ? legacyEntry.warnings : adult ? ["NSFW"] : [],
    license: String(legacyEntry.license ?? "").trim(),
    sourceUrl: sourceUrl || String(legacyEntry.sourceUrl ?? "").trim(),
    downloadUrl: sourceUrl || "",
    imported: false
  });

  await ensureExploreLibraryDirs();
  const imageBuffer = await readLegacyImage(source, id);
  if (imageBuffer) {
    await fs.writeFile(getExploreImageDiskPath(source, id), await renderFull(imageBuffer));
  }
  await writeExploreCardRecord(card);

  const index = await (async () => {
    try {
      const raw = await fs.readFile(exploreLibraryIndexPath, "utf8");
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : { version: 2, cards: [] };
    } catch {
      return { version: 2, cards: [] };
    }
  })();
  const cards = Array.isArray(index.cards) ? index.cards.filter((entry) => `${entry.source}:${entry.id}` !== legacyKey) : [];
  cards.push({
    source,
    id,
    name: card.name,
    sourceLabel: card.sourceLabel,
    type: card.type,
    author: card.author,
    tags: card.tags,
    adult: card.adult,
    license: card.license,
    sourceUrl: card.sourceUrl,
    downloadUrl: card.downloadUrl,
    imageUrl: `/api/explore/image/library/${encodeURIComponent(source)}/${encodeURIComponent(id)}?variant=full`,
    imported: card.imported
  });
  cards.sort((left, right) => left.name.localeCompare(right.name, "zh-Hans-CN"));
  await writeExploreLibraryIndex({ version: 2, cards });

  console.log(JSON.stringify({
    source,
    id,
    name: card.name,
    sourceUrl: card.sourceUrl,
    cardPath: path.join(exploreLibraryCardsPath, `${encodeCacheKey(`source:${source}:${id}`)}.json`),
    imagePath: getExploreImageDiskPath(source, id)
  }, null, 2));
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
