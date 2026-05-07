import { inferDescriptiveTags, normalizeTags, suggestCharacterTags } from "./importers.js";

const adultPatterns = [/18\+|adult|nsfw|spicy|mature|explicit|sexual/i];

const githubHeaders = {
  accept: "application/vnd.github+json",
  "user-agent": "LumenTale-Explore"
};

const localizedLabels = new Map([
  ["github-st-presets", "ST Presets 角色卡"],
  ["github-st-worldbooks", "ST Presets 世界书"],
  ["github-teknium", "Teknium 角色卡"],
  ["chub", "Chub 归档"],
  ["char_tavern", "Character Tavern 归档"],
  ["janitorai", "JanitorAI 归档"],
  ["risuai", "RisuAI 归档"],
  ["booru", "Booru 归档"],
  ["webring", "Webring 归档"],
  ["generic", "通用归档"],
  ["programming team", "编程团队"],
  ["expert panel", "专家顾问团"],
  ["ai council", "AI 顾问会"],
  ["world books", "世界书"],
  ["character cards", "角色卡"]
]);

const githubIndexCache = new Map();
const githubIndexTtlMs = 1000 * 60 * 30;

export const builtinExploreSources = [
  {
    id: "github-st-presets",
    kind: "github",
    type: "character",
    owner: "prolix-oc",
    repo: "ST-Presets",
    branch: "main",
    root: "Character Cards",
    label: "ST Presets 角色卡",
    license: "AGPL-3.0"
  },
  {
    id: "github-st-worldbooks",
    kind: "github",
    type: "worldbook",
    owner: "prolix-oc",
    repo: "ST-Presets",
    branch: "main",
    root: "World Books",
    label: "ST Presets 世界书",
    license: "AGPL-3.0"
  },
  {
    id: "github-teknium",
    kind: "github",
    type: "character",
    owner: "teknium1",
    repo: "character-cards",
    branch: "main",
    root: "",
    label: "Teknium 角色卡",
    license: "MIT"
  }
];

const builtinSourceMap = new Map(builtinExploreSources.map((source) => [source.id, source]));

export const normalizeExploreBaseUrl = (value = "") => String(value ?? "").trim().replace(/\/+$/, "");
export const hasExploreSources = (baseUrl = "") =>
  builtinExploreSources.length > 0 || Boolean(normalizeExploreBaseUrl(baseUrl));

