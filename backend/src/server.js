import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import cors from "cors";
import express from "express";
import multer from "multer";
import { JsonStore, now, resolveDefaultUserDataDir } from "./store.js";
import {
  normalizeCharacter,
  normalizeConversationConfigTemplate,
  normalizeConversationContextSettings,
  normalizeRuntimePresentationConfig,
  normalizeWorldbook,
  normalizeTags,
  parsePngCharacterCard,
  suggestCharacterTags
} from "./importers.js";
import {
  buildExploreCardName,
  condenseRenderableDescription,
  extractBackgroundSummary,
  fetchExploreImportPayload,
  hasCjkText,
  isExplicitWorldbookPayload,
  normalizeExploreBaseUrl
} from "./explore.js";
import {
  exploreLibraryImagesPath,
  exploreLibraryIndexPath,
  exploreLibraryCardsPath,
  getExploreCardDiskPath,
  getExploreImageDiskPath,
  readAllExploreCards,
  readExploreCardRecord,
  readExploreLibraryIndex,
  rebuildExploreLibraryIndex
} from "./explore-library.js";
import { normalizeImportedCharacterSource } from "./charavault-test-utils.js";
import { buildWorldPackExportArchive, normalizeImportedWorldPackPayload, parseWorldPackArchive } from "./worldpack-package.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const configuredDataDir = String(process.env.LUMENTALE_DATA_DIR ?? "").trim();
const dataDir = configuredDataDir ? path.resolve(rootDir, configuredDataDir) : resolveDefaultUserDataDir("LumenTale");
const legacyDataDir = path.resolve(rootDir, "data");
const exploreBaseUrl = normalizeExploreBaseUrl(process.env.LUMENTALE_EXPLORE_BASE_URL ?? "");
const port = Number(process.env.PORT ?? 8787);

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
const store = new JsonStore(dataDir, { legacyDataDir: configuredDataDir ? null : legacyDataDir });

app.use(cors({ origin: true }));
app.use(express.json({ limit: "4mb" }));
app.use("/uploads", express.static(path.join(dataDir, "uploads")));
app.use("/runtime-frontends", express.static(path.join(dataDir, "runtime-frontends")));
app.use("/fixtures", express.static(path.join(rootDir, "fixtures")));

const publicProvider = (provider) => ({
  ...normalizeProvider(provider),
  apiKey: provider.apiKey ? "••••••••••••••••" : ""
});

const uploadDir = path.join(dataDir, "uploads");
const runtimeFrontendDir = path.join(dataDir, "runtime-frontends");
const exploreCacheDir = path.join(rootDir, "fixtures", "explore-cache");
const exploreFullDir = exploreLibraryImagesPath;
const exploreManifestPath = exploreLibraryIndexPath;

const getActivePreset = (data) => data.presets.find((preset) => preset.active) ?? data.presets[0];
const exploreImageCache = new Map();
let exploreLocalIndex = { version: 2, cards: [] };
let exploreIndexMtimeMs = 0;
const localExploreSourceLabels = {
  "github-st-presets": "ST Presets 角色卡",
  "github-st-worldbooks": "ST Presets 世界书",
  "github-teknium": "Teknium 角色卡"
};
const localExploreSourceTypes = {
  "github-st-presets": "character",
  "github-st-worldbooks": "worldbook",
  "github-teknium": "character"
};
const collectImportedSourceUrls = (snapshot) => {
  const urls = new Set();
  for (const character of snapshot.characters ?? []) {
    const sourceUrl = String(character?.source?.url ?? "").trim();
    if (sourceUrl) urls.add(sourceUrl);
  }
  for (const worldbook of snapshot.worldbooks ?? []) {
    const sourceUrl = String(worldbook?.source?.url ?? "").trim();
    if (sourceUrl) urls.add(sourceUrl);
  }
  return urls;
};
const sanitizeCharacterTags = (tags = []) => normalizeTags(tags);
const mergeTagLibrary = (data, tags = []) => {
  const merged = [...new Set([...(Array.isArray(data.tagLibrary) ? data.tagLibrary : []), ...normalizeTags(tags)])]
    .sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
  const previous = Array.isArray(data.tagLibrary) ? data.tagLibrary : [];
  const changed =
    merged.length !== previous.length ||
    merged.some((tag, index) => tag !== previous[index]);
  if (changed) {
    data.tagLibrary = merged;
  }
  return changed;
};
const clamp = (value, min, max, fallback) => {
  const numeric = Number(value);
  if (Number.isNaN(numeric)) return fallback;
  return Math.min(max, Math.max(min, numeric));
};
const normalizeExploreImageVariant = (value) => (value === "full" ? "full" : "thumb");
const renderExploreImage = async (buffer, variant) => {
  const pipeline = sharp(buffer, { animated: false }).rotate();
  return pipeline.resize({ width: 960, height: 1280, fit: "inside", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
};
const sendExploreImage = async ({ response, cacheKey, buffer, variant }) => {
  const cached = exploreImageCache.get(cacheKey);
  if (cached) {
    response.setHeader("cache-control", "public, max-age=1800");
    response.setHeader("content-type", "image/webp");
    response.send(cached);
    return;
  }

  const [source = "", id = ""] = String(cacheKey ?? "").split(":");
  const diskPath = getExploreImageDiskPath(source, id);
  try {
    const diskBuffer = await fs.readFile(diskPath);
    exploreImageCache.set(cacheKey, diskBuffer);
    response.setHeader("cache-control", "public, max-age=1800");
    response.setHeader("content-type", "image/webp");
    response.send(diskBuffer);
    return;
  } catch {}

  const rendered = await renderExploreImage(buffer, variant);
  exploreImageCache.set(cacheKey, rendered);
  await fs.mkdir(path.dirname(diskPath), { recursive: true });
  await fs.writeFile(diskPath, rendered);
  response.setHeader("cache-control", "public, max-age=1800");
  response.setHeader("content-type", "image/webp");
  response.send(rendered);
};
const resolvePresetProvider = (data, preset) =>
  data.providers.find((provider) => provider.id === preset?.providerId) ??
  data.providers.find((provider) => provider.name === preset?.providerName);

const normalizePresetLinks = (data, presets = data.presets) =>
  presets.map((preset) => {
    const provider =
      data.providers.find((item) => item.id === preset.providerId) ??
      data.providers.find((item) => item.name === preset.providerName) ??
      data.providers[0];
    return {
      ...preset,
      providerId: provider?.id ?? preset.providerId ?? "",
      providerName: provider?.name ?? preset.providerName ?? ""
    };
  });

const normalizePresetResponse = (data, presets = data.presets) => normalizePresetSet(data, presets);

const normalizePresetSet = (data, incomingPresets = data.presets) => {
  const linked = normalizePresetLinks(data, incomingPresets)
    .filter((preset) =>
      preset.name &&
      data.providers.some((provider) => provider.id === preset.providerId || provider.name === preset.providerName)
    );
  if (linked.length === 0) {
    throw new Error("至少需要保留一个模型预设。");
  }
  if (!linked.some((preset) => preset.active)) {
    linked[0].active = true;
  }
  return linked.map((preset, index) => ({
    ...preset,
    temperature: clamp(preset.temperature, 0, 1, 0.7),
    topP: clamp(preset.topP, 0, 1, 0.9),
    maxTokens: clamp(preset.maxTokens, 64, 8192, 1024),
    frequencyPenalty: clamp(preset.frequencyPenalty, -2, 2, 0),
    presencePenalty: clamp(preset.presencePenalty, -2, 2, 0),
    active: index === linked.findIndex((item) => item.active)
  }));
};

const resolveConversationPreset = (data, conversation) => {
  const basePreset =
    data.presets.find((preset) => preset.id === conversation?.presetId) ??
    getActivePreset(data);

  if (!basePreset) return null;

  return {
    ...basePreset,
    providerId: String(conversation?.providerId ?? basePreset.providerId ?? ""),
    temperature: clamp(conversation?.temperature, 0, 1, basePreset.temperature),
    topP: clamp(conversation?.topP, 0, 1, basePreset.topP),
    maxTokens: clamp(conversation?.maxTokens, 64, 8192, basePreset.maxTokens ?? 1024),
    frequencyPenalty: clamp(conversation?.frequencyPenalty, -2, 2, basePreset.frequencyPenalty ?? 0),
    presencePenalty: clamp(conversation?.presencePenalty, -2, 2, basePreset.presencePenalty ?? 0),
    model: String(conversation?.model ?? basePreset.model ?? "").trim()
  };
};

const estimateTokens = (text) => Math.ceil(text.length / 4);
const memoryTypeOptions = new Set([
  "user_profile",
  "relationship",
  "goal",
  "world_state",
  "preference",
  "constraint"
]);
const summaryStyleOptions = new Set(["balanced"]);
const memoryModeOptions = new Set(["auto"]);
const defaultContextSettings = {
  enableSummary: true,
  enableMemory: true,
  summaryStyle: "balanced",
  memoryMode: "auto",
  maxMemoryItems: 6
};
const buildDefaultSummary = () => ({
  short: "",
  long: "",
  updatedAt: "",
  sourceUpToMessageId: ""
});
const assetMessagePattern = /!\[asset:(.*?)\]\((.*?)\)/g;
const cjkPattern = /[\u3400-\u9fff]/;
const sanitizeMessageForPrompt = (content) =>
  String(content ?? "").replace(assetMessagePattern, (_match, name) => `[图片：${String(name || "用户上传图片").trim()}]`);
const extractMessageAssetUrls = (content) => {
  const urls = [];
  if (!content) return urls;
  for (const match of String(content).matchAll(assetMessagePattern)) {
    if (match[2]) urls.push(match[2]);
  }
  return urls;
};
const collectReferencedAssetUrls = (data) => {
  const urls = new Set();

  for (const character of data.characters ?? []) {
    if (character.avatarUrl?.startsWith("/uploads/")) {
      urls.add(character.avatarUrl);
    }
  }

  for (const worldPack of data.worldPacks ?? []) {
    if (worldPack.coverUrl?.startsWith("/uploads/")) {
      urls.add(worldPack.coverUrl);
    }
    for (const runtimeUrl of Object.values(worldPack.runtime?.runtimeAssets ?? {})) {
      if (String(runtimeUrl || "").startsWith("/uploads/")) {
        urls.add(runtimeUrl);
      }
    }
    if (worldPack.runtime?.runtimeIntro?.entryHtml?.startsWith("/runtime-frontends/")) {
      urls.add(worldPack.runtime.runtimeIntro.entryHtml);
    }
    if (worldPack.runtime?.runtimeChatRender?.shellEntryHtml?.startsWith("/runtime-frontends/")) {
      urls.add(worldPack.runtime.runtimeChatRender.shellEntryHtml);
    }
  }

  for (const character of data.characters ?? []) {
    for (const runtimeUrl of Object.values(character.runtime?.runtimeAssets ?? {})) {
      if (String(runtimeUrl || "").startsWith("/uploads/")) {
        urls.add(runtimeUrl);
      }
    }
    if (character.runtime?.runtimeIntro?.entryHtml?.startsWith("/runtime-frontends/")) {
      urls.add(character.runtime.runtimeIntro.entryHtml);
    }
    if (character.runtime?.runtimeChatRender?.shellEntryHtml?.startsWith("/runtime-frontends/")) {
      urls.add(character.runtime.runtimeChatRender.shellEntryHtml);
    }
  }

  for (const conversation of data.conversations ?? []) {
    if (conversation.customAvatarUrl?.startsWith("/uploads/")) {
      urls.add(conversation.customAvatarUrl);
    }
    if (conversation.userAvatarUrl?.startsWith("/uploads/")) {
      urls.add(conversation.userAvatarUrl);
    }
    if (conversation.backgroundUrl?.startsWith("/uploads/")) {
      urls.add(conversation.backgroundUrl);
    }
    for (const message of conversation.messages ?? []) {
      for (const url of extractMessageAssetUrls(message.content)) {
        if (url.startsWith("/uploads/")) {
          urls.add(url);
        }
      }
    }
  }

  return urls;
};
const removeUploadFile = async (assetUrl) => {
  if (!assetUrl?.startsWith("/uploads/")) return;
  const filePath = path.join(uploadDir, path.basename(assetUrl));
  try {
    await fs.unlink(filePath);
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
  }
};

const createAssetRecord = ({ originalName, mimeType, size, url, kind }) => ({
  id: randomUUID(),
  name: originalName,
  displayName: displayNameForUpload(originalName),
  kind: kind ?? "runtime-asset",
  mimeType,
  size,
  url,
  createdAt: now()
});

const writeImportedAsset = async ({ buffer, originalName, mimeType, kind }) => {
  const ext = extensionByMime[mimeType] ?? (path.extname(originalName).toLowerCase() || "");
  const fileName = `${randomUUID()}${ext || ""}`;
  await fs.mkdir(uploadDir, { recursive: true });
  await fs.writeFile(path.join(uploadDir, fileName), buffer);
  const url = `/uploads/${fileName}`;
  return {
    url,
    asset: createAssetRecord({
      originalName,
      mimeType,
      size: buffer.byteLength,
      url,
      kind
    })
  };
};

const writeImportedFrontendFile = async ({ buffer, originalPath }) => {
  const ext = path.extname(String(originalPath ?? "index.html")).toLowerCase() || ".html";
  const fileName = `${randomUUID()}${ext}`;
  await fs.mkdir(runtimeFrontendDir, { recursive: true });
  await fs.writeFile(path.join(runtimeFrontendDir, fileName), buffer);
  return `/runtime-frontends/${fileName}`;
};

const parseJsonObject = (value) => {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    const fenced = String(value).match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
    if (fenced) {
      try {
        return JSON.parse(fenced);
      } catch {
        return null;
      }
    }
    const objectMatch = String(value).match(/\{[\s\S]*\}/);
    if (objectMatch) {
      try {
        return JSON.parse(objectMatch[0]);
      } catch {}
    }
    return null;
  }
};

const clampProbability = (value, fallback = 0.5) => clamp(value, 0, 1, fallback);

const normalizeContextSettings = (value = {}) => ({
  ...normalizeConversationContextSettings(value),
  summaryStyle: summaryStyleOptions.has(String(value?.summaryStyle ?? "").trim()) ? String(value.summaryStyle).trim() : "balanced",
  memoryMode: memoryModeOptions.has(String(value?.memoryMode ?? "").trim()) ? String(value.memoryMode).trim() : "auto",
  maxMemoryItems: clamp(value?.maxMemoryItems, 1, 12, defaultContextSettings.maxMemoryItems),
  targetInputBudget: value?.targetInputBudget === undefined
    ? undefined
    : clamp(value.targetInputBudget, 512, 12000, undefined)
});

const normalizeConversationSummary = (value = {}) => {
  const short = String(value?.short ?? "").trim();
  const long = String(value?.long ?? "").trim();
  const updatedAt = String(value?.updatedAt ?? "").trim();
  const sourceUpToMessageId = String(value?.sourceUpToMessageId ?? "").trim();
  if (!short && !long && !updatedAt && !sourceUpToMessageId) {
    return undefined;
  }
  return {
    short,
    long,
    updatedAt: updatedAt || now(),
    sourceUpToMessageId
  };
};

const normalizeConversationMemoryItem = (value = {}) => {
  const type = memoryTypeOptions.has(String(value?.type ?? "").trim()) ? String(value.type).trim() : "preference";
  const scope = String(value?.scope ?? "").trim() === "global" ? "global" : "conversation";
  const content = String(value?.content ?? "").trim();
  if (!content) return null;
  return {
    id: String(value?.id ?? randomUUID()),
    scope,
    type,
    content,
    confidence: clampProbability(value?.confidence, 0.72),
    sourceMessageIds: Array.isArray(value?.sourceMessageIds)
      ? value.sourceMessageIds.map((item) => String(item ?? "").trim()).filter(Boolean).slice(0, 10)
      : [],
    updatedAt: String(value?.updatedAt ?? now()),
    lastUsedAt: String(value?.lastUsedAt ?? ""),
    pinned: value?.pinned === true,
    disabled: value?.disabled === true
  };
};

const normalizeConversationRuntimeState = (value = {}) => ({
  phase: String(value?.phase ?? "").trim() === "chat" ? "chat" : "intro",
  introResultText: String(value?.introResultText ?? "").trim(),
  enteredChatAt: String(value?.enteredChatAt ?? "").trim()
});

const normalizeConversationState = (conversation = {}) => ({
  ...conversation,
  promptPrefix: String(conversation.promptPrefix ?? "").trim(),
  promptNotes: String(conversation.promptNotes ?? "").trim(),
  promptSuffix: String(conversation.promptSuffix ?? "").trim(),
  summary: normalizeConversationSummary(conversation.summary),
  memoryItems: Array.isArray(conversation.memoryItems)
    ? conversation.memoryItems.map(normalizeConversationMemoryItem).filter(Boolean)
    : [],
  contextSettings: normalizeContextSettings(conversation.contextSettings),
  runtimeState: normalizeConversationRuntimeState(conversation.runtimeState)
});

const buildSystemDefaultConversationConfig = (data) => {
  const preset = getActivePreset(data);
  return {
    customAvatarUrl: "",
    userAvatarUrl: "",
    showUserAvatar: false,
    backgroundUrl: "",
    presetId: preset?.id ?? "",
    providerId: preset?.providerId ?? "",
    model: preset?.model ?? "",
    temperature: preset?.temperature ?? 0.7,
    topP: preset?.topP ?? 0.9,
    maxTokens: preset?.maxTokens ?? 1024,
    frequencyPenalty: preset?.frequencyPenalty ?? 0,
    presencePenalty: preset?.presencePenalty ?? 0,
    promptPrefix: "",
    promptNotes: "",
    promptSuffix: "",
    contextSettings: normalizeContextSettings()
  };
};

const resolveConversationConfigTemplate = ({ data, requestBody, character, worldPack, selectedPreset }) => {
  const systemDefaults = buildSystemDefaultConversationConfig(data);
  const cardDefaults = normalizeConversationConfigTemplate(
    worldPack?.defaultConversationConfig ?? character?.defaultConversationConfig
  );
  const requestDefaults = normalizeConversationConfigTemplate(requestBody);

  return {
    ...systemDefaults,
    ...(cardDefaults ?? {}),
    ...(selectedPreset
      ? {
          presetId: selectedPreset.id ?? "",
          providerId: selectedPreset.providerId ?? "",
          model: selectedPreset.model ?? "",
          temperature: selectedPreset.temperature ?? systemDefaults.temperature,
          topP: selectedPreset.topP ?? systemDefaults.topP,
          maxTokens: selectedPreset.maxTokens ?? systemDefaults.maxTokens,
          frequencyPenalty: selectedPreset.frequencyPenalty ?? systemDefaults.frequencyPenalty,
          presencePenalty: selectedPreset.presencePenalty ?? systemDefaults.presencePenalty
        }
      : {}),
    ...(requestDefaults ?? {}),
    contextSettings: normalizeContextSettings({
      ...(systemDefaults.contextSettings ?? {}),
      ...(cardDefaults?.contextSettings ?? {}),
      ...(requestDefaults?.contextSettings ?? {})
    })
  };
};

const hasRuntimePresentationConfig = (value) => Boolean(normalizeRuntimePresentationConfig(value));

const seedExploreManifest = async () => {
  await fs.mkdir(exploreCacheDir, { recursive: true });
  try {
    await fs.access(exploreManifestPath);
  } catch {
    throw new Error(`缺少探索缓存索引: ${exploreManifestPath}`);
  }
};

const loadExploreManifest = async () => {
  await seedExploreManifest();
  try {
    const stats = await fs.stat(exploreManifestPath);
    exploreLocalIndex = await readExploreLibraryIndex();
    exploreIndexMtimeMs = stats.mtimeMs;
  } catch {
    exploreLocalIndex = { version: 2, cards: [] };
    exploreIndexMtimeMs = 0;
  }
};

const getLatestExploreCardMtimeMs = async () => {
  try {
    const files = await fs.readdir(exploreLibraryCardsPath);
    let latest = 0;
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const stats = await fs.stat(path.join(exploreLibraryCardsPath, file));
      if (stats.mtimeMs > latest) latest = stats.mtimeMs;
    }
    return latest;
  } catch {
    return 0;
  }
};

