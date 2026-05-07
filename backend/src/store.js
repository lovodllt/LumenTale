import fs from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import {
  normalizeConversationConfigTemplate,
  normalizeConversationContextSettings,
  normalizeRuntimePresentationConfig
} from "./importers.js";

const now = () => new Date().toISOString();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixtureSeedDir = path.resolve(__dirname, "..", "fixtures", "seed");
const fixtureSeedVersion = 3;
const legacySeedPruneVersion = 2;
const playModeIsolationVersion = 1;
const providerIdMigrationVersion = 1;
const assetDisplayNameMigrationVersion = 1;
const characterTagCleanupVersion = 1;
const conversationContextVersion = 1;
const cardRuntimeConfigVersion = 1;
const cardConversationDefaultsVersion = 1;
const tagLibraryVersion = 1;
const providerSecretsFileName = "provider-secrets.json";
const obsoleteFixtureSources = new Set([
  "https://raw.githubusercontent.com/SillyTavern/SillyTavern-Content/main/assets/character/default_CodingSensei.png",
  "https://raw.githubusercontent.com/SillyTavern/SillyTavern/release/default/content/Eldoria.json"
]);

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

const pathExists = async (targetPath) => {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
};

const copyDirContents = async (sourceDir, targetDir) => {
  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    await fs.cp(path.join(sourceDir, entry.name), path.join(targetDir, entry.name), {
      recursive: true,
      force: false,
      errorOnExist: false
    });
  }
};

const sanitizeProviderForStorage = (provider) => ({
  ...provider,
  apiKey: ""
});

const sanitizeProvidersForStorage = (providers = []) => {
  const providerApiKeys = {};
  const sanitizedProviders = providers.map((provider) => {
    const providerId = String(provider.id ?? "").trim();
    const apiKey = String(provider.apiKey ?? "");
    if (providerId && apiKey) {
      providerApiKeys[providerId] = apiKey;
    }
    return sanitizeProviderForStorage(provider);
  });

  return { sanitizedProviders, providerApiKeys };
};

const sanitizeProvidersForExport = (providers = []) => providers.map(sanitizeProviderForStorage);

const normalizeProviderSecretsPayload = (value) => {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .map(([key, secret]) => [String(key).trim(), String(secret ?? "")])
      .filter(([key, secret]) => key && secret)
  );
};

const mergeProvidersWithSecrets = (providers = [], providerSecrets = {}) => {
  const nextSecrets = { ...normalizeProviderSecretsPayload(providerSecrets) };
  let changed = false;

  const mergedProviders = providers.map((provider) => {
    const providerId = String(provider.id ?? "").trim();
    const inlineApiKey = String(provider.apiKey ?? "");
    const storedApiKey = providerId ? String(nextSecrets[providerId] ?? "") : "";
    const apiKey = inlineApiKey || storedApiKey;

    if (providerId && inlineApiKey && nextSecrets[providerId] !== inlineApiKey) {
      nextSecrets[providerId] = inlineApiKey;
      changed = true;
    }

    if (provider.apiKey !== apiKey) {
      changed = true;
    }

    return {
      ...provider,
      apiKey
    };
  });

  const activeProviderIds = new Set(
    mergedProviders.map((provider) => String(provider.id ?? "").trim()).filter(Boolean)
  );
  for (const providerId of Object.keys(nextSecrets)) {
    if (!activeProviderIds.has(providerId)) {
      delete nextSecrets[providerId];
      changed = true;
    }
  }

  return {
    providers: mergedProviders,
    providerSecrets: nextSecrets,
    changed
  };
};

const defaultUserDataRoot = () => {
  if (process.platform === "win32") {
    return process.env.APPDATA || path.join(homedir(), "AppData", "Roaming");
  }
  if (process.platform === "darwin") {
    return path.join(homedir(), "Library", "Application Support");
  }
  return process.env.XDG_DATA_HOME || path.join(homedir(), ".local", "share");
};

