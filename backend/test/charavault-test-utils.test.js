import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCharavaultSlug,
  isPngBuffer,
  normalizeImportedCharacterSource,
  sanitizeFileSegment
} from "../src/charavault-test-utils.js";

test("normalizeImportedCharacterSource keeps meaningful source metadata only", () => {
  assert.deepEqual(normalizeImportedCharacterSource({}), null);
  assert.deepEqual(normalizeImportedCharacterSource({
    name: " CharaVault ",
    url: " https://charavault.net/cards/example ",
    license: " CC-BY "
  }), {
    name: "CharaVault",
    url: "https://charavault.net/cards/example",
    license: "CC-BY"
  });
});

test("sanitizeFileSegment and buildCharavaultSlug produce stable safe paths", () => {
  assert.equal(sanitizeFileSegment("A Card: Test!"), "a-card-test");
  assert.equal(
    buildCharavaultSlug({
      url: "https://charavault.net/cards/demo/My Fancy Card",
      title: "My Fancy Card",
      index: 0
    }),
    "my-fancy-card"
  );
});

test("isPngBuffer detects png signature", () => {
  const png = Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    Buffer.from("rest", "utf8")
  ]);
  assert.equal(isPngBuffer(png), true);
  assert.equal(isPngBuffer(Buffer.from("not-png")), false);
});
