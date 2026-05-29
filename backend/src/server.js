import "dotenv/config";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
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
  parsePngCharacterCard,
  suggestCharacterTags
} from "./importers.js";
import {
  buildCardDisplayFields,
  buildSourceInfo,
  collectImportedSourceUrls,
  normalizeExploreBaseUrl
} from "./explore-catalog.js";
import { getCanonicalTagList, normalizeTagLibrary, normalizeTags } from "./tag-library.js";
import {
  builtinExploreSources,
  fetchExploreImportPayload,
  fetchExploreImageAsset,
  fetchExploreItemDetail,
  isExplicitWorldbookPayload,
  searchExploreItems
} from "./explore.js";
import {
  buildExploreRepositoryRelativePath,
  exploreLibraryImagesPath,
  exploreLibraryIndexPath,
  exploreLibraryCardsPath,
  exploreLibraryVersion,
  readAllExploreCards,
  readExploreCardRecord,
  readExploreCardRecordByFile,
  readExploreLibraryIndex,
  rebuildExploreLibraryIndex,
  resolveExploreCardDiskPath,
  resolveExploreImageDiskPath
} from "./explore-library.js";
import { normalizeImportedCharacterSource } from "./charavault-test-utils.js";
import yazl from "yazl";
import yauzl from "yauzl-promise";
import {
  bufferFromStream,
  buildWorldPackExportArchive,
  inferMimeTypeFromPath,
  normalizeImportedWorldPackPayload,
  parseWorldPackArchive
} from "./worldpack-package.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(__dirname, "..");
const projectRoot = path.resolve(rootDir, "..");
const configuredDataDir = String(process.env.LUMENTALE_DATA_DIR ?? "").trim();
const dataDir = configuredDataDir ? path.resolve(rootDir, configuredDataDir) : resolveDefaultUserDataDir("LumenTale");
const legacyDataDir = path.resolve(rootDir, "data");
const exploreBaseUrl = normalizeExploreBaseUrl(process.env.LUMENTALE_EXPLORE_BASE_URL ?? "");
const port = Number(process.env.PORT ?? 8787);
const shouldServeFrontend = String(process.env.LUMENTALE_SERVE_FRONTEND ?? "").trim() === "1";
const frontendDistDir = path.join(projectRoot, "frontend", "dist");

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
const store = new JsonStore(dataDir, { legacyDataDir: configuredDataDir ? null : legacyDataDir });

app.use(cors({ origin: true }));
app.use(express.json({ limit: "4mb" }));
app.use("/uploads", express.static(path.join(dataDir, "uploads")));
app.use("/runtime-frontends", express.static(path.join(dataDir, "runtime-frontends")));
app.use("/fixtures", express.static(path.join(rootDir, "fixtures")));
if (shouldServeFrontend) {
  app.use(express.static(frontendDistDir));
}

const publicProvider = (provider) => ({
  ...normalizeProvider(provider),
  importedModels: Array.isArray(provider?.importedModels)
    ? provider.importedModels
        .map((model) => ({
          id: String(model?.id ?? "").trim(),
          label: String(model?.label ?? "").trim(),
          ownedBy: String(model?.ownedBy ?? "").trim()
        }))
        .filter((model) => model.id)
    : [],
  status: provider?.enabled === false
    ? {
        state: "disabled",
        message: "渠道未启用",
        checkedAt: String(provider?.status?.checkedAt ?? "").trim()
      }
    : {
        state:
          String(provider?.status?.state ?? "").trim() === "ok" ||
          String(provider?.status?.state ?? "").trim() === "error" ||
          String(provider?.status?.state ?? "").trim() === "unknown"
            ? String(provider.status.state).trim()
            : "unknown",
        message: String(provider?.status?.message ?? "").trim(),
        checkedAt: String(provider?.status?.checkedAt ?? "").trim()
      },
  apiKey: String(provider?.apiKey ?? "")
});

const uploadDir = path.join(dataDir, "uploads");
const runtimeFrontendDir = path.join(dataDir, "runtime-frontends");
const importSourceRootDir = path.join(dataDir, "import-sources");
const importCharacterSourceDir = path.join(importSourceRootDir, "characters");
const importWorldbookSourceDir = path.join(importSourceRootDir, "worldbooks");
const backupDir = path.join(dataDir, "backups");
const exploreCacheDir = path.join(rootDir, "fixtures", "explore-cache");
const exploreFullDir = exploreLibraryImagesPath;
const exploreIndexPath = exploreLibraryIndexPath;
const sourceRootDir = path.join(projectRoot, "source");
const execFileAsync = promisify(execFile);
const sourceRepositoryOwner = String(process.env.LUMENTALE_SOURCE_REPO_OWNER ?? "lovodllt").trim() || "lovodllt";
const sourceRepositoryName = String(process.env.LUMENTALE_SOURCE_REPO_NAME ?? "LumenTale").trim() || "LumenTale";
const sourceRepositoryBranch = String(process.env.LUMENTALE_SOURCE_REPO_BRANCH ?? "main").trim() || "main";
const cardRepositoryOwner = String(process.env.LUMENTALE_CARD_REPO_OWNER ?? "lovodllt").trim() || "lovodllt";
const cardRepositoryName = String(process.env.LUMENTALE_CARD_REPO_NAME ?? "LumenTale_card").trim() || "LumenTale_card";
const cardRepositoryBranch = String(process.env.LUMENTALE_CARD_REPO_BRANCH ?? "main").trim() || "main";

const getActivePreset = (data) => data.presets.find((preset) => preset.active) ?? data.presets[0];
const exploreImageCache = new Map();
let exploreLocalIndex = { version: 2, cards: [] };
let exploreIndexMtimeMs = 0;
const localExploreSourceLabels = {
  "github-st-presets": "ST Presets 角色卡",
  "github-st-worldbooks": "ST Presets 世界书",
  "github-teknium": "Teknium 角色卡",
  "github-lumentale-card": "LumenTale 原始图片库"
};
const localExploreSourceTypes = {
  "github-st-presets": "character",
  "github-st-worldbooks": "worldbook",
  "github-teknium": "character",
  "github-lumentale-card": "character"
};
const remoteExploreSourceIds = new Set(["github-lumentale-card"]);
const builtinExploreSourceIds = new Set(builtinExploreSources.map((source) => source.id));
const formalLocalExploreSourceId = "library";
const legacyFormalLocalExploreSourceIds = new Set(["tmp"]);
const importSourceRootPrefix = "import-sources/";
const mergeTagLibrary = (data, tags = []) => {
  const merged = normalizeTagLibrary([
    ...getCanonicalTagList(),
    ...(Array.isArray(data.tagLibrary) ? data.tagLibrary : []),
    ...normalizeTags(tags)
  ]).sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
  const previous = Array.isArray(data.tagLibrary) ? data.tagLibrary : [];
  const changed =
    merged.length !== previous.length ||
    merged.some((tag, index) => tag !== previous[index]);
  if (changed) {
    data.tagLibrary = merged;
  }
  return changed;
};
const sanitizeCharacterTags = (tags = []) => normalizeTags(tags).slice(0, 6);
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

const normalizeProviderStatus = (provider = {}) => {
  if (provider?.enabled === false) {
    return {
      state: "disabled",
      message: "渠道未启用",
      checkedAt: String(provider?.status?.checkedAt ?? "").trim()
    };
  }
  const state = String(provider?.status?.state ?? "").trim();
  return {
    state: state === "ok" || state === "error" || state === "unknown" ? state : "unknown",
    message: String(provider?.status?.message ?? "").trim(),
    checkedAt: String(provider?.status?.checkedAt ?? "").trim()
  };
};

const applyProviderRuntimeStatus = (provider = {}, status = {}) => ({
  ...provider,
  status: {
    state: status.state === "ok" || status.state === "error" || status.state === "disabled" ? status.state : "unknown",
    message: String(status.message ?? "").trim(),
    checkedAt: String(status.checkedAt ?? now()).trim()
  }
});

