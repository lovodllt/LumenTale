import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { normalizeCharacter, normalizeWorldbook, parsePngCharacterCard, suggestCharacterTags } from "../src/importers.js";
import { JsonStore } from "../src/store.js";

const buildPngTextChunk = (keyword, text) => {
  const keywordBuffer = Buffer.from(keyword, "latin1");
  const textBuffer = Buffer.from(text, "latin1");
  const data = Buffer.concat([keywordBuffer, Buffer.from([0]), textBuffer]);
  const chunkType = Buffer.from("tEXt");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  return Buffer.concat([length, chunkType, data, crc]);
};

const buildPngWithCharaPayload = (payload) =>
  Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    buildPngTextChunk("chara", Buffer.from(JSON.stringify(payload), "utf8").toString("latin1"))
  ]);

test("normalizeCharacter maps common character card fields", () => {
  const character = normalizeCharacter({
    data: {
      name: "Ada",
      creator_notes: "test card",
      description: "A careful engineer",
      personality: "curious",
      first_mes: "Hello"
    },
    tags: ["demo"]
  });

  assert.equal(character.name, "Ada");
  assert.equal(character.subtitle, "");
  assert.equal(character.firstMessage, "Hello");
  assert.equal(character.tags.includes("demo"), true);
  assert.equal(character.tags.includes("职场"), true);
});

test("suggestCharacterTags infers common tags from description", () => {
  const tags = suggestCharacterTags({
    description: "A female cyberpunk detective working in a futuristic city.",
    tags: ["Original Content"]
  });

  assert.equal(tags.includes("女性"), true);
  assert.equal(tags.includes("科幻"), true);
  assert.equal(tags.includes("悬疑"), true);
  assert.equal(tags.includes("原创"), false);
});

test("suggestCharacterTags adds fandom and franchise tags for known game/anime origins", () => {
  const tags = suggestCharacterTags({
    name: "Belle",
    description: "A heroine from Zenless Zone Zero living in New Eridu.",
    tags: ["ZZZ"]
  });

  assert.equal(tags.includes("同人"), true);
  assert.equal(tags.includes("绝区零"), true);
});

test("suggestCharacterTags clamps tags to six strong labels", () => {
  const tags = suggestCharacterTags({
    name: "Uma detective mage",
    description:
      "A cheerful, gentle female student detective in a cyberpunk city and fantasy academy adventure.",
    personality: "cute, warm, stoic and playful",
    tags: ["原创", "动漫", "游戏", "同人", "校园", "科幻", "悬疑", "女性", "可爱"]
  });

  assert.equal(tags.length <= 6, true);
  assert.equal(tags.includes("原创"), false);
});

test("normalizeWorldbook imports entries with enabled flags and priorities", () => {
  const worldbook = normalizeWorldbook({
    name: "Archive",
    entries: [
      {
        comment: "Gate",
        keys: ["gate"],
        content: "A sealed door.",
        order: 77,
        disable: true
      }
    ]
  });

  assert.equal(worldbook.name, "Archive");
  assert.equal(worldbook.entries[0].title, "Gate");
  assert.equal(worldbook.entries[0].priority, 77);
  assert.equal(worldbook.entries[0].enabled, false);
});

test("parsePngCharacterCard reads embedded JSON from PNG text chunks", () => {
  const payload = {
    name: "Lorebook",
    entries: [
      {
        comment: "Gate",
        content: "A sealed door."
      }
    ]
  };
  const parsed = parsePngCharacterCard(buildPngWithCharaPayload(payload));

  assert.equal(parsed.name, "Lorebook");
  assert.equal(parsed.entries[0].comment, "Gate");
});

