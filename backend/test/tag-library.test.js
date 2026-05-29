import assert from "node:assert/strict";
import test from "node:test";
import { canonicalizeTag, normalizeTags } from "../src/tag-library.js";
import { suggestCharacterTags } from "../src/importers.js";

test("normalizeTags maps aliases to canonical tags", () => {
  assert.deepEqual(normalizeTags(["zzz", "adult", "catgirl", "原创"]), ["绝区零", "18+", "猫娘"]);
});

test("canonicalizeTag keeps already canonical tag names intact", () => {
  assert.equal(canonicalizeTag("赛马娘"), "赛马娘");
});

test("suggestCharacterTags prefers library canonical tags", () => {
  const tags = suggestCharacterTags({
    name: "Zenless Zone Zero Proxy",
    description: "A calm female fighter from New Eridu.",
    tags: ["zzz", "female"]
  });

  assert.equal(tags.includes("绝区零"), true);
  assert.equal(tags.includes("女性"), true);
  assert.equal(tags.includes("zzz"), false);
});