const ensureExploreManifestFresh = async () => {
  await seedExploreManifest();
  try {
    const [manifestStats, latestCardMtimeMs] = await Promise.all([
      fs.stat(exploreManifestPath),
      getLatestExploreCardMtimeMs()
    ]);
    if (latestCardMtimeMs > manifestStats.mtimeMs) {
      const cards = await readAllExploreCards();
      await rebuildExploreLibraryIndex(cards);
    }
    const refreshedStats = await fs.stat(exploreManifestPath);
    if (refreshedStats.mtimeMs !== exploreIndexMtimeMs) {
      await loadExploreManifest();
    }
  } catch {
    exploreLocalIndex = { version: 2, cards: [] };
    exploreIndexMtimeMs = 0;
  }
};

const getManifestImageUrl = (source, id, variant = "full") =>
  `/api/explore/image/library/${encodeURIComponent(source)}/${encodeURIComponent(id)}?variant=${encodeURIComponent(variant)}`;

const getLocalExploreDiskImagePath = (source, id) => getExploreImageDiskPath(source, id);

const localExploreHasImage = async (source, id) => {
  try {
    await fs.access(getLocalExploreDiskImagePath(source, id));
    return true;
  } catch {
    return false;
  }
};

const getLocalExploreEntries = async () => {
  await ensureExploreManifestFresh();
  return Array.isArray(exploreLocalIndex.cards) ? exploreLocalIndex.cards : [];
};

const getLocalExploreEntry = async (source, id) => {
  await ensureExploreManifestFresh();
  const indexEntry = (exploreLocalIndex.cards ?? []).find((card) => card.source === source && card.id === id);
  if (!indexEntry) return null;
  const card = await readExploreCardRecord(source, id);
  return {
    ...indexEntry,
    ...card,
    imageUrl: getManifestImageUrl(source, id, "full"),
    thumbnailUrl: getManifestImageUrl(source, id, "full"),
    cardSummary: indexEntry.cardSummary || extractBackgroundSummary(card.description, 92)
  };
};

const buildLocalExploreItem = (snapshot, entry) => {
  const importedSourceUrls = collectImportedSourceUrls(snapshot);
  return ({
  id: entry.id,
  uid: entry.uid,
  source: entry.source,
  sourceLabel: entry.sourceLabel,
  type: entry.type,
  name: entry.name,
  cardName: entry.cardName,
  author: entry.author,
  description: entry.description,
  cardSummary: entry.cardSummary,
  originalDescription: entry.originalDescription,
  tags: entry.tags,
  thumbnailUrl: entry.thumbnailUrl,
  imageUrl: entry.imageUrl,
  adult: entry.adult,
  warnings: entry.warnings,
  license: entry.license,
  sourceUrl: entry.sourceUrl,
  imported: importedSourceUrls.has(String(entry.sourceUrl ?? "").trim())
});
};

const searchLocalExploreEntries = async (snapshot, { query = "", source = "all", page = 1, perPage = 24, selectedTags = [], excludedTags = [] }) => {
  const entries = await getLocalExploreEntries();
  const normalizedQuery = String(query ?? "").trim().toLowerCase();
  const requiredTags = normalizeTags(selectedTags).map((tag) => tag.toLowerCase());
  const blockedTags = normalizeTags(excludedTags).map((tag) => tag.toLowerCase());
  const filtered = [];

  for (const entry of entries) {
    if (source !== "all" && entry.source !== source) continue;
    const haystackTags = entry.tags.map((tag) => tag.toLowerCase());
    if (requiredTags.length > 0) {
      if (!requiredTags.every((tag) => haystackTags.includes(tag))) {
        continue;
      }
    }
    if (blockedTags.length > 0 && blockedTags.some((tag) => haystackTags.includes(tag))) {
      continue;
    }
    if (!normalizedQuery) {
      filtered.push(entry);
      continue;
    }

    const haystack = [
      entry.name,
      entry.author,
      entry.description,
      entry.originalDescription,
      entry.sourceLabel,
      entry.sourceUrl,
      ...entry.tags
    ]
      .join("\n")
      .toLowerCase();
    if (haystack.includes(normalizedQuery)) {
      filtered.push(entry);
    }
  }

  filtered.sort((left, right) => left.name.localeCompare(right.name, "zh-Hans-CN"));
  const total = filtered.length;
  const safePerPage = Math.max(1, Number(perPage) || 24);
  const pages = Math.max(1, Math.ceil(total / safePerPage));
  const currentPage = Math.min(Math.max(1, Number(page) || 1), pages);
  const start = (currentPage - 1) * safePerPage;
  const items = filtered.slice(start, start + safePerPage).map((entry) => buildLocalExploreItem(snapshot, entry));
  const availableTags = [...new Set(filtered.flatMap((entry) => entry.tags))].sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
  const availableSources = [...new Set(entries.map((entry) => entry.source))]
    .map((id) => ({
      id,
      label: entries.find((entry) => entry.source === id)?.sourceLabel ?? id
    }))
    .sort((left, right) => left.label.localeCompare(right.label, "zh-Hans-CN"));

  return {
    configured: entries.length > 0,
    sourceConfigured: entries.length > 0,
    items,
    availableTags,
    availableSources,
    total,
    page: currentPage,
    perPage: safePerPage,
    pages
  };
};

const getLocalExploreDetail = async (snapshot, source, id) => {
  const entry = await getLocalExploreEntry(source, id);
  if (!entry) {
    throw new Error("这个探索条目还没有本地缓存。");
  }

  return {
    item: buildLocalExploreItem(snapshot, entry),
    detail: {
      description: entry.description,
      originalDescription: entry.originalDescription,
      firstMessage: String(entry.firstMessage ?? "").trim(),
      personality: String(entry.personality ?? "").trim(),
      scenario: String(entry.scenario ?? "").trim()
    },
    localEntry: entry
  };
};

const loadLocalExploreImportPayload = async (entry) => {
  if (!entry || typeof entry !== "object") return null;
  const payload = {
    spec: "explore-library-v2",
    name: entry.name,
    description: entry.originalDescription || entry.description,
    personality: entry.personality,
    scenario: entry.scenario,
    first_mes: entry.firstMessage,
    tags: entry.tags
  };
  return {
    item: {
      name: entry.name,
      imageUrl: entry.imageUrl,
      thumbnailUrl: entry.thumbnailUrl
    },
    detail: payload,
    cardBuffer: null,
    cardContentType: "image/webp",
    downloadUrl: entry.downloadUrl || entry.sourceUrl || "",
    sourceInfo: {
      name: entry.sourceLabel || entry.source,
      url: entry.sourceUrl,
      license: entry.license || undefined
    }
  };
};

const loadExploreImportPayloadWithFallback = async ({ entry, source, id }) => {
  const localPayload = await loadLocalExploreImportPayload(entry);
  const localDownloadUrl = String(localPayload?.downloadUrl ?? "").trim();

  if (localDownloadUrl) {
    try {
      const cardResponse = await fetchWithTimeout(localDownloadUrl, {}, 15000);
      if (cardResponse.ok) {
        const contentType = String(cardResponse.headers.get("content-type") ?? "").trim();
        const cardBuffer = Buffer.from(await cardResponse.arrayBuffer());
        return {
          ...localPayload,
          cardBuffer,
          cardContentType: contentType
        };
      }
    } catch {}
  }

  if (localPayload) {
    return localPayload;
  }

  return fetchExploreImportPayload({
    baseUrl: exploreBaseUrl,
    source,
    id
  });
};

const hasLocalizedChineseText = (value) => {
  const text = String(value ?? "").trim();
  if (!text || !cjkPattern.test(text)) return false;
  return !/^这是(?:来自|一个可导入)/.test(text);
};

const hasUsableTranslationPayload = (payload = {}) =>
  Object.values(payload).some((value) => hasLocalizedChineseText(value));

const translateTextBlock = async (data, fields = {}, instructions = []) => {
  const preset = getActivePreset(data);
  const provider = resolvePresetProvider(data, preset);
  const normalizedProvider = provider ? normalizeProvider(provider) : null;
  if (!preset || !normalizedProvider || normalizedProvider.enabled === false) {
    return fields;
  }

  const entries = Object.entries(fields)
    .map(([key, value]) => [key, String(value ?? "").trim()])
    .filter(([, value]) => value);
  if (entries.length === 0) {
    return fields;
  }

  const task = [
    "请把下面内容翻译成自然中文。",
    "必须返回 JSON 对象，键名保持不变。",
    "保留 Markdown 结构、列表、换行、代码块和角色设定格式。",
    "不要添加解释，不要扩写，不要总结。",
    ...instructions,
    "输入字段：",
    ...entries.map(([key, value]) => `${key}:\n${value}`)
  ].join("\n\n");

  const translatedText = await callUtilityModel({
    provider: normalizedProvider,
    preset,
    messages: [{ role: "user", content: task }],
    maxTokens: 1600
  });
  const payload = parseJsonObject(translatedText);
  if (!hasUsableTranslationPayload(payload)) {
    return fields;
  }

  return Object.fromEntries(
    entries.map(([key, original]) => [key, String(payload?.[key] ?? original).trim() || original])
  );
};

