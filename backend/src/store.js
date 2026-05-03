import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const now = () => new Date().toISOString();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixtureSeedDir = path.resolve(__dirname, "..", "fixtures", "seed");
const fixtureSeedVersion = 3;
const legacySeedPruneVersion = 2;
const playModeIsolationVersion = 1;
const providerIdMigrationVersion = 1;
const assetDisplayNameMigrationVersion = 1;
const characterTagCleanupVersion = 1;
const obsoleteFixtureSources = new Set([
  "https://raw.githubusercontent.com/SillyTavern/SillyTavern-Content/main/assets/character/default_CodingSensei.png",
  "https://raw.githubusercontent.com/SillyTavern/SillyTavern/release/default/content/Eldoria.json"
]);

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
    providers: [
      {
        id: localProviderId,
        name: "本地模型",
        type: "openai-compatible",
        baseUrl: "http://localhost:11434/v1",
        apiKey: "",
        enabled: true
      },
      {
        id: openAIProviderId,
        name: "OpenAI",
        type: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        apiKey: "",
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

const normalizeStoreData = (data) => {
  ensureCollections(data);
  let changed = false;
  changed = applyProviderIdMigration(data) || changed;
  changed = applyAssetDisplayNameMigration(data) || changed;
  changed = applyCharacterTagCleanupMigration(data) || changed;
  return changed;
};

export class JsonStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.filePath = path.join(dataDir, "store.json");
    this.data = null;
  }

  async init() {
    await fs.mkdir(this.dataDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      this.data = JSON.parse(raw);
      let migrated = false;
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
    const payload = JSON.stringify(this.data, null, 2);
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tempPath, payload, "utf8");
    await fs.rename(tempPath, this.filePath);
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

export { now };
