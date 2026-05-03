import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import cors from "cors";
import express from "express";
import multer from "multer";
import { JsonStore, now } from "./store.js";
import {
  normalizeCharacter,
  normalizeWorldbook,
  parsePngCharacterCard,
  normalizeTags,
  suggestCharacterTags
} from "./importers.js";
import {
  fetchExploreImageAsset,
  fetchExploreItemDetail,
  fetchExploreImportPayload,
  hasExploreSources,
  importedSourceUrls,
  isExplicitWorldbookPayload,
  normalizeExploreBaseUrl,
  searchExploreItems
} from "./explore.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const dataDir = path.resolve(rootDir, process.env.LUMENTALE_DATA_DIR ?? "data");
const exploreBaseUrl = normalizeExploreBaseUrl(process.env.LUMENTALE_EXPLORE_BASE_URL ?? "");
const port = Number(process.env.PORT ?? 8787);

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
const store = new JsonStore(dataDir);

app.use(cors({ origin: true }));
app.use(express.json({ limit: "4mb" }));
app.use("/uploads", express.static(path.join(dataDir, "uploads")));
app.use("/fixtures", express.static(path.join(rootDir, "fixtures")));

const publicProvider = (provider) => ({
  ...normalizeProvider(provider),
  apiKey: provider.apiKey ? "••••••••••••••••" : ""
});

const uploadDir = path.join(dataDir, "uploads");

const getActivePreset = (data) => data.presets.find((preset) => preset.active) ?? data.presets[0];
const exploreImageCache = new Map();
const exploreDetailTranslationCache = new Map();
const sanitizeCharacterTags = (tags = []) => normalizeTags(tags).slice(0, 6);
const clamp = (value, min, max, fallback) => {
  const numeric = Number(value);
  if (Number.isNaN(numeric)) return fallback;
  return Math.min(max, Math.max(min, numeric));
};
const normalizeExploreImageVariant = (value) => (value === "full" ? "full" : "thumb");
const renderExploreImage = async (buffer, variant) => {
  const pipeline = sharp(buffer, { animated: false }).rotate();
  if (variant === "thumb") {
    return pipeline.resize({ width: 220, height: 300, fit: "cover", position: "attention" }).webp({ quality: 68 }).toBuffer();
  }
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

  const rendered = await renderExploreImage(buffer, variant);
  exploreImageCache.set(cacheKey, rendered);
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
    maxTokens: clamp(conversation?.maxTokens, 64, 8192, basePreset.maxTokens),
    model: String(conversation?.model ?? basePreset.model ?? "").trim()
  };
};

const estimateTokens = (text) => Math.ceil(text.length / 4);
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
    return null;
  }
};

const translateJsonFields = async ({
  data,
  cacheKey = "",
  fields,
  prompt,
  maxTokens = 900
}) => {
  const normalized = Object.fromEntries(
    Object.entries(fields ?? {}).map(([key, value]) => [key, String(value ?? "").trim()])
  );
  const pendingKeys = Object.keys(normalized).filter((key) => normalized[key] && !cjkPattern.test(normalized[key]));
  if (pendingKeys.length === 0) {
    return normalized;
  }

  if (cacheKey && exploreDetailTranslationCache.has(cacheKey)) {
    return { ...normalized, ...exploreDetailTranslationCache.get(cacheKey) };
  }

  const preset = getActivePreset(data);
  const provider = resolvePresetProvider(data, preset);
  if (!preset || !provider?.enabled || !provider?.baseUrl || !provider?.apiKey) {
    return normalized;
  }

  try {
    const reply = await Promise.race([
      callOpenAICompatible({
        provider,
        preset: {
          ...preset,
          temperature: 0.2,
          topP: 0.9,
          maxTokens
        },
        messages: [
          { role: "system", content: prompt },
          {
            role: "user",
            content: JSON.stringify(
              Object.fromEntries(pendingKeys.map((key) => [key, normalized[key]]))
            )
          }
        ]
      }),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error("translate-timeout")), 2500);
      })
    ]);
    const translated = parseJsonObject(reply?.content);
    if (!translated || typeof translated !== "object") {
      return normalized;
    }

    const merged = { ...normalized };
    for (const key of pendingKeys) {
      const translatedValue = String(translated[key] ?? "").trim();
      if (translatedValue) {
        merged[key] = translatedValue;
      }
    }
    if (cacheKey) {
      exploreDetailTranslationCache.set(
        cacheKey,
        Object.fromEntries(pendingKeys.map((key) => [key, merged[key]]))
      );
    }
    return merged;
  } catch {
    return normalized;
  }
};