const maybeTranslateCharacterFields = async (data, character) => {
  const translated = await translateTextBlock(data, {
    name: character.name,
    subtitle: character.subtitle,
    description: character.description,
    personality: character.personality,
    scenario: character.scenario,
    promptPrefix: character.promptPrefix,
    promptNotes: character.promptNotes,
    promptSuffix: character.promptSuffix,
    firstMessage: character.firstMessage
  }, [
    "name 保持角色名风格自然，不要加括号注释。",
    "subtitle 如果原文是宣传语或副标题，保持简短。",
    "firstMessage 保持对话语气。"
  ]);

  return {
    ...character,
    name: translated.name ?? character.name,
    subtitle: translated.subtitle ?? character.subtitle,
    description: translated.description ?? character.description,
    personality: translated.personality ?? character.personality,
    scenario: translated.scenario ?? character.scenario,
    promptPrefix: translated.promptPrefix ?? character.promptPrefix,
    promptNotes: translated.promptNotes ?? character.promptNotes,
    promptSuffix: translated.promptSuffix ?? character.promptSuffix,
    firstMessage: translated.firstMessage ?? character.firstMessage
  };
};

const buildFallbackExploreDescription = (detail) => {
  const originalDescription = String(detail?.detail?.originalDescription ?? detail?.detail?.description ?? "").trim();
  if (originalDescription) {
    return originalDescription
      .replace(/\s+/g, " ")
      .slice(0, 320)
      .trim();
  }

  const tags = Array.isArray(detail?.item?.tags) ? detail.item.tags.filter(Boolean).slice(0, 5) : [];
  const typeLabel = detail?.item?.type === "worldbook" ? "世界书" : "角色卡";
  const parts = [`这是一个可导入的${typeLabel}预览。`];
  if (tags.length > 0) {
    parts.push(`当前识别到的风格标签：${tags.join("、")}。`);
  }
  if (detail?.detail?.scenario) {
    parts.push("条目包含明确场景设定，适合直接接入剧情或世界背景。");
  }
  if (detail?.detail?.personality) {
    parts.push("人物性格信息已经收录，导入后可以继续精修语气和设定。");
  }
  return parts.join("");
};

const hasUsableStoredExploreTranslation = (stored) => {
  if (!stored || typeof stored !== "object") return false;
  return (
    hasLocalizedChineseText(stored.description) ||
    hasLocalizedChineseText(stored.firstMessage) ||
    hasLocalizedChineseText(stored.personality) ||
    hasLocalizedChineseText(stored.scenario)
  );
};

const getExploreTranslationKey = (source, id) => `${String(source ?? "").trim()}:${String(id ?? "").trim()}`;

const mergeExploreTranslation = (detail, translated = {}) => ({
  ...detail,
  item: {
    ...detail.item,
    name: translated.name ? String(translated.name).trim() : detail.item.name,
    cardName: translated.name ? buildExploreCardName(String(translated.name).trim()) : detail.item.cardName,
    description: translated.description ? String(translated.description).trim() : detail.item.description,
    originalDescription: translated.originalDescription
      ? String(translated.originalDescription).trim()
      : detail.item.originalDescription,
    firstMessage: translated.firstMessage ? String(translated.firstMessage).trim() : detail.item.firstMessage,
    personality: translated.personality ? String(translated.personality).trim() : detail.item.personality,
    scenario: translated.scenario ? String(translated.scenario).trim() : detail.item.scenario
  },
  detail: {
    ...detail.detail,
    description: translated.description ? String(translated.description).trim() : detail.detail.description,
    firstMessage: translated.firstMessage ? String(translated.firstMessage).trim() : detail.detail.firstMessage,
    personality: translated.personality ? String(translated.personality).trim() : detail.detail.personality,
    scenario: translated.scenario ? String(translated.scenario).trim() : detail.detail.scenario
  }
});

const getStoredExploreTranslation = async (data, source, id) => {
  await ensureExploreManifestFresh();
  const localStored = null;
  if (hasUsableStoredExploreTranslation(localStored)) {
    return localStored;
  }
  return localStored ?? null;
};

const applyExploreLocalization = async (data, detail) => {
  let localized = detail;
  const stored = await getStoredExploreTranslation(data, detail.item.source, detail.item.id);
  if (hasUsableStoredExploreTranslation(stored)) {
    localized = mergeExploreTranslation(localized, stored);
  }
  return localized;
};

const localizeExploreSearchItems = async (data, items = []) =>
  Promise.all(
    items.map(async (item) => {
      const stored = await getStoredExploreTranslation(data, item.source, item.id);
      const translated = hasUsableStoredExploreTranslation(stored) ? stored : null;
      const localizedDescription = translated?.description ? String(translated.description).trim() : item.description;
      const cardSummary = hasCjkText(localizedDescription)
        ? extractBackgroundSummary(localizedDescription, 92)
        : item.type === "worldbook"
          ? "世界书设定预览，点开查看完整内容。"
          : "角色设定预览，点开查看完整内容。";
      const cardName = translated?.name ? buildExploreCardName(translated.name) : buildExploreCardName(item.name);
      if (!translated) {
        return {
          ...item,
          cardName,
          cardSummary
        };
      }
      return {
        ...item,
        name: translated.name ? String(translated.name).trim() : item.name,
        cardName,
        description: localizedDescription,
        cardSummary
      };
    })
  );

const buildPromptContext = (data, character, conversation, options = {}) => {
  const normalizedConversation = normalizeConversationState(conversation);
  const contextSettings = normalizedConversation.contextSettings ?? normalizeContextSettings();
  const preset = resolveConversationPreset(data, normalizedConversation);
  const worldPack = data.worldPacks?.find((pack) => pack.id === conversation.worldPackId);
  const worldbookIds = new Set(worldPack?.worldbookIds ?? []);
  const worldbooks = data.worldbooks.filter((book) => worldbookIds.has(book.id));
  const chatText = normalizedConversation.messages.map((message) => sanitizeMessageForPrompt(message.content)).join("\n");
  const normalizedChatText = chatText.toLocaleLowerCase();
  const allActiveEntries = worldbooks.flatMap((book) =>
    book.entries.filter((entry) => {
      if (!entry.enabled) return false;
      return entry.keys.some((key) => normalizedChatText.includes(String(key).toLocaleLowerCase()));
    }).map((entry) => ({
      ...entry,
      worldbookId: book.id,
      worldbookName: book.name
    }))
  ).sort((a, b) => Number(b.priority ?? 0) - Number(a.priority ?? 0));

  const modePrompt = character
    ? `你正在扮演角色：${character.name}`
    : worldPack
      ? `你正在主持世界「${worldPack.name}」中的互动体验。根据世界设定推进剧情，用自然中文回应。`
      : "你正在继续一段虚构对话。";

  const systemPrompt = [
    modePrompt,
    character?.promptPrefix && `前置词：${character.promptPrefix}`,
    character?.description && `角色描述：${character.description}`,
    character?.personality && `性格：${character.personality}`,
    character?.scenario && `场景：${character.scenario}`,
    character?.promptNotes && `提示词：${character.promptNotes}`,
    worldPack?.name && `当前世界：${worldPack.name}`,
    worldPack?.openingScene && `世界开局：${worldPack.openingScene}`,
    normalizedConversation.promptPrefix && `会话前置词：${normalizedConversation.promptPrefix}`,
    normalizedConversation.promptNotes && `会话提示词：${normalizedConversation.promptNotes}`,
    normalizedConversation.promptSuffix && `会话后置词：${normalizedConversation.promptSuffix}`,
    character?.promptSuffix && `后置词：${character.promptSuffix}`,
    character ? "保持角色一致，用自然的中文回复。" : "保持世界观一致，用自然的中文回复。"
  ]
    .filter(Boolean)
    .join("\n\n");

  const contextWindowEstimate = Math.max((preset?.maxTokens ?? 1024) * 4, 1024);
  const reservedOutputBudget = Math.max(preset?.maxTokens ?? 1024, 64);
  const targetInputBudget = Math.min(
    12000,
    contextSettings.targetInputBudget ?? Math.floor(contextWindowEstimate * 0.6)
  );
  let budgetUsed = estimateTokens(systemPrompt);

  const usedMemoryItems = [];
  const usedEntries = [];
  let summaryContent = "";
  let droppedMessageCount = 0;

  const takeWithinBudget = (items, formatter, bucket, priority = "append") => {
    const taken = [];
    for (const item of items) {
      const content = formatter(item);
      if (!content) continue;
      const contentTokens = estimateTokens(content);
      if (budgetUsed + contentTokens > targetInputBudget) {
        continue;
      }
      budgetUsed += contentTokens;
      taken.push(item);
      if (bucket) bucket.push(item);
    }
    return priority === "prepend" ? taken.reverse() : taken;
  };

  const memoryCandidates = contextSettings.enableMemory
    ? (normalizedConversation.memoryItems ?? [])
      .filter((item) => !item.disabled)
      .sort((left, right) => {
        if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
        const leftUsed = new Date(left.lastUsedAt || left.updatedAt || 0).getTime();
        const rightUsed = new Date(right.lastUsedAt || right.updatedAt || 0).getTime();
        if (leftUsed !== rightUsed) return rightUsed - leftUsed;
        return (right.confidence ?? 0) - (left.confidence ?? 0);
      })
      .slice(0, contextSettings.maxMemoryItems)
    : [];

  takeWithinBudget(
    allActiveEntries,
    (entry) => `设定条目：${entry.title}\n关键词：${entry.keys.join("、")}\n内容：${entry.content}`,
    usedEntries
  );

  takeWithinBudget(
    memoryCandidates,
    (item) => `长期记忆（${item.type}）：${item.content}`,
    usedMemoryItems
  );

  if (contextSettings.enableSummary && normalizedConversation.summary?.long) {
    const summaryCandidate = `会话摘要：\n${normalizedConversation.summary.long}`;
    const summaryTokens = estimateTokens(summaryCandidate);
    if (budgetUsed + summaryTokens <= targetInputBudget) {
      budgetUsed += summaryTokens;
      summaryContent = normalizedConversation.summary.long;
    }
  }

  const recentMessages = [];
  for (let index = normalizedConversation.messages.length - 1; index >= 0; index -= 1) {
    const message = normalizedConversation.messages[index];
    const promptMessage = {
      role: message.role,
      content: sanitizeMessageForPrompt(message.content)
    };
    const messageTokens = estimateTokens(promptMessage.content);
    if (budgetUsed + messageTokens > targetInputBudget) {
      droppedMessageCount = index + 1;
      break;
    }
    budgetUsed += messageTokens;
    recentMessages.unshift(promptMessage);
  }

  const sections = [];
  if (usedEntries.length > 0) {
    sections.push(`相关设定：\n${usedEntries.map((entry) => `- ${entry.title}: ${entry.content}`).join("\n")}`);
  }
  if (usedMemoryItems.length > 0) {
    sections.push(`长期记忆：\n${usedMemoryItems.map((item) => `- [${item.type}] ${item.content}`).join("\n")}`);
  }
  if (summaryContent) {
    sections.push(`会话摘要：\n${summaryContent}`);
  }

  const fullSystemPrompt = [systemPrompt, ...sections].filter(Boolean).join("\n\n");
  const messages = [
    { role: "system", content: fullSystemPrompt },
    ...recentMessages
  ];

  return {
    worldPack,
    systemPrompt: fullSystemPrompt,
    activeEntries: usedEntries,
    memoryItemsUsed: usedMemoryItems,
    summary: normalizedConversation.summary,
    contextSettings,
    messages,
    approxTokens: estimateTokens(messages.map((message) => message.content).join("\n")),
    budget: {
      contextWindowEstimate,
      reservedOutputBudget,
      targetInputBudget,
      usedInputTokens: budgetUsed
    },
    droppedMessageCount
  };
};

const normalizeProviderSecret = (incomingProvider, existingProvider) => {
  const keepsSecret = incomingProvider?.apiKey === "••••••••••••••••";
  return keepsSecret ? existingProvider?.apiKey ?? "" : incomingProvider?.apiKey ?? "";
};

const normalizeProvider = (provider = {}) => {
  const baseUrl = String(provider.baseUrl ?? "").trim();
  if (!baseUrl) return { ...provider, baseUrl };

  try {
    const url = new URL(baseUrl);
    if (url.hostname === "xcode.best") {
      return {
        ...provider,
        baseUrl: "https://api.xcode.best/v1"
      };
    }
  } catch {
    return { ...provider, baseUrl };
  }

  return { ...provider, baseUrl };
};

const buildExportPresetsForProvider = (data, providerId = "", providerName = "") =>
  normalizePresetResponse(data)
    .filter((preset) =>
      (providerId && preset.providerId === providerId) ||
      (providerName && preset.providerName === providerName)
    )
    .map((preset) => ({
      name: preset.name,
      providerName: preset.providerName,
      model: preset.model,
      temperature: preset.temperature,
      topP: preset.topP,
      maxTokens: preset.maxTokens,
      frequencyPenalty: preset.frequencyPenalty,
      presencePenalty: preset.presencePenalty,
      active: preset.active
    }));

const exportCharacterPayload = (data, character) => ({
  name: character.name,
  subtitle: character.subtitle,
  description: character.description,
  personality: character.personality,
  scenario: character.scenario,
  promptPrefix: character.promptPrefix ?? "",
  promptNotes: character.promptNotes ?? "",
  promptSuffix: character.promptSuffix ?? "",
  firstMessage: character.firstMessage,
  exampleDialog: character.exampleDialog,
  tags: character.tags ?? [],
  prompts: {
    system: {
      subtitle: character.subtitle,
      description: character.description,
      personality: character.personality,
      scenario: character.scenario,
      promptPrefix: character.promptPrefix ?? "",
      promptNotes: character.promptNotes ?? "",
      promptSuffix: character.promptSuffix ?? ""
    },
    firstMessage: character.firstMessage,
    exampleDialog: character.exampleDialog
  },
  defaultConversationConfig: character.defaultConversationConfig ?? undefined,
  runtime: character.runtime ?? undefined,
  presets: buildExportPresetsForProvider(data, "", "本地模型"),
  source: character.source ?? null,
  exportedAt: now(),
  exportFormat: "lumentale-character-v2"
});