const resolveDefaultUserDataDir = (appName = "LumenTale") =>
  path.join(defaultUserDataRoot(), appName);

const readFixtureJson = async (filename) => {
  const raw = await fs.readFile(path.join(fixtureSeedDir, filename), "utf8");
  return JSON.parse(raw);
};

const materializeCharacter = (fixture) => ({
  ...fixture,
  id: randomUUID(),
  createdAt: now(),
  updatedAt: now()
});

const materializeWorldbook = (fixture) => ({
  ...fixture,
  id: randomUUID(),
  entries: (fixture.entries ?? []).map((entry) => ({
    ...entry,
    id: randomUUID()
  })),
  createdAt: now(),
  updatedAt: now()
});

const normalizeTagList = (tags = []) =>
  [...new Set(
    (Array.isArray(tags) ? tags : [tags])
      .flatMap((tag) => String(tag ?? "").split(/[,\u3001\uff0c]/))
      .map((tag) => tag.trim())
      .filter((tag) => tag && tag !== "原创" && tag !== "原创内容")
  )].slice(0, 6);

const normalizeTagLibrary = (tags = []) =>
  [...new Set(
    (Array.isArray(tags) ? tags : [tags])
      .flatMap((tag) => String(tag ?? "").split(/[,\u3001\uff0c]/))
      .map((tag) => tag.trim())
      .filter((tag) => tag && tag !== "原创" && tag !== "原创内容")
  )].sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));

const collectKnownTags = (data) => [
  ...(data.characters ?? []).flatMap((character) => character.tags ?? []),
  ...(data.worldPacks ?? []).flatMap((worldPack) => worldPack.tags ?? [])
];

const normalizeConversationSummary = (value) => {
  if (!value || typeof value !== "object") return undefined;
  const short = String(value.short ?? "").trim();
  const long = String(value.long ?? "").trim();
  const updatedAt = String(value.updatedAt ?? "").trim();
  const sourceUpToMessageId = String(value.sourceUpToMessageId ?? "").trim();
  if (!short && !long && !sourceUpToMessageId) return undefined;
  return {
    short,
    long,
    updatedAt,
    sourceUpToMessageId
  };
};

const normalizeConversationMemoryItem = (item = {}) => {
  const content = String(item.content ?? "").trim();
  if (!content) return null;
  return {
    id: String(item.id ?? randomUUID()),
    scope: String(item.scope ?? "").trim() === "global" ? "global" : "conversation",
    type: String(item.type ?? "preference").trim() || "preference",
    content,
    confidence: Math.min(1, Math.max(0, Number(item.confidence) || 0.72)),
    sourceMessageIds: Array.isArray(item.sourceMessageIds)
      ? item.sourceMessageIds.map((value) => String(value ?? "").trim()).filter(Boolean).slice(0, 10)
      : [],
    updatedAt: String(item.updatedAt ?? now()),
    lastUsedAt: String(item.lastUsedAt ?? ""),
    pinned: item.pinned === true,
    disabled: item.disabled === true
  };
};

const normalizeConversationRuntimeState = (value = {}) => ({
  phase: String(value?.phase ?? "").trim() === "chat" ? "chat" : "intro",
  introResultText: String(value?.introResultText ?? "").trim(),
  enteredChatAt: String(value?.enteredChatAt ?? "").trim()
});

const findBySource = (items, fixture) =>
  items.find((item) => item.source?.url && item.source.url === fixture.source?.url) ??
  items.find((item) => item.name === fixture.name && item.source?.name === fixture.source?.name);

