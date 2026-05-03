import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { normalizeCharacter, normalizeWorldbook, suggestCharacterTags } from "../src/importers.js";
import { JsonStore } from "../src/store.js";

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
  assert.equal(character.subtitle, "test card");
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
