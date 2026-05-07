import fs from "node:fs/promises";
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

export const exploreLibraryVersion = 2;
export const exploreLibraryIndexFile = "index.json";
export const exploreLibraryCardsDir = "cards";
export const exploreLibraryImagesDir = "images";
export const exploreLibraryOriginalsDir = "originals";
export const exploreLibraryThumbsDir = "thumbs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

export const exploreLibraryRoot = path.join(rootDir, "fixtures", "explore-cache");
export const exploreLibraryIndexPath = path.join(exploreLibraryRoot, exploreLibraryIndexFile);
export const exploreLibraryCardsPath = path.join(exploreLibraryRoot, exploreLibraryCardsDir);
export const exploreLibraryImagesPath = path.join(exploreLibraryRoot, exploreLibraryImagesDir);
export const exploreLibraryOriginalsPath = path.join(exploreLibraryRoot, exploreLibraryOriginalsDir);
export const exploreLibraryThumbsPath = path.join(exploreLibraryRoot, exploreLibraryThumbsDir);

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

const decodeExploreIdPath = (id = "") => {
  try {
    return Buffer.from(String(id ?? "").trim(), "base64url").toString("utf8");
  } catch {
    return "";
  }
};

const sanitizeExploreFileStem = (value = "") =>
  String(value ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .trim() || "untitled";

export const getExploreArtifactStem = (source, id) => {
  const decodedPath = decodeExploreIdPath(id);
  const decodedParts = decodedPath.split("/").filter(Boolean);
  const folderTitle = String(decodedParts.at(-2) ?? "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  const fileTitle = String(decodedParts.at(-1) ?? "").replace(/\.[^.]+$/, "").trim();
  const fallbackTitle = String(source ?? "").trim();
  const titleStem = sanitizeExploreFileStem(folderTitle || fileTitle || fallbackTitle || String(id ?? ""));
  const shortId = crypto.createHash("sha1").update(`${String(source ?? "").trim()}:${String(id ?? "").trim()}`).digest("hex").slice(0, 8);
  return `${titleStem}__${shortId}`;
};

export { normalizeExploreBaseUrl, normalizeExploreSourceUrl };

export const normalizeExploreCardFileName = (source, id) =>
  `${getExploreArtifactStem(source, id)}.json`;

export const normalizeExploreImageFileName = (source, id) =>
  `${getExploreArtifactStem(source, id)}.webp`;

export const normalizeExploreOriginalFileName = (source, id) =>
  `${getExploreArtifactStem(source, id)}.png`;

export const normalizeExploreThumbFileName = (source, id) =>
  `${getExploreArtifactStem(source, id)}.webp`;

const buildExploreUid = (source, id) => `${String(source ?? "").trim()}:${String(id ?? "").trim()}`;

const buildExploreImageUrl = (source, id) =>
  `/api/explore/image/library/${encodeURIComponent(String(source ?? "").trim())}/${encodeURIComponent(String(id ?? "").trim())}?variant=full`;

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

const deriveDownloadUrl = ({ source = "", type = "character", sourceUrl = "", downloadUrl = "" } = {}) => {
  const explicit = String(downloadUrl ?? "").trim();
  if (explicit) return explicit;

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
    cards.push(JSON.parse(raw));
  }
  return cards;
};

export const rebuildExploreLibraryIndex = async (cards = []) => {
  const normalizedCards = [...cards].sort((left, right) => String(left.name ?? "").localeCompare(String(right.name ?? ""), "zh-Hans-CN"));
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

export const getExploreOriginalDiskPath = (source, id) =>
  path.join(exploreLibraryOriginalsPath, normalizeExploreOriginalFileName(source, id));

export const getExploreThumbDiskPath = (source, id) =>
  path.join(exploreLibraryThumbsPath, normalizeExploreThumbFileName(source, id));

export const writeExploreCardRecord = async (card) => {
  await ensureExploreLibraryDirs();
  const targetPath = getExploreCardDiskPath(card.source, card.id);
  await fs.writeFile(targetPath, `${JSON.stringify(card, null, 2)}\n`, "utf8");
  return targetPath;
};

export const readExploreCardRecord = async (source, id) => {
  const raw = await fs.readFile(getExploreCardDiskPath(source, id), "utf8");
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
  imported = false
} = {}) => {
  const normalizedSourceUrl = normalizeExploreSourceUrl(sourceUrl);
  const normalizedDownloadUrl = deriveDownloadUrl({
    source,
    type,
    sourceUrl: normalizedSourceUrl,
    downloadUrl
  });
  const normalizedTags = normalizeTagSet({
    tags,
    sourceUrl: normalizedSourceUrl
  });
  const normalizedDescription = normalizeExploreDetailDescription({
    name,
    description,
    originalDescription,
    personality,
    scenario
  });
  const uid = buildExploreUid(source, id);
  const imageUrl = buildExploreImageUrl(source, id);
  const displayFields = buildCardDisplayFields({
    name,
    cardName: name,
    description: normalizedDescription,
    originalDescription,
    type,
    summaryLimit: 92
  });

  return {
    version: exploreLibraryVersion,
    uid,
    id,
    source,
    type,
    sourceLabel,
    name: displayFields.name,
    cardName: displayFields.cardName,
    author: String(author ?? "").trim(),
    description: normalizedDescription,
    originalDescription: normalizeExploreMarkdown(originalDescription || description),
    cardSummary: displayFields.cardSummary || extractBackgroundSummary(normalizedDescription, 92),
    firstMessage: String(firstMessage ?? "").trim(),
    personality: String(personality ?? "").trim(),
    scenario: String(scenario ?? "").trim(),
    tags: normalizedTags,
    adult: adult === true,
    warnings: Array.isArray(warnings) ? warnings.map((value) => String(value).trim()).filter(Boolean) : [],
    license: String(license ?? "").trim(),
    sourceUrl: normalizedSourceUrl,
    downloadUrl: normalizedDownloadUrl,
    imageUrl,
    imported: imported === true
  };
};

export const buildExploreIndexEntry = (card) => ({
  ...buildCardDisplayFields({
    name: card.name,
    cardName: card.cardName,
    description: card.description,
    originalDescription: card.originalDescription,
    type: card.type,
    summaryLimit: 92
  }),
  uid: card.uid || buildExploreUid(card.source, card.id),
  source: card.source,
  id: card.id,
  type: card.type,
  sourceLabel: card.sourceLabel,
  author: card.author,
  description: card.description,
  originalDescription: card.originalDescription,
  cardSummary: card.cardSummary || extractBackgroundSummary(card.description, 92),
  tags: normalizeTagSet({ tags: card.tags, sourceUrl: card.sourceUrl }),
  adult: card.adult === true,
  warnings: Array.isArray(card.warnings) ? card.warnings : [],
  license: card.license || "",
  sourceUrl: card.sourceUrl || "",
  downloadUrl: card.downloadUrl || "",
  imageUrl: card.imageUrl || buildExploreImageUrl(card.source, card.id),
  thumbnailUrl: card.imageUrl || buildExploreImageUrl(card.source, card.id),
  imported: card.imported === true,
  cardFile: `${exploreLibraryCardsDir}/${normalizeExploreCardFileName(card.source, card.id)}`,
  imageFile: `${exploreLibraryImagesDir}/${normalizeExploreImageFileName(card.source, card.id)}`,
  originalFile: `${exploreLibraryOriginalsDir}/${normalizeExploreOriginalFileName(card.source, card.id)}`
});