const applyFixtureSeed = async (data) => {
  data.meta ??= { appName: "LumenTale", version: "0.1.0", createdAt: now() };
  if ((data.meta.fixtureSeedVersion ?? 0) >= fixtureSeedVersion) {
    return false;
  }

  data.characters ??= [];
  data.worldbooks ??= [];
  data.worldPacks ??= [];
  data.conversations ??= [];

  const [characterFixture, worldbookFixture, worldPackFixture] = await Promise.all([
    readFixtureJson("character-dr-stella-turing.json"),
    readFixtureJson("worldbook-infinity-quest.json"),
    readFixtureJson("worldpack-infinity-quest.json")
  ]);

  let worldbook = findBySource(data.worldbooks, worldbookFixture);
  if (!worldbook) {
    worldbook = materializeWorldbook(worldbookFixture);
    data.worldbooks.unshift(worldbook);
  } else if ((worldbook.entries?.length ?? 0) < (worldbookFixture.entries?.length ?? 0)) {
    worldbook.description = worldbookFixture.description;
    worldbook.source = worldbookFixture.source;
    worldbook.entries = (worldbookFixture.entries ?? []).map((entry) => ({
      ...entry,
      id: randomUUID()
    }));
    worldbook.updatedAt = now();
  }

  let character = findBySource(data.characters, characterFixture);
  if (!character) {
    character = materializeCharacter(characterFixture);
    data.characters.unshift(character);
  }

  const existingPack = data.worldPacks.find((pack) => pack.source?.url === worldPackFixture.source?.url);
  if (!existingPack) {
    data.worldPacks.unshift({
      ...worldPackFixture,
      id: randomUUID(),
      worldbookIds: [worldbook.id],
      presetId: "",
      createdAt: now(),
      updatedAt: now()
    });
  } else {
    existingPack.name = worldPackFixture.name;
    existingPack.subtitle = worldPackFixture.subtitle;
    existingPack.description = worldPackFixture.description;
    existingPack.tags = worldPackFixture.tags;
    existingPack.coverColor = worldPackFixture.coverColor;
    existingPack.coverUrl = worldPackFixture.coverUrl;
    existingPack.openingScene = worldPackFixture.openingScene;
    existingPack.source = worldPackFixture.source;
    existingPack.worldbookIds = [worldbook.id];
    delete existingPack.characterIds;
    delete existingPack.startingCharacterId;
    existingPack.updatedAt = now();
  }

  data.meta.fixtureSeedVersion = fixtureSeedVersion;
  return true;
};

const applyPlayModeIsolation = (data) => {
  data.meta ??= { appName: "LumenTale", version: "0.1.0", createdAt: now() };
  if ((data.meta.playModeIsolationVersion ?? 0) >= playModeIsolationVersion) {
    return false;
  }

  data.characters = (data.characters ?? []).map((character) => {
    const { worldbookIds: _worldbookIds, ...rest } = character;
    return rest;
  });

  data.worldPacks = (data.worldPacks ?? []).map((pack) => {
    const {
      characterIds: _characterIds,
      startingCharacterId: _startingCharacterId,
      ...rest
    } = pack;
    return rest;
  });

  data.conversations = (data.conversations ?? []).filter(
    (conversation) => !String(conversation.sourceSeed ?? "").startsWith("community-fixture-v")
  );

  data.meta.playModeIsolationVersion = playModeIsolationVersion;
  return true;
};

