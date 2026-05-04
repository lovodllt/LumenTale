import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalizePreviewName,
  cleanupPreviewName,
  dedupePreviewEntries,
  finalizePreviewTags,
  shouldMarkAsFandom
} from "../src/explore-cache.js";

test("cleanupPreviewName removes revision markers from display names", () => {
  assert.equal(cleanupPreviewName("Burnice White Fiery Outer Ring Fixup"), "Burnice White Fiery Outer Ring");
  assert.equal(cleanupPreviewName("seraphina lyravell updated"), "Seraphina Lyravell");
});

test("canonicalizePreviewName collapses quote-only duplicates", () => {
  assert.equal(
    canonicalizePreviewName("Lumia “Weaver of the Lucid Loom”"),
    canonicalizePreviewName("Lumia Weaver of the Lucid Loom")
  );
});

test("dedupePreviewEntries prefers revised entries when names only differ by fix markers", () => {
  const result = dedupePreviewEntries([
    {
      source: "github-st-presets",
      id: "old",
      name: "Burnice White Fiery Outer Ring",
      rawName: "Burnice White Fiery Outer Ring",
      description: "short",
      tags: ["同人"],
      hasImage: true
    },
    {
      source: "github-st-presets",
      id: "new",
      name: "Burnice White Fiery Outer Ring Fixup",
      rawName: "Burnice White Fiery Outer Ring Fixup",
      description: "A much longer repaired version of the same preview entry.",
      tags: ["同人", "游戏"],
      hasImage: true
    }
  ]);

  assert.equal(result.kept.length, 1);
  assert.equal(result.kept[0].id, "new");
  assert.equal(result.kept[0].name, "Burnice White Fiery Outer Ring");
});

test("shouldMarkAsFandom marks known franchise entries as doujin", () => {
  assert.equal(
    shouldMarkAsFandom({
      source: "github-st-presets",
      path: "Umamusume/Agnes Digital/Agnes Digital - Uma Musume Obsession",
      name: "Agnes Digital",
      description: "A horse girl from Tracen Academy."
    }),
    true
  );
});

test("finalizePreviewTags adds doujin tag for known franchise previews", () => {
  const tags = finalizePreviewTags({
    source: "github-st-presets",
    path: "ZZZ/Anby Demara/Anby Demara - Enigmatic Movie Buff",
    name: "Anby Demara Enigmatic Movie Buff",
    description: "A calm fighter from Zenless Zone Zero.",
    tags: ["战斗", "女性"]
  });

  assert.equal(tags.includes("同人"), true);
});