const updateProviderStatusInData = (data, providerId = "", nextStatus = {}) => {
  const normalizedProviderId = String(providerId ?? "").trim();
  if (!normalizedProviderId) return false;
  const provider = data.providers.find((item) => item.id === normalizedProviderId);
  if (!provider) return false;
  provider.status = {
    state: nextStatus.state === "ok" || nextStatus.state === "error" || nextStatus.state === "disabled" ? nextStatus.state : "unknown",
    message: String(nextStatus.message ?? "").trim(),
    checkedAt: String(nextStatus.checkedAt ?? now()).trim()
  };
  return true;
};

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
  if (linked.length > 0 && !linked.some((preset) => preset.active)) {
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
  const provider = resolvePresetProvider(data, basePreset);
  const fallbackModel =
    String(conversation?.model ?? "").trim() ||
    String(basePreset.model ?? "").trim() ||
    String(provider?.importedModels?.[0]?.id ?? "").trim();

  return {
    ...basePreset,
    providerId: String(conversation?.providerId ?? basePreset.providerId ?? ""),
    temperature: clamp(conversation?.temperature, 0, 1, basePreset.temperature),
    topP: clamp(conversation?.topP, 0, 1, basePreset.topP),
    maxTokens: clamp(conversation?.maxTokens, 64, 8192, basePreset.maxTokens ?? 1024),
    frequencyPenalty: clamp(conversation?.frequencyPenalty, -2, 2, basePreset.frequencyPenalty ?? 0),
    presencePenalty: clamp(conversation?.presencePenalty, -2, 2, basePreset.presencePenalty ?? 0),
    model: fallbackModel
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
const cjkPattern = /[\u3400-\u9fff]/;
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
  imageGenerationEnabled: conversation.imageGenerationEnabled === true,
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

const seedExploreIndex = async () => {
  await fs.mkdir(exploreCacheDir, { recursive: true });
  try {
    await fs.access(exploreIndexPath);
  } catch {
    throw new Error(`缺少探索缓存索引: ${exploreIndexPath}`);
  }
};

const loadExploreIndex = async () => {
  await seedExploreIndex();
  try {
    exploreLocalIndex = await readExploreLibraryIndex();
    const stats = await fs.stat(exploreIndexPath);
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

const hasBrokenExploreIndexReferences = async () => {
  if (!Array.isArray(exploreLocalIndex.cards) || exploreLocalIndex.cards.length === 0) {
    return false;
  }

  for (const entry of exploreLocalIndex.cards.slice(0, 8)) {
    const relativeCardFile = String(entry?.cardFile ?? "").trim();
    if (!relativeCardFile) {
      return true;
    }
    const resolvedCardFile = path.resolve(exploreCacheDir, relativeCardFile);
    try {
      await fs.access(resolvedCardFile);
    } catch {
      return true;
    }
  }

  return false;
};

const hasIncompleteExploreIndexEntries = () => {
  if (!Array.isArray(exploreLocalIndex.cards) || exploreLocalIndex.cards.length === 0) {
    return false;
  }

  return exploreLocalIndex.cards.slice(0, 8).some((entry) => {
    const id = String(entry?.id ?? "").trim();
    const name = String(entry?.name ?? "").trim();
    const description = String(entry?.description ?? "").trim();
    const cardSummary = String(entry?.cardSummary ?? "").trim();
    const imageFile = String(entry?.imageFile ?? "").trim();
    return !id || !name || !description || !cardSummary || !imageFile;
  });
};

const ensureExploreIndexFresh = async () => {
  await seedExploreIndex();
  try {
    const [indexStats, latestCardMtimeMs] = await Promise.all([
      fs.stat(exploreIndexPath),
      getLatestExploreCardMtimeMs()
    ]);
    const hasBrokenReferences = await hasBrokenExploreIndexReferences();
    const hasIncompleteEntries = hasIncompleteExploreIndexEntries();
    const needsRebuild =
      latestCardMtimeMs > 0 &&
      (
        latestCardMtimeMs > indexStats.mtimeMs ||
        Number(exploreLocalIndex?.version ?? 0) !== exploreLibraryVersion ||
        !Array.isArray(exploreLocalIndex.cards) ||
        exploreLocalIndex.cards.length === 0 ||
        hasBrokenReferences ||
        hasIncompleteEntries
      );
    if (needsRebuild) {
      const cards = await readAllExploreCards();
      await rebuildExploreLibraryIndex(cards, exploreLocalIndex.cards ?? []);
    }
    const refreshedStats = await fs.stat(exploreIndexPath);
    if (refreshedStats.mtimeMs !== exploreIndexMtimeMs) {
      await loadExploreIndex();
    }
  } catch {
    exploreLocalIndex = { version: 2, cards: [] };
    exploreIndexMtimeMs = 0;
  }
};

const getManifestImageUrl = (source, id, variant = "full") =>
  `/api/explore/image/library/${encodeURIComponent(String(source ?? "").trim() || "library")}/${encodeURIComponent(id)}?variant=${encodeURIComponent(variant)}`;

const getLocalExploreDiskImagePath = async (source, id, indexEntry = null) =>
  resolveExploreImageDiskPath(source, id, indexEntry);

const loadIndexedExploreCardRecord = async (indexEntry, source, id) => {
  if (indexEntry?.cardFile) {
    try {
      return await readExploreCardRecordByFile(indexEntry.cardFile);
    } catch {}
  }

  try {
    return await readExploreCardRecord(source, id, indexEntry);
  } catch {}

  try {
    const resolvedPath = await resolveExploreCardDiskPath(source, id, indexEntry);
    if (resolvedPath) {
      const raw = await fs.readFile(resolvedPath, "utf8");
      return JSON.parse(raw);
    }
  } catch {}

  const cards = await readAllExploreCards();
  return cards.find((card) => card.id === id || (card.source === source && card.id === id)) ?? null;
};

const resolveLocalExploreImagePath = async (source, id) => {
  await ensureExploreIndexFresh();
  const indexEntry = (exploreLocalIndex.cards ?? []).find((card) => card.id === id);
  const cardRecord = await loadIndexedExploreCardRecord(indexEntry, source, id).catch(() => null);

  for (const relativeImageFile of [indexEntry?.imageFile, cardRecord?.imageFile].map((value) => String(value ?? "").trim()).filter(Boolean)) {
    const resolvedImagePath = path.resolve(exploreCacheDir, relativeImageFile);
    if (path.relative(exploreCacheDir, resolvedImagePath).startsWith("..")) continue;
    try {
      await fs.access(resolvedImagePath);
      return resolvedImagePath;
    } catch {}
  }

  const fallbackPath = await getLocalExploreDiskImagePath(source, id, indexEntry);
  if (fallbackPath) {
    try {
      await fs.access(fallbackPath);
      return fallbackPath;
    } catch {}
  }

  return "";
};

const localExploreHasImage = async (source, id) => {
  return Boolean(await resolveLocalExploreImagePath(source, id));
};

const getLocalExploreEntries = async () => {
  await ensureExploreIndexFresh();
  return Array.isArray(exploreLocalIndex.cards) ? exploreLocalIndex.cards : [];
};

const getLocalExploreEntry = async (source, id) => {
  await ensureExploreIndexFresh();
  const indexEntry = (exploreLocalIndex.cards ?? []).find((card) => card.id === id);
  const card = await loadIndexedExploreCardRecord(indexEntry, source, id);
  if (!indexEntry && !card) return null;
  const hasImage = Boolean(String(indexEntry?.imageFile ?? card?.imageFile ?? "").trim()) || await localExploreHasImage(source, id);
  if (!hasImage) return null;
  const displayFields = buildCardDisplayFields({
    name: card?.name || indexEntry?.name,
    cardName: card?.name || indexEntry?.cardName || indexEntry?.name,
    description: card?.description || indexEntry?.description,
    originalDescription: card?.originalDescription || indexEntry?.originalDescription,
    type: card?.type || indexEntry?.type,
    summaryLimit: 92
  });
  return {
    ...(card ?? {}),
    source: "library",
    sourceLabel: "library",
    originalName: String(card?.originalName ?? "").trim(),
    cardName: displayFields.cardName,
    firstMessage: String(card?.firstMessage ?? "").trim(),
    personality: String(card?.personality ?? "").trim(),
    scenario: String(card?.scenario ?? "").trim(),
    adult: card?.adult === true,
    warnings: Array.isArray(card?.warnings) ? card.warnings : [],
    license: String(card?.license ?? "").trim(),
    sourceUrl: String(card?.sourceUrl ?? "").trim(),
    downloadUrl: String(card?.downloadUrl ?? "").trim(),
    imageUrl: getManifestImageUrl(source, id, "full"),
    thumbnailUrl: getManifestImageUrl(source, id, "full"),
    name: displayFields.name,
    cardSummary: String(card?.cardSummary ?? "").trim() || displayFields.cardSummary
  };
};

const buildLocalExploreListItem = (snapshot, indexEntry) => {
  const repositorySource = mapExploreEntryToRepositoryUrls(indexEntry);
  const displayFields = buildCardDisplayFields({
    name: indexEntry?.name,
    cardName: indexEntry?.cardName || indexEntry?.name,
    description: indexEntry?.description,
    originalDescription: indexEntry?.originalDescription,
    type: indexEntry?.type,
    summaryLimit: 92
  });

  return {
    id: String(indexEntry?.id ?? "").trim(),
    source: "library",
    sourceLabel: "library",
    type: String(indexEntry?.type ?? "character").trim() === "worldbook" ? "worldbook" : "character",
    name: displayFields.name,
    originalName: String(indexEntry?.originalName ?? "").trim(),
    cardName: displayFields.cardName,
    author: String(indexEntry?.author ?? "").trim(),
    description: String(indexEntry?.description ?? "").trim(),
    cardSummary: String(indexEntry?.cardSummary ?? "").trim() || displayFields.cardSummary,
    originalDescription: String(indexEntry?.originalDescription ?? "").trim(),
    tags: Array.isArray(indexEntry?.tags) ? indexEntry.tags : [],
    thumbnailUrl: getManifestImageUrl("library", indexEntry.id, "full"),
    imageUrl: getManifestImageUrl("library", indexEntry.id, "full"),
    adult: indexEntry?.adult === true,
    warnings: Array.isArray(indexEntry?.warnings) ? indexEntry.warnings : [],
    license: String(indexEntry?.license ?? "").trim(),
    sourceUrl: String(indexEntry?.sourceUrl ?? "").trim(),
    openSourceUrl: repositorySource?.blobUrl || String(indexEntry?.sourceUrl ?? "").trim(),
    downloadUrl: String(indexEntry?.downloadUrl ?? "").trim(),
    imported: isLocalExploreEntryImported(snapshot, indexEntry)
  };
};

const buildLocalExploreItem = (snapshot, entry) => {
  const repositorySource = mapExploreEntryToRepositoryUrls(entry);
  const displayFields = buildCardDisplayFields({
    name: entry.name,
    cardName: entry.cardName,
    description: entry.description,
    originalDescription: entry.originalDescription,
    type: entry.type,
    summaryLimit: 92
  });
  return {
    id: entry.id,
    source: entry.source,
    sourceLabel: entry.sourceLabel,
    type: entry.type,
    name: displayFields.name,
    originalName: entry.originalName,
    cardName: displayFields.cardName,
    author: entry.author,
    description: entry.description,
    cardSummary: String(entry.cardSummary ?? "").trim() || displayFields.cardSummary,
    originalDescription: entry.originalDescription,
    tags: entry.tags,
    thumbnailUrl: getManifestImageUrl(entry.source, entry.id, "full"),
    imageUrl: getManifestImageUrl(entry.source, entry.id, "full"),
    adult: entry.adult,
    warnings: entry.warnings,
    license: entry.license,
    sourceUrl: entry.sourceUrl,
    openSourceUrl: repositorySource?.blobUrl || entry.sourceUrl,
    imported: isLocalExploreEntryImported(snapshot, entry)
  };
};

const sortExploreItems = (items = []) =>
  [...items].sort((left, right) => left.name.localeCompare(right.name, "zh-Hans-CN"));

const pageExploreItems = (items = [], page = 1, perPage = 24) => {
  const total = items.length;
  const safePerPage = Math.max(1, Number(perPage) || 24);
  const pages = Math.max(1, Math.ceil(total / safePerPage));
  const currentPage = Math.min(Math.max(1, Number(page) || 1), pages);
  const start = (currentPage - 1) * safePerPage;
  return {
    items: items.slice(start, start + safePerPage),
    total,
    page: currentPage,
    perPage: safePerPage,
    pages
  };
};

const mergeExploreItems = (items = []) => {
  const merged = new Map();
  for (const item of items) {
    const key = String(item?.sourceUrl ?? "").trim() || `${String(item?.source ?? "").trim()}:${String(item?.id ?? "").trim()}`;
    if (!key) continue;
    if (!merged.has(key)) {
      merged.set(key, item);
    }
  }
  return [...merged.values()];
};

const loadRemoteExploreSearch = async (snapshot, options = {}) => {
  const remoteSource = String(options.source ?? "");
  const importedUrls = collectImportedSourceUrls(snapshot);
  return searchExploreItems({
    baseUrl: exploreBaseUrl,
    source: remoteSource,
    query: String(options.query ?? ""),
    page: Number(options.page ?? 1),
    perPage: Number(options.perPage ?? 24),
    selectedTags: options.selectedTags ?? [],
    excludedTags: options.excludedTags ?? [],
    includeAdult: true,
    importedUrls
  });
};

const searchLocalExploreEntries = async (snapshot, { query = "", source = "all", status = "all", page = 1, perPage = 24, selectedTags = [], excludedTags = [] }) => {
  const indexEntries = await getLocalExploreEntries();
  const normalizedQuery = String(query ?? "").trim().toLowerCase();
  const requiredTags = normalizeTags(selectedTags).map((tag) => tag.toLowerCase());
  const blockedTags = normalizeTags(excludedTags).map((tag) => tag.toLowerCase());
  const filtered = [];

  for (const entry of indexEntries) {
    const sourceId = "library";
    const isFormalLocalEntry = true;
    if (source === "all") {
      if (!isFormalLocalEntry) continue;
    } else if (source !== sourceId) {
      continue;
    }
    const hasImage = Boolean(String(entry?.imageFile ?? "").trim());
    if (!hasImage) continue;
    const haystackTags = (Array.isArray(entry?.tags) ? entry.tags : []).map((tag) => String(tag ?? "").toLowerCase());
    const isImported = isLocalExploreEntryImported(snapshot, entry);
    if (status === "imported" && !isImported) continue;
    if (status === "pending" && isImported) continue;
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
  const items = filtered.slice(start, start + safePerPage).map((entry) => buildLocalExploreListItem(snapshot, entry));
  const availableTags = [...new Set(filtered.flatMap((entry) => Array.isArray(entry?.tags) ? entry.tags : []))].sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
  const availableSources = [{ id: "library", label: "library" }];

  return {
    configured: indexEntries.length > 0,
    sourceConfigured: indexEntries.length > 0,
    items,
    availableTags,
    availableSources,
    total,
    page: currentPage,
    perPage: safePerPage,
    pages
  };
};

const searchExploreEntries = async (snapshot, options = {}) => {
  const source = String(options.source ?? "all");
  if (remoteExploreSourceIds.has(source)) {
    return loadRemoteExploreSearch(snapshot, { ...options, source });
  }

  return searchLocalExploreEntries(snapshot, { ...options, source: source === "all" ? "all" : source });
};

const getExploreDetail = async (snapshot, source, id) => {
  const localEntry = await getLocalExploreEntry(source, id).catch(() => null);
  if (localEntry) {
    return getLocalExploreDetail(snapshot, source, id);
  }

  if (remoteExploreSourceIds.has(source) || builtinExploreSourceIds.has(source)) {
    const importedUrls = collectImportedSourceUrls(snapshot);
    const detail = await fetchExploreItemDetail({
      baseUrl: exploreBaseUrl,
      source,
      id,
      importedUrls
    });
    return {
      ...detail,
      localEntry: null
    };
  }

  throw new Error("这个探索条目还没有本地缓存。");
};

const getLocalExploreDetail = async (snapshot, source, id) => {
  const entry = await getLocalExploreEntry(source, id);
  if (!entry) {
    throw new Error("这个探索条目还没有本地缓存。");
  }

  const repositorySource = mapExploreEntryToRepositoryUrls(entry);
  const item = buildLocalExploreItem(snapshot, entry);

  return {
    item: {
      ...item,
      openSourceUrl: repositorySource?.blobUrl || item.sourceUrl
    },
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

const buildLocalExploreMetadataPayload = (entry) => {
  if (!entry || typeof entry !== "object") return null;
  return {
    spec: "explore-library-v2",
    name: entry.name,
    description: entry.originalDescription || entry.description,
    personality: entry.personality,
    scenario: entry.scenario,
    first_mes: entry.firstMessage,
    tags: entry.tags
  };
};

const loadLocalExploreImportPayload = async (entry) => {
  const metadataPayload = buildLocalExploreMetadataPayload(entry);
  if (!metadataPayload) return null;
  const repositorySource = mapExploreEntryToRepositoryUrls(entry);
  const downloadCandidate = deriveExploreDownloadUrlFromEntry(entry);
  const repositoryDownload = repositorySource;

  return {
    item: {
      name: entry.name,
      imageUrl: entry.imageUrl,
      thumbnailUrl: entry.thumbnailUrl
    },
    detail: metadataPayload,
    cardBuffer: null,
    cardContentType: path.extname(String(downloadCandidate || "")).toLowerCase() === ".json"
      ? "application/json; charset=utf-8"
      : "image/png",
    downloadUrl:
      downloadCandidate ||
      repositoryDownload?.rawUrl ||
      entry.sourceUrl ||
      "",
    sourceInfo: buildSourceInfo({
      name: "LumenTale Source",
      url: repositorySource?.blobUrl || entry.sourceUrl
    })
  };
};

const loadExploreImportPayloadWithFallback = async ({ entry, source, id }) => {
  const localPayload = await loadLocalExploreImportPayload(entry);
  if (localPayload) {
    return localPayload;
  }

  return fetchExploreImportPayload({
    baseUrl: exploreBaseUrl,
    source,
    id
  });
};

const findImportedWorldPackForSource = (worldPacks = [], sourceUrl = "", worldbookId = "") => {
  const normalizedSourceUrl = String(sourceUrl ?? "").trim();
  const normalizedWorldbookId = String(worldbookId ?? "").trim();
  return (
    worldPacks.find((pack) => String(pack?.source?.url ?? "").trim() === normalizedSourceUrl) ??
    worldPacks.find((pack) => normalizedWorldbookId && (pack.worldbookIds ?? []).includes(normalizedWorldbookId)) ??
    null
  );
};

const buildImportedWorldPackFromWorldbook = ({ worldbook, detail, sourceUrl = "", activePresetId = "" }) => ({
  id: randomUUID(),
  name: worldbook.name,
  subtitle: "探索导入世界",
  description: worldbook.description || detail.item.description || "",
  tags: normalizeTags(detail.item.tags ?? []),
  coverColor: "#8a7cc6",
  coverUrl: "",
  worldbookIds: [worldbook.id],
  presetId: activePresetId,
  openingScene: "",
  source: sourceUrl
    ? buildStoredSourceInfo({
        source: {
          name: detail.item.sourceLabel || detail.item.source,
          url: sourceUrl,
          license: detail.item.license || undefined,
          localPath: worldbook?.source?.localPath
        },
        fallbackName: detail.item.sourceLabel || detail.item.source || "探索导入"
      })
    : undefined,
  createdAt: now(),
  updatedAt: now()
});

const buildRepositoryBlobUrl = (relativePath = "") =>
  `https://github.com/${cardRepositoryOwner}/${cardRepositoryName}/blob/${cardRepositoryBranch}/${relativePath
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;

const buildRepositoryRawUrl = (relativePath = "") =>
  `https://raw.githubusercontent.com/${cardRepositoryOwner}/${cardRepositoryName}/${cardRepositoryBranch}/${relativePath
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;

const githubBlobUrlToRawUrl = (value = "") => {
  const normalized = String(value ?? "").trim();
  const match = normalized.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i);
  if (!match) return normalized;
  const [, owner, repo, branch, relativePath] = match;
  return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${relativePath}`;
};

const mapLocalSourceUrlToRepositoryUrls = (sourceUrl = "") => {
  const normalizedSourceUrl = String(sourceUrl ?? "").trim();
  if (!normalizedSourceUrl.startsWith("file://")) {
    return null;
  }

  const filePath = decodeURIComponent(new URL(normalizedSourceUrl).pathname);
  const resolvedPath = path.resolve(filePath);
  const sourceCharactersDir = path.join(sourceRootDir, "characters");
  const sourceWorldsDir = path.join(sourceRootDir, "worlds");

  let relativePath = "";
  if (isPathWithinDirectory(resolvedPath, sourceCharactersDir)) {
    relativePath = `characters/${path.relative(sourceCharactersDir, resolvedPath).replace(/\\/g, "/")}`;
  } else if (isPathWithinDirectory(resolvedPath, sourceWorldsDir)) {
    relativePath = `worlds/${path.relative(sourceWorldsDir, resolvedPath).replace(/\\/g, "/")}`;
  }

  if (!relativePath || relativePath.startsWith("..")) {
    return null;
  }

  return {
    blobUrl: buildRepositoryBlobUrl(relativePath),
    rawUrl: buildRepositoryRawUrl(relativePath),
    relativePath
  };
};

const resolveExploreEntryRepositoryRelativePath = (entry = {}) => {
  return buildExploreRepositoryRelativePath(entry);
};

const mapExploreEntryToRepositoryUrls = (entry = {}) => {
  const relativePath = resolveExploreEntryRepositoryRelativePath(entry);
  if (!relativePath) return null;
  return {
    blobUrl: buildRepositoryBlobUrl(relativePath),
    rawUrl: buildRepositoryRawUrl(relativePath),
    relativePath
  };
};

const deriveExploreDownloadUrlFromEntry = (entry) => {
  const explicitDownloadUrl = String(entry?.downloadUrl ?? "").trim();
  if (
    explicitDownloadUrl &&
    !explicitDownloadUrl.startsWith("/api/explore/items/") &&
    !explicitDownloadUrl.startsWith("file://") &&
    !explicitDownloadUrl.includes("github.com/lovodllt/LumenTale_card/blob/")
  ) {
    return explicitDownloadUrl;
  }

  const sourceUrl = String(entry?.sourceUrl ?? "").trim();
  if (sourceUrl.startsWith("file://")) {
    return sourceUrl;
  }

  if (sourceUrl.includes("https://github.com/") && sourceUrl.includes("/blob/")) {
    const rawUrl = githubBlobUrlToRawUrl(sourceUrl);
    if (String(entry?.source ?? "").trim() === "github-st-presets" && String(entry?.type ?? "").trim() === "character") {
      return rawUrl.replace(/\.json$/i, ".png");
    }
    return rawUrl;
  }

  return explicitDownloadUrl || sourceUrl;
};

const resolveExplorePayloadSourceUrl = ({ payload, detail }) => {
  const detailOpenSourceUrl = String(detail?.item?.openSourceUrl ?? "").trim();
  const payloadSourceUrl = String(payload?.sourceInfo?.url ?? "").trim();
  const detailSourceUrl = String(detail?.item?.sourceUrl ?? "").trim();
  const preferredSourceUrl = detailOpenSourceUrl || detailSourceUrl || payloadSourceUrl;
  const mapped = mapLocalSourceUrlToRepositoryUrls(preferredSourceUrl || payloadSourceUrl);
  if (mapped) {
    return mapped.blobUrl;
  }
  return preferredSourceUrl || payloadSourceUrl;
};

const resolveExploreDownloadUrl = ({ payload, detail }) => {
  const explicitDownloadUrl = String(payload?.downloadUrl ?? "").trim();
  const isInternalDownloadUrl = explicitDownloadUrl.startsWith("/api/explore/items/");
  if (explicitDownloadUrl.startsWith("file://")) {
    return explicitDownloadUrl;
  }
  if (
    explicitDownloadUrl &&
    !explicitDownloadUrl.startsWith("file://") &&
    !isInternalDownloadUrl &&
    !explicitDownloadUrl.includes("github.com/lovodllt/LumenTale_card/blob/")
  ) {
    return explicitDownloadUrl;
  }

  const mapped = mapLocalSourceUrlToRepositoryUrls(String(payload?.sourceInfo?.url ?? detail?.item?.sourceUrl ?? "").trim());
  if (mapped) {
    return mapped.rawUrl;
  }

  return explicitDownloadUrl || "";
};
const isExternalExploreImportUrl = (value = "") => /^(https?|file):\/\//i.test(String(value ?? "").trim());

const buildSourceUrlAliases = (sourceUrl = "") => {
  const aliases = new Set();
  const normalized = String(sourceUrl ?? "").trim();
  if (!normalized) return aliases;
  aliases.add(normalized);

  const mapped = mapLocalSourceUrlToRepositoryUrls(normalized);
  if (mapped) {
    aliases.add(mapped.blobUrl);
    aliases.add(mapped.rawUrl);
  }

  if (normalized.includes("https://github.com/") && normalized.includes("/blob/")) {
    aliases.add(
      normalized.replace("https://github.com/", "https://raw.githubusercontent.com/").replace("/blob/", "/")
    );
  }

  if (normalized.includes("https://raw.githubusercontent.com/")) {
    aliases.add(
      normalized
        .replace("https://raw.githubusercontent.com/", "https://github.com/")
        .replace(new RegExp(`/${cardRepositoryBranch}/`), `/blob/${cardRepositoryBranch}/`)
    );
  }

  return aliases;
};

const sourceUrlMatches = (left = "", right = "") => {
  const leftAliases = buildSourceUrlAliases(left);
  const rightAliases = buildSourceUrlAliases(right);
  for (const value of leftAliases) {
    if (rightAliases.has(value)) return true;
  }
  return false;
};

const importedSourceUrlSetMatches = (importedSourceUrls, sourceUrl = "") => {
  for (const importedSourceUrl of importedSourceUrls) {
    if (sourceUrlMatches(importedSourceUrl, sourceUrl)) {
      return true;
    }
  }
  return false;
};

const buildExploreIdentityAliases = (item = {}, type = "character") => {
  const displayFields = buildCardDisplayFields({
    name: item?.name,
    cardName: item?.cardName,
    description: item?.description,
    originalDescription: item?.originalDescription,
    type,
    summaryLimit: 92
  });
  return new Set(
    [item?.name, item?.originalName, item?.cardName, displayFields.name, displayFields.cardName]
      .map((value) => String(value ?? "").trim().toLowerCase())
      .filter(Boolean)
  );
};

const sourceHasExistingLocalCopy = (source = {}) => {
  if (!source || typeof source !== "object") return false;
  const resolvedLocalPath = resolveImportSourcePath(String(source.localPath ?? "").trim());
  return Boolean(resolvedLocalPath) && existsSync(resolvedLocalPath);
};

const resolveRepositoryLocalSourcePath = (entry = {}) => {
  const relativePath = buildExploreRepositoryRelativePath(entry);
  if (!relativePath) return "";
  const targetPath = path.join(sourceRootDir, relativePath);
  return existsSync(targetPath) ? targetPath : "";
};

const resolveSourceUrlToLocalRepositoryFile = (sourceUrl = "", fallbackEntry = {}) => {
  const normalizedSourceUrl = String(sourceUrl ?? "").trim();
  if (normalizedSourceUrl.startsWith("file://")) {
    try {
      const filePath = decodeURIComponent(new URL(normalizedSourceUrl).pathname);
      if (existsSync(filePath)) {
        return path.resolve(filePath);
      }
    } catch {}
  }

  return resolveRepositoryLocalSourcePath(fallbackEntry);
};

const collectAvailableImportedSourceUrls = (snapshot = {}) => {
  const urls = new Set();
  for (const character of snapshot.characters ?? []) {
    if (!sourceHasExistingLocalCopy(character?.source)) continue;
    const sourceUrl = String(character?.source?.url ?? "").trim();
    if (sourceUrl) urls.add(sourceUrl);
  }
  for (const worldbook of snapshot.worldbooks ?? []) {
    if (!sourceHasExistingLocalCopy(worldbook?.source)) continue;
    const sourceUrl = String(worldbook?.source?.url ?? "").trim();
    if (sourceUrl) urls.add(sourceUrl);
  }
  return urls;
};

const importedIdentityMatches = (snapshot = {}, entry = {}) => {
  const entryType = String(entry?.type ?? "").trim() === "worldbook" ? "worldbook" : "character";
  const importedItems = (entryType === "worldbook" ? snapshot.worldbooks ?? [] : snapshot.characters ?? []).filter((item) =>
    sourceHasExistingLocalCopy(item?.source)
  );
  const entryAliases = buildExploreIdentityAliases(entry, entryType);
  if (entryAliases.size === 0) {
    return false;
  }

  return importedItems.some((item) => {
    const itemAliases = buildExploreIdentityAliases(item, entryType);
    for (const alias of entryAliases) {
      if (itemAliases.has(alias)) {
        return true;
      }
    }
    return false;
  });
};

const isLocalExploreEntryImported = (snapshot = {}, entry = {}) => {
  const importedSourceUrls = collectAvailableImportedSourceUrls(snapshot);
  return (
    importedSourceUrlSetMatches(importedSourceUrls, String(entry?.sourceUrl ?? "").trim()) ||
    importedIdentityMatches(snapshot, entry)
  );
};

const readRepositoryTrackedFile = async (relativePath = "") => {
  const normalizedRelativePath = String(relativePath ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalizedRelativePath || normalizedRelativePath.startsWith("..")) {
    throw new Error("仓库文件路径无效。");
  }

  const { stdout } = await execFileAsync(
    "git",
    ["show", `HEAD:${normalizedRelativePath}`],
    { cwd: projectRoot, encoding: "buffer", maxBuffer: 32 * 1024 * 1024 }
  );
  return Buffer.from(stdout);
};

const contentTypeFromPath = (filePath = "") => {
  const ext = path.extname(String(filePath ?? "")).toLowerCase();
  if (ext === ".json") return "application/json; charset=utf-8";
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  return "application/octet-stream";
};

const fetchRepositoryAsset = async ({ url = "", fallbackRelativePath = "" } = {}) => {
  const normalizedUrl = String(url ?? "").trim();
  if (fallbackRelativePath) {
    const localRepositoryPath = path.join(sourceRootDir, fallbackRelativePath);
    if (existsSync(localRepositoryPath)) {
      return {
        buffer: await fs.readFile(localRepositoryPath),
        contentType: contentTypeFromPath(localRepositoryPath),
        resolvedUrl: pathToFileURL(localRepositoryPath).href
      };
    }
  }
  if (normalizedUrl.startsWith("file://")) {
    const filePath = decodeURIComponent(new URL(normalizedUrl).pathname);
    return {
      buffer: await fs.readFile(filePath),
      contentType: contentTypeFromPath(filePath),
      resolvedUrl: normalizedUrl
    };
  }
  if (normalizedUrl.includes("https://github.com/") && normalizedUrl.includes("/blob/")) {
    const rawUrl = githubBlobUrlToRawUrl(normalizedUrl);
    try {
      const response = await fetchWithTimeout(rawUrl, {}, 15000);
      if (response.ok) {
        return {
          buffer: Buffer.from(await response.arrayBuffer()),
          contentType: response.headers.get("content-type") ?? contentTypeFromPath(rawUrl),
          resolvedUrl: rawUrl
        };
      }
    } catch {}
  }
  if (/^https?:\/\//i.test(normalizedUrl)) {
    try {
      const response = await fetchWithTimeout(normalizedUrl, {}, 15000);
      if (response.ok) {
        return {
          buffer: Buffer.from(await response.arrayBuffer()),
          contentType: response.headers.get("content-type") ?? contentTypeFromPath(normalizedUrl),
          resolvedUrl: normalizedUrl
        };
      }
    } catch {}
  }

  if (fallbackRelativePath) {
    const buffer = await readRepositoryTrackedFile(fallbackRelativePath);
    return {
      buffer,
      contentType: contentTypeFromPath(fallbackRelativePath),
      resolvedUrl: normalizedUrl || buildRepositoryRawUrl(fallbackRelativePath)
    };
  }

  throw new Error("仓库源文件不可用。");
};

const fetchExploreImageSource = async ({ source, id, variant = "thumb" }) => {
  const diskPath = await resolveLocalExploreImagePath(source, id);
  if (diskPath) {
    const buffer = await fs.readFile(diskPath);
    return { buffer, fromDisk: true };
  }

  if (!remoteExploreSourceIds.has(source) && !builtinExploreSourceIds.has(source)) {
    throw new Error("这个探索条目还没有图片缓存。");
  }

  const remote = await fetchExploreImageAsset({
    baseUrl: exploreBaseUrl,
    source,
    id,
    hash: ""
  });
  return { buffer: remote.buffer, fromDisk: false };
};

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
  const importedModels = Array.isArray(provider?.importedModels)
    ? provider.importedModels
        .map((model) => ({
          id: String(model?.id ?? "").trim(),
          label: String(model?.label ?? model?.id ?? "").trim(),
          ownedBy: String(model?.ownedBy ?? "").trim()
        }))
        .filter((model) => model.id)
    : [];
  const baseUrl = String(provider.baseUrl ?? "").trim();
  const normalized = {
    ...provider,
    baseUrl,
    importedModels,
    status: normalizeProviderStatus(provider)
  };
  if (!baseUrl) return normalized;

  try {
    const url = new URL(baseUrl);
    if (url.hostname === "xcode.best") {
      return {
        ...normalized,
        baseUrl: "https://api.xcode.best/v1"
      };
    }
  } catch {
    return normalized;
  }

  return normalized;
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
      imageGenerationEnabled: normalizedConversation.imageGenerationEnabled === true,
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
  "image/avif": ".avif",
  "application/json": ".json",
  "text/json": ".json"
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
const normalizeMimeType = (value = "") => String(value ?? "").split(";")[0].trim().toLowerCase();
const sanitizeImportSourceSlug = (value, fallback = "imported-item") => {
  const normalized = String(value ?? "")
    .normalize("NFKD")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || fallback;
};
const basenameFromSourceUrl = (sourceUrl = "") => {
  const normalized = String(sourceUrl ?? "").trim();
  if (!normalized) return "";
  try {
    return path.basename(decodeURIComponent(new URL(normalized).pathname));
  } catch {
    return path.basename(normalized);
  }
};
const inferImportSourceExtension = ({
  originalName = "",
  mimeType = "",
  sourceUrl = "",
  fallbackExtension = ".json"
} = {}) => {
  const nameExt = path.extname(String(originalName ?? "")).toLowerCase();
  if (/^\.[a-z0-9]{1,8}$/i.test(nameExt)) return nameExt;

  const sourceExt = path.extname(basenameFromSourceUrl(sourceUrl)).toLowerCase();
  if (/^\.[a-z0-9]{1,8}$/i.test(sourceExt)) return sourceExt;

  const mimeExt = extensionByMime[normalizeMimeType(mimeType)];
  if (mimeExt) return mimeExt;

  return fallbackExtension;
};
const saveImportedSourceFile = async ({
  kind = "character",
  buffer,
  label = "",
  originalName = "",
  mimeType = "",
  sourceUrl = "",
  fallbackExtension = ".json"
} = {}) => {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error("导入源文件为空，无法保存。");
  }

  const targetDir = kind === "worldbook" ? importWorldbookSourceDir : importCharacterSourceDir;
  const ext = inferImportSourceExtension({ originalName, mimeType, sourceUrl, fallbackExtension });
  const fileName = `${sanitizeImportSourceSlug(label, kind)}-${randomUUID()}${ext}`;
  const targetPath = path.join(targetDir, fileName);
  await fs.mkdir(targetDir, { recursive: true });
  await fs.writeFile(targetPath, buffer);
  return targetPath;
};
const createImportSourceJsonBuffer = (payload) => Buffer.from(JSON.stringify(payload ?? {}, null, 2), "utf8");
const normalizeImportSourceRelativePath = (value = "") => {
  const normalized = String(value ?? "").trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized) return "";
  return normalized.startsWith(importSourceRootPrefix) ? normalized : normalized.replace(/^import-sources\//, importSourceRootPrefix);
};
const toStoredImportSourcePath = (value = "") => {
  const normalized = String(value ?? "").trim();
  if (!normalized) return "";
  if (path.isAbsolute(normalized)) {
    const relativeToDataDir = path.relative(dataDir, path.resolve(normalized)).replace(/\\/g, "/");
    if (!relativeToDataDir.startsWith("..") && relativeToDataDir.startsWith(importSourceRootPrefix)) {
      return normalizeImportSourceRelativePath(relativeToDataDir);
    }
  }
  return normalizeImportSourceRelativePath(normalized);
};
const resolveImportSourcePath = (value = "") => {
  const normalized = String(value ?? "").trim();
  if (!normalized) return "";
  if (path.isAbsolute(normalized)) return normalized;
  const relativePath = normalizeImportSourceRelativePath(normalized);
  return relativePath ? path.join(dataDir, relativePath) : "";
};
const isPathWithinDirectory = (targetPath = "", baseDir = "") => {
  const resolvedTarget = path.resolve(String(targetPath ?? ""));
  const resolvedBase = path.resolve(String(baseDir ?? ""));
  const relativePath = path.relative(resolvedBase, resolvedTarget);
  return relativePath === "" || (!relativePath.startsWith("..") && !path.isAbsolute(relativePath));
};
const revealFileInLinuxFileManager = async (targetPath = "") => {
  const targetUri = pathToFileURL(targetPath).href;
  const parentUri = pathToFileURL(path.dirname(targetPath)).href;

  for (const [command, args] of [
    [
      "gdbus",
      [
        "call",
        "--session",
        "--dest",
        "org.freedesktop.FileManager1",
        "--object-path",
        "/org/freedesktop/FileManager1",
        "--method",
        "org.freedesktop.FileManager1.ShowItems",
        `[\"${targetUri}\"]`,
        ""
      ]
    ],
    [
      "dbus-send",
      [
        "--session",
        "--dest=org.freedesktop.FileManager1",
        "--type=method_call",
        "--print-reply",
        "/org/freedesktop/FileManager1",
        "org.freedesktop.FileManager1.ShowItems",
        `array:string:${targetUri}`,
        "string:"
      ]
    ]
  ]) {
    try {
      await execFileAsync(command, args);
      return { ok: true, mode: "reveal" };
    } catch {}
  }

  for (const [command, args] of [
    ["xdg-open", [parentUri]],
    ["gio", ["open", parentUri]]
  ]) {
    try {
      await execFileAsync(command, args);
      return { ok: true, mode: "open-directory" };
    } catch {}
  }

  throw new Error("当前系统缺少可用的文件管理器定位能力。");
};
const revealFileInHostEnvironment = async (filePath = "") => {
  const targetPath = path.resolve(String(filePath ?? "").trim());
  if (!targetPath) {
    throw new Error("无效的本地文件路径。");
  }
  if (!isPathWithinDirectory(targetPath, dataDir)) {
    throw new Error("只能打开当前应用数据目录中的文件。");
  }

  let targetExists = false;
  try {
    await fs.access(targetPath);
    targetExists = true;
  } catch {}

  let targetStats = null;
  if (targetExists) {
    try {
      targetStats = await fs.stat(targetPath);
    } catch {}
  }

  if (targetStats?.isDirectory()) {
    if (process.platform === "win32") {
      await execFileAsync("explorer.exe", [path.normalize(targetPath)]);
      return { ok: true, mode: "open-directory" };
    }

    if (process.platform === "darwin") {
      await execFileAsync("open", [targetPath]);
      return { ok: true, mode: "open-directory" };
    }

    for (const [command, args] of [
      ["xdg-open", [targetPath]],
      ["gio", ["open", targetPath]]
    ]) {
      try {
        await execFileAsync(command, args);
        return { ok: true, mode: "open-directory" };
      } catch {}
    }

    throw new Error("当前系统缺少可用的目录打开程序。");
  }

  const parentDir = path.dirname(targetPath);
  try {
    await fs.access(parentDir);
  } catch {
    throw new Error("本地目录不存在。");
  }
  if (!isPathWithinDirectory(parentDir, dataDir)) {
    throw new Error("只能打开当前应用数据目录中的目录。");
  }

  if (process.platform === "win32") {
    if (targetExists) {
      await execFileAsync("explorer.exe", ["/select,", path.normalize(targetPath)]);
      return { ok: true, mode: "reveal" };
    }
    await execFileAsync("explorer.exe", [path.normalize(parentDir)]);
    return { ok: true, mode: "open-directory" };
  }

  if (process.platform === "darwin") {
    if (targetExists) {
      await execFileAsync("open", ["-R", targetPath]);
      return { ok: true, mode: "reveal" };
    }
    await execFileAsync("open", [parentDir]);
    return { ok: true, mode: "open-directory" };
  }

  if (targetExists) {
    return revealFileInLinuxFileManager(targetPath);
  }

  for (const [command, args] of [
    ["xdg-open", [parentDir]],
    ["gio", ["open", parentDir]]
  ]) {
    try {
      await execFileAsync(command, args);
      return { ok: true, mode: "open-directory" };
    } catch {}
  }

  throw new Error("当前系统缺少可用的目录打开程序。");
};
const buildStoredSourceInfo = ({ source = {}, fallbackName = "本地导入", localPath = "" } = {}) => {
  const name = String(source?.name ?? "").trim() || fallbackName;
  const url = String(source?.url ?? "").trim();
  const license = String(source?.license ?? "").trim();
  const normalizedLocalPath = toStoredImportSourcePath(String(source?.localPath ?? localPath ?? "").trim());

  return {
    name,
    url,
    ...(license ? { license } : {}),
    ...(normalizedLocalPath ? { localPath: normalizedLocalPath } : {})
  };
};
const mergeSourceInfo = (...sources) => {
  const merged = {};
  for (const source of sources) {
    if (!source || typeof source !== "object") continue;
    const name = String(source.name ?? "").trim();
    const url = String(source.url ?? "").trim();
    const license = String(source.license ?? "").trim();
    const localPath = toStoredImportSourcePath(String(source.localPath ?? "").trim());
    if (!merged.name && name) merged.name = name;
    if (!merged.url && url) merged.url = url;
    if (!merged.license && license) merged.license = license;
    if (!merged.localPath && localPath) merged.localPath = localPath;
  }
  return Object.keys(merged).length > 0 ? merged : null;
};
const localSourceFileExists = async (localPath = "") => {
  const normalized = resolveImportSourcePath(localPath);
  if (!normalized) return false;
  try {
    await fs.access(normalized);
    return true;
  } catch {
    return false;
  }
};
const materializeResponseSourceInfo = (source) => {
  if (!source || typeof source !== "object") return source ?? null;
  const storedRelativePath = toStoredImportSourcePath(source.localPath);
  const localPath = resolveImportSourcePath(storedRelativePath || source.localPath);
  return {
    ...source,
    ...(storedRelativePath ? { localPathRelative: storedRelativePath } : {}),
    ...(localPath ? { localPath } : {})
  };
};
const materializeResponseCharacter = (character) =>
  character
    ? {
        ...character,
        source: materializeResponseSourceInfo(character.source)
      }
    : character;
const materializeResponseWorldbook = (worldbook) =>
  worldbook
    ? {
        ...worldbook,
        source: materializeResponseSourceInfo(worldbook.source)
      }
    : worldbook;
const materializeResponseWorldPack = (worldPack) =>
  worldPack
    ? {
        ...worldPack,
        source: materializeResponseSourceInfo(worldPack.source)
      }
    : worldPack;
const materializeResponseSnapshot = (data) => ({
  ...data,
  characters: (data.characters ?? []).map(materializeResponseCharacter),
  worldbooks: (data.worldbooks ?? []).map(materializeResponseWorldbook),
  worldPacks: (data.worldPacks ?? []).map(materializeResponseWorldPack)
});

const isPngUpload = (file) =>
  Boolean(file) &&
  (String(file.mimetype ?? "").toLowerCase() === "image/png" || /\.png$/i.test(String(file.originalname ?? "")));

const readUploadedJson = (file, label) => {
  if (!file) {
    throw new Error(`No ${label} uploaded.`);
  }
  try {
    return JSON.parse(file.buffer.toString("utf8"));
  } catch {
    throw new Error(`${label} 不是有效的 JSON 文件。`);
  }
};

const readUploadedStructuredPayload = (file, label) => {
  if (!file) {
    throw new Error(`No ${label} uploaded.`);
  }

  return isPngUpload(file) ? parsePngCharacterCard(file.buffer) : readUploadedJson(file, label);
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

const normalizeBackupSelection = (selection = {}) => {
  const raw = selection && typeof selection === "object" ? selection : {};
  return {
    charactersAndWorlds: raw.charactersAndWorlds !== false,
    conversations: raw.conversations !== false,
    providersAndPresets: raw.providersAndPresets !== false,
    assets: raw.assets !== false,
    importSources: raw.importSources !== false,
    secrets: raw.secrets === true
  };
};

const applyBackupSelectionToSnapshot = (snapshot, selection) => {
  const selected = normalizeBackupSelection(selection);
  const nextSnapshot = structuredClone(snapshot);

  if (!selected.charactersAndWorlds) {
    nextSnapshot.characters = [];
    nextSnapshot.worldbooks = [];
    nextSnapshot.worldPacks = [];
  }
  if (!selected.conversations) {
    nextSnapshot.conversations = [];
  }
  if (!selected.providersAndPresets) {
    nextSnapshot.providers = [];
    nextSnapshot.presets = [];
  }
  if (!selected.assets) {
    nextSnapshot.assets = [];
  }

  return nextSnapshot;
};

const collectBackupFileEntries = (snapshot, selection) => {
  const selected = normalizeBackupSelection(selection);
  const entries = [];

  if (selected.assets) {
    const assetUrls = collectReferencedAssetUrls(snapshot);
    for (const assetUrl of assetUrls) {
      if (!String(assetUrl).startsWith("/uploads/")) continue;
      entries.push({
        absolutePath: path.join(uploadDir, path.basename(assetUrl)),
        archivePath: `uploads/${path.basename(assetUrl)}`
      });
    }
  }

  if (selected.importSources) {
    const importSourcePaths = new Set();
    for (const item of [...(snapshot.characters ?? []), ...(snapshot.worldbooks ?? []), ...(snapshot.worldPacks ?? [])]) {
      const resolvedPath = resolveImportSourcePath(item?.source?.localPath ?? "");
      if (!resolvedPath) continue;
      importSourcePaths.add(resolvedPath);
    }
    for (const absolutePath of importSourcePaths) {
      if (!isPathWithinDirectory(absolutePath, importSourceRootDir)) continue;
      const relativePath = path.relative(importSourceRootDir, absolutePath).replace(/\\/g, "/");
      entries.push({
        absolutePath,
        archivePath: `import-sources/${relativePath}`
      });
    }
  }

  return entries;
};

const buildBackupArchive = async ({ snapshot, selection, providerSecrets }) => {
  const selected = normalizeBackupSelection(selection);
  const zipfile = new yazl.ZipFile();
  const outputBuffer = bufferFromStream(zipfile.outputStream);
  const filteredSnapshot = applyBackupSelectionToSnapshot(snapshot, selected);
  const manifest = {
    format: "lumentale-backup",
    version: 1,
    createdAt: now(),
    selection: selected,
    snapshot: filteredSnapshot
  };

  zipfile.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2), "utf8"), "manifest.json");

  if (selected.secrets) {
    zipfile.addBuffer(
      Buffer.from(JSON.stringify({ providerApiKeys: providerSecrets ?? {} }, null, 2), "utf8"),
      "provider-secrets.json"
    );
  }

  const fileEntries = collectBackupFileEntries(snapshot, selected);
  for (const entry of fileEntries) {
    try {
      const buffer = await fs.readFile(entry.absolutePath);
      zipfile.addBuffer(buffer, entry.archivePath);
    } catch {}
  }

  zipfile.end();
  return outputBuffer;
};

const readBackupArchive = async (buffer) => {
  const zip = await yauzl.fromBuffer(buffer);
  const entries = [];
  for await (const entry of zip) {
    if (/\/$/.test(entry.filename)) continue;
    const stream = await entry.openReadStream();
    const fileBuffer = await bufferFromStream(stream);
    entries.push({ path: entry.filename.replace(/^\.?\//, ""), buffer: fileBuffer });
  }
  await zip.close();

  const manifestEntry = entries.find((entry) => path.posix.basename(entry.path).toLowerCase() === "manifest.json");
  if (!manifestEntry) {
    throw new Error("备份文件缺少 manifest.json。");
  }

  let manifest;
  try {
    manifest = JSON.parse(manifestEntry.buffer.toString("utf8"));
  } catch {
    throw new Error("备份清单不是有效的 JSON。");
  }

  const secretsEntry = entries.find((entry) => path.posix.basename(entry.path).toLowerCase() === "provider-secrets.json");

  return {
    manifest,
    providerSecrets: secretsEntry ? JSON.parse(secretsEntry.buffer.toString("utf8"))?.providerApiKeys ?? {} : {},
    fileEntries: entries.filter((entry) => entry !== manifestEntry && entry !== secretsEntry)
  };
};

const persistBackupArchiveFiles = async (fileEntries = []) => {
  const restoredUploads = new Set();
  const restoredImportSources = new Set();

  for (const entry of fileEntries) {
    const normalizedPath = String(entry.path ?? "").replace(/^\.?\//, "");
    if (normalizedPath.startsWith("uploads/")) {
      const targetPath = path.join(uploadDir, path.posix.basename(normalizedPath));
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.writeFile(targetPath, entry.buffer);
      restoredUploads.add(`/uploads/${path.posix.basename(normalizedPath)}`);
      continue;
    }

    if (normalizedPath.startsWith("import-sources/")) {
      const relativePath = normalizedPath.slice("import-sources/".length);
      if (!relativePath || relativePath.startsWith("..")) continue;
      const targetPath = path.join(importSourceRootDir, relativePath);
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.writeFile(targetPath, entry.buffer);
      restoredImportSources.add(toStoredImportSourcePath(targetPath));
    }
  }

  return { restoredUploads, restoredImportSources };
};

const backupFileLooksLikeZip = (file) => {
  if (!file?.buffer || file.buffer.length < 4) return false;
  return file.buffer[0] === 0x50 && file.buffer[1] === 0x4b;
};

const rehydrateImportedSourcesIntoStore = async () => {
  const snapshot = store.snapshot();
  let charactersUpdated = 0;
  let worldbooksUpdated = 0;
  let charactersSkipped = 0;
  let worldbooksSkipped = 0;

  const nextCharacterSources = new Map();
  for (const character of snapshot.characters ?? []) {
    try {
      if (!character?.source?.url || sourceHasExistingLocalCopy(character.source)) {
        if (character?.source?.url) charactersSkipped += 1;
        continue;
      }
      const fallbackEntry = {
        id: character.id,
        type: "character",
        name: character.name,
        sourceUrl: character.source.url
      };
      const localRepositoryFile = resolveSourceUrlToLocalRepositoryFile(character.source.url, fallbackEntry);
      const sourceAsset = await fetchRepositoryAsset({
        url: localRepositoryFile ? pathToFileURL(localRepositoryFile).href : character.source.url,
        fallbackRelativePath: buildExploreRepositoryRelativePath(fallbackEntry)
      });
      const sourceExt = path
        .extname(basenameFromSourceUrl(sourceAsset.resolvedUrl || character.source.url || localRepositoryFile))
        .toLowerCase();
      const localPath = await saveImportedSourceFile({
        kind: "character",
        buffer: sourceAsset.buffer,
        label: character.name || "character-import",
        originalName:
          basenameFromSourceUrl(sourceAsset.resolvedUrl || character.source.url || localRepositoryFile) ||
          `${character.name || "character-import"}${sourceExt || ".json"}`,
        mimeType: sourceAsset.contentType ?? "",
        sourceUrl: character.source.url,
        fallbackExtension: sourceExt || ".json"
      });
      nextCharacterSources.set(
        character.id,
        buildStoredSourceInfo({
          source: character.source,
          fallbackName: character.source.name || "本地导入",
          localPath
        })
      );
      charactersUpdated += 1;
    } catch {
      charactersSkipped += 1;
    }
  }

  const nextWorldbookSources = new Map();
  for (const worldbook of snapshot.worldbooks ?? []) {
    try {
      if (!worldbook?.source?.url || sourceHasExistingLocalCopy(worldbook.source)) {
        if (worldbook?.source?.url) worldbooksSkipped += 1;
        continue;
      }
      const fallbackEntry = {
        id: worldbook.id,
        type: "worldbook",
        name: worldbook.name,
        sourceUrl: worldbook.source.url
      };
      const localRepositoryFile = resolveSourceUrlToLocalRepositoryFile(worldbook.source.url, fallbackEntry);
      const sourceAsset = await fetchRepositoryAsset({
        url: localRepositoryFile ? pathToFileURL(localRepositoryFile).href : worldbook.source.url,
        fallbackRelativePath: buildExploreRepositoryRelativePath(fallbackEntry)
      });
      const sourceExt = path
        .extname(basenameFromSourceUrl(sourceAsset.resolvedUrl || worldbook.source.url || localRepositoryFile))
        .toLowerCase();
      const localPath = await saveImportedSourceFile({
        kind: "worldbook",
        buffer: sourceAsset.buffer,
        label: worldbook.name || "worldbook-import",
        originalName:
          basenameFromSourceUrl(sourceAsset.resolvedUrl || worldbook.source.url || localRepositoryFile) ||
          `${worldbook.name || "worldbook-import"}${sourceExt || ".json"}`,
        mimeType: sourceAsset.contentType ?? "",
        sourceUrl: worldbook.source.url,
        fallbackExtension: sourceExt || ".json"
      });
      nextWorldbookSources.set(
        worldbook.id,
        buildStoredSourceInfo({
          source: worldbook.source,
          fallbackName: worldbook.source.name || "本地导入",
          localPath
        })
      );
      worldbooksUpdated += 1;
    } catch {
      worldbooksSkipped += 1;
    }
  }

  const updatedSnapshot = await store.update((data) => {
    for (const character of data.characters ?? []) {
      if (nextCharacterSources.has(character.id)) {
        character.source = nextCharacterSources.get(character.id);
        character.updatedAt = now();
      }
    }
    for (const worldbook of data.worldbooks ?? []) {
      if (nextWorldbookSources.has(worldbook.id)) {
        worldbook.source = nextWorldbookSources.get(worldbook.id);
        worldbook.updatedAt = now();
      }
    }
    for (const worldPack of data.worldPacks ?? []) {
      const linkedWorldbook = (data.worldbooks ?? []).find(
        (item) => (worldPack.worldbookIds ?? []).includes(item.id) && item.source?.localPath
      );
      if (!linkedWorldbook?.source?.localPath) continue;
      worldPack.source = buildStoredSourceInfo({
        source: {
          ...(worldPack.source ?? {}),
          localPath: linkedWorldbook.source.localPath
        },
        fallbackName: worldPack.source?.name || linkedWorldbook.source.name || "导入世界包"
      });
    }
    return materializeResponseSnapshot(data);
  });

  return {
    ok: true,
    counts: {
      charactersUpdated,
      worldbooksUpdated,
      charactersSkipped,
      worldbooksSkipped
    },
    sample: {
      characters: updatedSnapshot.characters
        .filter((item) => item.source?.localPath)
        .slice(0, 5)
        .map((item) => ({ id: item.id, name: item.name, localPath: item.source?.localPath })),
      worldbooks: updatedSnapshot.worldbooks
        .filter((item) => item.source?.localPath)
        .slice(0, 5)
        .map((item) => ({ id: item.id, name: item.name, localPath: item.source?.localPath }))
    }
  };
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

const buildImageGenerationUrls = (baseUrl) => {
  const normalized = String(baseUrl ?? "").trim().replace(/\/$/, "");
  if (!normalized) return [];

  const stripKnownPath = normalized
    .replace(/\/v\d+\/images\/generations$/i, "")
    .replace(/\/images\/generations$/i, "")
    .replace(/\/v\d+\/chat\/completions$/i, "")
    .replace(/\/chat\/completions$/i, "")
    .replace(/\/models$/i, "");

  const urls = [new URL(`${stripKnownPath}/images/generations`).toString()];
  if (!/\/v\d+$/i.test(stripKnownPath)) {
    urls.push(new URL(`${stripKnownPath}/v1/images/generations`).toString());
  }

  return [...new Set(urls)];
};

const inlineAssetLinePattern = /^!\[asset:(.*?)\]\((.*?)\)(?:\n|$)/gm;
const dataUrlPattern = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i;

const extractImagePromptText = (content = "") =>
  String(content ?? "")
    .replace(inlineAssetLinePattern, "")
    .trim();

const buildGeneratedImageMessage = (imageUrl, prompt = "", assetName = "生成图片") => {
  const normalizedUrl = String(imageUrl ?? "").trim();
  const normalizedPrompt = String(prompt ?? "").trim();
  if (!normalizedUrl) return normalizedPrompt;
  return normalizedPrompt
    ? `![asset:${assetName}](${normalizedUrl})\n${normalizedPrompt}`
    : `![asset:${assetName}](${normalizedUrl})`;
};

const buildGeneratedImageName = (prompt = "") => {
  const firstLine = String(prompt ?? "").trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (!firstLine) return "生成图片";
  return firstLine.slice(0, 24) || "生成图片";
};

const detectImageMimeTypeFromBuffer = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return "";
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) return "image/png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  if (buffer.subarray(0, 6).toString("ascii") === "GIF87a" || buffer.subarray(0, 6).toString("ascii") === "GIF89a") {
    return "image/gif";
  }
  return "";
};

const decodeInlineDataUrl = (value = "") => {
  const match = String(value ?? "").trim().match(dataUrlPattern);
  if (!match) return null;
  return {
    mimeType: String(match[1] ?? "").trim().toLowerCase(),
    buffer: Buffer.from(String(match[2] ?? ""), "base64")
  };
};

const pickGeneratedImageCandidate = (payload) => {
  const candidates = [
    ...(Array.isArray(payload?.data) ? payload.data : []),
    ...(Array.isArray(payload?.images) ? payload.images : []),
    ...(Array.isArray(payload?.output) ? payload.output : [])
  ];

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") continue;
    const b64 =
      String(candidate.b64_json ?? candidate.b64 ?? candidate.base64 ?? candidate.image_base64 ?? "").trim();
    if (b64) {
      return {
        kind: "base64",
        buffer: Buffer.from(b64, "base64"),
        mimeType: String(candidate.mime_type ?? candidate.mimeType ?? "").trim().toLowerCase(),
        revisedPrompt: String(candidate.revised_prompt ?? candidate.revisedPrompt ?? "").trim()
      };
    }

    const url =
      String(candidate.url ?? candidate.image_url ?? candidate.imageUrl ?? "").trim();
    if (url) {
      return {
        kind: "url",
        url,
        revisedPrompt: String(candidate.revised_prompt ?? candidate.revisedPrompt ?? "").trim()
      };
    }
  }

  const inlineDataUrl = decodeInlineDataUrl(payload?.data?.[0]);
  if (inlineDataUrl) {
    return {
      kind: "base64",
      buffer: inlineDataUrl.buffer,
      mimeType: inlineDataUrl.mimeType,
      revisedPrompt: ""
    };
  }

  return null;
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

const explainModelEndpointMismatch = ({ message, target }) => {
  const text = String(message ?? "").trim();
  if (!text) return "";
  if (/only supported on .*images\/(?:generations|edits)/i.test(text)) {
    return target === "chat"
      ? "当前预设模型仅支持文生图。请点击预设旁的图片按钮开启文生图，或切换到可聊天的模型。"
      : "";
  }
  if (/only supported on .*chat\/completions/i.test(text)) {
    return target === "image"
      ? "当前预设模型不支持文生图。请关闭图片按钮，或切换到支持文生图的模型。"
      : "";
  }
  return "";
};

const isRetryableImageProviderError = (message) => {
  const text = String(message ?? "").trim();
  if (!text) return false;
  return /^openai_error$/i.test(text);
};

const imageGenerationRequestTimeoutMs = 180_000;
const imageGenerationDownloadTimeoutMs = 45_000;
const imageGenerationMaxAttempts = 3;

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
      for (let attempt = 0; attempt < imageGenerationMaxAttempts; attempt += 1) {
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
          const endpointMismatchMessage = explainModelEndpointMismatch({
            message: rawMessage,
            target: "chat"
          });
          if (endpointMismatchMessage) {
            throw new Error(endpointMismatchMessage);
          }
          lastError = `${new URL(url).pathname} 返回 ${rawMessage}`;
          if (isRetryableImageProviderError(rawMessage) && attempt < 2) {
            await wait(450 * (attempt + 1));
            continue;
          }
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
            model,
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

const callOpenAIImageGeneration = async ({ provider, preset, prompt }) => {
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
      // Fall through to the empty-model guard.
    }
  }

  if (candidateModels.length === 0) {
    throw new Error("没有可用模型，请先在渠道中导入模型。");
  }

  const headers = buildProviderHeaders(normalizedProvider);
  const requestGroup = normalizeProviderRequestGroup(normalizedProvider);
  let lastError = "生图接口没有返回可用图片。";

  for (const model of candidateModels) {
    for (const url of buildImageGenerationUrls(normalizedProvider.baseUrl)) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        let response;
        try {
          response = await fetchWithTimeout(url, {
            method: "POST",
            headers,
            body: JSON.stringify({
              model,
              prompt,
              n: 1,
              size: "1024x1024",
              ...(requestGroup ? { group: requestGroup } : {})
            })
          }, imageGenerationRequestTimeoutMs);
        } catch {
          lastError = `无法连接到 ${new URL(url).origin}，或者模型服务响应超时`;
          if (attempt < imageGenerationMaxAttempts - 1) {
            await wait(900 * (attempt + 1));
            continue;
          }
          break;
        }

        const responseContentType = normalizeMimeType(response.headers.get("content-type") ?? "");
        if (!response.ok) {
          const payload = responseContentType.includes("application/json") ? await parseMaybeJson(response) : null;
          const rawMessage =
            payload?.error?.message ||
            payload?.message ||
            `${response.status}`;
          const endpointMismatchMessage = explainModelEndpointMismatch({
            message: rawMessage,
            target: "image"
          });
          if (endpointMismatchMessage) {
            throw new Error(endpointMismatchMessage);
          }
          lastError = `${new URL(url).pathname} 返回 ${rawMessage}`;
          if (isRetryableImageProviderError(rawMessage) && attempt < imageGenerationMaxAttempts - 1) {
            await wait(900 * (attempt + 1));
            continue;
          }
          if (
            (response.status === 502 || response.status === 503 || response.status === 504) &&
            attempt < imageGenerationMaxAttempts - 1
          ) {
            await wait(900 * (attempt + 1));
            continue;
          }
          break;
        }

        if (responseContentType.startsWith("image/")) {
          const buffer = Buffer.from(await response.arrayBuffer());
          if (buffer.length === 0) {
            lastError = `${new URL(url).pathname} 返回了空图片`;
            break;
          }
          return {
            model,
            buffer,
            mimeType: responseContentType,
            revisedPrompt: "",
            usage: undefined
          };
        }

        const payload = await parseMaybeJson(response);
        if (!payload || typeof payload !== "object") {
          lastError = `${new URL(url).pathname} 返回了非 JSON 响应`;
          break;
        }

        const imageCandidate = pickGeneratedImageCandidate(payload);
        if (!imageCandidate) {
          lastError = `${new URL(url).pathname} 没有返回图片数据`;
          break;
        }

        if (imageCandidate.kind === "base64") {
          if (!imageCandidate.buffer?.length) {
            lastError = `${new URL(url).pathname} 返回了空图片`;
            break;
          }
          return {
            model,
            buffer: imageCandidate.buffer,
            mimeType: imageCandidate.mimeType || detectImageMimeTypeFromBuffer(imageCandidate.buffer) || "image/png",
            revisedPrompt: imageCandidate.revisedPrompt,
            usage: undefined
          };
        }

        if (imageCandidate.kind === "url") {
          const remoteResponse = await fetchWithTimeout(imageCandidate.url, {
            method: "GET"
          }, imageGenerationDownloadTimeoutMs);
          if (!remoteResponse.ok) {
            lastError = `远程图片下载失败：${remoteResponse.status}`;
            break;
          }
          const buffer = Buffer.from(await remoteResponse.arrayBuffer());
          const mimeType =
            normalizeMimeType(remoteResponse.headers.get("content-type") ?? "") ||
            detectImageMimeTypeFromBuffer(buffer) ||
            "image/png";
          return {
            model,
            buffer,
            mimeType,
            revisedPrompt: imageCandidate.revisedPrompt,
            usage: undefined
          };
        }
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

const hasLocalizedChineseText = (value) => {
  const text = String(value ?? "").trim();
  if (!text || !cjkPattern.test(text)) return false;
  return !/^这是(?:来自|一个可导入)/.test(text);
};

const responseFormatInstructions = {
  jsonObject: [
    "只允许返回单个 JSON 对象。",
    "不要返回 Markdown 代码块。",
    "不要返回解释、前言、后记、备注。",
    "不要输出 JSON 之外的任何字符。"
  ],
  jsonArray: [
    "只允许返回单个 JSON 数组。",
    "不要返回 Markdown 代码块。",
    "不要返回解释、前言、后记、备注。",
    "不要输出 JSON 之外的任何字符。"
  ]
};

const normalizeTranslationLine = (value = "") =>
  String(value ?? "")
    .normalize("NFKC")
    .replace(/^[#>*\-\d.\s"'“”‘’`]+/, "")
    .replace(/\s+/g, " ")
    .trim();

const normalizeEnglishHeading = (value = "") => {
  const text = String(value ?? "")
    .replace(/\{\{[^}]+\}\}/g, " {{slot}} ")
    .replace(/[*_~`()[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || cjkPattern.test(text) || /^<\/?[^>]+>$/.test(text)) return "";
  const letters = (text.match(/[A-Za-z]/g) ?? []).length;
  if (letters < 4) return "";
  return text.toLowerCase().replace(/[^a-z{}]+/g, " ").replace(/\s+/g, " ").trim();
};

const collectEnglishHeadings = (value = "") => {
  const headings = new Set();
  for (const line of String(value ?? "").split(/\r?\n/)) {
    const normalized = normalizeTranslationLine(line);
    if (!normalized) continue;
    const candidate = normalized.includes(":") ? normalized.slice(0, normalized.indexOf(":")) : normalized;
    const heading = normalizeEnglishHeading(candidate);
    if (heading) {
      headings.add(heading);
    }
  }
  return headings;
};

const collectEnglishHeavyLines = (value = "") => {
  const lines = new Set();
  for (const line of String(value ?? "").split(/\r?\n/)) {
    const normalized = normalizeTranslationLine(line);
    if (!normalized || cjkPattern.test(normalized) || /^<\/?[^>]+>$/.test(normalized)) continue;
    const letters = (normalized.match(/[A-Za-z]/g) ?? []).length;
    if (letters < 8) continue;
    lines.add(normalized.toLowerCase());
  }
  return lines;
};

const getTranslationResidue = (original, translated) => {
  const originalHeadings = collectEnglishHeadings(original);
  const translatedHeadings = collectEnglishHeadings(translated);
  const repeatedHeadings = [...translatedHeadings].filter((heading) => originalHeadings.has(heading));

  const originalLines = collectEnglishHeavyLines(original);
  const translatedLines = collectEnglishHeavyLines(translated);
  const repeatedLines = [...translatedLines].filter((line) => originalLines.has(line));

  return {
    repeatedHeadings,
    repeatedLines
  };
};

const isTranslationFieldUsable = (original, translated) => {
  if (!hasLocalizedChineseText(translated)) {
    return false;
  }
  const residue = getTranslationResidue(original, translated);
  return residue.repeatedHeadings.length < 3 && residue.repeatedLines.length < 2;
};

const reviewTranslationPayload = (entries = [], payload = {}) => {
  const fields = {};
  const rejectedKeys = [];
  let translatedCount = 0;

  for (const [key, original] of entries) {
    const candidate = String(payload?.[key] ?? "").trim();
    if (candidate && isTranslationFieldUsable(original, candidate)) {
      fields[key] = candidate;
      translatedCount += 1;
      continue;
    }
    fields[key] = original;
    rejectedKeys.push(key);
  }

  return {
    fields,
    translatedCount,
    rejectedKeys
  };
};

const buildStructuredTask = ({
  goal,
  outputShape = [],
  hardRules = [],
  context = [],
  input
}) =>
  [
    goal,
    ...responseFormatInstructions.jsonObject,
    ...outputShape,
    ...hardRules,
    ...context.filter(Boolean),
    "输入 JSON：",
    JSON.stringify(input, null, 2)
  ].join("\n\n");

const parseStrictJsonObject = (value) => {
  const payload = parseJsonObject(value);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }
  return payload;
};

const runStructuredJsonTask = async ({
  data,
  provider,
  preset,
  buildTask,
  validatePayload,
  maxTokens,
  errorMessage
}) => {
  let invalidJson = false;
  let retryReason = "";
  let result = null;

  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const text = await callUtilityModel({
        provider,
        preset,
        messages: [{
          role: "user",
          content: buildTask({ invalidJson, retryReason, attempt })
        }],
        maxTokens
      });
      const payload = parseStrictJsonObject(text);
      if (!payload) {
        invalidJson = true;
        retryReason = "上一次没有返回合法 JSON。";
        continue;
      }
      invalidJson = false;
      const validated = validatePayload(payload);
      if (!validated) {
        retryReason = "上一次返回的字段不符合要求。";
        continue;
      }
      result = validated;
      break;
    }
    if (provider?.id) {
      updateProviderStatusInData(data, provider.id, {
        state: "ok",
        message: "运行正常",
        checkedAt: now()
      });
    }
  } catch (error) {
    if (provider?.id) {
      updateProviderStatusInData(data, provider.id, {
        state: "error",
        message: error?.message ?? errorMessage,
        checkedAt: now()
      });
    }
    throw error;
  }

  if (!result) {
    throw new Error(errorMessage);
  }

  return result;
};

const buildTranslationTask = (entries = [], instructions = [], rejectedKeys = [], invalidJson = false) =>
  [
    "请把下面内容翻译成自然中文。",
    ...responseFormatInstructions.jsonObject,
    "返回 JSON 对象，键名必须与输入完全一致。",
    "保留 Markdown 结构、列表、换行、代码块和角色设定格式。",
    "所有自然语言标题、字段名、段落、列表项都必须译成中文。",
    "像 Why {{user}} Matters、How They Show Care、Possessiveness、Example Relationship Moment、Reproduction vs. Human Sexuality 这类英文标题也必须翻成中文。",
    "仅保留 {{user}}、{{char}}、代码、专有名词、标签枚举值或确实不该翻译的标记。",
    "不要添加解释，不要扩写，不要总结。",
    ...(invalidJson ? ["上一次没有返回合法 JSON，这一次必须严格只输出单个 JSON 对象。"] : []),
    ...(rejectedKeys.length > 0 ? [`上一次这些字段仍残留未翻译英文，请全部改成中文：${rejectedKeys.join("、")}`] : []),
    ...instructions,
    "输入字段：",
    ...entries.map(([key, value]) => `${key}:\n${value}`)
  ].join("\n\n");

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
  let review = { fields, translatedCount: 0, rejectedKeys: entries.map(([key]) => key) };
  let invalidJson = false;

  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const translatedText = await callUtilityModel({
        provider: normalizedProvider,
        preset,
        messages: [{
          role: "user",
          content: buildTranslationTask(entries, instructions, review.rejectedKeys, invalidJson)
        }],
        maxTokens: 1600
      });
      const payload = parseJsonObject(translatedText);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        invalidJson = true;
        continue;
      }
      invalidJson = false;
      review = reviewTranslationPayload(entries, payload);
      if (review.rejectedKeys.length === 0) {
        break;
      }
    }
    if (provider?.id) {
      updateProviderStatusInData(data, provider.id, {
        state: "ok",
        message: "运行正常",
        checkedAt: now()
      });
    }
  } catch (error) {
    if (provider?.id) {
      updateProviderStatusInData(data, provider.id, {
        state: "error",
        message: error?.message ?? "翻译调用失败",
        checkedAt: now()
      });
    }
    throw error;
  }

  if (review.translatedCount === 0) {
    throw new Error("模型没有返回可用的完整中文翻译，请重试或更换模型。");
  }

  return review.fields;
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

const normalizeSummaryPayload = (payload, fallbackMessageId) => {
  const short = String(payload?.short ?? "").trim();
  const long = String(payload?.long ?? "").trim();
  const sourceUpToMessageId = String(payload?.sourceUpToMessageId ?? fallbackMessageId ?? "").trim();
  if (!short || !long || !sourceUpToMessageId) {
    return null;
  }
  return {
    short,
    long,
    updatedAt: now(),
    sourceUpToMessageId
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
  const lastMessageId = (conversation.messages ?? [])[Math.max((conversation.messages ?? []).length - 1, 0)]?.id ?? "";
  const transcript = (conversation.messages ?? [])
    .slice(-36)
    .map((message) => ({
      role: message.role,
      id: message.id,
      content: sanitizeMessageForPrompt(message.content)
    }));
  const task = buildStructuredTask({
    goal: "请把下面的角色扮演/世界聊天压缩成结构化摘要。",
    outputShape: [
      "返回字段：short、long、sourceUpToMessageId。",
      "short：1-2 句短摘要。",
      "long：必须使用以下固定结构并完整输出这些小标题：当前剧情进展、已确认人物关系、已确认事实/设定、用户偏好/限制、未完成目标/悬念。",
      "sourceUpToMessageId：必须原样返回我给出的 lastMessageId。"
    ],
    hardRules: [
      "摘要内容使用自然中文。",
      "不要编造记录里不存在的信息。",
      "不要遗漏关键关系、限制和进行中的目标。"
    ],
    context: [
      character?.name ? `角色：${character.name}` : "",
      worldPack?.name ? `世界：${worldPack.name}` : ""
    ],
    input: {
      lastMessageId,
      messages: transcript
    }
  });
  return [{ role: "user", content: task }];
};

const buildMemoryExtractionMessages = (conversation, character, worldPack) => {
  const transcriptMessages = (conversation.messages ?? []).slice(-10);
  const transcript = transcriptMessages.map((message) => ({
    role: message.role,
    id: message.id,
    content: sanitizeMessageForPrompt(message.content)
  }));
  const task = buildStructuredTask({
    goal: "请从下面聊天中提取适合长期保留的稳定记忆。",
    outputShape: [
      "返回字段：items。",
      "items：数组。",
      "每个 item 字段：scope、type、content、confidence、sourceMessageIds。"
    ],
    hardRules: [
      "scope 只允许 conversation 或 global。",
      "type 只允许 user_profile、relationship、goal、world_state、preference、constraint。",
      "content 必须简洁、稳定、可复用。",
      "confidence 必须是 0 到 1 之间的小数。",
      "sourceMessageIds 必须是输入里出现过的消息 id 数组。",
      "只保留稳定且长期有用的信息，不要提取短期寒暄。",
      "没有合适记忆时返回 {\"items\":[]}。"
    ],
    context: [
      character?.name ? `角色：${character.name}` : "",
      worldPack?.name ? `世界：${worldPack.name}` : ""
    ],
    input: {
      messages: transcript
    }
  });
  return {
    messages: [{ role: "user", content: task }],
    recentMessageIds: transcriptMessages.map((message) => message.id)
  };
};

const buildAutoTagTask = (character, allowedTags = [], invalidJson = false, retryReason = "") =>
  buildStructuredTask({
    goal: "请根据角色信息选择最合适的标签。",
    outputShape: [
      "返回字段：tags。",
      "tags：字符串数组，按重要性排序。"
    ],
    hardRules: [
      "只能从 allowedTags 中选择，不允许创造新标签。",
      "最多返回 6 个标签。",
      "不要返回“原创”或“原创内容”。",
      "优先选择角色题材、物种、关系、风格、作品来源等高信息量标签。",
      "如果信息不足，返回尽可能少但准确的标签。"
    ],
    context: [
      invalidJson ? "上一次没有返回合法 JSON，这一次必须严格只输出单个 JSON 对象。" : "",
      retryReason || ""
    ],
    input: {
      allowedTags,
      character: {
        name: character.name,
        subtitle: character.subtitle,
        description: character.description,
        personality: character.personality,
        scenario: character.scenario,
        firstMessage: character.firstMessage,
        existingTags: Array.isArray(character.tags) ? character.tags : []
      }
    }
  });

const normalizeAutoTagPayload = (payload, allowedTags = []) => {
  const allowed = new Set(allowedTags);
  const tags = normalizeTags(Array.isArray(payload?.tags) ? payload.tags : []).filter((tag) => allowed.has(tag)).slice(0, 6);
  return tags.length > 0 ? tags : null;
};

const maybeAutoTagCharacter = async (data, character) => {
  const preset = getActivePreset(data);
  const provider = resolvePresetProvider(data, preset);
  const normalizedProvider = provider ? normalizeProvider(provider) : null;
  if (!preset || !normalizedProvider || normalizedProvider.enabled === false) {
    return suggestCharacterTags(character).slice(0, 6);
  }

  const allowedTags = normalizeTagLibrary([
    ...getCanonicalTagList(),
    ...(Array.isArray(data.tagLibrary) ? data.tagLibrary : [])
  ]).filter((tag) => tag !== "原创" && tag !== "原创内容");

  const modelTags = await runStructuredJsonTask({
    data,
    provider: normalizedProvider,
    preset,
    maxTokens: 360,
    errorMessage: "模型没有返回有效标签，请重试或更换模型。",
    buildTask: ({ invalidJson, retryReason }) => buildAutoTagTask(character, allowedTags, invalidJson, retryReason),
    validatePayload: (payload) => normalizeAutoTagPayload(payload, allowedTags)
  });

  return modelTags;
};

const refreshConversationContextState = async ({ data, conversation, character, provider, preset, promptContext }) => {
  const worldPack = data.worldPacks?.find((item) => item.id === conversation.worldPackId);
  const normalizedConversation = normalizeConversationState(conversation);
  const utilityModelSupported = normalizedConversation.imageGenerationEnabled !== true;

  if (provider && preset && utilityModelSupported && shouldRefreshSummary(normalizedConversation, promptContext)) {
    try {
      const nextSummary = await runStructuredJsonTask({
        data,
        provider,
        preset,
        maxTokens: 900,
        errorMessage: "摘要生成失败",
        buildTask: ({ invalidJson, retryReason }) =>
          [
            invalidJson ? "上一次没有返回合法 JSON，这一次必须严格只输出单个 JSON 对象。" : "",
            retryReason || "",
            buildSummaryMessages(normalizedConversation, character, worldPack)[0].content
          ].filter(Boolean).join("\n\n"),
        validatePayload: (payload) =>
          normalizeSummaryPayload(
            payload,
            normalizedConversation.messages[normalizedConversation.messages.length - 1]?.id ?? ""
          )
      });
      if (nextSummary?.long) {
        normalizedConversation.summary = nextSummary;
      }
    } catch (error) {
      if (provider?.id) {
        updateProviderStatusInData(data, provider.id, {
          state: "error",
          message: error?.message ?? "摘要生成失败",
          checkedAt: now()
        });
      }
      console.warn("Summary refresh skipped:", error?.message ?? error);
    }
  }

  if (provider && preset && utilityModelSupported && normalizedConversation.contextSettings.enableMemory) {
    try {
      const memoryTask = buildMemoryExtractionMessages(normalizedConversation, character, worldPack);
      const extractedItems = await runStructuredJsonTask({
        data,
        provider,
        preset,
        maxTokens: 700,
        errorMessage: "记忆提取失败",
        buildTask: ({ invalidJson, retryReason }) =>
          [
            invalidJson ? "上一次没有返回合法 JSON，这一次必须严格只输出单个 JSON 对象。" : "",
            retryReason || "",
            memoryTask.messages[0].content
          ].filter(Boolean).join("\n\n"),
        validatePayload: (payload) => normalizeMemoryExtractionPayload(payload, memoryTask.recentMessageIds)
      });
      normalizedConversation.memoryItems = mergeMemoryItems(normalizedConversation.memoryItems ?? [], extractedItems);
    } catch (error) {
      if (provider?.id) {
        updateProviderStatusInData(data, provider.id, {
          state: "error",
          message: error?.message ?? "记忆提取失败",
          checkedAt: now()
        });
      }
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
    const latestUserPrompt = extractImagePromptText(
      normalizedConversation.messages?.[normalizedConversation.messages.length - 1]?.content ?? ""
    );
    const shouldUseImageGeneration = normalizedConversation.imageGenerationEnabled === true;
    const reply = shouldUseImageGeneration
      ? await (async () => {
          if (!latestUserPrompt) {
            throw new Error("已开启文生图，但这条消息没有可用的文字提示词。当前仅支持文生图，不支持只上传图片。");
          }
          const imageReply = await callOpenAIImageGeneration({
            provider,
            preset,
            prompt: latestUserPrompt
          });
          const imageUrl = await saveBufferToUploads(
            imageReply.buffer,
            imageReply.mimeType || detectImageMimeTypeFromBuffer(imageReply.buffer) || "image/png",
            "generated-image"
          );
          return {
            model: imageReply.model,
            content: buildGeneratedImageMessage(
              imageUrl,
              String(imageReply.revisedPrompt ?? "").trim(),
              buildGeneratedImageName(latestUserPrompt)
            ),
            usage: imageReply.usage
          };
        })()
      : await callOpenAICompatible({ provider, preset, messages: prompt.messages });
    if (reply) {
      if (provider?.id) {
        updateProviderStatusInData(data, provider.id, {
          state: "ok",
          message: "运行正常",
          checkedAt: now()
        });
      }
      return {
        ...reply,
        conversation: normalizedConversation,
        prompt
      };
    }
  } catch (error) {
    console.error("Model call failed:", error);
    if (provider?.id) {
      updateProviderStatusInData(data, provider.id, {
        state: "error",
        message: error?.message ?? "聊天调用失败",
        checkedAt: now()
      });
    }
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
  const data = materializeResponseSnapshot(store.snapshot());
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

app.post("/api/backup/export", async (request, response) => {
  try {
    const selection = normalizeBackupSelection(request.body?.selection);
    const snapshot = store.snapshot();
    const archiveBuffer = await buildBackupArchive({
      snapshot,
      selection,
      providerSecrets: selection.secrets ? store.providerSecrets : {}
    });
    const stamp = now().replace(/[:.]/g, "-");
    const fileName = `lumentale-backup-${stamp}.zip`;
    const filePath = path.join(backupDir, fileName);
    await fs.mkdir(backupDir, { recursive: true });
    await fs.writeFile(filePath, archiveBuffer);
    response.json({
      ok: true,
      fileName,
      filePath,
      selection
    });
  } catch (error) {
    response.status(400).json({ error: error.message ?? "备份导出失败。" });
  }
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
  response.json(store.snapshot().characters.map(materializeResponseCharacter));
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
  response.status(201).json(materializeResponseCharacter(created));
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
  response.json(materializeResponseCharacter(updated));
});

app.post("/api/characters/:id/auto-tags", async (request, response) => {
  const data = store.data;
  const character = data.characters.find((item) => item.id === request.params.id);
  if (!character) {
    response.status(404).json({ error: "Character not found." });
    return;
  }

  const nextTags = await maybeAutoTagCharacter(data, character);
  const updated = await store.update((draft) => {
    const target = draft.characters.find((item) => item.id === request.params.id);
    if (!target) return null;
    target.tags = nextTags;
    target.updatedAt = now();
    mergeTagLibrary(draft, target.tags);
    return target;
  });

  if (!updated) {
    response.status(404).json({ error: "Character not found." });
    return;
  }
  response.json(materializeResponseCharacter(updated));
});

app.post("/api/characters/:id/translate", async (request, response) => {
  const data = store.data;
  const character = data.characters.find((item) => item.id === request.params.id);
  if (!character) {
    response.status(404).json({ error: "Character not found." });
    return;
  }

  try {
    const translated = await maybeTranslateCharacterFields(data, character);
    const updated = await store.update((draft) => {
      const target = draft.characters.find((item) => item.id === request.params.id);
      if (!target) return null;
      Object.assign(target, translated, { id: target.id, updatedAt: now() });
      return target;
    });
    response.json(materializeResponseCharacter(updated));
  } catch (error) {
    await store.save();
    response.status(400).json({ error: error.message ?? "角色翻译失败。" });
  }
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

app.post(
  "/api/import/character",
  upload.single("file"),
  async (request, response) => {
  try {
    if (!request.file) {
      response.status(400).json({ error: "No file uploaded." });
      return;
    }

    const isPng = isPngUpload(request.file);
    const payload = readUploadedStructuredPayload(request.file, "file");

    let character = normalizeCharacter(payload);
    const importedSource = mergeSourceInfo(
      normalizeImportedCharacterSource({
        name: request.body.sourceName,
        url: request.body.sourceUrl,
        license: request.body.sourceLicense
      }),
      payload?.source
    );
    const localPath = await saveImportedSourceFile({
      kind: "character",
      buffer: request.file.buffer,
      label: character.name || request.file.originalname || "character-import",
      originalName: request.file.originalname ?? "character-import",
      mimeType: request.file.mimetype ?? "",
      sourceUrl: importedSource?.url ?? "",
      fallbackExtension: isPng ? ".png" : ".json"
    });
    character = {
      ...character,
      source: buildStoredSourceInfo({
        source: importedSource ?? {},
        fallbackName: importedSource?.name || "本地导入",
        localPath
      })
    };
    if (isPng) {
      character = {
        ...character,
        avatarUrl: await saveBufferToUploads(
          request.file.buffer,
          request.file.mimetype ?? "",
          request.file.originalname ?? "character.png"
        )
      };
    }
    const created = await store.update((data) => {
      data.characters.unshift(character);
      mergeTagLibrary(data, character.tags);
      return character;
    });
    response.status(201).json(materializeResponseCharacter(created));
  } catch (error) {
    response.status(400).json({ error: error.message ?? "角色导入失败。" });
  }
  }
);

app.get("/api/worldbooks", (_request, response) => {
  response.json(store.snapshot().worldbooks.map(materializeResponseWorldbook));
});

app.post("/api/worldbooks", async (request, response) => {
  const created = await store.update((data) => {
    const worldbook = normalizeWorldbook(request.body);
    data.worldbooks.unshift(worldbook);
    return worldbook;
  });
  response.status(201).json(materializeResponseWorldbook(created));
});

app.post("/api/import/worldbook", upload.single("file"), async (request, response) => {
  try {
    const payload = readUploadedStructuredPayload(request.file, "worldbook");
    const importedSource = mergeSourceInfo(
      {
        name: request.body.sourceName,
        url: request.body.sourceUrl,
        license: request.body.sourceLicense
      },
      payload?.source
    );
    const localPath = await saveImportedSourceFile({
      kind: "worldbook",
      buffer: request.file.buffer,
      label:
        String(payload?.name ?? payload?.title ?? "").trim() ||
        request.file?.originalname ||
        "worldbook-import",
      originalName: request.file?.originalname ?? "worldbook-import",
      mimeType: request.file?.mimetype ?? "",
      sourceUrl: importedSource?.url ?? "",
      fallbackExtension: isPngUpload(request.file) ? ".png" : ".json"
    });
    const worldbook = {
      ...materializeWorldbookForImport(payload),
      source: buildStoredSourceInfo({
        source: importedSource ?? {},
        fallbackName: importedSource?.name || "本地导入",
        localPath
      })
    };
    const created = await store.update((data) => {
      data.worldbooks ??= [];
      data.worldbooks.unshift(worldbook);
      return worldbook;
    });
    response.status(201).json(materializeResponseWorldbook(created));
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
  response.json((store.snapshot().worldPacks ?? []).map(materializeResponseWorldPack));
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
        imageGenerationEnabled: payload.conversationConfig?.imageGenerationEnabled === true,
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

  if (characterId && worldPackId) {
    response.status(400).json({ error: "角色卡和世界不能同时选择。" });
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
        title: request.body.title || (character ? `与${character.name}的新聊天` : worldPack?.name ?? "空白聊天"),
      characterId,
      worldPackId,
      customAvatarUrl: resolvedConfig.customAvatarUrl ?? "",
      userAvatarUrl: resolvedConfig.userAvatarUrl ?? "",
      showUserAvatar: resolvedConfig.showUserAvatar === true,
      backgroundUrl: resolvedConfig.backgroundUrl ?? "",
      imageGenerationEnabled: request.body.imageGenerationEnabled === true,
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
    if (request.body.imageGenerationEnabled !== undefined) {
      normalizedConversation.imageGenerationEnabled = request.body.imageGenerationEnabled === true;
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
          const normalized = normalizeProvider({
            ...provider,
            apiKey: normalizeProviderSecret(provider, existing)
          });
          normalized.importedModels = Array.isArray(provider?.importedModels)
            ? provider.importedModels
                .map((model) => ({
                  id: String(model?.id ?? "").trim(),
                  label: String(model?.label ?? "").trim(),
                  ownedBy: String(model?.ownedBy ?? "").trim()
                }))
                .filter((model) => model.id)
            : Array.isArray(existing?.importedModels)
              ? existing.importedModels
              : [];
          normalized.status = normalizeProviderStatus({
            ...(existing ?? {}),
            ...normalized,
            status: provider?.status ?? existing?.status
          });
          return normalized;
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
    if (provider.id) {
      await store.update((data) => {
        const target = data.providers.find((item) => item.id === provider.id);
        if (!target) return null;
        target.status = {
          state: "ok",
          message: "运行正常",
          checkedAt: now()
        };
        return target;
      });
    }
    response.json({ models });
  } catch (error) {
    if (provider.id) {
      await store.update((data) => {
        updateProviderStatusInData(data, provider.id, {
          state: "error",
          message: error.message ?? "读取模型列表失败",
          checkedAt: now()
        });
        return null;
      });
    }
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
  const useImageGeneration = request.body.imageGeneration === true;

  try {
    const reply = useImageGeneration
      ? await (async () => {
          const imageReply = await callOpenAIImageGeneration({
            provider,
            preset: {
              model,
              temperature: 0.2,
              topP: 1,
              maxTokens: 80,
              frequencyPenalty: 0,
              presencePenalty: 0
            },
            prompt: request.body.prompt ?? "画一张简单的彩色测试图。"
          });
          return {
            model: imageReply?.model ?? model,
            content: "已生成测试图片。"
          };
        })()
      : await callOpenAICompatible({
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
    if (provider.id) {
      await store.update((data) => {
        updateProviderStatusInData(data, provider.id, {
          state: "ok",
          message: "运行正常",
          checkedAt: now()
        });
        return null;
      });
    }
    response.json({ ok: true, model: reply?.model ?? model, text: reply?.content ?? "" });
  } catch (error) {
    if (provider.id) {
      await store.update((data) => {
        updateProviderStatusInData(data, provider.id, {
          state: "error",
          message: error.message ?? "模型测试失败。",
          checkedAt: now()
        });
        return null;
      });
    }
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
    const result = await searchExploreEntries(snapshot, {
      query: String(request.query.q ?? ""),
      source: String(request.query.source ?? "all"),
      status: String(request.query.status ?? "all"),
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
    const detail = await getExploreDetail(snapshot, request.params.source, request.params.id);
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
    const { buffer } = await fetchExploreImageSource({ source, id, variant: String(request.query.variant ?? "full") });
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
    const { buffer } = await fetchExploreImageSource({ source, id, variant: String(request.query.variant ?? "full") });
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
    const detail = await getExploreDetail(snapshot, source, id);
    const explorePayload = await loadExploreImportPayloadWithFallback({
      entry: detail.localEntry,
      source,
      id
    });
    const repositorySource =
      detail.localEntry && source === "library"
        ? mapExploreEntryToRepositoryUrls(detail.localEntry)
        : mapLocalSourceUrlToRepositoryUrls(String(explorePayload.sourceInfo?.url ?? detail.item.sourceUrl ?? "").trim());
    const sourceUrl = resolveExplorePayloadSourceUrl({ payload: explorePayload, detail });
    const downloadUrl = resolveExploreDownloadUrl({ payload: explorePayload, detail });
    const existingCharacter = (snapshot.characters ?? []).find((item) => sourceUrlMatches(item.source?.url, sourceUrl));
    if (existingCharacter) {
      response.json({
        type: "character",
        item: materializeResponseCharacter(existingCharacter),
        alreadyImported: true,
        sourceSaved: await localSourceFileExists(existingCharacter.source?.localPath)
      });
      return;
    }
    const existingWorldbook = (snapshot.worldbooks ?? []).find((item) => sourceUrlMatches(item.source?.url, sourceUrl));
    if (existingWorldbook) {
      const existingWorldPack = findImportedWorldPackForSource(snapshot.worldPacks ?? [], sourceUrl, existingWorldbook.id);
      let worldPackCreated = false;
      if (!existingWorldPack) {
        await store.update((data) => {
          data.worldPacks ??= [];
          const activePreset = getActivePreset(data);
          data.worldPacks.unshift(
            buildImportedWorldPackFromWorldbook({
              worldbook: existingWorldbook,
              detail,
              sourceUrl,
              activePresetId: activePreset?.id ?? ""
            })
          );
          return true;
        });
        worldPackCreated = true;
      }
      response.json({
        type: "worldbook",
        item: materializeResponseWorldbook(existingWorldbook),
        alreadyImported: true,
        sourceSaved: await localSourceFileExists(existingWorldbook.source?.localPath),
        worldPackCreated
      });
      return;
    }

    if (detail.item.type === "worldbook") {
      let importSourceBuffer = createImportSourceJsonBuffer(explorePayload.detail ?? {});
      let importSourceContentType = "application/json; charset=utf-8";
      let importSourceOriginalName = basenameFromSourceUrl(downloadUrl) || `${detail.item.name || "explore-worldbook"}.json`;
      let worldbookPayload =
        explorePayload.detail && typeof explorePayload.detail === "object"
          ? {
              ...explorePayload.detail,
              name:
                String(explorePayload.detail.name ?? "").trim() ||
                String(explorePayload.detail.title ?? "").trim() ||
                detail.item.name
            }
          : { name: detail.item.name, entries: [] };
      if (isExternalExploreImportUrl(downloadUrl)) {
        const remoteAsset = await fetchRepositoryAsset({
          url: downloadUrl,
          fallbackRelativePath: repositorySource?.relativePath ?? ""
        });
        importSourceBuffer = remoteAsset.buffer;
        importSourceContentType = remoteAsset.contentType ?? importSourceContentType;
        importSourceOriginalName = basenameFromSourceUrl(remoteAsset.resolvedUrl || downloadUrl) || importSourceOriginalName;
        const remoteExt = path.extname(importSourceOriginalName).toLowerCase();
        const remotePayload =
          remoteExt === ".png"
            ? parsePngCharacterCard(remoteAsset.buffer)
            : JSON.parse(remoteAsset.buffer.toString("utf8"));
        worldbookPayload = {
          ...remotePayload,
          name:
            String(remotePayload?.name ?? "").trim() ||
            String(remotePayload?.title ?? "").trim() ||
            detail.item.name
        };
      } else {
        importSourceBuffer = createImportSourceJsonBuffer(worldbookPayload);
      }
      const normalizedWorldbook = normalizeWorldbook(worldbookPayload);
      const localizedWorldbookName = buildCardDisplayFields({
        name: normalizedWorldbook.name,
        cardName: normalizedWorldbook.name,
        description: normalizedWorldbook.description,
        originalDescription: normalizedWorldbook.description,
        type: "worldbook",
        summaryLimit: 92
      }).name;
      const localPath = await saveImportedSourceFile({
        kind: "worldbook",
        buffer: importSourceBuffer,
        label: localizedWorldbookName || detail.item.name || "explore-worldbook",
        originalName: importSourceOriginalName,
        mimeType: importSourceContentType,
        sourceUrl: downloadUrl || sourceUrl,
        fallbackExtension: ".json"
      });
      const worldbook = {
        ...normalizedWorldbook,
        name: localizedWorldbookName,
        source: buildStoredSourceInfo({
          source: {
            name: detail.item.sourceLabel || detail.item.source,
            url: sourceUrl,
            license: detail.item.license || explorePayload.sourceInfo?.license || undefined
          },
          fallbackName: detail.item.sourceLabel || detail.item.source || "探索导入",
          localPath
        })
      };
      const created = await store.update((data) => {
        data.worldPacks ??= [];
        data.worldbooks.unshift(worldbook);
        const activePreset = getActivePreset(data);
        const worldPack = buildImportedWorldPackFromWorldbook({
          worldbook,
          detail,
          sourceUrl,
          activePresetId: activePreset?.id ?? ""
        });
        data.worldPacks.unshift(worldPack);
        return { worldbook, worldPack };
      });
      response.status(201).json({
        type: "worldbook",
        item: materializeResponseWorldbook(created.worldbook),
        alreadyImported: false,
        sourceSaved: true,
        worldPackCreated: true
      });
      return;
    }

    let localAvatarUrl = "";
    let characterSourcePayload =
      explorePayload.detail && typeof explorePayload.detail === "object" ? explorePayload.detail : {};
    let characterCardBuffer = explorePayload.cardBuffer;
    let characterCardContentType = explorePayload.cardContentType;
    let importSourceBuffer = Buffer.isBuffer(characterCardBuffer) ? characterCardBuffer : null;
    let importSourceContentType = characterCardContentType || "";
    let importSourceOriginalName = basenameFromSourceUrl(downloadUrl) || `${detail.item.name || "explore-character"}.json`;

    if (isExternalExploreImportUrl(downloadUrl)) {
      const sourceAsset = await fetchRepositoryAsset({
        url: downloadUrl,
        fallbackRelativePath: repositorySource?.relativePath ?? ""
      });
      const sourceBuffer = sourceAsset.buffer;
      const sourceContentType = sourceAsset.contentType ?? "";
      const sourceExt = path.extname(basenameFromSourceUrl(sourceAsset.resolvedUrl || downloadUrl)).toLowerCase();
      importSourceBuffer = sourceBuffer;
      importSourceContentType = sourceContentType || importSourceContentType;
      importSourceOriginalName = basenameFromSourceUrl(sourceAsset.resolvedUrl || downloadUrl) || importSourceOriginalName;
      if (sourceExt === ".png") {
        characterCardBuffer = sourceBuffer;
        characterCardContentType = sourceContentType || "image/png";
        try {
          characterSourcePayload = parsePngCharacterCard(sourceBuffer);
        } catch {
          characterSourcePayload = characterSourcePayload || {};
        }
      } else if (sourceExt === ".json") {
        characterSourcePayload = JSON.parse(sourceBuffer.toString("utf8"));
      }
    }

    if (!importSourceBuffer) {
      importSourceBuffer = createImportSourceJsonBuffer(characterSourcePayload);
      importSourceContentType = "application/json; charset=utf-8";
      importSourceOriginalName = `${detail.item.name || "explore-character"}.json`;
    }

    if (characterCardBuffer) {
      localAvatarUrl = await saveBufferToUploads(
        characterCardBuffer,
        characterCardContentType,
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
        characterSourcePayload?.spec ??
        characterSourcePayload?.definition?.spec ??
        characterSourcePayload?.data?.spec ??
        undefined,
      ...(characterSourcePayload?.definition ?? characterSourcePayload?.data ?? characterSourcePayload ?? {}),
      name: explorePayload.item?.name || detail.item.name,
      description:
        characterSourcePayload?.description ??
        characterSourcePayload?.definition?.description ??
        characterSourcePayload?.data?.description ??
        detail.detail.description,
      first_mes:
        characterSourcePayload?.first_mes ??
        characterSourcePayload?.firstMessage ??
        characterSourcePayload?.definition?.first_mes ??
        characterSourcePayload?.data?.first_mes ??
        detail.detail.firstMessage,
      personality:
        characterSourcePayload?.personality ??
        characterSourcePayload?.definition?.personality ??
        characterSourcePayload?.data?.personality ??
        detail.detail.personality,
      scenario:
        characterSourcePayload?.scenario ??
        characterSourcePayload?.definition?.scenario ??
        characterSourcePayload?.data?.scenario ??
        detail.detail.scenario,
      creator_notes:
        characterSourcePayload?.creator_notes ??
        detail.item.author ??
        detail.item.sourceLabel ??
        "",
      tags: detail.item.tags
    };

    const normalizedImportedCharacter = normalizeCharacter(characterPayload);
    const localizedCharacterName = buildCardDisplayFields({
      name: normalizedImportedCharacter.name,
      cardName: normalizedImportedCharacter.name,
      description: normalizedImportedCharacter.description,
      originalDescription: normalizedImportedCharacter.description,
      type: "character",
      summaryLimit: 92
    }).name;
    const localPath = await saveImportedSourceFile({
      kind: "character",
      buffer: importSourceBuffer,
      label: localizedCharacterName || detail.item.name || "explore-character",
      originalName: importSourceOriginalName,
      mimeType: importSourceContentType,
      sourceUrl: downloadUrl || sourceUrl,
      fallbackExtension: Buffer.isBuffer(characterCardBuffer) ? ".png" : ".json"
    });

    const character = {
      ...normalizedImportedCharacter,
      name: localizedCharacterName,
      source: buildStoredSourceInfo({
        source: {
          name: detail.item.sourceLabel || detail.item.source,
          url: sourceUrl,
          license: detail.item.license || explorePayload.sourceInfo?.license || undefined
        },
        fallbackName: detail.item.sourceLabel || detail.item.source || "探索导入",
        localPath
      }),
      avatarUrl: localAvatarUrl
    };

    const created = await store.update((data) => {
      data.characters.unshift(character);
      return character;
    });
    response.status(201).json({
      type: "character",
      item: materializeResponseCharacter(created),
      alreadyImported: false,
      sourceSaved: true,
      downloadUrl: downloadUrl || undefined
    });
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
    if (!request.file) {
      throw new Error("No backup uploaded.");
    }
    const backupPath = await backupStoreFile();
    let payload;
    let providerSecrets = {};
    let shouldRehydrateImportSources = false;

    if (backupFileLooksLikeZip(request.file)) {
      const archive = await readBackupArchive(request.file.buffer);
      const manifest = archive.manifest ?? {};
      const snapshot = manifest.snapshot ?? {};
      const requiredArrays = ["characters", "worldbooks", "worldPacks", "conversations", "providers", "presets", "assets"];
      for (const key of requiredArrays) {
        if (!Array.isArray(snapshot[key])) {
          throw new Error(`备份文件缺少 ${key} 列表。`);
        }
      }
      payload = snapshot;
      providerSecrets = archive.providerSecrets ?? {};
      const restored = await persistBackupArchiveFiles(archive.fileEntries);
      shouldRehydrateImportSources =
        restored.restoredImportSources.size === 0 &&
        [...(snapshot.characters ?? []), ...(snapshot.worldbooks ?? []), ...(snapshot.worldPacks ?? [])].some(
          (item) => String(item?.source?.url ?? "").trim()
        );
    } else {
      payload = readUploadedJson(request.file, "backup");
      const requiredArrays = ["characters", "worldbooks", "worldPacks", "conversations", "providers", "presets", "assets"];
      for (const key of requiredArrays) {
        if (!Array.isArray(payload[key])) {
          throw new Error(`备份文件缺少 ${key} 列表。`);
        }
      }
    }

    const nextProviders =
      Object.keys(providerSecrets ?? {}).length > 0
        ? payload.providers
        : (payload.providers ?? []).map((provider) => ({ ...provider, apiKey: "" }));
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
      providers: nextProviders,
      presets: payload.presets,
      assets: payload.assets
    };
    const imported = await store.replace(nextData, { providerSecrets });
    const rehydration = shouldRehydrateImportSources ? await rehydrateImportedSourcesIntoStore() : null;
    response.json({
      ok: true,
      backupPath,
      counts: {
        characters: imported.characters.length,
        worldbooks: imported.worldbooks.length,
        worldPacks: imported.worldPacks.length,
        conversations: imported.conversations.length,
        assets: imported.assets.length,
        providers: imported.providers.length,
        presets: imported.presets.length
      },
      rehydration: rehydration?.counts ?? null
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

app.post("/api/maintenance/reconcile-import-state", async (_request, response) => {
  let charactersUpdated = 0;
  let worldbooksUpdated = 0;
  let worldPacksUpdated = 0;

  const updatedSnapshot = await store.update((data) => {
    for (const character of data.characters ?? []) {
      const storedLocalPath = String(character?.source?.localPath ?? "").trim();
      if (!storedLocalPath) continue;
      if (sourceHasExistingLocalCopy(character.source)) continue;
      character.source = buildStoredSourceInfo({
        source: {
          ...character.source,
          localPath: ""
        },
        fallbackName: character.source?.name || "本地导入"
      });
      character.updatedAt = now();
      charactersUpdated += 1;
    }

    for (const worldbook of data.worldbooks ?? []) {
      const storedLocalPath = String(worldbook?.source?.localPath ?? "").trim();
      if (!storedLocalPath) continue;
      if (sourceHasExistingLocalCopy(worldbook.source)) continue;
      worldbook.source = buildStoredSourceInfo({
        source: {
          ...worldbook.source,
          localPath: ""
        },
        fallbackName: worldbook.source?.name || "本地导入"
      });
      worldbook.updatedAt = now();
      worldbooksUpdated += 1;
    }

    for (const worldPack of data.worldPacks ?? []) {
      const storedLocalPath = String(worldPack?.source?.localPath ?? "").trim();
      if (!storedLocalPath) continue;
      if (sourceHasExistingLocalCopy(worldPack.source)) continue;
      worldPack.source = buildStoredSourceInfo({
        source: {
          ...worldPack.source,
          localPath: ""
        },
        fallbackName: worldPack.source?.name || "导入世界包"
      });
      worldPack.updatedAt = now();
      worldPacksUpdated += 1;
    }

    return materializeResponseSnapshot(data);
  });

  response.json({
    ok: true,
    counts: {
      charactersUpdated,
      worldbooksUpdated,
      worldPacksUpdated
    },
    sample: {
      characters: updatedSnapshot.characters.slice(0, 5).map((item) => ({
        id: item.id,
        name: item.name,
        localPath: item.source?.localPath ?? null,
        localPathRelative: item.source?.localPathRelative ?? null
      })),
      worldbooks: updatedSnapshot.worldbooks.slice(0, 5).map((item) => ({
        id: item.id,
        name: item.name,
        localPath: item.source?.localPath ?? null,
        localPathRelative: item.source?.localPathRelative ?? null
      }))
    }
  });
});

app.post("/api/system/reveal-source-file", async (request, response) => {
  try {
    const result = await revealFileInHostEnvironment(String(request.body?.filePath ?? ""));
    response.json(result);
  } catch (error) {
    response.status(400).json({ error: error.message ?? "打开本地目录失败。" });
  }
});

app.post("/api/maintenance/rehydrate-import-sources", async (_request, response) => {
  response.json(await rehydrateImportedSourcesIntoStore());
});

app.use((error, _request, response, _next) => {
  response.status(400).json({ error: error.message ?? "Unexpected error." });
});

if (shouldServeFrontend) {
  app.get("*", (request, response, next) => {
    if (request.path.startsWith("/api")) {
      next();
      return;
    }
    response.sendFile(path.join(frontendDistDir, "index.html"));
  });
}

const startServer = async ({ port: requestedPort = port } = {}) => {
  await store.init();
  await loadExploreIndex();

  return new Promise((resolve, reject) => {
    const server = app.listen(requestedPort, () => {
      const address = server.address();
      const actualPort = typeof address === "object" && address ? address.port : requestedPort;
      console.log(`LumenTale API listening on http://localhost:${actualPort}`);
      resolve({ server, port: actualPort });
    });
    server.on("error", reject);
  });
};

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  startServer().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

export { app, startServer };
