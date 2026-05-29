import { normalizeTags } from "./importers.js";

const cleanString = (value = "") => String(value ?? "").trim();

const asArray = (value) => {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  return [value];
};

const compactStrings = (...groups) =>
  [...new Set(groups.flatMap(asArray).map(cleanString).filter(Boolean))];

const stripMarkdown = (value = "") =>
  String(value ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<\/?[^>]+>/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const condenseText = (value = "", limit = 320) => {
  const normalized = cleanString(value).replace(/\s+/g, " ");
  if (!normalized) return "";
  if (normalized.length <= limit) return normalized;

  const clipped = normalized.slice(0, limit);
  const lastSentence = Math.max(
    clipped.lastIndexOf("。"),
    clipped.lastIndexOf("！"),
    clipped.lastIndexOf("？"),
    clipped.lastIndexOf(". "),
    clipped.lastIndexOf("! "),
    clipped.lastIndexOf("? ")
  );

  if (lastSentence >= Math.floor(limit * 0.45)) {
    return clipped.slice(0, lastSentence + 1).trim();
  }

  return `${clipped.trim()}...`;
};

export const normalizeExploreBaseUrl = (value = "") => String(value ?? "").trim().replace(/\/+$/, "");

export const normalizeExploreSourceUrl = (value = "") =>
  String(value ?? "")
    .trim()
    .replace("https://raw.githubusercontent.com/prolix-oc/ST-Presets/HEAD/", "https://github.com/prolix-oc/ST-Presets/blob/main/")
    .replace("https://raw.githubusercontent.com/prolix-oc/ST-Presets/main/", "https://github.com/prolix-oc/ST-Presets/blob/main/");

export const buildExploreCardName = (value = "") => {
  const normalized = cleanString(value);
  if (!normalized) return "未命名条目";
  const baseName = normalized.split(/\s+-\s+| — | – /)[0].trim() || normalized;
  return baseName;
};

export const condenseRenderableDescription = (value = "", limit = 220) =>
  condenseText(stripMarkdown(value), limit);

export const hasCjkText = (value = "") => /[\u3400-\u9fff]/.test(String(value ?? ""));

export const extractBackgroundSummary = (value = "", limit = 120) => {
  const normalized = String(value ?? "").replace(/\r/g, "");
  const headingPattern =
    /(?:^|\n)(?:#{1,6}\s*(?:背景故事|背景设定|背景|Description and Background|Background|描述与背景|简介|角色背景)\s*\n)([\s\S]*?)(?=\n#{1,6}\s|\n<[^>]+>|$)/i;
  const headingMatch = normalized.match(headingPattern);
  const inlineHeadingMatch =
    headingMatch?.[1]
      ? null
      : normalized.match(/(?:背景故事|背景设定|背景|Description and Background|Background|描述与背景|简介|角色背景)\s*[:：]?\s*([\s\S]*)$/i);
  const source = headingMatch?.[1] ?? inlineHeadingMatch?.[1] ?? normalized;
  const measurementHeavy =
    /(?:Vitals?\s*&\s*Measurements|Body measurements|身体尺寸|生命体征和测量|胸围|腰围|臀围|罩杯|下胸围|脚尺码|身高)/i.test(source);
  const descriptionBlockMatch = measurementHeavy
    ? normalized.match(
        /(?:^|\n)(?:#{1,6}\s*(?:Description|描述)\s*\n)([\s\S]*?)(?=\n#{1,6}\s|\n<[^>]+>|$)/i
      )
    : null;
  const preferredSource = descriptionBlockMatch?.[1] ?? source;
  return condenseRenderableDescription(preferredSource, limit);
};

export const buildCardDisplayFields = ({
  name = "",
  cardName = "",
  description = "",
  originalDescription = "",
  type = "character",
  summaryLimit = 92
} = {}) => {
  const normalizedName = buildExploreCardName(name || cardName);
  const normalizedCardName = buildExploreCardName(cardName || name);
  const summarySource = cleanString(originalDescription || description);

  return {
    name: normalizedName,
    cardName: normalizedCardName,
    cardSummary: summarySource
      ? extractBackgroundSummary(summarySource, summaryLimit)
      : type === "worldbook"
        ? "世界书设定预览，点开查看完整内容。"
        : "角色设定预览，点开查看完整内容。"
  };
};

export const collectImportedSourceUrls = (snapshot = {}) => {
  const urls = new Set();

  for (const character of snapshot.characters ?? []) {
    const sourceUrl = cleanString(character?.source?.url);
    if (sourceUrl) urls.add(sourceUrl);
  }

  for (const worldbook of snapshot.worldbooks ?? []) {
    const sourceUrl = cleanString(worldbook?.source?.url);
    if (sourceUrl) urls.add(sourceUrl);
  }

  return urls;
};

export const hasImportedSourceUrl = (snapshot = {}, sourceUrl = "") =>
  collectImportedSourceUrls(snapshot).has(cleanString(sourceUrl));

export const buildSourceInfo = ({ name = "", url = "", license = "" } = {}) => {
  const normalizedName = cleanString(name);
  const normalizedUrl = cleanString(url);
  const normalizedLicense = cleanString(license);
  return {
    ...(normalizedName ? { name: normalizedName } : {}),
    ...(normalizedUrl ? { url: normalizedUrl } : {}),
    ...(normalizedLicense ? { license: normalizedLicense } : {})
  };
};

export const normalizeCardTags = (tags = []) => normalizeTags(compactStrings(tags));