const pruneLegacyInventedSeed = (data) => {
  data.meta ??= { appName: "LumenTale", version: "0.1.0", createdAt: now() };
  if ((data.meta.legacySeedPruneVersion ?? 0) >= legacySeedPruneVersion) {
    return false;
  }

  const legacyCharacterNames = new Set(["见雪", "渡焰", "苏雨晴"]);
  const legacyWorldbookNames = new Set(["校园日常"]);
  const legacyWorldPackNames = new Set(["天文社夜谈"]);
  const removedCharacterIds = new Set(
    (data.characters ?? [])
      .filter((character) => !character.source && legacyCharacterNames.has(character.name))
      .map((character) => character.id)
  );
  const removedWorldbookIds = new Set(
    (data.worldbooks ?? [])
      .filter((worldbook) => !worldbook.source && legacyWorldbookNames.has(worldbook.name))
      .map((worldbook) => worldbook.id)
  );
  const removedWorldPackIds = new Set(
    (data.worldPacks ?? [])
      .filter((pack) => !pack.source && legacyWorldPackNames.has(pack.name))
      .map((pack) => pack.id)
  );
  const removedObsoleteCharacterIds = new Set(
    (data.characters ?? [])
      .filter((character) => obsoleteFixtureSources.has(character.source?.url))
      .map((character) => character.id)
  );
  const removedObsoleteWorldbookIds = new Set(
    (data.worldbooks ?? [])
      .filter((worldbook) => obsoleteFixtureSources.has(worldbook.source?.url))
      .map((worldbook) => worldbook.id)
  );
  const removedObsoleteWorldPackIds = new Set(
    (data.worldPacks ?? [])
      .filter((pack) => obsoleteFixtureSources.has(pack.source?.url))
      .map((pack) => pack.id)
  );
  const allRemovedCharacterIds = new Set([...removedCharacterIds, ...removedObsoleteCharacterIds]);
  const allRemovedWorldbookIds = new Set([...removedWorldbookIds, ...removedObsoleteWorldbookIds]);
  const allRemovedWorldPackIds = new Set([...removedWorldPackIds, ...removedObsoleteWorldPackIds]);

  data.characters = (data.characters ?? []).filter((character) => !allRemovedCharacterIds.has(character.id));
  data.worldbooks = (data.worldbooks ?? []).filter((worldbook) => !allRemovedWorldbookIds.has(worldbook.id));
  data.worldPacks = (data.worldPacks ?? []).filter((pack) => !allRemovedWorldPackIds.has(pack.id));
  data.conversations = (data.conversations ?? []).filter(
    (conversation) =>
      !allRemovedCharacterIds.has(conversation.characterId) &&
      !allRemovedWorldPackIds.has(conversation.worldPackId) &&
      conversation.title !== "与见雪的夜晚" &&
      conversation.sourceSeed !== "official-fixture-v1"
  );

  data.worldPacks = data.worldPacks.map((pack) => ({
    ...pack,
    worldbookIds: (pack.worldbookIds ?? []).filter((id) => !allRemovedWorldbookIds.has(id))
  }));

  data.meta.legacySeedPruneVersion = legacySeedPruneVersion;
  return true;
};

const seedStore = () => {
  const localProviderId = randomUUID();
  const openAIProviderId = randomUUID();
  return {
    meta: {
      appName: "LumenTale",
      version: "0.1.0",
      createdAt: now()
    },
    characters: [],
    worldbooks: [],
    worldPacks: [],
    conversations: [],
    tagLibrary: [],
    providers: [
      {
        id: localProviderId,
        name: "本地模型",
        type: "openai-compatible",
        baseUrl: "http://localhost:11434/v1",
        apiKey: "",
        group: "",
        enabled: true
      },
      {
        id: openAIProviderId,
        name: "OpenAI",
        type: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "",
        group: "",
        enabled: false
      }
    ],
    presets: [
      {
        id: randomUUID(),
        name: "Llama 3 8B Instruct",
        providerId: localProviderId,
        providerName: "本地模型",
        model: "llama3:8b-instruct-q4_K_M",
        temperature: 0.7,
        topP: 0.9,
        maxTokens: 1024,
        frequencyPenalty: 0,
        presencePenalty: 0,
        active: true
      },
      {
        id: randomUUID(),
        name: "Qwen 2 7B Instruct",
        providerId: localProviderId,
        providerName: "本地模型",
        model: "qwen2:7b-instruct-q4_K_M",
        temperature: 0.65,
        topP: 0.9,
        maxTokens: 1024,
        frequencyPenalty: 0,
        presencePenalty: 0,
        active: false
      }
    ],
    assets: []
  };
};