const maybeTranslateCharacterFields = async (data, character) => {
  const translated = await translateJsonFields({
    data,
    cacheKey: "",
    fields: {
      name: character.name,
      subtitle: character.subtitle,
      description: character.description
    },
    prompt:
      "你是角色卡本地化助手。把输入中的角色名称、副标题、简介翻译为自然中文。专有名词保留原意，可音译。只返回 JSON：{\"name\":\"\",\"subtitle\":\"\",\"description\":\"\"}。",
    maxTokens: 600
  });

  return {
    ...character,
    name: translated.name || character.name,
    subtitle: translated.subtitle || character.subtitle,
    description: translated.description || character.description
  };
};

const buildFallbackExploreDescription = (detail) => {
  const tags = Array.isArray(detail?.item?.tags) ? detail.item.tags.filter(Boolean).slice(0, 5) : [];
  const sourceLabel = String(detail?.item?.sourceLabel ?? detail?.item?.source ?? "探索来源").trim();
  const typeLabel = detail?.item?.type === "worldbook" ? "世界书" : "角色卡";
  const parts = [`这是来自 ${sourceLabel} 的${typeLabel}预览。`];
  if (tags.length > 0) {
    parts.push(`当前识别到的风格标签：${tags.join("、")}。`);
  }
  if (detail?.detail?.scenario) {
    parts.push("条目包含明确场景设定，适合直接接入剧情或世界背景。");
  }
  if (detail?.detail?.personality) {
    parts.push("人物性格信息已经收录，导入后可以继续精修语气和设定。");
  }
  if (detail?.detail?.firstMessage) {
    parts.push("附带开场白，可以直接作为新对话的起点。");
  }
  return parts.join("");
};

const maybeTranslateExploreDetail = async (data, detail) => {
  const descriptionSource = String(detail?.detail?.description ?? "").trim();
  const conciseDescriptionSource =
    descriptionSource.length > 900 ? `${descriptionSource.slice(0, 900)}...` : descriptionSource;
  const translated = await translateJsonFields({
    data,
    cacheKey: `${detail?.item?.source ?? ""}:${detail?.item?.id ?? ""}`,
    fields: {
      name: detail?.item?.name,
      description: conciseDescriptionSource,
      firstMessage: detail?.detail?.firstMessage,
      personality: detail?.detail?.personality,
      scenario: detail?.detail?.scenario
    },
    prompt:
      "你是角色卡与世界书预览的本地化助手。把输入中的名称翻译为自然中文；把简介整理成适合 UI 阅读的 3 到 6 句中文摘要；把开场白、性格、场景翻译为自然中文。保留专有名词含义。只返回 JSON：{\"name\":\"\",\"description\":\"\",\"firstMessage\":\"\",\"personality\":\"\",\"scenario\":\"\"}。",
    maxTokens: 1200
  });

  return {
    ...detail,
    item: {
      ...detail.item,
      name: translated.name || detail.item.name
    },
    detail: {
      ...detail.detail,
      description:
        (translated.description && cjkPattern.test(translated.description))
          ? translated.description
          : buildFallbackExploreDescription(detail),
      firstMessage: translated.firstMessage || detail.detail.firstMessage,
      personality: translated.personality || detail.detail.personality,
      scenario: translated.scenario || detail.detail.scenario
    }
  };
};

const getExploreTranslationKey = (source, id) => `${String(source ?? "").trim()}:${String(id ?? "").trim()}`;

