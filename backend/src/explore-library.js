import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeTags } from "./importers.js";
import {
  buildCardDisplayFields,
  buildExploreCardName,
  condenseRenderableDescription,
  extractBackgroundSummary,
  normalizeExploreBaseUrl,
  normalizeExploreSourceUrl
} from "./explore-catalog.js";

export const exploreLibraryVersion = 5;
export const exploreLibraryIndexFile = "index.json";
export const exploreLibraryCardsDir = "cards";
export const exploreLibraryImagesDir = "images";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const projectRoot = path.resolve(rootDir, "..");
const sourceRootDir = path.join(projectRoot, "source");
const sourceCharactersDir = path.join(sourceRootDir, "characters");
const sourceWorldsDir = path.join(sourceRootDir, "worlds");

export const exploreLibraryRoot = path.join(rootDir, "fixtures", "explore-cache");
export const exploreLibraryIndexPath = path.join(exploreLibraryRoot, exploreLibraryIndexFile);
export const exploreLibraryCardsPath = path.join(exploreLibraryRoot, exploreLibraryCardsDir);
export const exploreLibraryImagesPath = path.join(exploreLibraryRoot, exploreLibraryImagesDir);

const fandomTagMap = {
  Umamusume: "赛马娘",
  ZZZ: "绝区零",
  HSR: "崩坏：星穹铁道",
  "Demon Slayer": "鬼灭之刃"
};

const sectionHeadingMap = {
  core: "核心身份",
  body: "身体尺寸",
  appearance: "外貌描述",
  personality: "性格特征",
  background: "背景故事",
  hint: "提示信息"
};

const sectionPatterns = {
  core: [
    "核心身份",
    "core identity",
    "character profile",
    "profile"
  ],
  body: [
    "身体尺寸",
    "body measurements",
    "vitals & measurements",
    "measurements",
    "physical details"
  ],
  appearance: [
    "外貌描述",
    "appearance",
    "appearance description",
    "looks",
    "physical nature",
    "base appearance"
  ],
  personality: [
    "性格特征",
    "personality",
    "personality and profile",
    "traits"
  ],
  background: [
    "背景故事",
    "background story",
    "description and background",
    "background",
    "描述与背景",
    "世界观设定"
  ],
  hint: [
    "提示信息",
    "prompt info",
    "tips",
    "usage",
    "使用感受"
  ]
};