const ensureCollections = (data) => {
  data.meta ??= { appName: "LumenTale", version: "0.1.0", createdAt: now() };
  data.characters = Array.isArray(data.characters) ? data.characters : [];
  data.worldbooks = Array.isArray(data.worldbooks) ? data.worldbooks : [];
  data.worldPacks = Array.isArray(data.worldPacks) ? data.worldPacks : [];
  data.conversations = Array.isArray(data.conversations) ? data.conversations : [];
  data.providers = Array.isArray(data.providers) ? data.providers : [];
  data.presets = Array.isArray(data.presets) ? data.presets : [];
  data.assets = Array.isArray(data.assets) ? data.assets : [];
  data.tagLibrary = Array.isArray(data.tagLibrary) ? data.tagLibrary : [];
  data.exploreTranslations =
    data.exploreTranslations && typeof data.exploreTranslations === "object" && !Array.isArray(data.exploreTranslations)
      ? data.exploreTranslations
      : {};
};

const applyProviderIdMigration = (data) => {
  ensureCollections(data);
  let changed = (data.meta.providerIdMigrationVersion ?? 0) < providerIdMigrationVersion;

  for (const preset of data.presets) {
    if (preset.providerId && data.providers.some((provider) => provider.id === preset.providerId)) {
      continue;
    }
    const provider = data.providers.find((item) => item.name === preset.providerName) ?? data.providers[0];
    if (provider) {
      preset.providerId = provider.id;
      preset.providerName = provider.name;
      changed = true;
    }
  }

  data.meta.providerIdMigrationVersion = providerIdMigrationVersion;
  return changed;
};

const looksMojibake = (value) => /(?:Ã|Â|æ|å|ç|ð|�)/.test(String(value ?? ""));

const applyAssetDisplayNameMigration = (data) => {
  ensureCollections(data);
  let changed = (data.meta.assetDisplayNameMigrationVersion ?? 0) < assetDisplayNameMigrationVersion;

  for (const asset of data.assets) {
    if (!asset.displayName) {
      asset.displayName = looksMojibake(asset.name) ? "历史导入图片" : asset.name;
      changed = true;
    }
  }

  data.meta.assetDisplayNameMigrationVersion = assetDisplayNameMigrationVersion;
  return changed;
};

const applyCharacterTagCleanupMigration = (data) => {
  ensureCollections(data);
  let changed = (data.meta.characterTagCleanupVersion ?? 0) < characterTagCleanupVersion;

  for (const character of data.characters) {
    const nextTags = normalizeTagList(character.tags ?? []);
    if (JSON.stringify(nextTags) !== JSON.stringify(character.tags ?? [])) {
      character.tags = nextTags;
      changed = true;
    }
  }

  data.meta.characterTagCleanupVersion = characterTagCleanupVersion;
  return changed;
};

const applyConversationContextMigration = (data) => {
  ensureCollections(data);
  let changed = (data.meta.conversationContextVersion ?? 0) < conversationContextVersion;

  for (const conversation of data.conversations) {
    const nextSettings = normalizeConversationContextSettings(conversation.contextSettings);
    if (JSON.stringify(nextSettings) !== JSON.stringify(conversation.contextSettings ?? {})) {
      conversation.contextSettings = nextSettings;
      changed = true;
    }

    const nextSummary = normalizeConversationSummary(conversation.summary);
    if (JSON.stringify(nextSummary ?? null) !== JSON.stringify(conversation.summary ?? null)) {
      conversation.summary = nextSummary;
      changed = true;
    }

    const nextMemoryItems = Array.isArray(conversation.memoryItems)
      ? conversation.memoryItems.map(normalizeConversationMemoryItem).filter(Boolean)
      : [];
    if (JSON.stringify(nextMemoryItems) !== JSON.stringify(conversation.memoryItems ?? [])) {
      conversation.memoryItems = nextMemoryItems;
      changed = true;
    } else if (!Array.isArray(conversation.memoryItems)) {
      conversation.memoryItems = nextMemoryItems;
      changed = true;
    }

    const nextRuntimeState = normalizeConversationRuntimeState(conversation.runtimeState);
    if (JSON.stringify(nextRuntimeState) !== JSON.stringify(conversation.runtimeState ?? {})) {
      conversation.runtimeState = nextRuntimeState;
      changed = true;
    } else if (!conversation.runtimeState) {
      conversation.runtimeState = nextRuntimeState;
      changed = true;
    }
  }

  data.meta.conversationContextVersion = conversationContextVersion;
  return changed;
};