export const exploreApiUrl = (baseUrl, path) => {
  const base = normalizeExploreBaseUrl(baseUrl);
  if (!base) return "";
  return new URL(path.replace(/^\//, ""), `${base}/`).toString();
};

export const exploreSourceUrl = (baseUrl, source, id) =>
  exploreApiUrl(baseUrl, `/api/character/${encodeURIComponent(source)}/${encodeURIComponent(id)}`);

export const exploreCardUrl = (baseUrl, source, id) =>
  exploreApiUrl(baseUrl, `/api/card/${encodeURIComponent(source)}/${encodeURIComponent(id)}`);

const asArray = (value) => {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  return [value];
};

const cleanString = (value) => String(value ?? "").trim();

const compactStrings = (...groups) =>
  [...new Set(groups.flatMap(asArray).map(cleanString).filter(Boolean))];

const encodeId = (value) => Buffer.from(value, "utf8").toString("base64url");
const decodeId = (value) => Buffer.from(String(value), "base64url").toString("utf8");

const githubApiTreeUrl = (source) =>
  `https://api.github.com/repos/${source.owner}/${source.repo}/git/trees/${encodeURIComponent(source.branch)}?recursive=1`;

const githubRawUrl = (source, filePath) =>
  `https://raw.githubusercontent.com/${source.owner}/${source.repo}/${source.branch}/${filePath
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;

const githubBlobUrl = (source, filePath) =>
  `https://github.com/${source.owner}/${source.repo}/blob/${source.branch}/${filePath
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;

const buildBuiltInImageUrl = (sourceId, id, variant) =>
  `/api/explore/image/source/${encodeURIComponent(sourceId)}/${encodeURIComponent(id)}?variant=${encodeURIComponent(variant)}`;

const buildRemoteImageUrl = (hash, variant) =>
  `/api/explore/image/remote/${encodeURIComponent(hash)}?variant=${encodeURIComponent(variant)}`;

const githubDisplayName = (value) =>
  cleanString(value)
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ");

const localizeLabel = (value) => localizedLabels.get(cleanString(value).toLowerCase()) ?? cleanString(value);

const localizeTags = (tags = []) =>
  compactStrings(tags)
    .map(localizeLabel)
    .filter((tag) => tag !== "原创" && tag !== "原创内容" && tag.toLowerCase() !== "original content");

const condenseDescriptionText = (value = "", limit = 320) => {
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

export const condenseRenderableDescription = (value = "", limit = 220) => {
  const normalized = cleanString(value)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<\/?[^>]+>/g, " ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return condenseDescriptionText(normalized, limit);
};

export const hasCjkText = (value = "") => /[\u3400-\u9fff]/.test(String(value ?? ""));

export const buildExploreCardName = (value = "") => {
  const normalized = cleanString(value);
  if (!normalized) return "未命名条目";
  return normalized.split(/\s+-\s+| — | – /)[0].trim() || normalized;
};

export const extractBackgroundSummary = (value = "", limit = 120) => {
  const normalized = String(value ?? "").replace(/\r/g, "");
  const headingPattern =
    /(?:^|\n)(?:#{1,6}\s*(?:Description and Background|Background|描述与背景|背景设定|简介|角色背景)\s*\n)([\s\S]*?)(?=\n#{1,6}\s|\n<[^>]+>|$)/i;
  const headingMatch = normalized.match(headingPattern);
  const inlineHeadingMatch =
    headingMatch?.[1]
      ? null
      : normalized.match(/(?:Description and Background|Background|描述与背景|背景设定|简介|角色背景)\s*[:：]?\s*([\s\S]*)$/i);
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

const normalizeExploreMarkdown = (value = "") =>
  String(value ?? "")
    .replace(/\r/g, "")
    .replace(/[＃]+/g, "#")
    .trim();

const extractMarkdownSection = (value = "", headings = []) => {
  const normalized = normalizeExploreMarkdown(value);
  for (const heading of headings) {
    const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(
      `(?:^|\\n)(?:#{1,6}\\s*${escaped}\\s*\\n)([\\s\\S]*?)(?=\\n#{1,6}\\s|\\n<[^>]+>|$)`,
      "i"
    );
    const match = normalized.match(pattern);
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }
  return "";
};

const toPlainLabelLine = (value = "") =>
  String(value ?? "")
    .replace(/[*_`>#]/g, "")
    .replace(/^[\-\s]+/, "")
    .trim();

const extractLabeledValue = (value = "", labels = []) => {
  const lines = normalizeExploreMarkdown(value).split("\n");
  for (const line of lines) {
    const plain = toPlainLabelLine(line);
    if (!plain) continue;
    for (const label of labels) {
      const lower = plain.toLowerCase();
      const needle = String(label).toLowerCase();
      if (lower.startsWith(`${needle}:`) || lower.startsWith(`${needle}：`)) {
        return plain.slice(label.length + 1).trim();
      }
    }
  }
  return "";
};

const isNarrativeParagraph = (value = "") => {
  const normalized = String(value ?? "").trim();
  if (!normalized || normalized.length < 32) return false;
  if (/^(?:[-*]|\d+\.)\s/.test(normalized)) return false;
  if (/^(?:#{1,6}\s)/.test(normalized)) return false;
  if (/(?:Psychosexual|性心理|Sexual Archetype|Sexual Position|心理性欲|快感|Foreplay|kink)/i.test(normalized)) return false;
  if (/(?:Vitals?\s*&\s*Measurements|Body measurements|身体尺寸|生命体征和测量|胸围|腰围|臀围|罩杯|下胸围|脚尺码|鞋\/脚|身高)/i.test(normalized)) return false;
  if (/(?:Outfit|Wardrobe|服装|穿搭|外观细节|Accessories|配饰|武器：|武器:)/i.test(normalized) && normalized.length < 220) return false;

  const labelLikeCount = (normalized.match(/(?:^|\s)[A-Za-z\u4e00-\u9fff][A-Za-z\u4e00-\u9fff\s/]{0,18}[:：]/g) ?? []).length;
  if (labelLikeCount >= 3) return false;

  const digitCount = (normalized.match(/\d/g) ?? []).length;
  if (digitCount >= Math.max(8, Math.floor(normalized.length / 12))) return false;

  return true;
};

const normalizeNarrativeBlock = (value = "", limit = 900) => {
  const normalized = normalizeExploreMarkdown(value)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<\/?[^>]+>/g, " ");

  const paragraphs = normalized
    .split(/\n\s*\n/g)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join(" ")
        .trim()
    )
    .filter(isNarrativeParagraph);

  if (paragraphs.length === 0) {
    return condenseRenderableDescription(normalized, limit);
  }

  const kept = [];
  let totalLength = 0;
  for (const paragraph of paragraphs) {
    const cleaned = paragraph.replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    const nextLength = totalLength + cleaned.length;
    if (kept.length >= 2 && nextLength > limit) break;
    kept.push(cleaned);
    totalLength = nextLength;
    if (kept.length >= 3 || totalLength >= Math.floor(limit * 0.85)) break;
  }

  const rendered = kept.join("\n\n").trim();
  return rendered || condenseRenderableDescription(normalized, limit);
};

const looksLikeLegacyExploreDescription = (value = "") =>
  /###\s*(?:描述与背景|世界观设定|使用感受|性格特征)(?:\s|$)/.test(normalizeExploreMarkdown(value));

export const normalizeExploreDetailDescription = ({
  name = "",
  description = "",
  originalDescription = "",
  personality = "",
  scenario = "",
  tags = []
} = {}) => {
  const rawDescription = normalizeExploreMarkdown(originalDescription || description);
  if (!rawDescription) return "";
  if (looksLikeLegacyExploreDescription(rawDescription)) {
    return rawDescription;
  }

  const title = buildExploreCardName(name);
  const species = extractLabeledValue(rawDescription, ["种类", "物种", "Species", "Race", "Type"]);
  const role = extractLabeledValue(rawDescription, ["定位", "身份", "职业", "Occupation", "Role"]);
  const backgroundSection =
    extractMarkdownSection(rawDescription, [
      "Description and Background",
      "Background",
      "描述与背景",
      "描述和背景",
      "背景设定",
      "简介",
      "角色背景"
    ]) || rawDescription;
  const background = normalizeNarrativeBlock(backgroundSection, 980);
  const personalityBlock = normalizeNarrativeBlock(personality, 420);
  const scenarioBlock = normalizeNarrativeBlock(scenario, 420);
  const cleanedTags = normalizeTags(tags).slice(0, 8);

  const parts = [];
  if (title) {
    parts.push(`## ${title}`);
  }
  if (species) {
    parts.push(`**种类：** ${species}`);
  }
  if (role) {
    parts.push(`**定位：** ${role}`);
  }
  if (cleanedTags.length > 0) {
    parts.push(`**风格标签：** ${cleanedTags.join("、")}`);
  }
  if (background) {
    parts.push("### 描述与背景", background);
  }
  if (personalityBlock && !background.includes(personalityBlock)) {
    parts.push("### 性格特征", personalityBlock);
  }
  if (scenarioBlock && !background.includes(scenarioBlock)) {
    parts.push("### 世界观设定", scenarioBlock);
  }

  return parts.join("\n\n").trim() || rawDescription;
};

const buildLocalizedSummary = ({ type, sourceLabel, author = "", tags = [] }) => {
  const category = localizeTags(tags).join(" / ");
  const localizedAuthor = localizeLabel(author);
  if (type === "worldbook") {
    return category ? `世界书分类：${category}` : `来自 ${sourceLabel} 的世界书资源`;
  }
  if (localizedAuthor && category && (localizeTags(tags).length !== 1 || localizeTags(tags)[0] !== localizedAuthor)) {
    return `来自 ${category} 的角色卡，由 ${localizedAuthor} 整理`;
  }
  if (category) return `来自 ${category} 的角色卡资源`;
  if (localizedAuthor) return `由 ${localizedAuthor} 整理的角色卡`;
  return `来自 ${sourceLabel} 的角色卡资源`;
};

const buildExploreTags = (payload = {}, fallbackTags = []) => {
  const inferred = inferDescriptiveTags(payload).filter((tag) => tag !== "18+");
  if (inferred.length > 0) {
    return inferred;
  }
  return localizeTags(fallbackTags)
    .filter((tag) => !/^(character cards|world books)$/i.test(tag))
    .slice(0, 4);
};

const buildCharacterExploreTags = (payload = {}, fallbackTags = []) => {
  const normalized = suggestCharacterTags({
    ...payload,
    tags: compactStrings(payload.tags, fallbackTags)
  }).filter((tag) => tag !== "18+");

  if (normalized.length > 0) {
    return normalized;
  }

  return buildExploreTags(payload, fallbackTags);
};

const filterExploreItemsByTags = (items = [], tags = []) => {
  const required = normalizeTags(tags).map((tag) => tag.toLowerCase());
  if (required.length === 0) return items;
  return items.filter((item) => {
    const haystack = normalizeTags(item.tags).map((tag) => tag.toLowerCase());
    return required.every((tag) => haystack.includes(tag));
  });
};

const excludeExploreItemsByTags = (items = [], tags = []) => {
  const blocked = normalizeTags(tags).map((tag) => tag.toLowerCase());
  if (blocked.length === 0) return items;
  return items.filter((item) => {
    const haystack = normalizeTags(item.tags).map((tag) => tag.toLowerCase());
    return !blocked.some((tag) => haystack.includes(tag));
  });
};

const normalizeBuiltInItem = ({ source, id, name, author = "", description = "", originalDescription = "", tags = [], thumbnailUrl = "", imageUrl = "", adult = false, warnings = [], sourceUrl = "", imported = false }) => ({
  id,
  source: source.id,
  sourceLabel: source.label,
  type: source.type,
  name,
  author,
  description,
  originalDescription,
  tags: localizeTags(tags),
  thumbnailUrl,
  imageUrl,
  adult,
  warnings,
  license: source.license ?? "",
  sourceUrl,
  imported
});

export const exploreWarnings = (item = {}) => {
  const metadata = item.metadata ?? item.definition?.metadata ?? item.data?.metadata ?? {};
  return compactStrings(
    item.warnings,
    item.warning,
    item.content_warnings,
    item.contentWarnings,
    item.safety,
    item.rating,
    metadata.warnings,
    metadata.warning,
    metadata.content_warnings,
    metadata.contentWarnings,
    metadata.rating,
    metadata.safety
  );
};

export const isAdultExploreItem = (item = {}) => {
  if (item.adult === true || item.nsfw === true || item.is_nsfw === true) return true;
  const tags = localizeTags(compactStrings(item.tags, item.definition?.tags, item.data?.tags));
  const warnings = exploreWarnings(item);
  return [...tags, ...warnings].some((value) => adultPatterns.some((pattern) => pattern.test(value)));
};

const exploreName = (item) =>
  cleanString(item.name) ||
  cleanString(item.definition?.name) ||
  cleanString(item.data?.name) ||
  cleanString(item.path) ||
  "未命名角色";

const exploreDescription = (item) =>
  cleanString(item.description) ||
  cleanString(item.definition?.description) ||
  cleanString(item.definition?.creator_notes) ||
  cleanString(item.data?.description) ||
  cleanString(item.first_mes) ||
  "";

export const normalizeExploreItem = ({ item, baseUrl, importedUrls = new Set() }) => {
  if (item?.sourceUrl && item?.thumbnailUrl !== undefined && item?.license !== undefined) {
    return {
      ...item,
      imported: item.imported || importedUrls.has(item.sourceUrl)
    };
  }

  const id = cleanString(item.id ?? item.character_id ?? item.path ?? item.slug);
  const source = cleanString(item.source ?? item.platform ?? "generic");
  const imageHash = cleanString(item.image_hash ?? item.imageHash ?? item.image);
  const sourceUrl = exploreSourceUrl(baseUrl, source, id);
  const rawTags = compactStrings(item.tags, item.definition?.tags, item.data?.tags);
  const warnings = exploreWarnings(item);
  const explicitType = cleanString(item.type ?? item.item_type ?? item.kind).toLowerCase();
  const type = explicitType === "worldbook" || explicitType === "lorebook" ? "worldbook" : "character";
  const author = cleanString(item.author ?? item.creator ?? item.created_by);
  const originalDescription = exploreDescription(item);
  const sourceLabel = localizeLabel(source);
  const tagPayload = {
    ...item,
    name: exploreName(item),
    description: originalDescription,
    author
  };
  const tags = type === "worldbook" ? buildExploreTags(tagPayload, rawTags) : buildCharacterExploreTags(tagPayload, rawTags);

  return {
    id,
    source,
    sourceLabel,
    type,
    name: exploreName(item),
    author,
    description: buildLocalizedSummary({ type, sourceLabel, author, tags }),
    originalDescription,
    tags,
    thumbnailUrl: imageHash ? buildRemoteImageUrl(imageHash, "thumb") : "",
    imageUrl: imageHash ? buildRemoteImageUrl(imageHash, "full") : "",
    adult: isAdultExploreItem({ ...item, tags, warnings }),
    warnings,
    license: cleanString(item.license ?? item.source?.license),
    sourceUrl,
    imported: importedUrls.has(sourceUrl)
  };
};

export const normalizeExploreSearchPayload = ({ payload, baseUrl, includeAdult = false, importedUrls = new Set() }) => {
  const rawResults = Array.isArray(payload?.results)
    ? payload.results
    : Array.isArray(payload?.items)
      ? payload.items
      : Array.isArray(payload)
        ? payload
        : [];
  const allItems = rawResults
    .map((item) => normalizeExploreItem({ item, baseUrl, importedUrls }))
    .filter((item) => item.id && item.source);
  const items = includeAdult ? allItems : allItems.filter((item) => !item.adult);

  return {
    configured: hasExploreSources(baseUrl),
    items,
    total: Number(payload?.total ?? items.length),
    page: Number(payload?.page ?? 1),
    perPage: Number(payload?.per_page ?? payload?.perPage ?? items.length),
    pages: Number(payload?.pages ?? 1)
  };
};

export const isExplicitWorldbookPayload = (payload = {}) => {
  const type = cleanString(payload.type ?? payload.item_type ?? payload.kind ?? payload.format).toLowerCase();
  return type === "worldbook" || type === "lorebook";
};

export const importedSourceUrls = (data) =>
  new Set([
    ...(data.characters ?? []).map((item) => item.source?.url).filter(Boolean),
    ...(data.worldbooks ?? []).map((item) => item.source?.url).filter(Boolean)
  ]);

const fetchJsonAbsolute = async (url, fetchImpl = fetch, headers = {}) => {
  const response = await fetchImpl(url, { headers });
  if (!response.ok) {
    throw new Error(`远程探索源返回 ${response.status}`);
  }
  return response.json();
};

const fetchBufferAbsolute = async (url, fetchImpl = fetch, headers = {}) => {
  const response = await fetchImpl(url, { headers });
  if (!response.ok) {
    throw new Error(`远程探索源返回 ${response.status}`);
  }
  return {
    buffer: Buffer.from(await response.arrayBuffer()),
    contentType: response.headers?.get?.("content-type") ?? ""
  };
};

export const fetchExploreJson = async ({ baseUrl, path, fetchImpl = fetch }) => {
  const response = await fetchImpl(exploreApiUrl(baseUrl, path));
  if (!response.ok) {
    throw new Error(`远程探索源返回 ${response.status}`);
  }
  return response.json();
};

export const fetchExploreBuffer = async ({ baseUrl, path, fetchImpl = fetch }) => {
  const response = await fetchImpl(exploreApiUrl(baseUrl, path));
  if (!response.ok) {
    throw new Error(`远程探索源返回 ${response.status}`);
  }
  const contentType = response.headers?.get?.("content-type") ?? "";
  const buffer = Buffer.from(await response.arrayBuffer());
  return { buffer, contentType };
};

const buildGithubIndex = (source, payload) => {
  const prefix = source.root ? `${source.root}/` : "";
  const tree = Array.isArray(payload?.tree) ? payload.tree : [];
  const nodes = new Map();

  for (const entry of tree) {
    if (entry?.type !== "blob" || typeof entry.path !== "string") continue;
    if (prefix && !entry.path.startsWith(prefix)) continue;
    if (!entry.path.toLowerCase().endsWith(".json") && !entry.path.toLowerCase().endsWith(".png")) continue;

    const relativePath = prefix ? entry.path.slice(prefix.length) : entry.path;
    if (!relativePath || relativePath.startsWith(".") || /(^|\/)README(\.|$)/i.test(relativePath)) continue;

    const extension = relativePath.toLowerCase().endsWith(".png") ? ".png" : ".json";
    const key = relativePath.slice(0, -extension.length);
    const node = nodes.get(key) ?? {
      key,
      id: encodeId(key),
      jsonPath: "",
      pngPath: "",
      segments: key.split("/").filter(Boolean)
    };
    if (extension === ".json") {
      node.jsonPath = entry.path;
    } else {
      node.pngPath = entry.path;
    }
    nodes.set(key, node);
  }

  return [...nodes.values()]
    .filter((node) => node.jsonPath || node.pngPath)
    .map((node) => {
      const name = githubDisplayName(node.segments.at(-1) ?? node.key);
      const tags = node.segments.slice(0, -1).map(githubDisplayName).filter(Boolean);
      return {
        ...node,
        name,
        author: source.id === "github-teknium" ? githubDisplayName(node.segments[0] ?? "") : "",
        description: tags.join(" / "),
        tags,
        thumbnailUrl: node.pngPath ? githubRawUrl(source, node.pngPath) : "",
        sourceUrl: githubBlobUrl(source, node.jsonPath || node.pngPath)
      };
    })
    .sort((left, right) => left.name.localeCompare(right.name, "zh-Hans-CN"));
};

const loadGithubSourceIndex = async (source, fetchImpl = fetch) => {
  const cached = githubIndexCache.get(source.id);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }

  const payload = await fetchJsonAbsolute(githubApiTreeUrl(source), fetchImpl, githubHeaders);
  const items = buildGithubIndex(source, payload);
  githubIndexCache.set(source.id, { expiresAt: Date.now() + githubIndexTtlMs, items });
  return items;
};

const getGithubSourceById = (sourceId) => builtinSourceMap.get(sourceId) ?? null;

const getGithubNodeById = async (sourceId, id, fetchImpl = fetch) => {
  const source = getGithubSourceById(sourceId);
  if (!source) return null;
  const pathKey = decodeId(id);
  const items = await loadGithubSourceIndex(source, fetchImpl);
  const item = items.find((entry) => entry.key === pathKey);
  if (!item) {
    throw new Error("未找到对应的 GitHub 探索条目。");
  }
  return { source, item };
};

const matchGithubQuery = (item, query) => {
  if (!query) return true;
  const haystack = [item.name, item.author, item.description, ...item.tags].join("\n").toLowerCase();
  return haystack.includes(query.toLowerCase());
};

const listGithubExploreItems = async ({ source, query = "", includeAdult = false, importedUrls = new Set(), fetchImpl = fetch }) => {
  const items = await loadGithubSourceIndex(source, fetchImpl);
  return items
    .filter((item) => matchGithubQuery(item, query))
    .map((item) =>
      normalizeBuiltInItem({
        source,
        id: item.id,
        name: item.name,
        author: localizeLabel(item.author),
        description: buildLocalizedSummary({
          type: source.type,
          sourceLabel: source.label,
          author: item.author,
          tags: item.tags
        }),
        originalDescription: item.description,
        tags: buildExploreTags(item, item.tags),
        thumbnailUrl: item.thumbnailUrl ? buildBuiltInImageUrl(source.id, item.id, "thumb") : "",
        imageUrl: item.thumbnailUrl ? buildBuiltInImageUrl(source.id, item.id, "full") : "",
        adult: false,
        warnings: [],
        sourceUrl: item.sourceUrl,
        imported: importedUrls.has(item.sourceUrl)
      })
    )
    .filter((item) => includeAdult || !item.adult);
};

const remoteSearchItems = async ({ baseUrl, query = "", source = "all", includeAdult = false, importedUrls = new Set(), fetchImpl = fetch }) => {
  if (!normalizeExploreBaseUrl(baseUrl)) {
    return [];
  }

  const params = new URLSearchParams({
    q: query,
    source,
    page: "1",
    per_page: "200"
  });
  const payload = await fetchExploreJson({ baseUrl, path: `/api/search?${params.toString()}`, fetchImpl });
  return normalizeExploreSearchPayload({ payload, baseUrl, includeAdult, importedUrls }).items;
};

export const searchExploreItems = async ({
  baseUrl,
  query = "",
  source = "all",
  page = 1,
  perPage = 24,
  selectedTags = [],
  excludedTags = [],
  includeAdult = false,
  importedUrls = new Set(),
  fetchImpl = fetch
}) => {
  const normalizedBaseUrl = normalizeExploreBaseUrl(baseUrl);
  let items = [];

  if (source === "all") {
    const [githubLists, remoteItems] = await Promise.all([
      Promise.all(
        builtinExploreSources.map((builtin) =>
          listGithubExploreItems({ source: builtin, query, includeAdult, importedUrls, fetchImpl })
        )
      ),
      remoteSearchItems({ baseUrl: normalizedBaseUrl, query, source: "all", includeAdult, importedUrls, fetchImpl })
    ]);
    items = [...githubLists.flat(), ...remoteItems];
  } else if (builtinSourceMap.has(source)) {
    items = await listGithubExploreItems({
      source: builtinSourceMap.get(source),
      query,
      includeAdult,
      importedUrls,
      fetchImpl
    });
  } else {
    items = await remoteSearchItems({
      baseUrl: normalizedBaseUrl,
      query,
      source,
      includeAdult,
      importedUrls,
      fetchImpl
    });
  }

  const filtered = excludeExploreItemsByTags(filterExploreItemsByTags(items, selectedTags), excludedTags);
  const availableTags = [...new Set(filtered.flatMap((item) => normalizeTags(item.tags)))].sort((a, b) =>
    a.localeCompare(b, "zh-Hans-CN")
  );
  const ordered = filtered.sort((left, right) => {
    const imageDelta = Number(Boolean(right.thumbnailUrl)) - Number(Boolean(left.thumbnailUrl));
    if (imageDelta !== 0) return imageDelta;
    return left.name.localeCompare(right.name, "zh-Hans-CN");
  });
  const total = ordered.length;
  const safePage = Math.max(1, page);
  const safePerPage = Math.max(1, perPage);
  const pages = Math.max(1, Math.ceil(total / safePerPage));
  const currentPage = Math.min(safePage, pages);
  const start = (currentPage - 1) * safePerPage;
  const pagedItems = ordered.slice(start, start + safePerPage);
  const hydratedItems = await Promise.all(
    pagedItems.map(async (item) => {
      if (!builtinSourceMap.has(item.source)) {
        return item;
      }

      try {
        const detail = await fetchExploreItemDetail({
          baseUrl: normalizedBaseUrl,
          source: item.source,
          id: item.id,
          importedUrls,
          fetchImpl
        });

        return {
          ...item,
          description: detail.detail.description || item.description,
          originalDescription: detail.detail.originalDescription || item.originalDescription,
          tags: detail.item.tags,
          adult: detail.item.adult
        };
      } catch {
        return item;
      }
    })
  );

  return {
    configured: hasExploreSources(normalizedBaseUrl),
    items: hydratedItems,
    availableTags,
    total,
    page: currentPage,
    perPage: safePerPage,
    pages
  };
};

const deriveGithubDetail = ({ source, item, payload, importedUrls = new Set() }) => {
  const data = payload?.data ?? payload ?? {};
  const rawTags = compactStrings(data.tags, payload?.tags, item.tags);
  const warnings = exploreWarnings(payload);
  const descriptionText =
    cleanString(data.description) ||
    cleanString(data.creator_notes) ||
    cleanString(payload?.description) ||
    item.originalDescription ||
    "";
  const author = cleanString(data.creator ?? payload?.creator ?? item.author);
  const listSummary = buildLocalizedSummary({
    type: source.type,
    sourceLabel: source.label,
    author,
    tags: rawTags
  });
  const tags = buildExploreTags(
    {
      ...data,
      name: cleanString(data.name) || item.name,
      description: descriptionText,
      author,
      first_mes: cleanString(data.first_mes ?? data.firstMessage ?? data.greeting),
      personality: cleanString(data.personality),
      scenario: cleanString(data.scenario ?? data.world_scenario)
    },
    rawTags
  );
  const normalizedCharacterTags = source.type === "worldbook"
    ? tags
    : buildCharacterExploreTags(
        {
          ...data,
          name: cleanString(data.name) || item.name,
          description: descriptionText,
          author,
          first_mes: cleanString(data.first_mes ?? data.firstMessage ?? data.greeting),
          personality: cleanString(data.personality),
          scenario: cleanString(data.scenario ?? data.world_scenario)
        },
        rawTags
      );

  return {
    item: normalizeBuiltInItem({
      source,
      id: item.id,
      name: cleanString(data.name) || item.name,
      author: localizeLabel(author),
      description: listSummary,
      originalDescription: descriptionText,
      tags: normalizedCharacterTags,
      thumbnailUrl: item.thumbnailUrl ? buildBuiltInImageUrl(source.id, item.id, "thumb") : "",
      imageUrl: item.thumbnailUrl ? buildBuiltInImageUrl(source.id, item.id, "full") : "",
      adult: isAdultExploreItem({ ...payload, tags: normalizedCharacterTags, warnings }),
      warnings,
      sourceUrl: item.sourceUrl,
      imported: importedUrls.has(item.sourceUrl)
    }),
    detail: {
      description: descriptionText || listSummary,
      originalDescription: descriptionText,
      firstMessage: cleanString(data.first_mes ?? data.firstMessage ?? data.greeting),
      personality: cleanString(data.personality),
      scenario: cleanString(data.scenario ?? data.world_scenario)
    }
  };
};

export const fetchExploreItemDetail = async ({ baseUrl, source, id, importedUrls = new Set(), fetchImpl = fetch }) => {
  if (builtinSourceMap.has(source)) {
    const node = await getGithubNodeById(source, id, fetchImpl);
    const payload = node.item.jsonPath
      ? await fetchJsonAbsolute(githubRawUrl(node.source, node.item.jsonPath), fetchImpl)
      : {};

    if (node.source.type === "worldbook") {
      const entryCount = Object.keys(payload?.entries ?? {}).length || (Array.isArray(payload?.entries) ? payload.entries.length : 0);
      const description = cleanString(payload?.description) || `${entryCount} 条世界书条目`;
      return {
        item: normalizeBuiltInItem({
          source: node.source,
          id: node.item.id,
          name: cleanString(payload?.name) || node.item.name,
          author: "",
          description,
          originalDescription: "",
          tags: node.item.tags,
          thumbnailUrl: "",
          imageUrl: "",
          adult: false,
          warnings: [],
          sourceUrl: node.item.sourceUrl,
          imported: importedUrls.has(node.item.sourceUrl)
        }),
        detail: {
          description,
          originalDescription: "",
          firstMessage: "",
          personality: "",
          scenario: ""
        }
      };
    }

    return deriveGithubDetail({ source: node.source, item: node.item, payload, importedUrls });
  }

  if (!normalizeExploreBaseUrl(baseUrl)) {
    throw new Error("还没有配置探索来源。请设置 LUMENTALE_EXPLORE_BASE_URL。");
  }

  const detail = await fetchExploreJson({
    baseUrl,
    path: `/api/character/${encodeURIComponent(source)}/${encodeURIComponent(id)}`,
    fetchImpl
  });
  const item = normalizeExploreItem({
    item: detail,
    baseUrl,
    importedUrls
  });
  const originalDescription = exploreDescription(detail);
  return {
    item,
    detail: {
      description: originalDescription || item.description,
      originalDescription,
      firstMessage: detail.first_mes ?? detail.firstMessage ?? detail.definition?.first_mes ?? detail.data?.first_mes ?? "",
      personality: detail.personality ?? detail.definition?.personality ?? detail.data?.personality ?? "",
      scenario: detail.scenario ?? detail.definition?.scenario ?? detail.data?.scenario ?? ""
    }
  };
};

export const fetchExploreImportPayload = async ({ baseUrl, source, id, fetchImpl = fetch }) => {
  if (builtinSourceMap.has(source)) {
    const node = await getGithubNodeById(source, id, fetchImpl);
    const payload = node.item.jsonPath
      ? await fetchJsonAbsolute(githubRawUrl(node.source, node.item.jsonPath), fetchImpl)
      : null;
    const card =
      node.source.type === "character" && node.item.pngPath
        ? await fetchBufferAbsolute(githubRawUrl(node.source, node.item.pngPath), fetchImpl)
        : null;

    return {
      item: payload ? deriveGithubDetail({ source: node.source, item: node.item, payload }).item : normalizeBuiltInItem({
        source: node.source,
        id: node.item.id,
        name: node.item.name,
        author: localizeLabel(node.item.author),
        description: buildLocalizedSummary({
          type: node.source.type,
          sourceLabel: node.source.label,
          author: node.item.author,
          tags: node.item.tags
        }),
        originalDescription: node.item.description,
        tags: node.item.tags,
        thumbnailUrl: node.item.thumbnailUrl ? buildBuiltInImageUrl(node.source.id, node.item.id, "thumb") : "",
        imageUrl: node.item.thumbnailUrl ? buildBuiltInImageUrl(node.source.id, node.item.id, "full") : "",
        adult: false,
        warnings: [],
        sourceUrl: node.item.sourceUrl
      }),
      detail: payload,
      cardBuffer: card?.buffer ?? null,
      cardContentType: card?.contentType ?? "",
      downloadUrl: node.item.pngPath ? githubRawUrl(node.source, node.item.pngPath) : "",
      sourceInfo: {
        name: node.source.label,
        url: node.item.sourceUrl,
        license: node.source.license
      }
    };
  }

  if (!normalizeExploreBaseUrl(baseUrl)) {
    throw new Error("还没有配置探索来源。请设置 LUMENTALE_EXPLORE_BASE_URL。");
  }

  const detail = await fetchExploreJson({
    baseUrl,
    path: `/api/character/${encodeURIComponent(source)}/${encodeURIComponent(id)}`,
    fetchImpl
  });
  const item = normalizeExploreItem({ item: detail, baseUrl });

  let cardBuffer = null;
  let cardContentType = "";
  let downloadUrl = "";
  try {
    const card = await fetchExploreBuffer({
      baseUrl,
      path: `/api/card/${encodeURIComponent(source)}/${encodeURIComponent(id)}`,
      fetchImpl
    });
    cardBuffer = card.buffer;
    cardContentType = card.contentType;
    downloadUrl = exploreCardUrl(baseUrl, source, id);
  } catch {
    cardBuffer = null;
  }

  return {
    item,
    detail,
    cardBuffer,
    cardContentType,
    downloadUrl,
    sourceInfo: {
      name: `Char Archive / ${source}`,
      url: exploreSourceUrl(baseUrl, source, id),
      license: item.license || undefined
    }
  };
};

export const fetchExploreImageAsset = async ({ baseUrl, source, id, hash, fetchImpl = fetch }) => {
  if (source && builtinSourceMap.has(source)) {
    const node = await getGithubNodeById(source, id, fetchImpl);
    if (!node.item.pngPath) {
      throw new Error("这个探索条目没有预览图。");
    }
    return fetchBufferAbsolute(githubRawUrl(node.source, node.item.pngPath), fetchImpl);
  }

  if (!hash) {
    throw new Error("缺少图像标识。");
  }

  return fetchExploreBuffer({
    baseUrl,
    path: `/image/${encodeURIComponent(hash)}`,
    fetchImpl
  });
};