export const normalizeExploreMarkdown = (value = "") =>
  String(value ?? "")
    .replace(/\r/g, "")
    .replace(/[＃]+/g, "#")
    .replace(/#\s+#\s+#/g, "###")
    .replace(/#\s+#/g, "##")
    .trim();

const shortExploreIdPattern = /^[0-9a-f]{8}$/i;

const decodeExploreIdPath = (id = "") => {
  try {
    return Buffer.from(String(id ?? "").trim(), "base64url").toString("utf8");
  } catch {
    return "";
  }
};

const sanitizeExploreFileStem = (value = "") =>
  String(value ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[<>:"/\\|?*]+/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim() || "untitled";

const extractExploreCandidateBasenames = (values = []) =>
  values
    .map((value) => String(value ?? "").trim())
    .filter(Boolean)
    .flatMap((value) => {
      const candidates = [path.basename(value)];
      try {
        const url = new URL(value);
        candidates.push(path.basename(decodeURIComponent(url.pathname)));
      } catch {}
      return candidates;
    })
    .filter(Boolean);

const normalizeArtifactInput = (sourceOrCard, id = "") =>
  sourceOrCard && typeof sourceOrCard === "object"
    ? sourceOrCard
    : {
        source: sourceOrCard,
        id
      };

export const deriveExploreShortId = (sourceOrCard, id = "") => {
  const input = normalizeArtifactInput(sourceOrCard, id);
  const candidateId = String(input?.id ?? "").trim();
  const fileCandidates = extractExploreCandidateBasenames([
    input?.sourceUrl,
    input?.downloadUrl,
    input?.cardFile,
    input?.imageFile
  ]);
  for (const fileName of fileCandidates) {
    const match = fileName.match(/__([0-9a-f]{8})\.[^.]+$/i);
    if (match?.[1]) {
      return match[1].toLowerCase();
    }
  }

  if (shortExploreIdPattern.test(candidateId)) {
    return candidateId.toLowerCase();
  }

  return crypto.createHash("sha1").update(`${String(input?.source ?? "").trim()}:${candidateId}`).digest("hex").slice(0, 8);
};

const deriveExploreTitleStem = (sourceOrCard, id = "") => {
  const input = normalizeArtifactInput(sourceOrCard, id);
  const explicitTitle = sanitizeExploreFileStem(String(input?.originalName ?? input?.name ?? input?.cardName ?? "").trim());
  if (explicitTitle && explicitTitle !== "untitled") {
    return explicitTitle;
  }
  const fileCandidates = extractExploreCandidateBasenames([
    input?.sourceUrl,
    input?.downloadUrl,
    input?.cardFile,
    input?.imageFile
  ]);
  for (const fileName of fileCandidates) {
    const match = fileName.match(/^(.*?)__([0-9a-f]{8})\.[^.]+$/i);
    if (match?.[1]) {
      return sanitizeExploreFileStem(match[1]);
    }
  }

  const decodedPath = decodeExploreIdPath(String(input?.id ?? "").trim());
  const decodedParts = decodedPath.split("/").filter(Boolean);
  const folderTitle = String(decodedParts.at(-2) ?? "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  const fileTitle = String(decodedParts.at(-1) ?? "").replace(/\.[^.]+$/, "").trim();
  const fallbackTitle = String(input?.name ?? input?.source ?? "").trim();
  return sanitizeExploreFileStem(folderTitle || fileTitle || fallbackTitle || String(input?.id ?? "").trim());
};

const inferExploreRepositoryExtension = (sourceOrCard, id = "") => {
  const input = normalizeArtifactInput(sourceOrCard, id);
  const fileCandidates = extractExploreCandidateBasenames([input?.downloadUrl, input?.sourceUrl]);
  for (const fileName of fileCandidates) {
    const ext = path.extname(fileName).toLowerCase();
    if (/^\.[a-z0-9]{1,8}$/i.test(ext)) {
      return ext;
    }
  }
  if (String(input?.source ?? "").trim() === "github-st-presets" && String(input?.type ?? "").trim() === "character") {
    return ".png";
  }
  return String(input?.type ?? "").trim() === "worldbook" ? ".json" : ".png";
};

export const buildExploreRepositoryAssetFileName = (sourceOrCard, id = "") => {
  const input = normalizeArtifactInput(sourceOrCard, id);
  return `${deriveExploreTitleStem(input)}__${deriveExploreShortId(input)}${inferExploreRepositoryExtension(input)}`;
};

export const buildExploreRepositoryRelativePath = (sourceOrCard, id = "") => {
  const input = normalizeArtifactInput(sourceOrCard, id);
  const fileName = buildExploreRepositoryAssetFileName(input);
  const preferredScope = String(input?.type ?? "").trim() === "worldbook" ? "worlds" : "characters";
  const preferredDir = preferredScope === "worlds" ? sourceWorldsDir : sourceCharactersDir;
  if (existsSync(path.join(preferredDir, fileName))) {
    return `${preferredScope}/${fileName}`;
  }
  for (const [scope, baseDir] of [
    ["characters", sourceCharactersDir],
    ["worlds", sourceWorldsDir]
  ]) {
    if (existsSync(path.join(baseDir, fileName))) {
      return `${scope}/${fileName}`;
    }
  }
  const scope = String(input?.type ?? "").trim() === "worldbook" ? "worlds" : "characters";
  return `${scope}/${fileName}`;
};

export const buildExploreRepositoryBlobUrl = (sourceOrCard, id = "") => {
  const relativePath = buildExploreRepositoryRelativePath(sourceOrCard, id);
  return `https://github.com/lovodllt/LumenTale_card/blob/main/${relativePath
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;
};

export const getExploreArtifactStem = (sourceOrCard, id = "") => {
  const input = normalizeArtifactInput(sourceOrCard, id);
  return `${deriveExploreTitleStem(input)}__${deriveExploreShortId(input)}`;
};

export { normalizeExploreBaseUrl, normalizeExploreSourceUrl };

export const normalizeExploreCardFileName = (sourceOrCard, id = "") =>
  `${getExploreArtifactStem(sourceOrCard, id)}.json`;

export const normalizeExploreImageFileName = (sourceOrCard, id = "") =>
  `${getExploreArtifactStem(sourceOrCard, id)}.webp`;

const stripMarkdownDecorators = (value = "") =>
  String(value ?? "")
    .replace(/[*_`~]/g, "")
    .replace(/<\/?[^>]+>/g, " ")
    .trim();

const normalizeHeadingKey = (value = "") =>
  stripMarkdownDecorators(value)
    .replace(/^[#\s>*-]+/g, "")
    .replace(/[\u{1F000}-\u{1FAFF}]/gu, " ")
    .replace(/[()[\]{}|•·]+/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .trim();

const cleanInlineText = (value = "") =>
  normalizeExploreMarkdown(value)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<\/?[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const cleanParagraph = (value = "") =>
  normalizeExploreMarkdown(value)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<\/?[^>]+>/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

const containsCjk = (value = "") => /[\u3400-\u9fff]/u.test(String(value ?? ""));

const splitParagraphs = (value = "") =>
  normalizeExploreMarkdown(value)
    .split(/\n\s*\n/g)
    .map(cleanParagraph)
    .filter(Boolean);

const splitBlocks = (value = "") =>
  normalizeExploreMarkdown(value)
    .split(/\n\s*\n/g)
    .map((block) => String(block ?? "").trim())
    .filter(Boolean);

const sectionHeadingEntries = Object.entries(sectionPatterns).flatMap(([section, labels]) =>
  labels.map((label) => [normalizeHeadingKey(label), section])
);

const sectionHeadingLookup = new Map(sectionHeadingEntries);

const canonicalSectionName = (heading = "") => {
  const key = normalizeHeadingKey(heading);
  if (!key) return "";
  for (const [candidate, section] of sectionHeadingLookup.entries()) {
    if (key === candidate || key.includes(candidate) || candidate.includes(key)) {
      return section;
    }
  }
  return "";
};

const parseHeadingSections = (value = "") => {
  const lines = normalizeExploreMarkdown(value).split("\n");
  const sections = [];
  let current = null;

  const flush = () => {
    if (!current) return;
    const content = current.lines.join("\n").trim();
    if (content) {
      sections.push({ key: current.key, content });
    }
    current = null;
  };

  for (const line of lines) {
    const headingMatch = line.match(/^\s*#{1,6}\s*(.+?)\s*$/);
    if (headingMatch) {
      flush();
      current = {
        key: canonicalSectionName(headingMatch[1]),
        lines: []
      };
      continue;
    }

    if (!current) {
      current = {
        key: "",
        lines: []
      };
    }
    current.lines.push(line);
  }

  flush();
  return sections;
};

const isLabelLine = (value = "") => {
  const cleaned = stripMarkdownDecorators(value)
    .replace(/^[\s>*-]+/g, "")
    .trim();
  if (!cleaned) return false;
  return /^[A-Za-z\u4e00-\u9fff][^:：\n]{0,32}\s*[:：]/.test(cleaned);
};

const extractFirstLabelValue = (value = "", labels = []) => {
  const lines = normalizeExploreMarkdown(value).split("\n");
  for (const line of lines) {
    const cleaned = stripMarkdownDecorators(line)
      .replace(/^[\-\s]+/, "")
      .trim();
    if (!cleaned) continue;
    for (const label of labels) {
      const labelText = String(label);
      const lower = cleaned.toLowerCase();
      const needle = labelText.toLowerCase();
      if (lower.startsWith(`${needle}:`) || lower.startsWith(`${needle}：`)) {
        return cleaned.slice(labelText.length + 1).trim();
      }
    }
  }
  return "";
};

const isBodyParagraph = (value = "") =>
  /(?:body measurements|vitals?\s*&\s*measurements|physical details|height|weight|measurements|bust|waist|hip|cup size|shoe\/feet size|shoe size|underbust|thigh circumference|身高|体重|三围|胸围|腰围|臀围|罩杯|脚尺码|鞋码|尺寸)/i.test(
    value
  );

const isAppearanceParagraph = (value = "") =>
  /(?:appearance|looks|hair|eyes|skin|complexion|face|outfit|clothing|bodysuit|dress|coat|tail|ears|fangs|physique|figure|moves with|wears|外貌|长相|发色|眼睛|肤色|穿着|服装|尾巴|耳朵|体态)/i.test(
    value
  );

const isPersonalityParagraph = (value = "") =>
  /(?:personality|trait|temperament|demeanor|attitude|curious|cold|gentle|aloof|calm|dominant|loyal|protective|性格|脾气|气质|冷静|温柔|高冷|好奇|忠诚|保护欲)/i.test(
    value
  );

const isHintParagraph = (value = "") =>
  /(?:usage|tips|prompt|suitable for|roleplay|interaction|works best|适合|玩法|建议|提示|互动|使用感受)/i.test(
    value
  );

const isBackgroundParagraph = (value = "") =>
  /(?:background|story|history|born|grew up|hails from|origin|mission|creator|world|city|past|背景|故事|出身|过去|世界|设定|任务|制造|创造者|经历)/i.test(
    value
  );

const looksLikeTitleLine = (value = "", title = "") => {
  const cleaned = cleanInlineText(value);
  if (!cleaned) return false;
  if (/^\*\*?(?:种类|定位|风格标签|species|role|type)\*\*?/.test(cleaned)) return false;
  const plainTitle = cleanInlineText(title);
  if (!plainTitle) return false;
  return cleaned === plainTitle || cleaned === `## ${plainTitle}`;
};

const toMarkdownList = (items = []) => items.map((item) => `- ${item}`).join("\n").trim();

const appendBucket = (bucket, content = "") => {
  const cleaned = normalizeExploreMarkdown(content).trim();
  if (!cleaned) return;
  bucket.push(cleaned);
};

const uniqueNonEmpty = (items = []) => {
  const normalized = items
    .map((item) => normalizeExploreMarkdown(item).trim())
    .filter(Boolean);
  const unique = [];
  for (const item of normalized) {
    if (unique.some((existing) => existing === item || existing.includes(item) || item.includes(existing))) {
      continue;
    }
    unique.push(item);
  }
  return unique;
};

const buildSectionContent = (items = [], limit = 1200) => {
  const normalizedItems = uniqueNonEmpty(items);
  if (normalizedItems.length === 0) return "";
  const rendered = normalizedItems.join("\n\n").trim();
  if (rendered.length <= limit) return rendered;
  return condenseRenderableDescription(rendered, limit);
};

const deriveFandomTagFromSourceUrl = (sourceUrl = "", tags = []) => {
  if (!normalizeTags(tags).includes("同人")) return "";
  const decodedUrl = decodeURIComponent(String(sourceUrl ?? "").trim());
  const match = decodedUrl.match(/Character Cards\/([^/]+)\//i);
  if (!match?.[1]) return "";
  return fandomTagMap[match[1]] ?? "";
};

const normalizeTagSet = ({ tags = [], sourceUrl = "" } = {}) => {
  const normalized = normalizeTags(tags);
  const fandomTag = deriveFandomTagFromSourceUrl(sourceUrl, normalized);
  const ordered = fandomTag
    ? ["同人", fandomTag, ...normalized.filter((tag) => tag !== "同人" && tag !== fandomTag)]
    : normalized;
  return [...new Set(ordered)].filter(Boolean).slice(0, 10);
};

const deriveDownloadUrl = ({ source = "", type = "character", sourceUrl = "", downloadUrl = "", name = "", id = "" } = {}) => {
  const explicit = String(downloadUrl ?? "").trim();
  if (explicit) return explicit;

  if (source && type) {
    return buildExploreRepositoryBlobUrl({
      source,
      type,
      sourceUrl,
      downloadUrl,
      name,
      id
    });
  }

  const normalizedSourceUrl = normalizeExploreSourceUrl(sourceUrl);
  if (!normalizedSourceUrl) return "";

  if (source === "github-st-presets" && type === "character" && normalizedSourceUrl.includes("/blob/main/")) {
    return normalizedSourceUrl
      .replace("https://github.com/prolix-oc/ST-Presets/blob/main/", "https://raw.githubusercontent.com/prolix-oc/ST-Presets/main/")
      .replace(/\.json$/i, ".png");
  }

  return normalizedSourceUrl;
};

const countLabelLines = (value = "") =>
  normalizeExploreMarkdown(value)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((line) => isLabelLine(line)).length;

const appendClassifiedText = (buckets, text = "") => {
  const paragraph = cleanParagraph(text);
  if (!paragraph || looksLikeTitleLine(paragraph)) return;
  if (
    /^(\*\*)?(?:种类|定位|风格标签|species|race|type|role|occupation)(\*\*)?\s*[:：]/i.test(paragraph)
  ) {
    return;
  }

  if (isHintParagraph(paragraph)) {
    appendBucket(buckets.hint, paragraph);
    return;
  }
  if (isBackgroundParagraph(paragraph) && !isBodyParagraph(paragraph)) {
    appendBucket(buckets.background, paragraph);
    return;
  }
  if (isBodyParagraph(paragraph)) {
    appendBucket(buckets.body, paragraph);
    return;
  }
  if (isAppearanceParagraph(paragraph)) {
    appendBucket(buckets.appearance, paragraph);
    return;
  }
  if (isPersonalityParagraph(paragraph)) {
    appendBucket(buckets.personality, paragraph);
    return;
  }
  appendBucket(buckets.background, paragraph);
};

const collectSectionBuckets = ({ raw = "", personality = "", scenario = "" } = {}) => {
  const buckets = {
    core: [],
    body: [],
    appearance: [],
    personality: [],
    background: [],
    hint: []
  };

  const parsedSections = parseHeadingSections(raw);
  const hasStructuredSections = parsedSections.some((section) => section.key);
  for (const section of parsedSections) {
    if (!section.key) continue;
    appendBucket(buckets[section.key], section.content);
  }

  const sourceBlocks = hasStructuredSections
    ? parsedSections.filter((section) => !section.key).map((section) => section.content)
    : splitBlocks(raw);

  for (const block of sourceBlocks) {
    if (!block) continue;
    if (countLabelLines(block) >= 2) {
      const listItems = [];
      const narrativeLines = [];
      for (const line of normalizeExploreMarkdown(block).split("\n")) {
        const trimmed = line.trim();
        if (!trimmed || /^#{1,6}\s/.test(trimmed)) continue;
        if (isLabelLine(trimmed)) {
          listItems.push(stripMarkdownDecorators(trimmed));
        } else {
          narrativeLines.push(trimmed);
        }
      }
      if (listItems.length > 0) {
        appendBucket(buckets.body, toMarkdownList(listItems));
      }
      if (narrativeLines.length > 0) {
        appendClassifiedText(buckets, narrativeLines.join(" "));
      }
      continue;
    }
    appendClassifiedText(buckets, block);
  }

  const normalizedPersonality = buildSectionContent(splitParagraphs(personality), 480);
  const normalizedScenario = buildSectionContent(splitParagraphs(scenario), 480);
  if (normalizedPersonality) appendBucket(buckets.personality, normalizedPersonality);
  if (normalizedScenario && buckets.hint.length === 0) appendBucket(buckets.hint, normalizedScenario);

  return buckets;
};

export const ensureExploreLibraryDirs = async () => {
  await fs.mkdir(exploreLibraryRoot, { recursive: true });
  await fs.mkdir(exploreLibraryCardsPath, { recursive: true });
  await fs.mkdir(exploreLibraryImagesPath, { recursive: true });
};

export const exploreSectionOrder = ["core", "body", "appearance", "personality", "background", "hint"];

export const readAllExploreCards = async () => {
  await ensureExploreLibraryDirs();
  const files = (await fs.readdir(exploreLibraryCardsPath))
    .filter((file) => file.endsWith(".json"))
    .sort((left, right) => left.localeCompare(right, "en"));
  const cards = [];
  for (const file of files) {
    const raw = await fs.readFile(path.join(exploreLibraryCardsPath, file), "utf8");
    const stem = file.replace(/\.json$/i, "");
    const imageFile = `${stem}.webp`;
    const imageExists = await fs.access(path.join(exploreLibraryImagesPath, imageFile)).then(() => true).catch(() => false);
    if (!imageExists) {
      await fs.unlink(path.join(exploreLibraryCardsPath, file)).catch(() => {});
      continue;
    }
    cards.push({
      ...JSON.parse(raw),
      cardFile: `${exploreLibraryCardsDir}/${file}`,
      imageFile: `${exploreLibraryImagesDir}/${imageFile}`
    });
  }
  return cards;
};

export const rebuildExploreLibraryIndex = async (cards = [], previousIndexCards = []) => {
  const normalizedCards = [...cards]
    .filter((card) => Boolean(String(card?.imageFile ?? card?.imageUrl ?? "").trim()))
    .sort((left, right) => String(left.name ?? "").localeCompare(String(right.name ?? ""), "zh-Hans-CN"));
  const index = {
    version: exploreLibraryVersion,
    total: normalizedCards.length,
    cards: normalizedCards.map((card) => buildExploreIndexEntry(card))
  };
  await writeExploreLibraryIndex(index);
  return index;
};

export const readExploreLibraryIndex = async () => {
  try {
    const raw = await fs.readFile(exploreLibraryIndexPath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : { version: exploreLibraryVersion, cards: [] };
  } catch {
    return { version: exploreLibraryVersion, cards: [] };
  }
};

export const writeExploreLibraryIndex = async (index) => {
  await ensureExploreLibraryDirs();
  await fs.writeFile(exploreLibraryIndexPath, `${JSON.stringify(index, null, 2)}\n`, "utf8");
};

export const getExploreCardDiskPath = (source, id) =>
  path.join(exploreLibraryCardsPath, normalizeExploreCardFileName(source, id));

export const getExploreImageDiskPath = (source, id) =>
  path.join(exploreLibraryImagesPath, normalizeExploreImageFileName(source, id));

const resolveExploreLibraryPathById = async ({ directory, extension, source, id, indexEntry = null }) => {
  const preferredRelativePath =
    extension === ".json"
      ? String(indexEntry?.cardFile ?? "").trim()
      : String(indexEntry?.imageFile ?? "").trim();
  if (preferredRelativePath) {
    const preferredPath = path.resolve(exploreLibraryRoot, preferredRelativePath);
    if (!path.relative(exploreLibraryRoot, preferredPath).startsWith("..")) {
      try {
        await fs.access(preferredPath);
        return preferredPath;
      } catch {}
    }
  }

  const directPath = path.join(directory, `${String(id ?? "").trim()}${extension}`);
  try {
    await fs.access(directPath);
    return directPath;
  } catch {}

  await ensureExploreLibraryDirs();
  const suffix = `__${String(id ?? "").trim()}${extension}`.toLowerCase();
  const files = await fs.readdir(directory);
  const matched = files.find((file) => file.toLowerCase().endsWith(suffix));
  if (matched) {
    return path.join(directory, matched);
  }

  return "";
};

export const resolveExploreCardDiskPath = async (source, id, indexEntry = null) =>
  resolveExploreLibraryPathById({
    directory: exploreLibraryCardsPath,
    extension: ".json",
    source,
    id,
    indexEntry
  });

export const resolveExploreImageDiskPath = async (source, id, indexEntry = null) =>
  resolveExploreLibraryPathById({
    directory: exploreLibraryImagesPath,
    extension: ".webp",
    source,
    id,
    indexEntry
  });

export const writeExploreCardRecord = async (card) => {
  await ensureExploreLibraryDirs();
  const targetPath = getExploreCardDiskPath(card, card.id);
  await fs.writeFile(targetPath, `${JSON.stringify(card, null, 2)}\n`, "utf8");
  return targetPath;
};

export const readExploreCardRecord = async (source, id, indexEntry = null) => {
  const targetPath = await resolveExploreCardDiskPath(source, id, indexEntry);
  if (!targetPath) {
    throw new Error("探索卡记录不存在。");
  }
  const raw = await fs.readFile(targetPath, "utf8");
  return JSON.parse(raw);
};

export const readExploreCardRecordByFile = async (relativeCardFile = "") => {
  const normalized = String(relativeCardFile ?? "").trim();
  const targetPath = path.resolve(exploreLibraryRoot, normalized);
  if (!normalized || path.relative(exploreLibraryRoot, targetPath).startsWith("..")) {
    throw new Error("无效的探索卡文件路径。");
  }
  const raw = await fs.readFile(targetPath, "utf8");
  return JSON.parse(raw);
};

export const normalizeExploreDetailDescription = ({
  name = "",
  description = "",
  originalDescription = "",
  personality = "",
  scenario = ""
} = {}) => {
  const raw = normalizeExploreMarkdown(originalDescription || description);
  if (!raw) return "";

  const sections = [];
  const title = buildExploreCardName(name);
  const species = extractFirstLabelValue(raw, ["种类", "物种", "Species", "Race", "Type"]);
  const role = extractFirstLabelValue(raw, ["定位", "身份", "职业", "Occupation", "Role"]);
  const buckets = collectSectionBuckets({
    raw,
    personality,
    scenario
  });

  if (title) sections.push(`## ${title}`);
  if (species) sections.push(`**种类：** ${species}`);
  if (role) sections.push(`**定位：** ${role}`);

  const orderedSections = ["core", "body", "appearance", "personality", "background", "hint"];
  for (const key of orderedSections) {
    const content = buildSectionContent(buckets[key], key === "background" ? 1600 : 900);
    if (!content) continue;
    sections.push(`### ${sectionHeadingMap[key]}`, content);
  }

  return sections.join("\n\n").trim() || condenseRenderableDescription(raw, 1200);
};

export const renderExploreDescriptionSections = ({
  name = "",
  species = "",
  role = "",
  sections = {}
} = {}) => {
  const output = [];
  const title = buildExploreCardName(name);
  if (title) output.push(`## ${title}`);
  if (String(species ?? "").trim()) output.push(`**种类：** ${String(species).trim()}`);
  if (String(role ?? "").trim()) output.push(`**定位：** ${String(role).trim()}`);

  for (const key of exploreSectionOrder) {
    const content = normalizeExploreMarkdown(sections[key] ?? "");
    if (!content) continue;
    output.push(`### ${sectionHeadingMap[key]}`, content);
  }

  return output.join("\n\n").trim();
};

export const buildExploreCardRecord = ({
  source,
  id,
  type = "character",
  sourceLabel = "",
  name = "",
  originalName = "",
  author = "",
  description = "",
  originalDescription = "",
  personality = "",
  scenario = "",
  firstMessage = "",
  tags = [],
  adult = false,
  warnings = [],
  license = "",
  sourceUrl = "",
  downloadUrl = "",
  cardFile = "",
  imageFile = "",
  imported = false
} = {}) => {
  const shortId = deriveExploreShortId({
    source,
    id,
    name,
    sourceUrl,
    downloadUrl,
    cardFile,
    imageFile
  });
  const normalizedSourceUrl = normalizeExploreSourceUrl(sourceUrl);
  const normalizedDownloadUrl = deriveDownloadUrl({
    source,
    type,
    id: shortId,
    name,
    sourceUrl: normalizedSourceUrl,
    downloadUrl
  });
  const normalizedTags = normalizeTagSet({
    tags,
    sourceUrl: normalizedSourceUrl
  });
  const preferredDescription = normalizeExploreMarkdown(description);
  const normalizedDescription =
    preferredDescription && containsCjk(preferredDescription)
      ? preferredDescription
      : normalizeExploreDetailDescription({
          name,
          description,
          originalDescription,
          personality,
          scenario
        });
  const displayFields = buildCardDisplayFields({
    name,
    cardName: name,
    description: normalizedDescription,
    originalDescription,
    type,
    summaryLimit: 92
  });

  return {
    id: shortId,
    type,
    name: displayFields.name,
    originalName: String(originalName ?? "").trim() || String(name ?? "").trim(),
    author:
      String(source ?? "").trim() === "github-st-presets" && !String(author ?? "").trim()
        ? "Prolix OCs"
        : String(author ?? "").trim(),
    description: normalizedDescription,
    originalDescription: normalizeExploreMarkdown(originalDescription || description),
    cardSummary: displayFields.cardSummary || extractBackgroundSummary(normalizedDescription, 92),
    tags: normalizedTags,
    downloadUrl: normalizedDownloadUrl,
    imported: imported === true
  };
};

export const buildExploreIndexEntry = (card) => ({
  id: String(card?.id ?? "").trim(),
  source: "library",
  sourceLabel: "library",
  type: String(card?.type ?? "character").trim() === "worldbook" ? "worldbook" : "character",
  name: String(card?.name ?? "").trim(),
  originalName: String(card?.originalName ?? "").trim(),
  cardName: String(card?.name ?? "").trim(),
  author: String(card?.author ?? "").trim(),
  description: String(card?.description ?? "").trim(),
  cardSummary: String(card?.cardSummary ?? "").trim(),
  originalDescription: String(card?.originalDescription ?? "").trim(),
  tags: Array.isArray(card?.tags) ? card.tags.map((tag) => String(tag ?? "").trim()).filter(Boolean) : [],
  downloadUrl: String(card?.downloadUrl ?? "").trim(),
  adult: card?.adult === true,
  warnings: Array.isArray(card?.warnings) ? card.warnings.map((item) => String(item ?? "").trim()).filter(Boolean) : [],
  license: String(card?.license ?? "").trim(),
  sourceUrl: String(card?.sourceUrl ?? "").trim(),
  cardFile: String(card?.cardFile ?? "").trim(),
  imageFile: String(card?.imageFile ?? "").trim()
});