const applyCardRuntimeConfigMigration = (data) => {
  ensureCollections(data);
  let changed = (data.meta.cardRuntimeConfigVersion ?? 0) < cardRuntimeConfigVersion;

  for (const character of data.characters) {
    const nextRuntime = normalizeRuntimePresentationConfig(character.runtime);
    if (JSON.stringify(nextRuntime ?? null) !== JSON.stringify(character.runtime ?? null)) {
      character.runtime = nextRuntime;
      changed = true;
    }
  }

  for (const worldPack of data.worldPacks) {
    const nextRuntime = normalizeRuntimePresentationConfig(worldPack.runtime);
    if (JSON.stringify(nextRuntime ?? null) !== JSON.stringify(worldPack.runtime ?? null)) {
      worldPack.runtime = nextRuntime;
      changed = true;
    }
  }

  data.meta.cardRuntimeConfigVersion = cardRuntimeConfigVersion;
  return changed;
};

const applyCardConversationDefaultsMigration = (data) => {
  ensureCollections(data);
  let changed = (data.meta.cardConversationDefaultsVersion ?? 0) < cardConversationDefaultsVersion;

  for (const character of data.characters) {
    const nextConfig = normalizeConversationConfigTemplate(character.defaultConversationConfig);
    if (JSON.stringify(nextConfig ?? null) !== JSON.stringify(character.defaultConversationConfig ?? null)) {
      character.defaultConversationConfig = nextConfig;
      changed = true;
    }
  }

  for (const worldPack of data.worldPacks) {
    const nextConfig = normalizeConversationConfigTemplate(worldPack.defaultConversationConfig);
    if (JSON.stringify(nextConfig ?? null) !== JSON.stringify(worldPack.defaultConversationConfig ?? null)) {
      worldPack.defaultConversationConfig = nextConfig;
      changed = true;
    }
  }

  data.meta.cardConversationDefaultsVersion = cardConversationDefaultsVersion;
  return changed;
};

const applyTagLibraryMigration = (data) => {
  ensureCollections(data);
  let changed = (data.meta.tagLibraryVersion ?? 0) < tagLibraryVersion;

  const nextTagLibrary = normalizeTagLibrary([
    ...(data.tagLibrary ?? []),
    ...collectKnownTags(data)
  ]);

  if (JSON.stringify(nextTagLibrary) !== JSON.stringify(data.tagLibrary ?? [])) {
    data.tagLibrary = nextTagLibrary;
    changed = true;
  }

  data.meta.tagLibraryVersion = tagLibraryVersion;
  return changed;
};

const normalizeStoreData = (data) => {
  ensureCollections(data);
  let changed = false;
  changed = applyProviderIdMigration(data) || changed;
  changed = applyAssetDisplayNameMigration(data) || changed;
  changed = applyCharacterTagCleanupMigration(data) || changed;
  changed = applyConversationContextMigration(data) || changed;
  changed = applyCardRuntimeConfigMigration(data) || changed;
  changed = applyCardConversationDefaultsMigration(data) || changed;
  changed = applyTagLibraryMigration(data) || changed;
  return changed;
};

export class JsonStore {
  constructor(dataDir, options = {}) {
    this.dataDir = dataDir;
    this.legacyDataDir = options.legacyDataDir ? path.resolve(options.legacyDataDir) : null;
    this.filePath = path.join(dataDir, "store.json");
    this.secretsPath = path.join(dataDir, providerSecretsFileName);
    this.data = null;
    this.providerSecrets = {};
  }

  async migrateLegacyDataDir() {
    if (!this.legacyDataDir || this.legacyDataDir === this.dataDir) {
      return;
    }

    const targetAlreadyInitialized =
      await pathExists(this.filePath) ||
      await pathExists(this.secretsPath) ||
      await pathExists(path.join(this.dataDir, "uploads")) ||
      await pathExists(path.join(this.dataDir, "explore-cache"));

    if (targetAlreadyInitialized || !(await pathExists(this.legacyDataDir))) {
      return;
    }

    await fs.mkdir(this.dataDir, { recursive: true });
    await copyDirContents(this.legacyDataDir, this.dataDir);
  }