const mergeExploreTranslation = (detail, translated = {}) => ({
  ...detail,
  item: {
    ...detail.item,
    name: translated.name ? String(translated.name).trim() : detail.item.name
  },
  detail: {
    ...detail.detail,
    description: translated.description ? String(translated.description).trim() : detail.detail.description,
    firstMessage: translated.firstMessage ? String(translated.firstMessage).trim() : detail.detail.firstMessage,
    personality: translated.personality ? String(translated.personality).trim() : detail.detail.personality,
    scenario: translated.scenario ? String(translated.scenario).trim() : detail.detail.scenario
  }
});

const getStoredExploreTranslation = (data, source, id) =>
  data.exploreTranslations?.[getExploreTranslationKey(source, id)] ?? null;

const getImportedExploreLocalization = (data, item) => {
  const sourceUrl = String(item?.sourceUrl ?? "").trim();
  if (!sourceUrl) return null;

  if (item?.type === "worldbook") {
    const worldbook = (data.worldbooks ?? []).find((entry) => entry.source?.url === sourceUrl);
    if (!worldbook) return null;
    return {
      name: worldbook.name,
      description: worldbook.description
    };
  }

  const character = (data.characters ?? []).find((entry) => entry.source?.url === sourceUrl);
  if (!character) return null;
  return {
    name: character.name,
    description: character.description,
    firstMessage: character.firstMessage,
    personality: character.personality,
    scenario: character.scenario
  };
};

const applyExploreLocalization = (data, detail) => {
  let localized = detail;
  const imported = getImportedExploreLocalization(data, detail.item);
  if (imported) {
    localized = mergeExploreTranslation(localized, imported);
  }
  const stored = getStoredExploreTranslation(data, detail.item.source, detail.item.id);
  if (stored) {
    localized = mergeExploreTranslation(localized, stored);
  }
  return localized;
};

const localizeExploreSearchItems = (data, items = []) =>
  items.map((item) => {
    const imported = getImportedExploreLocalization(data, item);
    const stored = getStoredExploreTranslation(data, item.source, item.id);
    const translated = stored ?? imported;
    if (!translated) return item;
    return {
      ...item,
      name: translated.name ? String(translated.name).trim() : item.name,
      description: translated.description ? String(translated.description).trim() : item.description
    };
  });