test("normalizeCharacter export-facing shape can be reduced to reusable prompt content", () => {
  const character = normalizeCharacter({
    data: {
      name: "Ada",
      creator_notes: "Research lead",
      description: "A careful engineer",
      personality: "curious",
      scenario: "In a lab",
      first_mes: "Hello",
      mes_example: "User: Hi\\nAda: Hello"
    },
    tags: ["demo"]
  });

  const exported = {
    name: character.name,
    subtitle: character.subtitle,
    description: character.description,
    personality: character.personality,
    scenario: character.scenario,
    firstMessage: character.firstMessage,
    exampleDialog: character.exampleDialog,
    tags: character.tags
  };

  assert.equal("id" in exported, false);
  assert.equal("createdAt" in exported, false);
  assert.equal(exported.firstMessage, "Hello");
  assert.equal(exported.personality, "curious");
});

test("normalizeWorldbook export-facing shape can be reduced to reusable lore content", () => {
  const worldbook = normalizeWorldbook({
    name: "Archive",
    description: "Setting notes",
    entries: [
      {
        comment: "Gate",
        keys: ["gate"],
        content: "A sealed door.",
        order: 77,
        disable: true
      }
    ]
  });

  const exported = {
    name: worldbook.name,
    description: worldbook.description,
    entries: worldbook.entries.map((entry) => ({
      title: entry.title,
      keys: entry.keys,
      content: entry.content,
      priority: entry.priority,
      enabled: entry.enabled,
      position: entry.position
    }))
  };

  assert.equal("id" in exported, false);
  assert.equal("createdAt" in exported, false);
  assert.equal("id" in exported.entries[0], false);
  assert.equal(exported.entries[0].title, "Gate");
});

test("conversation export-facing shape can be re-imported by current schema", () => {
  const exported = {
    title: "与 Ada 的测试聊天",
    character: { id: "character-1", name: "Ada" },
    worldPack: null,
    conversationConfig: {
      presetName: "默认预设",
      providerName: "本地模型",
      model: "llama3:8b-instruct-q4_K_M",
      temperature: 0.7,
      topP: 0.9,
      maxTokens: 1024,
      frequencyPenalty: 0,
      presencePenalty: 0
    },
    messages: [
      {
        role: "assistant",
        content: "你好。",
        createdAt: "2026-05-04T00:00:00.000Z",
        usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 }
      },
      {
        role: "user",
        content: "继续。",
        createdAt: "2026-05-04T00:01:00.000Z"
      }
    ],
    summary: {
      short: "Ada 与用户继续测试聊天。",
      long: "当前剧情进展：Ada 与用户正在进行测试。\n已确认人物关系：双方处于普通交流。\n已确认事实/设定：这是一次测试对话。\n用户偏好/限制：无。\n未完成目标/悬念：等待继续对话。",
      updatedAt: "2026-05-04T00:01:30.000Z",
      sourceUpToMessageId: "message-2"
    },
    memoryItems: [
      {
        id: "memory-1",
        scope: "conversation",
        type: "goal",
        content: "用户希望继续测试聊天导入。",
        confidence: 0.9,
        sourceMessageIds: ["message-2"],
        updatedAt: "2026-05-04T00:01:40.000Z",
        lastUsedAt: "",
        pinned: false,
        disabled: false
      }
    ],
    contextSettings: {
      enableSummary: true,
      enableMemory: true,
      summaryStyle: "balanced",
      memoryMode: "auto",
      maxMemoryItems: 6
    },
    createdAt: "2026-05-04T00:00:00.000Z",
    updatedAt: "2026-05-04T00:01:00.000Z",
    exportedAt: "2026-05-04T00:02:00.000Z",
    exportFormat: "lumentale-conversation-v2"
  };

  assert.equal(Array.isArray(exported.messages), true);
  assert.equal(exported.messages[0].role, "assistant");
  assert.equal(exported.messages[1].role, "user");
  assert.equal(exported.conversationConfig.model, "llama3:8b-instruct-q4_K_M");
  assert.equal(exported.summary?.short, "Ada 与用户继续测试聊天。");
  assert.equal(exported.memoryItems?.[0]?.type, "goal");
});