const exportWorldbookPayload = (worldbook) => ({
  name: worldbook.name,
  description: worldbook.description,
  entries: (worldbook.entries ?? []).map((entry) => ({
    title: entry.title,
    keys: entry.keys ?? [],
    content: entry.content,
    priority: entry.priority,
    enabled: entry.enabled !== false,
    position: entry.position ?? "system"
  })),
  source: worldbook.source ?? null,
  exportedAt: now(),
  exportFormat: "lumentale-worldbook-v2"
});

const exportConversationPayload = (data, conversation) => {
  const normalizedConversation = normalizeConversationState(conversation);
  const character = data.characters.find((item) => item.id === normalizedConversation.characterId) ?? null;
  const worldPack = data.worldPacks.find((item) => item.id === normalizedConversation.worldPackId) ?? null;
  const preset = resolveConversationPreset(data, normalizedConversation);
  const provider = resolvePresetProvider(data, preset);
  return {
    title: normalizedConversation.title,
    character: character
      ? {
          id: character.id,
          name: character.name
        }
      : null,
    worldPack: worldPack
      ? {
          id: worldPack.id,
          name: worldPack.name
        }
      : null,
    conversationConfig: {
      presetName: preset?.name ?? "",
      providerName: provider?.name ?? "",
      model: preset?.model ?? "",
      temperature: preset?.temperature ?? 0.7,
      topP: preset?.topP ?? 0.9,
      maxTokens: preset?.maxTokens ?? 1024,
      frequencyPenalty: preset?.frequencyPenalty ?? 0,
      presencePenalty: preset?.presencePenalty ?? 0,
      promptPrefix: normalizedConversation.promptPrefix ?? "",
      promptNotes: normalizedConversation.promptNotes ?? "",
      promptSuffix: normalizedConversation.promptSuffix ?? ""
    },
    messages: (normalizedConversation.messages ?? []).map((message) => ({
      role: message.role,
      content: message.content,
      createdAt: message.createdAt,
      usage: message.usage
    })),
    summary: normalizedConversation.summary,
    runtimeState: normalizedConversation.runtimeState,
    memoryItems: normalizedConversation.memoryItems ?? [],
    contextSettings: normalizedConversation.contextSettings ?? normalizeContextSettings(),
    createdAt: normalizedConversation.createdAt,
    updatedAt: normalizedConversation.updatedAt,
    exportedAt: now(),
    exportFormat: "lumentale-conversation-v2"
  };
};

const normalizeImportedMessageRole = (role) => {
  const normalized = String(role ?? "").trim();
  if (normalized === "assistant" || normalized === "system") return normalized;
  return "user";
};

const normalizeImportedUsage = (usage) => {
  if (!usage || typeof usage !== "object") return undefined;
  const promptTokens = Number(usage.promptTokens);
  const completionTokens = Number(usage.completionTokens);
  const totalTokens = Number(usage.totalTokens);
  const normalized = {};
  if (Number.isFinite(promptTokens)) normalized.promptTokens = promptTokens;
  if (Number.isFinite(completionTokens)) normalized.completionTokens = completionTokens;
  if (Number.isFinite(totalTokens)) normalized.totalTokens = totalTokens;
  return Object.keys(normalized).length > 0 ? normalized : undefined;
};

const normalizeImportedConversationMessages = (messages = []) =>
  (Array.isArray(messages) ? messages : []).map((message) => ({
    id: randomUUID(),
    role: normalizeImportedMessageRole(message?.role),
    content: String(message?.content ?? ""),
    usage: normalizeImportedUsage(message?.usage),
    createdAt: String(message?.createdAt ?? now())
  }));

const normalizeImportedConversationSummary = (summary) => normalizeConversationSummary(summary);

const normalizeImportedConversationMemoryItems = (items = []) =>
  (Array.isArray(items) ? items : []).map(normalizeConversationMemoryItem).filter(Boolean);

const resolveImportedConversationPreset = (data, conversationConfig = {}) => {
  const presetName = String(conversationConfig?.presetName ?? "").trim();
  const providerName = String(conversationConfig?.providerName ?? "").trim();
  const model = String(conversationConfig?.model ?? "").trim();

  return (
    data.presets.find((preset) => preset.name === presetName) ??
    data.presets.find((preset) => preset.providerName === providerName && preset.model === model) ??
    data.presets.find((preset) => preset.providerName === providerName) ??
    data.presets.find((preset) => preset.model === model) ??
    getActivePreset(data)
  );
};

const extensionByMime = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "image/avif": ".avif"
};

const looksMojibake = (value) => /(?:Ã|Â|æ|å|ç|ð|�)/.test(String(value ?? ""));
const displayNameForUpload = (name) => (looksMojibake(name) ? "历史导入图片" : String(name || "上传图片"));
const saveBufferToUploads = async (buffer, mimeType = "", originalName = "explore-image") => {
  const ext = extensionByMime[mimeType] ?? (path.extname(originalName).toLowerCase() || ".png");
  const fileName = `${randomUUID()}${ext}`;
  await fs.mkdir(uploadDir, { recursive: true });
  await fs.writeFile(path.join(uploadDir, fileName), buffer);
  return `/uploads/${fileName}`;
};

const readUploadedJson = (request, label) => {
  if (!request.file) {
    throw new Error(`No ${label} uploaded.`);
  }
  try {
    return JSON.parse(request.file.buffer.toString("utf8"));
  } catch {
    throw new Error(`${label} 不是有效的 JSON 文件。`);
  }
};

const materializeWorldbookForImport = (payload) => ({
  ...normalizeWorldbook(payload),
  source: payload.source
});

const materializeWorldPackForImport = (payload, worldbookIds, fallbackPresetId = "") => ({
  id: randomUUID(),
  name: payload.name ?? payload.title ?? "导入世界包",
  subtitle: payload.subtitle ?? "导入世界",
  description: payload.description ?? "",
  tags: Array.isArray(payload.tags) ? payload.tags : [],
  coverColor: payload.coverColor ?? "#8a7cc6",
  coverUrl: payload.coverUrl ?? "",
  worldbookIds,
  presetId: payload.presetId ?? fallbackPresetId,
  openingScene: payload.openingScene ?? payload.intro ?? "",
  defaultConversationConfig: normalizeConversationConfigTemplate(payload.defaultConversationConfig),
  runtime: normalizeRuntimePresentationConfig(payload.runtime),
  source: payload.source,
  createdAt: now(),
  updatedAt: now()
});