const buildPromptContext = (data, character, conversation) => {
  const worldPack = data.worldPacks?.find((pack) => pack.id === conversation.worldPackId);
  const worldbookIds = new Set(worldPack?.worldbookIds ?? []);
  const worldbooks = data.worldbooks.filter((book) => worldbookIds.has(book.id));
  const chatText = conversation.messages.map((message) => sanitizeMessageForPrompt(message.content)).join("\n");
  const normalizedChatText = chatText.toLocaleLowerCase();
  const activeEntries = worldbooks.flatMap((book) =>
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
    character?.description && `角色描述：${character.description}`,
    character?.personality && `性格：${character.personality}`,
    character?.scenario && `场景：${character.scenario}`,
    worldPack?.name && `当前世界：${worldPack.name}`,
    worldPack?.openingScene && `世界开局：${worldPack.openingScene}`,
    activeEntries.length > 0 &&
      `相关设定：\n${activeEntries.map((entry) => `- ${entry.title}: ${entry.content}`).join("\n")}`,
    character ? "保持角色一致，用自然的中文回复。" : "保持世界观一致，用自然的中文回复。"
  ]
    .filter(Boolean)
    .join("\n\n");

  const messages = [
    { role: "system", content: systemPrompt },
    ...conversation.messages.slice(-16).map((message) => ({
      role: message.role,
      content: sanitizeMessageForPrompt(message.content)
    }))
  ];

  return {
    worldPack,
    systemPrompt,
    activeEntries,
    messages,
    approxTokens: estimateTokens(messages.map((message) => message.content).join("\n"))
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
    await fs.writeFile(backupPath, JSON.stringify(store.snapshot(), null, 2), "utf8");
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
              messages,
              temperature: preset.temperature,
              top_p: preset.topP,
              max_tokens: preset.maxTokens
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

        const payload = await parseMaybeJson(response);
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

        const content =
          payload.choices?.[0]?.message?.content ??
          payload.choices?.[0]?.text ??
          null;
        if (content) {
          return {
            content,
            usage: normalizeUsage(payload, messages, content)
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

const generateAssistantReply = async ({ data, conversation, character }) => {
  const preset = resolveConversationPreset(data, conversation);
  const linkedProvider = resolvePresetProvider(data, preset);
  const provider = linkedProvider ? normalizeProvider(linkedProvider) : null;
  const prompt = buildPromptContext(data, character, conversation);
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
    const reply = await callOpenAICompatible({ provider, preset, messages: prompt.messages });
    if (reply) {
      return reply;
    }
  } catch (error) {
    const lastUserMessage = conversation.messages.filter((message) => message.role === "user").at(-1);
    console.error("Model call failed:", error);
    return {
      content: `我这边暂时没有连上模型服务，不过已经记住你刚才说的“${lastUserMessage?.content ?? "继续"}”。你可以稍后重试，或者去“预设”页检查渠道与模型连通性。`,
      usage: undefined
    };
  }

  return {
    content: `${character?.name ?? worldPack?.name ?? "当前会话"}轻声回应：“我听到了。等你接好 API 后，我就可以认真接住这段对话了。”`,
    usage: undefined
  };
};

app.get("/api/health", (_request, response) => {
  response.json({ ok: true, appName: "LumenTale", time: now() });
});

app.get("/api/bootstrap", (_request, response) => {
  const data = store.snapshot();
  response.json({
    ...data,
    providers: data.providers.map(publicProvider)
  });
});

app.get("/api/export", (_request, response) => {
  const data = store.snapshot();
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
    dataPath: path.join(dataDir, "store.json"),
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
      firstMessage: request.body.firstMessage ?? "",
      exampleDialog: request.body.exampleDialog ?? "",
      tags: sanitizeCharacterTags(request.body.tags ?? []),
      avatarColor: request.body.avatarColor ?? "#8fb8c9",
      createdAt: now(),
      updatedAt: now()
    };
    data.characters.unshift(character);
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
    Object.assign(character, request.body, { id: character.id, updatedAt: now() });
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
    character.tags = suggestCharacterTags(character);
    character.updatedAt = now();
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
  const character = store.snapshot().characters.find((item) => item.id === request.params.id);
  if (!character) {
    response.status(404).json({ error: "Character not found." });
    return;
  }
  response.setHeader(
    "content-disposition",
    `attachment; filename="${encodeURIComponent(character.name)}.character.json"`
  );
  response.json(character);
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
    const created = await store.update((data) => {
      data.characters.unshift(character);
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
    const payload = readUploadedJson(request, "worldpack");
    const created = await store.update((data) => {
      data.worldbooks ??= [];
      data.worldPacks ??= [];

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
      createdAt: now(),
      updatedAt: now()
    };
    data.worldPacks.unshift(worldPack);
    return worldPack;
  });
  response.status(201).json(created);
});

app.put("/api/worldpacks/:id", async (request, response) => {
  const updated = await store.update((data) => {
    const worldPack = data.worldPacks?.find((item) => item.id === request.params.id);
    if (!worldPack) return null;
    Object.assign(worldPack, request.body, { id: worldPack.id, updatedAt: now() });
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
  response.setHeader(
    "content-disposition",
    `attachment; filename="${encodeURIComponent(worldPack.name)}.worldpack.json"`
  );
  response.json({
    ...worldPack,
    worldbooks: data.worldbooks.filter((book) => worldPack.worldbookIds.includes(book.id))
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
  response.json(worldbook);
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
    messages: prompt.messages,
    approxTokens: prompt.approxTokens,
    preset: resolveConversationPreset(data, conversation)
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
  const starterMessage = character?.firstMessage || worldPack?.openingScene || "";

  const created = await store.update((mutable) => {
    const conversation = {
      id: randomUUID(),
      title: request.body.title || (character ? `与${character.name}的新聊天` : worldPack?.name ?? "新世界会话"),
      characterId,
      worldPackId,
      customAvatarUrl: request.body.customAvatarUrl ?? "",
      userAvatarUrl: request.body.userAvatarUrl ?? "",
      showUserAvatar: request.body.showUserAvatar ?? false,
      backgroundUrl: request.body.backgroundUrl ?? "",
      presetId: request.body.presetId ?? selectedPreset?.id ?? "",
      providerId: request.body.providerId ?? selectedPreset?.providerId ?? "",
      model: request.body.model ?? selectedPreset?.model ?? "",
      temperature: request.body.temperature ?? selectedPreset?.temperature ?? 0.7,
      topP: request.body.topP ?? selectedPreset?.topP ?? 0.9,
      maxTokens: request.body.maxTokens ?? selectedPreset?.maxTokens ?? 1024,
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
    mutable.conversations.unshift(conversation);
    return conversation;
  });
  response.status(201).json(created);
});

app.patch("/api/conversations/:id", async (request, response) => {
  const updated = await store.update((data) => {
    const conversation = data.conversations.find((item) => item.id === request.params.id);
    if (!conversation) return null;
    conversation.title = request.body.title?.trim() || conversation.title;
    if (request.body.presetId !== undefined) {
      conversation.presetId = String(request.body.presetId ?? "");
    }
    if (request.body.providerId !== undefined) {
      conversation.providerId = String(request.body.providerId ?? "");
    }
    if (request.body.model !== undefined) {
      conversation.model = String(request.body.model ?? "").trim();
    }
    if (request.body.customAvatarUrl !== undefined) {
      conversation.customAvatarUrl = String(request.body.customAvatarUrl ?? "");
    }
    if (request.body.userAvatarUrl !== undefined) {
      conversation.userAvatarUrl = String(request.body.userAvatarUrl ?? "");
    }
    if (request.body.showUserAvatar !== undefined) {
      conversation.showUserAvatar = Boolean(request.body.showUserAvatar);
    }
    if (request.body.backgroundUrl !== undefined) {
      conversation.backgroundUrl = String(request.body.backgroundUrl ?? "");
    }
    if (request.body.temperature !== undefined) {
      conversation.temperature = clamp(request.body.temperature, 0, 1, conversation.temperature ?? 0.7);
    }
    if (request.body.topP !== undefined) {
      conversation.topP = clamp(request.body.topP, 0, 1, conversation.topP ?? 0.9);
    }
    if (request.body.maxTokens !== undefined) {
      conversation.maxTokens = clamp(request.body.maxTokens, 64, 8192, conversation.maxTokens ?? 1024);
    }
    conversation.updatedAt = now();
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

  const character = data.characters.find((item) => item.id === conversation.characterId);
  const reply = await generateAssistantReply({ data, conversation, character });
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

  const character = data.characters.find((item) => item.id === conversation.characterId);

  conversation.messages.push(userMessage);
  conversation.updatedAt = now();

  const reply = await generateAssistantReply({ data, conversation, character });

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

app.get("/api/presets", (_request, response) => {
  const data = store.snapshot();
  response.json({
    providers: data.providers.map(publicProvider),
    presets: data.presets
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
        presets: data.presets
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
        maxTokens: 80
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
    const result = await searchExploreItems({
      baseUrl: exploreBaseUrl,
      query: String(request.query.q ?? ""),
      source: String(request.query.source ?? "all"),
      page: Number(request.query.page ?? 1),
      perPage: Number(request.query.perPage ?? request.query.per_page ?? 24),
      selectedTags: normalizeTags(String(request.query.tags ?? "")),
      includeAdult: request.query.includeAdult === "true",
      importedUrls: importedSourceUrls(snapshot)
    });
    response.json({
      ...result,
      items: localizeExploreSearchItems(snapshot, result.items),
      sourceConfigured: hasExploreSources(exploreBaseUrl)
    });
  } catch (error) {
    response.status(400).json({ error: error.message ?? "探索搜索失败。" });
  }
});

app.get("/api/explore/items/:source/:id", async (request, response) => {
  try {
    const snapshot = store.snapshot();
    const detail = await fetchExploreItemDetail({
      baseUrl: exploreBaseUrl,
      source: request.params.source,
      id: request.params.id,
      importedUrls: importedSourceUrls(snapshot)
    });
    response.json(applyExploreLocalization(snapshot, detail));
  } catch (error) {
    response.status(400).json({ error: error.message ?? "读取探索详情失败。" });
  }
});

app.post("/api/explore/items/:source/:id/translate", async (request, response) => {
  try {
    const snapshot = store.snapshot();
    const stored = getStoredExploreTranslation(snapshot, request.params.source, request.params.id);
    const detail = await fetchExploreItemDetail({
      baseUrl: exploreBaseUrl,
      source: request.params.source,
      id: request.params.id,
      importedUrls: importedSourceUrls(snapshot)
    });
    if (stored) {
      response.json(applyExploreLocalization(snapshot, detail));
      return;
    }
    const translated = await maybeTranslateExploreDetail(snapshot, detail);
    const localized = await store.update((data) => {
      const key = getExploreTranslationKey(request.params.source, request.params.id);
      data.exploreTranslations[key] = {
        name: translated.item.name,
        description: translated.detail.description,
        firstMessage: translated.detail.firstMessage,
        personality: translated.detail.personality,
        scenario: translated.detail.scenario,
        updatedAt: now()
      };
      return applyExploreLocalization(data, detail);
    });
    response.json(localized);
  } catch (error) {
    response.status(400).json({ error: error.message ?? "翻译探索详情失败。" });
  }
});

app.get("/api/explore/image/remote/:hash", async (request, response) => {
  if (!exploreBaseUrl) {
    response.status(404).end();
    return;
  }

  const variant = normalizeExploreImageVariant(String(request.query.variant ?? "thumb"));
  const cacheKey = `remote:${request.params.hash}:${variant}`;
  try {
    const { buffer } = await fetchExploreImageAsset({
      baseUrl: exploreBaseUrl,
      hash: request.params.hash
    });
    await sendExploreImage({ response, cacheKey, buffer, variant });
  } catch {
    response.status(404).end();
  }
});

app.get("/api/explore/image/source/:source/:id", async (request, response) => {
  const variant = normalizeExploreImageVariant(String(request.query.variant ?? "thumb"));
  const cacheKey = `source:${request.params.source}:${request.params.id}:${variant}`;
  try {
    const { buffer } = await fetchExploreImageAsset({
      baseUrl: exploreBaseUrl,
      source: request.params.source,
      id: request.params.id
    });
    await sendExploreImage({ response, cacheKey, buffer, variant });
  } catch {
    response.status(404).end();
  }
});

app.post("/api/explore/items/:source/:id/import", async (request, response) => {
  try {
    const source = request.params.source;
    const id = request.params.id;
    const shouldTranslate = request.body?.translate === true;
    const snapshot = store.snapshot();
    const explorePayload = await fetchExploreImportPayload({
      baseUrl: exploreBaseUrl,
      source,
      id
    });
    const sourceUrl = explorePayload.sourceInfo.url;
    const sourceInfo = explorePayload.sourceInfo;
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

    const item = explorePayload.item;
    const detail = explorePayload.detail;

    if (item.type === "worldbook" && isExplicitWorldbookPayload(detail)) {
      const worldbook = {
        ...normalizeWorldbook(detail),
        source: sourceInfo
      };
      const created = await store.update((data) => {
        data.worldbooks.unshift(worldbook);
        return worldbook;
      });
      response.status(201).json({ type: "worldbook", item: created, alreadyImported: false });
      return;
    }

    let payload = null;
    if (explorePayload.cardBuffer) {
      const isPng =
        explorePayload.cardContentType.includes("png") ||
        explorePayload.cardBuffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a";
      if (isPng) {
        payload = parsePngCharacterCard(explorePayload.cardBuffer);
      }
    }

    const characterPayload = payload ?? detail.definition ?? detail.data ?? detail;
    let character = {
      ...normalizeCharacter(characterPayload),
      source: sourceInfo
    };
    if (shouldTranslate) {
      character = await maybeTranslateCharacterFields(store.snapshot(), character);
    }
    const created = await store.update((data) => {
      data.characters.unshift(character);
      return character;
    });
    response.status(201).json({ type: "character", item: created, alreadyImported: false, downloadUrl: explorePayload.downloadUrl });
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
app.listen(port, () => {
  console.log(`LumenTale API listening on http://localhost:${port}`);
});