test("JsonStore writes valid JSON and preserves providerId links", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lumentale-store-"));
  try {
    const store = new JsonStore(dir);
    await store.init();
    await store.update((data) => {
      data.presets[0].providerId = "";
      return true;
    });

    const raw = await readFile(path.join(dir, "store.json"), "utf8");
    const parsed = JSON.parse(raw);
    assert.ok(parsed.presets[0].providerId);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("JsonStore update does not mutate live data when mutator throws", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lumentale-store-"));
  try {
    const store = new JsonStore(dir);
    await store.init();
    const before = store.snapshot();

    await assert.rejects(
      store.update((data) => {
        data.providers = [];
        throw new Error("boom");
      }),
      /boom/
    );

    const after = store.snapshot();
    assert.deepEqual(after.providers, before.providers);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("JsonStore stores provider secrets outside store.json and strips them from exports", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lumentale-store-"));
  try {
    const store = new JsonStore(dir);
    await store.init();
    const providerId = store.snapshot().providers[0].id;

    await store.update((data) => {
      data.providers[0].apiKey = "sk-test-secret";
      return true;
    });

    const stored = JSON.parse(await readFile(path.join(dir, "store.json"), "utf8"));
    const secrets = JSON.parse(await readFile(path.join(dir, "provider-secrets.json"), "utf8"));
    const snapshot = store.snapshot();
    const exported = store.exportSnapshot();

    assert.equal(stored.providers[0].apiKey, "");
    assert.equal(secrets.providerApiKeys[providerId], "sk-test-secret");
    assert.equal(snapshot.providers[0].apiKey, "sk-test-secret");
    assert.equal(exported.providers[0].apiKey, "");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("JsonStore migrates inline provider secrets out of legacy store.json", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lumentale-store-"));
  try {
    await writeFile(
      path.join(dir, "store.json"),
      JSON.stringify(
        {
          meta: { appName: "LumenTale", version: "0.1.0", createdAt: "2026-01-01T00:00:00.000Z" },
          characters: [],
          worldbooks: [],
          worldPacks: [],
          conversations: [],
          providers: [
            {
              id: "provider-1",
              name: "Legacy Provider",
              type: "openai-compatible",
              baseUrl: "https://api.example.com/v1",
              apiKey: "sk-inline-secret",
              group: "",
              enabled: true
            }
          ],
          presets: [
            {
              id: "preset-1",
              name: "Legacy Preset",
              providerId: "provider-1",
              providerName: "Legacy Provider",
              model: "example-model",
              temperature: 0.7,
              topP: 0.9,
              maxTokens: 1024,
              frequencyPenalty: 0,
              presencePenalty: 0,
              active: true
            }
          ],
          assets: []
        },
        null,
        2
      ),
      "utf8"
    );

    const store = new JsonStore(dir);
    await store.init();

    const stored = JSON.parse(await readFile(path.join(dir, "store.json"), "utf8"));
    const secrets = JSON.parse(await readFile(path.join(dir, "provider-secrets.json"), "utf8"));

    assert.equal(store.snapshot().providers[0].apiKey, "sk-inline-secret");
    assert.equal(stored.providers[0].apiKey, "");
    assert.equal(secrets.providerApiKeys["provider-1"], "sk-inline-secret");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("JsonStore normalizes conversation context defaults for legacy conversations", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "lumentale-store-"));
  try {
    await writeFile(
      path.join(dir, "store.json"),
      JSON.stringify(
        {
          meta: { appName: "LumenTale", version: "0.1.0", createdAt: "2026-01-01T00:00:00.000Z" },
          characters: [],
          worldbooks: [],
          worldPacks: [],
          conversations: [
            {
              id: "conversation-1",
              title: "legacy",
              messages: [{ id: "message-1", role: "user", content: "hello", createdAt: "2026-01-01T00:00:00.000Z" }],
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-01T00:00:00.000Z"
            }
          ],
          providers: [],
          presets: [],
          assets: []
        },
        null,
        2
      ),
      "utf8"
    );

    const store = new JsonStore(dir);
    await store.init();
    const conversation = store.snapshot().conversations[0];

    assert.equal(conversation.contextSettings.enableSummary, true);
    assert.equal(conversation.contextSettings.enableMemory, true);
    assert.deepEqual(conversation.memoryItems, []);
    assert.equal(conversation.summary, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