const backupStoreFile = async () => {
  await fs.mkdir(dataDir, { recursive: true });
  const backupPath = path.join(dataDir, `store.backup-${Date.now()}.json`);
  try {
    await fs.copyFile(path.join(dataDir, "store.json"), backupPath);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    await fs.writeFile(backupPath, JSON.stringify(store.exportSnapshot(), null, 2), "utf8");
  }
  return backupPath;
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fetchWithTimeout = async (url, options, timeoutMs = 12000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const parseMaybeJson = async (response) => {
  const text = await response.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const parseSsePayload = (text) => {
  const events = [];
  for (const rawLine of String(text ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    try {
      events.push(JSON.parse(data));
    } catch {
      return null;
    }
  }
  return events.length > 0 ? events : null;
};

const parseChatCompletionResponse = async (response) => {
  const text = await response.text();
  if (!text.trim()) return { payload: {}, content: null, usage: undefined };

  try {
    const payload = JSON.parse(text);
    const content =
      payload.choices?.[0]?.message?.content ??
      payload.choices?.[0]?.text ??
      null;
    return {
      payload,
      content,
      usage: content ? normalizeUsage(payload, [], content) : undefined
    };
  } catch {}

  const events = parseSsePayload(text);
  if (!events) {
    return { payload: null, content: null, usage: undefined };
  }

  const content = events
    .map((event) => event.choices?.[0]?.delta?.content ?? event.choices?.[0]?.text ?? "")
    .join("");
  const finalPayload = [...events].reverse().find((event) => event?.usage || event?.choices?.[0]?.finish_reason) ?? events[events.length - 1];
  return {
    payload: finalPayload ?? events[events.length - 1] ?? {},
    content: content || null,
    usage: undefined
  };
};

const buildModelListUrls = (baseUrl) => {
  const normalized = String(baseUrl ?? "").trim().replace(/\/$/, "");
  if (!normalized) return [];

  const stripKnownPath = normalized
    .replace(/\/chat\/completions$/i, "")
    .replace(/\/models$/i, "");

  const urls = [new URL(`${stripKnownPath}/models`).toString()];
  if (!/\/v\d+$/i.test(stripKnownPath)) {
    urls.push(new URL(`${stripKnownPath}/v1/models`).toString());
  }

  return [...new Set(urls)];
};

const buildChatCompletionUrls = (baseUrl) => {
  const normalized = String(baseUrl ?? "").trim().replace(/\/$/, "");
  if (!normalized) return [];

  const stripKnownPath = normalized
    .replace(/\/v\d+\/chat\/completions$/i, "")
    .replace(/\/chat\/completions$/i, "")
    .replace(/\/models$/i, "");

  const urls = [new URL(`${stripKnownPath}/chat/completions`).toString()];
  if (!/\/v\d+$/i.test(stripKnownPath)) {
    urls.push(new URL(`${stripKnownPath}/v1/chat/completions`).toString());
  }

  return [...new Set(urls)];
};

const isXcodeProvider = (provider) => {
  try {
    return new URL(String(provider?.baseUrl ?? "")).hostname.endsWith("xcode.best");
  } catch {
    return false;
  }
};

const buildProviderHeaders = (provider, withJson = true) => {
  const headers = {};
  if (withJson) {
    headers["content-type"] = "application/json";
  }
  if (provider?.apiKey) {
    headers.authorization = `Bearer ${provider.apiKey}`;
  }
  if (isXcodeProvider(provider)) {
    headers["user-agent"] = "codex_cli_rs/0.77.0 (Linux; x86_64)";
  }
  return headers;
};

const normalizeProviderRequestGroup = (provider) => String(provider?.group ?? "").trim();

const explainProviderError = (provider, message) => {
  const text = String(message ?? "连接失败");
  if (!isXcodeProvider(provider)) {
    return text;
  }
  if (/No available channel/i.test(text)) {
    return `${text}。这通常表示 xcode 令牌分组选错了；请按 xcode 文档重新生成 API Key，并选择“gpt特价分组”，API Host 使用 https://api.xcode.best/v1。`;
  }
  if (/Service temporarily unavailable/i.test(text)) {
    return `${text}。这说明当前 xcode 令牌能读到模型列表，但聊天补全通道不可用；请确认 API Host 为 https://api.xcode.best/v1，并优先更换为“gpt特价分组”的新令牌。`;
  }
  return text;
};

const normalizeUsage = (payload, messages, content) => {
  const promptTokens = Number(payload?.usage?.prompt_tokens ?? estimateTokens(messages.map((message) => message.content).join("\n")));
  const completionTokens = Number(payload?.usage?.completion_tokens ?? estimateTokens(String(content ?? "")));
  const totalTokens = Number(payload?.usage?.total_tokens ?? (promptTokens + completionTokens));

  return {
    promptTokens: Number.isFinite(promptTokens) ? promptTokens : undefined,
    completionTokens: Number.isFinite(completionTokens) ? completionTokens : undefined,
    totalTokens: Number.isFinite(totalTokens) ? totalTokens : undefined
  };
};

const callOpenAICompatible = async ({ provider, preset, messages }) => {
  const normalizedProvider = normalizeProvider(provider);
  if (!normalizedProvider?.baseUrl || !normalizedProvider?.apiKey) {
    return null;
  }

  const candidateModels = [];
  if (preset?.model?.trim()) {
    candidateModels.push(preset.model.trim());
  }

  if (candidateModels.length === 0) {
    try {
      const providerModels = await listProviderModels(normalizedProvider);
      if (providerModels[0]?.id) {
        candidateModels.push(providerModels[0].id);
      }
    } catch {
      // If discovery fails, still fall through to the empty-model guard.
    }
  }

  if (candidateModels.length === 0) {
    throw new Error("没有可用模型，请先在渠道中导入模型。");
  }

  const headers = buildProviderHeaders(normalizedProvider);
  const requestGroup = normalizeProviderRequestGroup(normalizedProvider);

  let lastError = "模型接口没有返回可用内容。";

  for (const model of candidateModels) {
    for (const url of buildChatCompletionUrls(normalizedProvider.baseUrl)) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        let response;
        try {
          response = await fetchWithTimeout(url, {
            method: "POST",
            headers,
            body: JSON.stringify({
              model,
              ...(requestGroup ? { group: requestGroup } : {}),
              messages,
              stream: true,
              temperature: preset.temperature,
              top_p: preset.topP,
              max_tokens: clamp(preset.maxTokens, 64, 8192, 1024),
              frequency_penalty: clamp(preset.frequencyPenalty, -2, 2, 0),
              presence_penalty: clamp(preset.presencePenalty, -2, 2, 0)
            })
          }, 9000);
        } catch {
          lastError = `无法连接到 ${new URL(url).origin}，或者模型服务响应超时`;
          if (attempt < 1) {
            await wait(350 * (attempt + 1));
            continue;
          }
          break;
        }

        const parsed = await parseChatCompletionResponse(response);
        const payload = parsed.payload;
        if (!response.ok) {
          const rawMessage =
            payload?.error?.message ||
            payload?.message ||
            `${response.status}`;
          lastError = `${new URL(url).pathname} 返回 ${rawMessage}`;
          if ((response.status === 502 || response.status === 503 || response.status === 504) && attempt < 1) {
            await wait(350 * (attempt + 1));
            continue;
          }
          break;
        }

        if (!payload) {
          lastError = `${new URL(url).pathname} 返回了非 JSON 响应`;
          break;
        }

        const content = parsed.content;
        if (content) {
          return {
            content,
            usage: parsed.usage ?? normalizeUsage(payload, messages, content)
          };
        }

        lastError = `${new URL(url).pathname} 没有返回文本内容`;
        break;
      }
    }
  }

  throw new Error(explainProviderError(normalizedProvider, lastError));
};

const listProviderModels = async (provider) => {
  const normalizedProvider = normalizeProvider(provider);
  if (!normalizedProvider?.baseUrl) {
    throw new Error("Provider base URL is required.");
  }

  const headers = buildProviderHeaders(normalizedProvider);

  let lastError = "没有可用的模型列表响应。";

  for (const url of buildModelListUrls(normalizedProvider.baseUrl)) {
    let response;
    try {
      response = await fetchWithTimeout(url, {
        method: "GET",
        headers
      }, 8000);
    } catch {
      lastError = `无法连接到 ${new URL(url).origin}，请检查 API Host 或网络`;
      continue;
    }

    const payload = await parseMaybeJson(response);
    if (!response.ok) {
      const rawMessage =
        payload?.error?.message ||
        payload?.message ||
        `${response.status}`;
      const upstreamMessage = /invalid token|unauthorized|incorrect api key|401/i.test(rawMessage)
        ? "API 密钥无效或缺失"
        : rawMessage;
      lastError = `${new URL(url).pathname} 返回 ${upstreamMessage}`;
      continue;
    }

    if (!payload || !Array.isArray(payload.data)) {
      lastError = `${new URL(url).pathname} 返回的不是模型列表 JSON`;
      continue;
    }

    return payload.data
      .map((model) => ({
        id: String(model.id ?? "").trim(),
        label: String(model.name ?? model.id ?? "").trim(),
        ownedBy: String(model.owned_by ?? model.object ?? "").trim()
      }))
      .filter((model) => model.id)
      .sort((a, b) => a.id.localeCompare(b.id, "zh-Hans-CN"));
  }

  throw new Error(`读取模型列表失败：${lastError}`);
};

const createUtilityPreset = (preset, overrides = {}) => ({
  ...preset,
  temperature: 0.2,
  topP: 0.9,
  maxTokens: overrides.maxTokens ?? Math.min(Math.max(Math.floor((preset?.maxTokens ?? 1024) * 0.75), 256), 1536),
  frequencyPenalty: 0,
  presencePenalty: 0
});

const callUtilityModel = async ({ provider, preset, messages, maxTokens }) => {
  const utilityPreset = createUtilityPreset(preset, { maxTokens });
  const reply = await callOpenAICompatible({ provider, preset: utilityPreset, messages });
  return String(reply?.content ?? "").trim();
};

const normalizeSummaryPayload = (payload, fallbackMessageId) => {
  const short = String(payload?.short ?? "").trim();
  const long = String(payload?.long ?? "").trim();
  return {
    short,
    long,
    updatedAt: now(),
    sourceUpToMessageId: String(payload?.sourceUpToMessageId ?? fallbackMessageId ?? "").trim()
  };
};

const normalizeMemoryExtractionPayload = (payload, recentMessageIds = []) => {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  return items
    .map((item) => normalizeConversationMemoryItem({
      ...item,
      sourceMessageIds: Array.isArray(item?.sourceMessageIds) && item.sourceMessageIds.length > 0
        ? item.sourceMessageIds
        : recentMessageIds
    }))
    .filter(Boolean)
    .slice(0, 6);
};

const mergeMemoryItems = (existing = [], incoming = []) => {
  const next = [...existing];
  for (const item of incoming) {
    const duplicate = next.find((current) =>
      current.type === item.type &&
      current.scope === item.scope &&
      (
        current.content === item.content ||
        current.content.replace(/\s+/g, " ").trim() === item.content.replace(/\s+/g, " ").trim()
      )
    );
    if (duplicate) {
      duplicate.confidence = Math.max(duplicate.confidence ?? 0, item.confidence ?? 0);
      duplicate.updatedAt = item.updatedAt;
      duplicate.sourceMessageIds = [...new Set([...(duplicate.sourceMessageIds ?? []), ...(item.sourceMessageIds ?? [])])].slice(0, 10);
      continue;
    }
    next.push(item);
  }
  return next
    .sort((left, right) => {
      if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
      return new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime();
    })
    .slice(0, 40);
};

const shouldRefreshSummary = (conversation, promptContext) => {
  const normalizedConversation = normalizeConversationState(conversation);
  const settings = normalizedConversation.contextSettings ?? normalizeContextSettings();
  if (!settings.enableSummary) return false;
  const messageCount = normalizedConversation.messages.length;
  if (messageCount <= 40) return false;
  if (promptContext.budget.usedInputTokens > promptContext.budget.targetInputBudget * 0.85) {
    return true;
  }
  if (!normalizedConversation.summary?.sourceUpToMessageId) {
    return true;
  }
  const lastIndex = normalizedConversation.messages.findIndex(
    (message) => message.id === normalizedConversation.summary.sourceUpToMessageId
  );
  const remaining = lastIndex >= 0 ? normalizedConversation.messages.length - lastIndex - 1 : normalizedConversation.messages.length;
  return remaining >= 12;
};

const buildSummaryMessages = (conversation, character, worldPack) => {
  const transcript = (conversation.messages ?? [])
    .slice(-36)
    .map((message) => `${message.role.toUpperCase()}: ${sanitizeMessageForPrompt(message.content)}`)
    .join("\n");
  const task = [
    "请把下面的角色扮演/世界聊天压缩成结构化摘要。",
    "必须返回 JSON，对象字段为 short、long、sourceUpToMessageId。",
    "short：1-2 句短摘要。",
    "long：使用以下固定结构：当前剧情进展、已确认人物关系、已确认事实/设定、用户偏好/限制、未完成目标/悬念。",
    "sourceUpToMessageId：直接原样返回我提供的 lastMessageId。",
    character?.name && `角色：${character.name}`,
    worldPack?.name && `世界：${worldPack.name}`,
    `lastMessageId: ${(conversation.messages ?? [])[Math.max((conversation.messages ?? []).length - 1, 0)]?.id ?? ""}`,
    "聊天记录：",
    transcript
  ].filter(Boolean).join("\n\n");
  return [{ role: "user", content: task }];
};

const buildMemoryExtractionMessages = (conversation, character, worldPack) => {
  const transcriptMessages = (conversation.messages ?? []).slice(-10);
  const transcript = transcriptMessages
    .map((message) => `${message.role.toUpperCase()}[${message.id}]: ${sanitizeMessageForPrompt(message.content)}`)
    .join("\n");
  const task = [
    "请从下面聊天中提取适合长期保留的稳定记忆。",
    "必须返回 JSON，对象字段为 items，items 为数组。",
    "每个 item 字段：scope、type、content、confidence、sourceMessageIds。",
    "scope 只允许 conversation 或 global。",
    "type 只允许 user_profile、relationship、goal、world_state、preference、constraint。",
    "只保留稳定且长期有用的信息，不要提取短期寒暄。",
    "没有合适记忆时返回 {\"items\":[]}。",
    character?.name && `角色：${character.name}`,
    worldPack?.name && `世界：${worldPack.name}`,
    "最近聊天：",
    transcript
  ].filter(Boolean).join("\n\n");
  return {
    messages: [{ role: "user", content: task }],
    recentMessageIds: transcriptMessages.map((message) => message.id)
  };
};

const refreshConversationContextState = async ({ data, conversation, character, provider, preset, promptContext }) => {
  const worldPack = data.worldPacks?.find((item) => item.id === conversation.worldPackId);
  const normalizedConversation = normalizeConversationState(conversation);

  if (provider && preset && shouldRefreshSummary(normalizedConversation, promptContext)) {
    try {
      const summaryText = await callUtilityModel({
        provider,
        preset,
        messages: buildSummaryMessages(normalizedConversation, character, worldPack),
        maxTokens: 900
      });
      const summaryPayload = parseJsonObject(summaryText);
      const nextSummary = normalizeSummaryPayload(
        summaryPayload,
        normalizedConversation.messages[normalizedConversation.messages.length - 1]?.id ?? ""
      );
      if (nextSummary.long) {
        normalizedConversation.summary = nextSummary;
      }
    } catch (error) {
      console.warn("Summary refresh skipped:", error?.message ?? error);
    }
  }

  if (provider && preset && normalizedConversation.contextSettings.enableMemory) {
    try {
      const memoryTask = buildMemoryExtractionMessages(normalizedConversation, character, worldPack);
      const memoryText = await callUtilityModel({
        provider,
        preset,
        messages: memoryTask.messages,
        maxTokens: 700
      });
      const memoryPayload = parseJsonObject(memoryText);
      const extractedItems = normalizeMemoryExtractionPayload(memoryPayload, memoryTask.recentMessageIds);
      normalizedConversation.memoryItems = mergeMemoryItems(normalizedConversation.memoryItems ?? [], extractedItems);
    } catch (error) {
      console.warn("Memory extraction skipped:", error?.message ?? error);
    }
  }

  return normalizedConversation;
};

const generateAssistantReply = async ({ data, conversation, character }) => {
  const preset = resolveConversationPreset(data, conversation);
  const linkedProvider = resolvePresetProvider(data, preset);
  const provider = linkedProvider ? normalizeProvider(linkedProvider) : null;
  let normalizedConversation = normalizeConversationState(conversation);
  let prompt = buildPromptContext(data, character, normalizedConversation);
  const worldPack = data.worldPacks?.find((item) => item.id === conversation.worldPackId);

  if (!preset) {
    return {
      content: "模型配置不可用：还没有可用预设。请先到“预设”页创建并启用一个模型预设。",
      usage: undefined
    };
  }
  if (!provider) {
    return {
      content: `模型配置不可用：预设「${preset.name}」没有关联到可用渠道。请检查预设页的所属渠道。`,
      usage: undefined
    };
  }
  if (provider.enabled === false) {
    return {
      content: `模型配置不可用：渠道「${provider.name}」未启用。请先在“预设”页启用该渠道。`,
      usage: undefined
    };
  }
  if (!preset.model?.trim()) {
    return {
      content: `模型配置不可用：预设「${preset.name}」没有填写模型标识。`,
      usage: undefined
    };
  }

  try {
    normalizedConversation = await refreshConversationContextState({
      data,
      conversation: normalizedConversation,
      character,
      provider,
      preset,
      promptContext: prompt
    });
    prompt = buildPromptContext(data, character, normalizedConversation);
    const reply = await callOpenAICompatible({ provider, preset, messages: prompt.messages });
    if (reply) {
      return {
        ...reply,
        conversation: normalizedConversation,
        prompt
      };
    }
  } catch (error) {
    console.error("Model call failed:", error);
    return {
      content: `模型服务暂时不可用：${error?.message ?? "连接失败"}。这次消息没有成功发送到模型，请稍后重试，或去“预设”页检查渠道、模型和连通性。`,
      usage: undefined,
      conversation: normalizedConversation,
      prompt
    };
  }

  return {
    content: "模型服务没有返回有效内容。这次消息没有成功发送到模型，请稍后重试，或去“预设”页检查渠道与模型配置。",
    usage: undefined,
    conversation: normalizedConversation,
    prompt
  };
};

app.get("/api/health", (_request, response) => {
  response.json({ ok: true, appName: "LumenTale", time: now() });
});

app.get("/api/bootstrap", (_request, response) => {
  const data = store.snapshot();
  response.json({
    ...data,
    providers: data.providers.map(publicProvider),
    presets: normalizePresetResponse(data)
  });
});

app.get("/api/export", (_request, response) => {
  const data = store.exportSnapshot();
  response.setHeader("content-disposition", "attachment; filename=\"lumentale-backup.json\"");
  response.json({
    ...data,
    exportedAt: now()
  });
});

app.get("/api/system/status", (_request, response) => {
  const data = store.snapshot();
  const activePreset = getActivePreset(data);
  const activeProvider = resolvePresetProvider(data, activePreset);

  response.json({
    ok: true,
    appName: "LumenTale",
    time: now(),
    mode: "local-dev",
    dataRoot: dataDir,
    dataPath: path.join(dataDir, "store.json"),
    providerSecretsPath: store.secretsPath,
    uploadsPath: uploadDir,
    activePreset: activePreset
      ? {
          id: activePreset.id,
          name: activePreset.name,
          model: activePreset.model
        }
      : null,
    activeProvider: activeProvider
      ? {
          id: activeProvider.id,
          name: activeProvider.name,
          baseUrl: activeProvider.baseUrl,
          enabled: activeProvider.enabled
        }
      : null
  });
});

app.get("/api/characters", (_request, response) => {
  response.json(store.snapshot().characters);
});

app.post("/api/characters", async (request, response) => {
  const created = await store.update((data) => {
    const character = {
      id: randomUUID(),
      name: request.body.name || "未命名角色",
      subtitle: request.body.subtitle ?? "",
      description: request.body.description ?? "",
      personality: request.body.personality ?? "",
      scenario: request.body.scenario ?? "",
      promptPrefix: request.body.promptPrefix ?? "",
      promptNotes: request.body.promptNotes ?? "",
      promptSuffix: request.body.promptSuffix ?? "",
      firstMessage: request.body.firstMessage ?? "",
      exampleDialog: request.body.exampleDialog ?? "",
      tags: sanitizeCharacterTags(request.body.tags ?? []),
      avatarColor: request.body.avatarColor ?? "#8fb8c9",
      defaultConversationConfig: normalizeConversationConfigTemplate(request.body.defaultConversationConfig),
      runtime: normalizeRuntimePresentationConfig(request.body.runtime),
      createdAt: now(),
      updatedAt: now()
    };
    data.characters.unshift(character);
    mergeTagLibrary(data, character.tags);
    return character;
  });
  response.status(201).json(created);
});

app.put("/api/characters/:id", async (request, response) => {
  const updated = await store.update((data) => {
    const character = data.characters.find((item) => item.id === request.params.id);
    if (!character) return null;
    if (request.body.tags) {
      request.body.tags = sanitizeCharacterTags(request.body.tags);
    }
    if (request.body.runtime !== undefined) {
      request.body.runtime = normalizeRuntimePresentationConfig(request.body.runtime);
    }
    if (request.body.defaultConversationConfig !== undefined) {
      request.body.defaultConversationConfig = normalizeConversationConfigTemplate(request.body.defaultConversationConfig);
    }
    Object.assign(character, request.body, { id: character.id, updatedAt: now() });
    mergeTagLibrary(data, character.tags);
    return character;
  });

  if (!updated) {
    response.status(404).json({ error: "Character not found." });
    return;
  }
  response.json(updated);
});

app.post("/api/characters/:id/auto-tags", async (request, response) => {
    const updated = await store.update((data) => {
      const character = data.characters.find((item) => item.id === request.params.id);
      if (!character) return null;
      character.tags = suggestCharacterTags(character).slice(0, 6);
      character.updatedAt = now();
      mergeTagLibrary(data, character.tags);
      return character;
    });

  if (!updated) {
    response.status(404).json({ error: "Character not found." });
    return;
  }
  response.json(updated);
});

app.post("/api/characters/:id/translate", async (request, response) => {
  const snapshot = store.snapshot();
  const character = snapshot.characters.find((item) => item.id === request.params.id);
  if (!character) {
    response.status(404).json({ error: "Character not found." });
    return;
  }

  const translated = await maybeTranslateCharacterFields(snapshot, character);
  const updated = await store.update((data) => {
    const target = data.characters.find((item) => item.id === request.params.id);
    if (!target) return null;
    Object.assign(target, translated, { id: target.id, updatedAt: now() });
    return target;
  });

  response.json(updated);
});

app.get("/api/characters/:id/export", (request, response) => {
  const data = store.snapshot();
  const character = data.characters.find((item) => item.id === request.params.id);
  if (!character) {
    response.status(404).json({ error: "Character not found." });
    return;
  }
  response.setHeader(
    "content-disposition",
    `attachment; filename="${encodeURIComponent(character.name)}.character.json"`
  );
  response.json(exportCharacterPayload(data, character));
});

app.delete("/api/characters/:id", async (request, response) => {
  const deleted = await store.update((data) => {
    const character = data.characters.find((item) => item.id === request.params.id);
    if (!character) return null;
    data.characters = data.characters.filter((item) => item.id !== request.params.id);
    data.conversations = data.conversations.filter((item) => item.characterId !== request.params.id);
    return character;
  });

  if (!deleted) {
    response.status(404).json({ error: "Character not found." });
    return;
  }
  response.json({ ok: true, deletedId: deleted.id });
});

app.post("/api/import/character", upload.single("file"), async (request, response) => {
  try {
    if (!request.file) {
      response.status(400).json({ error: "No file uploaded." });
      return;
    }

    const isPng = request.file.originalname.toLowerCase().endsWith(".png");
    const shouldTranslate = String(request.body.translate ?? "false") === "true";
    const payload = isPng
      ? parsePngCharacterCard(request.file.buffer)
      : JSON.parse(request.file.buffer.toString("utf8"));

    let character = normalizeCharacter(payload);
    if (shouldTranslate) {
      character = await maybeTranslateCharacterFields(store.snapshot(), character);
    }
    const importedSource = normalizeImportedCharacterSource({
      name: request.body.sourceName,
      url: request.body.sourceUrl,
      license: request.body.sourceLicense
    });
    if (importedSource) {
      character = {
        ...character,
        source: importedSource
      };
    }
    const created = await store.update((data) => {
      data.characters.unshift(character);
      mergeTagLibrary(data, character.tags);
      return character;
    });
    response.status(201).json(created);
  } catch (error) {
    response.status(400).json({ error: error.message ?? "角色导入失败。" });
  }
});

app.get("/api/worldbooks", (_request, response) => {
  response.json(store.snapshot().worldbooks);
});

app.post("/api/worldbooks", async (request, response) => {
  const created = await store.update((data) => {
    const worldbook = normalizeWorldbook(request.body);
    data.worldbooks.unshift(worldbook);
    return worldbook;
  });
  response.status(201).json(created);
});

app.post("/api/import/worldbook", upload.single("file"), async (request, response) => {
  try {
    const payload = readUploadedJson(request, "worldbook");
    const worldbook = materializeWorldbookForImport(payload);
    const created = await store.update((data) => {
      data.worldbooks ??= [];
      data.worldbooks.unshift(worldbook);
      return worldbook;
    });
    response.status(201).json(created);
  } catch (error) {
    response.status(400).json({ error: error.message ?? "世界书导入失败。" });
  }
});

app.post("/api/import/worldpack", upload.single("file"), async (request, response) => {
  try {
    if (!request.file) {
      throw new Error("No worldpack uploaded.");
    }
    const lowerName = String(request.file.originalname ?? "").toLowerCase();
    const isZipImport =
      request.file.mimetype === "application/zip" ||
      request.file.mimetype === "application/x-zip-compressed" ||
      lowerName.endsWith(".zip");
    const parsedImport = isZipImport
      ? await parseWorldPackArchive(request.file.buffer)
      : { payload: readUploadedJson(request, "worldpack"), assets: new Map() };
    const { payload, importedAssets } = await normalizeImportedWorldPackPayload({
      payload: parsedImport.payload,
      assetMap: parsedImport.assets,
      normalizeRuntimePresentationConfig,
      persistAsset: ({ buffer, originalName, mimeType, kind }) =>
        writeImportedAsset({ buffer, originalName, mimeType, kind }),
      persistFrontendFile: ({ buffer, originalPath }) =>
        writeImportedFrontendFile({ buffer, originalPath })
    });
    const created = await store.update((data) => {
      data.worldbooks ??= [];
      data.worldPacks ??= [];
      data.assets ??= [];

      const importedBooks = Array.isArray(payload.worldbooks) ? payload.worldbooks : [];
      const createdBooks = importedBooks.map((bookPayload) => materializeWorldbookForImport(bookPayload));
      for (const book of createdBooks) {
        data.worldbooks.unshift(book);
      }

      const worldbookIds = createdBooks.length > 0
        ? createdBooks.map((book) => book.id)
        : Array.isArray(payload.worldbookIds)
          ? payload.worldbookIds.filter((id) => data.worldbooks.some((book) => book.id === id))
          : [];
      const activePreset = getActivePreset(data);
      const worldPack = materializeWorldPackForImport(payload, worldbookIds, activePreset?.id ?? "");
      data.worldPacks.unshift(worldPack);
      mergeTagLibrary(data, worldPack.tags);
      for (const asset of importedAssets) {
        data.assets.unshift(asset);
      }
      return worldPack;
    });
    response.status(201).json(created);
  } catch (error) {
    response.status(400).json({ error: error.message ?? "世界包导入失败。" });
  }
});

app.get("/api/worldpacks", (_request, response) => {
  response.json(store.snapshot().worldPacks ?? []);
});

app.post("/api/worldpacks", async (request, response) => {
  const created = await store.update((data) => {
    data.worldPacks ??= [];
    const worldPack = {
      id: randomUUID(),
      name: request.body.name || "新世界",
      subtitle: request.body.subtitle ?? "大型玩法",
      description: request.body.description ?? "",
      tags: request.body.tags ?? [],
      coverColor: request.body.coverColor ?? "#8a7cc6",
      coverUrl: request.body.coverUrl ?? "",
      worldbookIds: request.body.worldbookIds ?? [],
      presetId: request.body.presetId ?? "",
      openingScene: request.body.openingScene ?? "",
      defaultConversationConfig: normalizeConversationConfigTemplate(request.body.defaultConversationConfig),
      runtime: normalizeRuntimePresentationConfig(request.body.runtime),
      createdAt: now(),
      updatedAt: now()
    };
    data.worldPacks.unshift(worldPack);
    mergeTagLibrary(data, worldPack.tags);
    return worldPack;
  });
  response.status(201).json(created);
});

app.put("/api/worldpacks/:id", async (request, response) => {
  const updated = await store.update((data) => {
    const worldPack = data.worldPacks?.find((item) => item.id === request.params.id);
    if (!worldPack) return null;
    if (request.body.runtime !== undefined) {
      request.body.runtime = normalizeRuntimePresentationConfig(request.body.runtime);
    }
    if (request.body.defaultConversationConfig !== undefined) {
      request.body.defaultConversationConfig = normalizeConversationConfigTemplate(request.body.defaultConversationConfig);
    }
    Object.assign(worldPack, request.body, { id: worldPack.id, updatedAt: now() });
    mergeTagLibrary(data, worldPack.tags);
    return worldPack;
  });

  if (!updated) {
    response.status(404).json({ error: "WorldPack not found." });
    return;
  }
  response.json(updated);
});

app.get("/api/worldpacks/:id/export", (request, response) => {
  const data = store.snapshot();
  const worldPack = data.worldPacks?.find((item) => item.id === request.params.id);
  if (!worldPack) {
    response.status(404).json({ error: "WorldPack not found." });
    return;
  }
  const exportAsZip = String(request.query.format ?? "").trim().toLowerCase() === "zip";
  const payload = {
    ...worldPack,
    defaultConversationConfig: worldPack.defaultConversationConfig ?? undefined,
    runtime: worldPack.runtime ?? undefined,
    worldbooks: data.worldbooks.filter((book) => worldPack.worldbookIds.includes(book.id))
  };

  if (!exportAsZip) {
    response.setHeader(
      "content-disposition",
      `attachment; filename="${encodeURIComponent(worldPack.name)}.worldpack.json"`
    );
    response.json(payload);
    return;
  }

  void (async () => {
    const archiveBuffer = await buildWorldPackExportArchive({ payload, uploadDir });
    response.setHeader("content-type", "application/zip");
    response.setHeader(
      "content-disposition",
      `attachment; filename="${encodeURIComponent(worldPack.name)}.worldpack.zip"`
    );
    response.send(archiveBuffer);
  })().catch((error) => {
    response.status(500).json({ error: error.message ?? "世界包导出失败。" });
  });
});

app.delete("/api/worldpacks/:id", async (request, response) => {
  const deleted = await store.update((data) => {
    const worldPack = data.worldPacks?.find((item) => item.id === request.params.id);
    if (!worldPack) return null;
    data.worldPacks = data.worldPacks.filter((item) => item.id !== request.params.id);
    data.conversations = data.conversations.map((conversation) =>
      conversation.worldPackId === request.params.id
        ? { ...conversation, worldPackId: "" }
        : conversation
    );
    return worldPack;
  });

  if (!deleted) {
    response.status(404).json({ error: "WorldPack not found." });
    return;
  }
  response.json({ ok: true, deletedId: deleted.id });
});

app.put("/api/worldbooks/:id", async (request, response) => {
  const updated = await store.update((data) => {
    const worldbook = data.worldbooks.find((item) => item.id === request.params.id);
    if (!worldbook) return null;
    Object.assign(worldbook, request.body, { id: worldbook.id, updatedAt: now() });
    return worldbook;
  });

  if (!updated) {
    response.status(404).json({ error: "Worldbook not found." });
    return;
  }
  response.json(updated);
});

app.get("/api/worldbooks/:id/export", (request, response) => {
  const worldbook = store.snapshot().worldbooks.find((item) => item.id === request.params.id);
  if (!worldbook) {
    response.status(404).json({ error: "Worldbook not found." });
    return;
  }
  response.setHeader(
    "content-disposition",
    `attachment; filename="${encodeURIComponent(worldbook.name)}.worldbook.json"`
  );
  response.json(exportWorldbookPayload(worldbook));
});

app.delete("/api/worldbooks/:id", async (request, response) => {
  const deleted = await store.update((data) => {
    const worldbook = data.worldbooks.find((item) => item.id === request.params.id);
    if (!worldbook) return null;
    data.worldbooks = data.worldbooks.filter((item) => item.id !== request.params.id);
    data.worldPacks = (data.worldPacks ?? []).map((pack) => ({
      ...pack,
      worldbookIds: pack.worldbookIds?.filter((id) => id !== request.params.id) ?? []
    }));
    return worldbook;
  });

  if (!deleted) {
    response.status(404).json({ error: "Worldbook not found." });
    return;
  }
  response.json({ ok: true, deletedId: deleted.id });
});

app.get("/api/conversations", (_request, response) => {
  response.json(store.snapshot().conversations);
});

app.post("/api/import/conversation", upload.single("file"), async (request, response) => {
  try {
    const payload = readUploadedJson(request, "conversation");
    if (!Array.isArray(payload.messages)) {
      throw new Error("聊天文件缺少 messages 列表。");
    }

    const created = await store.update((data) => {
      const importedCharacterName = String(payload.character?.name ?? "").trim();
      const importedWorldPackName = String(payload.worldPack?.name ?? "").trim();
      const importedPreset = resolveImportedConversationPreset(data, payload.conversationConfig);
      const matchedCharacter = importedCharacterName
        ? data.characters.find((item) => item.name === importedCharacterName) ?? null
        : null;
      const matchedWorldPack = matchedCharacter
        ? null
        : importedWorldPackName
          ? data.worldPacks?.find((item) => item.name === importedWorldPackName) ?? null
          : null;
      const messages = normalizeImportedConversationMessages(payload.messages);

      const conversation = {
        id: randomUUID(),
        title: String(payload.title ?? "").trim() || importedCharacterName || importedWorldPackName || "导入聊天",
        characterId: matchedCharacter?.id ?? "",
        worldPackId: matchedWorldPack?.id ?? "",
        customAvatarUrl: "",
        userAvatarUrl: "",
        showUserAvatar: false,
        backgroundUrl: "",
        presetId: importedPreset?.id ?? "",
        providerId: importedPreset?.providerId ?? "",
        model: String(payload.conversationConfig?.model ?? importedPreset?.model ?? "").trim(),
        temperature: clamp(payload.conversationConfig?.temperature, 0, 1, importedPreset?.temperature ?? 0.7),
        topP: clamp(payload.conversationConfig?.topP, 0, 1, importedPreset?.topP ?? 0.9),
        maxTokens: clamp(payload.conversationConfig?.maxTokens, 64, 8192, importedPreset?.maxTokens ?? 1024),
        frequencyPenalty: clamp(payload.conversationConfig?.frequencyPenalty, -2, 2, importedPreset?.frequencyPenalty ?? 0),
        presencePenalty: clamp(payload.conversationConfig?.presencePenalty, -2, 2, importedPreset?.presencePenalty ?? 0),
        promptPrefix: String(payload.conversationConfig?.promptPrefix ?? "").trim(),
        promptNotes: String(payload.conversationConfig?.promptNotes ?? "").trim(),
        promptSuffix: String(payload.conversationConfig?.promptSuffix ?? "").trim(),
        messages,
        summary: normalizeImportedConversationSummary(payload.summary),
        runtimeState: normalizeConversationRuntimeState(payload.runtimeState),
        memoryItems: normalizeImportedConversationMemoryItems(payload.memoryItems),
        contextSettings: normalizeContextSettings(payload.contextSettings),
        createdAt: String(payload.createdAt ?? now()),
        updatedAt: String(payload.updatedAt ?? now())
      };

      const normalizedConversation = normalizeConversationState(conversation);
      data.conversations.unshift(normalizedConversation);
      return normalizedConversation;
    });

    response.status(201).json(created);
  } catch (error) {
    response.status(400).json({ error: error.message ?? "聊天导入失败。" });
  }
});

app.get("/api/conversations/:id/export", (request, response) => {
  const data = store.snapshot();
  const conversation = data.conversations.find((item) => item.id === request.params.id);
  if (!conversation) {
    response.status(404).json({ error: "Conversation not found." });
    return;
  }
  response.setHeader(
    "content-disposition",
    `attachment; filename="${encodeURIComponent(conversation.title || "conversation")}.conversation.json"`
  );
  response.json(exportConversationPayload(data, conversation));
});

app.get("/api/conversations/:id/prompt", (request, response) => {
  const data = store.snapshot();
  const conversation = data.conversations.find((item) => item.id === request.params.id);
  if (!conversation) {
    response.status(404).json({ error: "Conversation not found." });
    return;
  }
  const character = data.characters.find((item) => item.id === conversation.characterId);
  const prompt = buildPromptContext(data, character, conversation);
  response.json({
    character,
    worldPack: prompt.worldPack,
    activeEntries: prompt.activeEntries,
    memoryItemsUsed: prompt.memoryItemsUsed,
    summary: prompt.summary,
    contextSettings: prompt.contextSettings,
    messages: prompt.messages,
    approxTokens: prompt.approxTokens,
    budget: prompt.budget,
    droppedMessageCount: prompt.droppedMessageCount,
    preset: resolveConversationPreset(data, conversation)
  });
});

app.get("/api/conversations/:id/context", (request, response) => {
  const data = store.snapshot();
  const conversation = data.conversations.find((item) => item.id === request.params.id);
  if (!conversation) {
    response.status(404).json({ error: "Conversation not found." });
    return;
  }
  const character = data.characters.find((item) => item.id === conversation.characterId);
  const prompt = buildPromptContext(data, character, conversation);
  response.json({
    conversation: normalizeConversationState(conversation),
    character,
    worldPack: prompt.worldPack,
    activeEntries: prompt.activeEntries,
    memoryItemsUsed: prompt.memoryItemsUsed,
    summary: prompt.summary,
    contextSettings: prompt.contextSettings,
    messages: prompt.messages,
    approxTokens: prompt.approxTokens,
    budget: prompt.budget,
    droppedMessageCount: prompt.droppedMessageCount
  });
});

app.post("/api/conversations", async (request, response) => {
  const data = store.snapshot();
  const characterId = String(request.body.characterId ?? "").trim();
  const worldPackId = String(request.body.worldPackId ?? "").trim();

  if ((characterId && worldPackId) || (!characterId && !worldPackId)) {
    response.status(400).json({ error: "请选择角色卡或世界中的一个。" });
    return;
  }

  const character = characterId ? data.characters.find((item) => item.id === characterId) : null;
  const worldPack = worldPackId ? data.worldPacks?.find((item) => item.id === worldPackId) : null;

  if (characterId && !character) {
    response.status(404).json({ error: "Character not found." });
    return;
  }
  if (worldPackId && !worldPack) {
    response.status(404).json({ error: "World not found." });
    return;
  }

  const activePreset = getActivePreset(data);
  const selectedPreset =
    data.presets.find((preset) => preset.id === String(request.body.presetId ?? "").trim()) ??
    activePreset;
  const runtime = worldPack?.runtime ?? character?.runtime;
  const hasRuntimeIntro =
    runtime?.runtimeIntro?.enabled === true && Boolean(String(runtime?.runtimeIntro?.entryHtml ?? "").trim());
  const starterMessage = character?.firstMessage || worldPack?.openingScene || "";
  const resolvedConfig = resolveConversationConfigTemplate({
    data,
    requestBody: request.body,
    character,
    worldPack,
    selectedPreset
  });

  const created = await store.update((mutable) => {
      const conversation = {
        id: randomUUID(),
        title: request.body.title || (character ? `与${character.name}的新聊天` : worldPack?.name ?? "新世界会话"),
      characterId,
      worldPackId,
      customAvatarUrl: resolvedConfig.customAvatarUrl ?? "",
      userAvatarUrl: resolvedConfig.userAvatarUrl ?? "",
      showUserAvatar: resolvedConfig.showUserAvatar === true,
      backgroundUrl: resolvedConfig.backgroundUrl ?? "",
      presetId: resolvedConfig.presetId ?? "",
      providerId: resolvedConfig.providerId ?? "",
      model: resolvedConfig.model ?? "",
      temperature: resolvedConfig.temperature ?? 0.7,
      topP: resolvedConfig.topP ?? 0.9,
      maxTokens: resolvedConfig.maxTokens ?? 1024,
      frequencyPenalty: resolvedConfig.frequencyPenalty ?? 0,
      presencePenalty: resolvedConfig.presencePenalty ?? 0,
      promptPrefix: resolvedConfig.promptPrefix ?? "",
      promptNotes: resolvedConfig.promptNotes ?? "",
      promptSuffix: resolvedConfig.promptSuffix ?? "",
      summary: undefined,
      runtimeState: {
        phase: hasRuntimeIntro ? "intro" : "chat",
        introResultText: "",
        enteredChatAt: hasRuntimeIntro ? "" : now()
      },
      memoryItems: [],
      contextSettings: normalizeContextSettings(resolvedConfig.contextSettings),
      messages: starterMessage
        ? [
            {
              id: randomUUID(),
              role: "assistant",
              content: starterMessage,
              createdAt: now()
            }
          ]
        : [],
      createdAt: now(),
      updatedAt: now()
    };
      const normalizedConversation = normalizeConversationState(conversation);
      mutable.conversations.unshift(normalizedConversation);
      return normalizedConversation;
    });
  response.status(201).json(created);
});

app.patch("/api/conversations/:id", async (request, response) => {
  const updated = await store.update((data) => {
    const conversation = data.conversations.find((item) => item.id === request.params.id);
    if (!conversation) return null;
    const normalizedConversation = normalizeConversationState(conversation);
    normalizedConversation.title = request.body.title?.trim() || normalizedConversation.title;
    if (request.body.presetId !== undefined) {
      normalizedConversation.presetId = String(request.body.presetId ?? "");
    }
    if (request.body.providerId !== undefined) {
      normalizedConversation.providerId = String(request.body.providerId ?? "");
    }
    if (request.body.model !== undefined) {
      normalizedConversation.model = String(request.body.model ?? "").trim();
    }
    if (request.body.customAvatarUrl !== undefined) {
      normalizedConversation.customAvatarUrl = String(request.body.customAvatarUrl ?? "");
    }
    if (request.body.userAvatarUrl !== undefined) {
      normalizedConversation.userAvatarUrl = String(request.body.userAvatarUrl ?? "");
    }
    if (request.body.showUserAvatar !== undefined) {
      normalizedConversation.showUserAvatar = Boolean(request.body.showUserAvatar);
    }
    if (request.body.backgroundUrl !== undefined) {
      normalizedConversation.backgroundUrl = String(request.body.backgroundUrl ?? "");
    }
    if (request.body.temperature !== undefined) {
      normalizedConversation.temperature = clamp(request.body.temperature, 0, 1, normalizedConversation.temperature ?? 0.7);
    }
    if (request.body.topP !== undefined) {
      normalizedConversation.topP = clamp(request.body.topP, 0, 1, normalizedConversation.topP ?? 0.9);
    }
    if (request.body.maxTokens !== undefined) {
      normalizedConversation.maxTokens = clamp(request.body.maxTokens, 64, 8192, normalizedConversation.maxTokens ?? 1024);
    }
    if (request.body.promptPrefix !== undefined) {
      normalizedConversation.promptPrefix = String(request.body.promptPrefix ?? "").trim();
    }
    if (request.body.promptNotes !== undefined) {
      normalizedConversation.promptNotes = String(request.body.promptNotes ?? "").trim();
    }
    if (request.body.promptSuffix !== undefined) {
      normalizedConversation.promptSuffix = String(request.body.promptSuffix ?? "").trim();
    }
    if (request.body.frequencyPenalty !== undefined) {
      normalizedConversation.frequencyPenalty = clamp(request.body.frequencyPenalty, -2, 2, normalizedConversation.frequencyPenalty ?? 0);
    }
    if (request.body.presencePenalty !== undefined) {
      normalizedConversation.presencePenalty = clamp(request.body.presencePenalty, -2, 2, normalizedConversation.presencePenalty ?? 0);
    }
    if (request.body.contextSettings !== undefined) {
      normalizedConversation.contextSettings = normalizeContextSettings({
        ...(normalizedConversation.contextSettings ?? normalizeContextSettings()),
        ...(request.body.contextSettings ?? {})
      });
    }
    if (request.body.summary !== undefined) {
      normalizedConversation.summary = normalizeConversationSummary(request.body.summary);
    }
    if (request.body.runtimeState !== undefined) {
      normalizedConversation.runtimeState = normalizeConversationRuntimeState({
        ...(normalizedConversation.runtimeState ?? {}),
        ...(request.body.runtimeState ?? {})
      });
      if (normalizedConversation.runtimeState.phase === "chat" && !normalizedConversation.runtimeState.enteredChatAt) {
        normalizedConversation.runtimeState.enteredChatAt = now();
      }
    }
    normalizedConversation.updatedAt = now();
    Object.assign(conversation, normalizedConversation);
    return conversation;
  });

  if (!updated) {
    response.status(404).json({ error: "Conversation not found." });
    return;
  }
  response.json(updated);
});

app.delete("/api/conversations/:id", async (request, response) => {
  const deleted = await store.update((data) => {
    const conversation = data.conversations.find((item) => item.id === request.params.id);
    if (!conversation) return null;
    data.conversations = data.conversations.filter((item) => item.id !== request.params.id);
    return conversation;
  });

  if (!deleted) {
    response.status(404).json({ error: "Conversation not found." });
    return;
  }
  response.json({ ok: true, deletedId: deleted.id });
});

app.patch("/api/conversations/:id/messages/:messageId", async (request, response) => {
  const updated = await store.update((data) => {
    const conversation = data.conversations.find((item) => item.id === request.params.id);
    if (!conversation) return null;
    const message = conversation.messages.find((item) => item.id === request.params.messageId);
    if (!message) return null;
    message.content = request.body.content ?? message.content;
    message.updatedAt = now();
    conversation.updatedAt = now();
    return conversation;
  });

  if (!updated) {
    response.status(404).json({ error: "Message not found." });
    return;
  }
  response.json(updated);
});

app.delete("/api/conversations/:id/messages/:messageId", async (request, response) => {
  const updated = await store.update((data) => {
    const conversation = data.conversations.find((item) => item.id === request.params.id);
    if (!conversation) return null;
    const before = conversation.messages.length;
    conversation.messages = conversation.messages.filter((item) => item.id !== request.params.messageId);
    if (conversation.messages.length === before) return null;
    conversation.updatedAt = now();
    return conversation;
  });

  if (!updated) {
    response.status(404).json({ error: "Message not found." });
    return;
  }
  response.json(updated);
});

app.post("/api/conversations/:id/regenerate", async (request, response) => {
  const data = store.data;
  const conversation = data.conversations.find((item) => item.id === request.params.id);
  if (!conversation) {
    response.status(404).json({ error: "Conversation not found." });
    return;
  }

  for (let index = conversation.messages.length - 1; index >= 0; index -= 1) {
    if (conversation.messages[index].role === "assistant") {
      conversation.messages.splice(index, 1);
      break;
    }
  }

  Object.assign(conversation, normalizeConversationState(conversation));
  const character = data.characters.find((item) => item.id === conversation.characterId);
  const reply = await generateAssistantReply({ data, conversation, character });
  Object.assign(conversation, reply.conversation ?? conversation);
  const assistantMessage = {
    id: randomUUID(),
    role: "assistant",
    content: reply.content,
    usage: reply.usage,
    createdAt: now()
  };
  conversation.messages.push(assistantMessage);
  conversation.updatedAt = now();
  await store.save();

  response.status(201).json({ assistantMessage, conversation });
});

app.post("/api/conversations/:id/messages", async (request, response) => {
  const userMessage = {
    id: randomUUID(),
    role: "user",
    content: request.body.content ?? "",
    createdAt: now()
  };

  const data = store.data;
  const conversation = data.conversations.find((item) => item.id === request.params.id);
  if (!conversation) {
    response.status(404).json({ error: "Conversation not found." });
    return;
  }

  Object.assign(conversation, normalizeConversationState(conversation));
  const character = data.characters.find((item) => item.id === conversation.characterId);

  conversation.messages.push(userMessage);
  conversation.updatedAt = now();

  const reply = await generateAssistantReply({ data, conversation, character });
  Object.assign(conversation, reply.conversation ?? conversation);

  const assistantMessage = {
    id: randomUUID(),
    role: "assistant",
    content: reply.content,
    usage: reply.usage,
    createdAt: now()
  };
  conversation.messages.push(assistantMessage);
  conversation.updatedAt = now();
  await store.save();

  response.status(201).json({ userMessage, assistantMessage, conversation });
});

app.patch("/api/conversations/:id/memory/:memoryId", async (request, response) => {
  const updated = await store.update((data) => {
    const conversation = data.conversations.find((item) => item.id === request.params.id);
    if (!conversation) return null;
    Object.assign(conversation, normalizeConversationState(conversation));
    const memoryItem = (conversation.memoryItems ?? []).find((item) => item.id === request.params.memoryId);
    if (!memoryItem) return null;
    if (request.body.content !== undefined) {
      const content = String(request.body.content ?? "").trim();
      if (!content) {
        throw new Error("记忆内容不能为空。");
      }
      memoryItem.content = content;
    }
    if (request.body.type !== undefined && memoryTypeOptions.has(String(request.body.type ?? "").trim())) {
      memoryItem.type = String(request.body.type).trim();
    }
    if (request.body.pinned !== undefined) {
      memoryItem.pinned = Boolean(request.body.pinned);
    }
    if (request.body.disabled !== undefined) {
      memoryItem.disabled = Boolean(request.body.disabled);
    }
    memoryItem.updatedAt = now();
    conversation.updatedAt = now();
    return conversation;
  });

  if (!updated) {
    response.status(404).json({ error: "Conversation or memory item not found." });
    return;
  }

  response.json(updated);
});

app.delete("/api/conversations/:id/memory/:memoryId", async (request, response) => {
  const updated = await store.update((data) => {
    const conversation = data.conversations.find((item) => item.id === request.params.id);
    if (!conversation) return null;
    Object.assign(conversation, normalizeConversationState(conversation));
    const before = conversation.memoryItems?.length ?? 0;
    conversation.memoryItems = (conversation.memoryItems ?? []).filter((item) => item.id !== request.params.memoryId);
    if ((conversation.memoryItems?.length ?? 0) === before) {
      return null;
    }
    conversation.updatedAt = now();
    return conversation;
  });

  if (!updated) {
    response.status(404).json({ error: "Conversation or memory item not found." });
    return;
  }

  response.json(updated);
});

app.get("/api/presets", (_request, response) => {
  const data = store.snapshot();
  response.json({
    providers: data.providers.map(publicProvider),
    presets: normalizePresetResponse(data)
  });
});

app.put("/api/presets", async (request, response) => {
  try {
    const updated = await store.update((data) => {
      if (request.body.providers) {
        data.providers = request.body.providers.map((provider) => {
          const existing = data.providers.find((item) => item.id === provider.id);
          return normalizeProvider({
            ...provider,
            apiKey: normalizeProviderSecret(provider, existing)
          });
        });
      }
      data.presets = normalizePresetSet(data, request.body.presets ?? data.presets);
      return {
        providers: data.providers.map(publicProvider),
        presets: normalizePresetResponse(data)
      };
    });
    response.json(updated);
  } catch (error) {
    response.status(400).json({ error: error.message ?? "保存预设失败。" });
  }
});

app.post("/api/providers/models", async (request, response) => {
  const snapshot = store.snapshot();
  const existing = snapshot.providers.find((item) => item.id === request.body.provider?.id);
  const provider = {
    ...(existing ?? {}),
    ...(request.body.provider ?? {}),
    apiKey: normalizeProviderSecret(request.body.provider ?? {}, existing)
  };

  try {
    const models = await listProviderModels(provider);
    response.json({ models });
  } catch (error) {
    response.status(400).json({ error: error.message ?? "读取模型列表失败。" });
  }
});

app.post("/api/providers/test-chat", async (request, response) => {
  const snapshot = store.snapshot();
  const existing = snapshot.providers.find((item) => item.id === request.body.provider?.id);
  const provider = normalizeProvider({
    ...(existing ?? {}),
    ...(request.body.provider ?? {}),
    apiKey: normalizeProviderSecret(request.body.provider ?? {}, existing)
  });

  const model =
    String(request.body.model ?? "").trim() ||
    String(
      snapshot.presets.find((preset) =>
        (preset.providerId === provider.id || preset.providerName === provider.name) && preset.model
      )?.model ?? ""
    ).trim();

  try {
    const text = await callOpenAICompatible({
      provider,
      preset: {
        model,
        temperature: 0.2,
        topP: 1,
        maxTokens: 80,
        frequencyPenalty: 0,
        presencePenalty: 0
      },
      messages: [{ role: "user", content: request.body.prompt ?? "请只回复：已连接。" }]
    });
    response.json({ ok: true, model, text });
  } catch (error) {
    response.status(400).json({
      ok: false,
      model,
      error: error.message ?? "模型测试失败。"
    });
  }
});

app.get("/api/explore/search", async (request, response) => {
  try {
    const snapshot = store.snapshot();
    const result = await searchLocalExploreEntries(snapshot, {
      query: String(request.query.q ?? ""),
      source: String(request.query.source ?? "all"),
      page: Number(request.query.page ?? 1),
      perPage: Number(request.query.perPage ?? request.query.per_page ?? 24),
      selectedTags: normalizeTags(String(request.query.tags ?? "")),
      excludedTags: normalizeTags(String(request.query.excludeTags ?? ""))
    });
    const discoveredTags = [
      ...(result.availableTags ?? []),
      ...(result.items ?? []).flatMap((item) => item.tags ?? [])
    ];
    if (discoveredTags.length > 0) {
      await store.update((data) => {
        const changed = mergeTagLibrary(data, discoveredTags);
        return changed ? true : null;
      });
    }
    response.json(result);
  } catch (error) {
    response.status(400).json({ error: error.message ?? "探索搜索失败。" });
  }
});

app.get("/api/explore/items/:source/:id", async (request, response) => {
  try {
    const snapshot = store.snapshot();
    const detail = await applyExploreLocalization(
      snapshot,
      await getLocalExploreDetail(snapshot, request.params.source, request.params.id)
    );
    if (detail?.item?.tags?.length) {
      await store.update((data) => {
        const changed = mergeTagLibrary(data, detail.item.tags);
        return changed ? true : null;
      });
    }
    response.json(detail);
  } catch (error) {
    response.status(400).json({ error: error.message ?? "读取探索详情失败。" });
  }
});

app.post("/api/explore/items/:source/:id/translate", async (request, response) => {
  response.status(403).json({ error: "探索库为只读公共内容，不支持在界面内翻译或修改。" });
});

app.get("/api/explore/image/remote/:hash", async (request, response) => {
  response.status(404).end();
});

app.get("/api/explore/image/source/:source/:id", async (request, response) => {
  try {
    const source = request.params.source;
    const id = request.params.id;
    const diskPath = getLocalExploreDiskImagePath(source, id);
    const buffer = await fs.readFile(diskPath);
    response.setHeader("cache-control", "public, max-age=1800");
    response.setHeader("content-type", "image/webp");
    response.send(buffer);
  } catch {
    response.status(404).end();
  }
});

app.get("/api/explore/image/library/:source/:id", async (request, response) => {
  try {
    const source = request.params.source;
    const id = request.params.id;
    const diskPath = getLocalExploreDiskImagePath(source, id);
    const buffer = await fs.readFile(diskPath);
    response.setHeader("cache-control", "public, max-age=1800");
    response.setHeader("content-type", "image/webp");
    response.send(buffer);
  } catch {
    response.status(404).end();
  }
});

app.post("/api/explore/items/:source/:id/import", async (request, response) => {
  try {
    const source = request.params.source;
    const id = request.params.id;
    const snapshot = store.snapshot();
    const detail = await getLocalExploreDetail(snapshot, source, id);
    const explorePayload = await loadExploreImportPayloadWithFallback({
      entry: detail.localEntry,
      source,
      id
    });
    const sourceUrl = String(explorePayload.sourceInfo?.url ?? detail.item.sourceUrl ?? "").trim();
    const existingCharacter = (snapshot.characters ?? []).find((item) => item.source?.url === sourceUrl);
    if (existingCharacter) {
      response.json({ type: "character", item: existingCharacter, alreadyImported: true });
      return;
    }
    const existingWorldbook = (snapshot.worldbooks ?? []).find((item) => item.source?.url === sourceUrl);
    if (existingWorldbook) {
      response.json({ type: "worldbook", item: existingWorldbook, alreadyImported: true });
      return;
    }

    if (detail.item.type === "worldbook" && isExplicitWorldbookPayload(explorePayload.detail)) {
      const worldbook = {
        ...normalizeWorldbook(explorePayload.detail),
        source: {
          name: detail.item.sourceLabel || detail.item.source,
          url: sourceUrl,
          license: detail.item.license || explorePayload.sourceInfo?.license || undefined
        }
      };
      const created = await store.update((data) => {
        data.worldbooks.unshift(worldbook);
        return worldbook;
      });
      response.status(201).json({ type: "worldbook", item: created, alreadyImported: false });
      return;
    }

    let localAvatarUrl = "";
    if (explorePayload.cardBuffer) {
      localAvatarUrl = await saveBufferToUploads(
        explorePayload.cardBuffer,
        explorePayload.cardContentType,
        `${detail.item.name || "explore-character"}.png`
      );
    } else if (explorePayload.item.imageUrl || explorePayload.item.thumbnailUrl) {
      const remoteImageUrl = explorePayload.item.imageUrl || explorePayload.item.thumbnailUrl;
      const imageResponse = await fetchWithTimeout(remoteImageUrl, {}, 15000);
      if (!imageResponse.ok) {
        throw new Error("远程图片不可用或网络异常，无法完成导入。");
      }
      const imageBuffer = Buffer.from(await imageResponse.arrayBuffer());
      localAvatarUrl = await saveBufferToUploads(
        imageBuffer,
        imageResponse.headers.get("content-type") ?? "",
        `${detail.item.name || "explore-character"}`
      );
    }

    const characterPayload = {
      spec:
        explorePayload.detail?.spec ??
        explorePayload.detail?.definition?.spec ??
        explorePayload.detail?.data?.spec ??
        undefined,
      ...(explorePayload.detail?.definition ?? explorePayload.detail?.data ?? explorePayload.detail ?? {}),
      name: explorePayload.item?.name || detail.item.name,
      description:
        explorePayload.detail?.description ??
        explorePayload.detail?.definition?.description ??
        explorePayload.detail?.data?.description ??
        detail.detail.description,
      first_mes:
        explorePayload.detail?.first_mes ??
        explorePayload.detail?.firstMessage ??
        explorePayload.detail?.definition?.first_mes ??
        explorePayload.detail?.data?.first_mes ??
        detail.detail.firstMessage,
      personality:
        explorePayload.detail?.personality ??
        explorePayload.detail?.definition?.personality ??
        explorePayload.detail?.data?.personality ??
        detail.detail.personality,
      scenario:
        explorePayload.detail?.scenario ??
        explorePayload.detail?.definition?.scenario ??
        explorePayload.detail?.data?.scenario ??
        detail.detail.scenario,
      creator_notes:
        explorePayload.detail?.creator_notes ??
        detail.item.author ??
        detail.item.sourceLabel ??
        "",
      tags: detail.item.tags
    };

    const character = {
      ...normalizeCharacter(characterPayload),
        name: explorePayload.item?.name || detail.item.name,
      source: {
        name: detail.item.sourceLabel || detail.item.source,
        url: sourceUrl,
        license: detail.item.license || explorePayload.sourceInfo?.license || undefined
      },
      avatarUrl: localAvatarUrl
    };

    const created = await store.update((data) => {
      data.characters.unshift(character);
      return character;
    });
    response.status(201).json({ type: "character", item: created, alreadyImported: false });
  } catch (error) {
    response.status(400).json({ error: error.message ?? "探索导入失败。" });
  }
});

app.get("/api/assets", (_request, response) => {
  response.json(store.snapshot().assets ?? []);
});

app.post("/api/assets", upload.single("file"), async (request, response) => {
  if (!request.file) {
    response.status(400).json({ error: "No file uploaded." });
    return;
  }
  if (!request.file.mimetype.startsWith("image/")) {
    response.status(400).json({ error: "Only image uploads are supported." });
    return;
  }

  const ext = extensionByMime[request.file.mimetype] ?? (path.extname(request.file.originalname).toLowerCase() || ".png");
  const fileName = `${randomUUID()}${ext}`;
  await fs.mkdir(uploadDir, { recursive: true });
  await fs.writeFile(path.join(uploadDir, fileName), request.file.buffer);

  const asset = {
    id: randomUUID(),
    name: request.file.originalname,
    displayName: displayNameForUpload(request.file.originalname),
    kind: request.body.kind ?? "image",
    mimeType: request.file.mimetype,
    size: request.file.size,
    url: `/uploads/${fileName}`,
    createdAt: now()
  };

  const created = await store.update((data) => {
    data.assets ??= [];
    data.assets.unshift(asset);
    return asset;
  });
  response.status(201).json(created);
});

app.post("/api/import/backup", upload.single("file"), async (request, response) => {
  try {
    const payload = readUploadedJson(request, "backup");
    const requiredArrays = ["characters", "worldbooks", "worldPacks", "conversations", "providers", "presets", "assets"];
    for (const key of requiredArrays) {
      if (!Array.isArray(payload[key])) {
        throw new Error(`备份文件缺少 ${key} 列表。`);
      }
    }
    const backupPath = await backupStoreFile();
    const nextData = {
      meta: {
        ...(payload.meta ?? {}),
        appName: payload.meta?.appName ?? "LumenTale",
        version: payload.meta?.version ?? "0.1.0",
        importedAt: now()
      },
      characters: payload.characters,
      worldbooks: payload.worldbooks,
      worldPacks: payload.worldPacks,
      conversations: payload.conversations,
      providers: payload.providers,
      presets: payload.presets,
      assets: payload.assets
    };
    const imported = await store.replace(nextData);
    response.json({
      ok: true,
      backupPath,
      counts: {
        characters: imported.characters.length,
        worldbooks: imported.worldbooks.length,
        worldPacks: imported.worldPacks.length,
        conversations: imported.conversations.length,
        assets: imported.assets.length
      }
    });
  } catch (error) {
    response.status(400).json({ error: error.message ?? "备份导入失败。" });
  }
});

app.delete("/api/assets/:id", async (request, response) => {
  const snapshot = store.snapshot();
  const asset = (snapshot.assets ?? []).find((item) => item.id === request.params.id);
  if (!asset) {
    response.status(404).json({ error: "Asset not found." });
    return;
  }

  const referencedUrls = collectReferencedAssetUrls(snapshot);
  if (referencedUrls.has(asset.url)) {
    response.status(400).json({ error: "这个图片仍在被角色、世界或聊天引用，暂时不能删除。" });
    return;
  }

  await removeUploadFile(asset.url);
  await store.update((data) => {
    data.assets = (data.assets ?? []).filter((item) => item.id !== request.params.id);
    return true;
  });

  response.json({ ok: true, deletedId: asset.id });
});

app.post("/api/maintenance/cleanup-empty-conversations", async (_request, response) => {
  let deletedIds = [];
  await store.update((data) => {
    const emptyConversations = (data.conversations ?? []).filter((conversation) => (conversation.messages ?? []).length === 0);
    deletedIds = emptyConversations.map((conversation) => conversation.id);
    data.conversations = (data.conversations ?? []).filter((conversation) => !deletedIds.includes(conversation.id));
    return true;
  });

  response.json({ ok: true, deletedCount: deletedIds.length, deletedIds });
});

app.post("/api/maintenance/cleanup-unused-assets", async (_request, response) => {
  const snapshot = store.snapshot();
  const referencedUrls = collectReferencedAssetUrls(snapshot);
  const removableAssets = (snapshot.assets ?? []).filter((asset) => !referencedUrls.has(asset.url));

  for (const asset of removableAssets) {
    await removeUploadFile(asset.url);
  }

  await store.update((data) => {
    data.assets = (data.assets ?? []).filter((asset) => referencedUrls.has(asset.url));
    return true;
  });

  response.json({
    ok: true,
    deletedCount: removableAssets.length,
    deletedIds: removableAssets.map((asset) => asset.id)
  });
});

app.use((error, _request, response, _next) => {
  response.status(400).json({ error: error.message ?? "Unexpected error." });
});

await store.init();
await loadExploreManifest();
app.listen(port, () => {
  console.log(`LumenTale API listening on http://localhost:${port}`);
});