  async loadProviderSecrets() {
    try {
      const raw = await fs.readFile(this.secretsPath, "utf8");
      const parsed = JSON.parse(raw);
      return normalizeProviderSecretsPayload(parsed?.providerApiKeys);
    } catch (error) {
      if (error?.code === "ENOENT") {
        return {};
      }
      throw error;
    }
  }

  mergeProviderSecrets() {
    ensureCollections(this.data);
    const merged = mergeProvidersWithSecrets(this.data.providers, this.providerSecrets);
    this.data.providers = merged.providers;
    this.providerSecrets = merged.providerSecrets;
    return merged.changed;
  }

  exportSnapshot() {
    const snapshot = this.snapshot();
    snapshot.providers = sanitizeProvidersForExport(snapshot.providers);
    return snapshot;
  }

  async init() {
    await this.migrateLegacyDataDir();
    await fs.mkdir(this.dataDir, { recursive: true });
    this.providerSecrets = await this.loadProviderSecrets();
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      this.data = JSON.parse(raw);
      let migrated = false;
      if (this.mergeProviderSecrets()) {
        migrated = true;
      }
      if (normalizeStoreData(this.data)) {
        migrated = true;
      }
      if (!Array.isArray(this.data.worldPacks)) {
        const firstWorldbook = this.data.worldbooks?.[0];
        this.data.worldPacks = firstWorldbook
          ? [
              {
                id: randomUUID(),
                name: firstWorldbook.name,
                subtitle: "由已有世界书自动生成",
                description: firstWorldbook.description ?? "",
                tags: ["世界包"],
                coverColor: "#8a7cc6",
                worldbookIds: [firstWorldbook.id],
                presetId: "",
                openingScene: "",
                createdAt: now(),
                updatedAt: now()
              }
            ]
          : [];
        migrated = true;
      }
      if (await applyFixtureSeed(this.data)) {
        migrated = true;
      }
      if (pruneLegacyInventedSeed(this.data)) {
        migrated = true;
      }
      if (applyPlayModeIsolation(this.data)) {
        migrated = true;
      }
      if (normalizeStoreData(this.data)) {
        migrated = true;
      }
      if (migrated) {
        await this.save();
      }
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
      this.data = seedStore();
      this.mergeProviderSecrets();
      await applyFixtureSeed(this.data);
      pruneLegacyInventedSeed(this.data);
      applyPlayModeIsolation(this.data);
      normalizeStoreData(this.data);
      await this.save();
    }
  }

  snapshot() {
    return structuredClone(this.data);
  }

  async save() {
    ensureCollections(this.data);
    normalizeStoreData(this.data);
    this.mergeProviderSecrets();
    const payloadData = structuredClone(this.data);
    const { sanitizedProviders, providerApiKeys } = sanitizeProvidersForStorage(payloadData.providers);
    payloadData.providers = sanitizedProviders;
    const payload = JSON.stringify(payloadData, null, 2);
    const secretsPayload = JSON.stringify({ providerApiKeys }, null, 2);
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    const secretsTempPath = `${this.secretsPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tempPath, payload, "utf8");
    await fs.rename(tempPath, this.filePath);
    await fs.writeFile(secretsTempPath, secretsPayload, "utf8");
    await fs.rename(secretsTempPath, this.secretsPath);
    this.providerSecrets = providerApiKeys;
  }

  async update(mutator) {
    const draft = structuredClone(this.data);
    const result = mutator(draft);
    this.data = draft;
    await this.save();
    return result;
  }

  async replace(nextData) {
    this.data = structuredClone(nextData);
    await this.save();
    return this.snapshot();
  }
}

export { now, resolveDefaultUserDataDir };
