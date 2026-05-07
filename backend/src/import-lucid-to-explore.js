import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import { buildCardDisplayFields } from "./explore-catalog.js";
import { normalizeTags, suggestCharacterTags } from "./importers.js";
import { normalizeExploreOriginalFileName, normalizeExploreThumbFileName } from "./explore-library.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const exploreCacheDir = path.join(rootDir, "fixtures", "explore-cache");
const indexPath = path.join(exploreCacheDir, "index.json");
const thumbDir = path.join(exploreCacheDir, "thumbs");
const fullDir = path.join(exploreCacheDir, "full");
const defaultLucidDir = path.join("/home/lovod", "下载", "lucid-cards-104");
const source = "github-st-presets";
const sourceLabel = "ST Presets 角色卡";
const sourceLicense = "AGPL-3.0";

const usage = `Usage:
  node backend/src/import-lucid-to-explore.js [--lucid-dir <path>]
`;

const encodeId = (value) => Buffer.from(value, "utf8").toString("base64url");

const buildImageOutputPath = (entrySource, id, variant) =>
  path.join(
    variant === "full" ? fullDir : thumbDir,
    variant === "full" ? normalizeExploreOriginalFileName(entrySource, id) : normalizeExploreThumbFileName(entrySource, id)
  );

const renderThumb = (buffer) =>
  sharp(buffer, { animated: false })
    .rotate()
    .resize({ width: 220, height: 300, fit: "cover", position: "attention" })
    .webp({ quality: 68 })
    .toBuffer();

const renderFull = (buffer) =>
  sharp(buffer, { animated: false })
    .rotate()
    .resize({ width: 960, height: 1280, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 84 })
    .toBuffer();

const clean = (value) => String(value ?? "").trim();

const parseArgs = (argv) => {
  const options = {
    lucidDir: defaultLucidDir,
    help: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--lucid-dir") {
      options.lucidDir = path.resolve(String(argv[index + 1] ?? ""));
      index += 1;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
};

const loadJson = async (targetPath) => JSON.parse(await fs.readFile(targetPath, "utf8"));

const saveJson = async (targetPath, payload) => {
  await fs.writeFile(targetPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
};

const rawUrlToRelativeKey = (jsonUrl = "") => {
  const normalized = String(jsonUrl ?? "").trim();
  const prefix = "https://raw.githubusercontent.com/prolix-oc/ST-Presets/HEAD/Character Cards/";
  if (!normalized.startsWith(prefix)) {
    throw new Error(`Unsupported GitHub raw url: ${jsonUrl}`);
  }
  return decodeURIComponent(normalized.slice(prefix.length)).replace(/\.json$/i, "");
};

const normalizeSourceUrl = (value = "") =>
  String(value ?? "")
    .replace("https://raw.githubusercontent.com/prolix-oc/ST-Presets/HEAD/", "https://github.com/prolix-oc/ST-Presets/blob/main/")
    .replace(/ /g, "%20");

const buildWarningTags = (tags = []) => {
  const lowered = tags.map((tag) => tag.toLowerCase());
  return lowered.some((tag) => /nsfw|18\+|adult|explicit|smut/.test(tag)) ? ["NSFW"] : [];
};

const buildNormalizedTags = (payload, category) => {
  const data = payload?.data ?? payload ?? {};
  const combined = normalizeTags([
    ...(Array.isArray(data.tags) ? data.tags : []),
    ...suggestCharacterTags(payload)
  ]).filter((tag) => !/^original content$/i.test(tag) && tag !== "原创" && tag !== "原创内容");

  if (clean(category).toLowerCase() === "original content") {
    return combined.slice(0, 8);
  }

  return normalizeTags(["同人", ...combined]).slice(0, 8);
};

const buildDisplayName = (payload, fallback) => {
  const data = payload?.data ?? payload ?? {};
  const nickname = clean(data.nickname);
  const name = clean(data.name) || clean(fallback) || "未命名角色";
  if (nickname && nickname !== name) {
    return `${name}｜${nickname}`;
  }
  return name;
};

const buildCardName = (payload, fallback) => {
  const data = payload?.data ?? payload ?? {};
  return clean(data.name) || clean(fallback) || "未命名角色";
};

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage);
    process.exit(0);
  }

  const lucidDir = path.resolve(options.lucidDir);
  const index = await loadJson(path.join(lucidDir, "index.json"));
  const manifest = await loadJson(indexPath);
  const existingSourceUrls = new Set(
    Object.values(manifest)
      .map((entry) => clean(entry?.sourceUrl))
      .filter(Boolean)
  );

  await fs.mkdir(thumbDir, { recursive: true });
  await fs.mkdir(fullDir, { recursive: true });

  const imported = [];
  const skipped = [];

  for (const item of index) {
    const sourceUrl = normalizeSourceUrl(item.githubSourceUrl || item.sourceUrl || item.jsonUrl);
    if (existingSourceUrls.has(sourceUrl)) {
      skipped.push({ name: item.name, sourceUrl });
      continue;
    }

    const relativeKey = rawUrlToRelativeKey(item.jsonUrl);
    const id = encodeId(relativeKey);
    const payload = await loadJson(path.join(lucidDir, clean(item.creator), clean(item.categoryDisplayName || item.category), clean(item.name), "card.json"));
    const pngBuffer = await fs.readFile(path.join(lucidDir, clean(item.creator), clean(item.categoryDisplayName || item.category), clean(item.name), "card.png"));
    const data = payload?.data ?? payload ?? {};
    const description = clean(data.description);
    const originalTags = Array.isArray(data.tags) ? data.tags : [];
    const tags = buildNormalizedTags(payload, item.categoryDisplayName || item.category);
    const warnings = buildWarningTags(tags.length > 0 ? tags : originalTags);
    const adult = warnings.length > 0;
    const cardName = buildCardName(payload, item.name);
    const name = buildDisplayName(payload, item.name);
    const author = clean(data.creator) || clean(item.creator);
    const displayFields = buildCardDisplayFields({
      name,
      cardName,
      description,
      originalDescription: description,
      type: "character",
      summaryLimit: 120
    });

    manifest[`${source}:${id}`] = {
      source,
      id,
      type: "character",
      sourceLabel,
      name: displayFields.name,
      author,
      description,
      originalDescription: description,
      personality: clean(data.personality),
      scenario: clean(data.scenario ?? data.world_scenario),
      firstMessage: clean(data.first_mes ?? data.firstMessage),
      cardSummary: displayFields.cardSummary,
      tags,
      adult,
      warnings,
      license: sourceLicense,
      sourceUrl,
      path: relativeKey,
      cardName: displayFields.cardName
    };

    await fs.writeFile(buildImageOutputPath(source, id, "thumb"), await renderThumb(pngBuffer));
    await fs.writeFile(buildImageOutputPath(source, id, "full"), await renderFull(pngBuffer));

    existingSourceUrls.add(sourceUrl);
    imported.push({ name: displayFields.name, id, sourceUrl, path: relativeKey });
  }

  await saveJson(indexPath, manifest);

  console.log(
    JSON.stringify(
      {
        lucidDir,
        importedCount: imported.length,
        skippedCount: skipped.length,
        imported,
        skipped: skipped.slice(0, 20)
      },
      null,
      2
    )
  );
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
