import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import yazl from "yazl";
import yauzl from "yauzl-promise";
import { buildWorldPackExportArchive, normalizeImportedWorldPackPayload, parseWorldPackArchive } from "../src/worldpack-package.js";

const bufferFromZip = async (zipfile) => {
  const chunks = [];
  zipfile.outputStream.on("data", (chunk) => chunks.push(chunk));
  const done = new Promise((resolve, reject) => {
    zipfile.outputStream.on("end", resolve);
    zipfile.outputStream.on("error", reject);
  });
  zipfile.end();
  await done;
  return Buffer.concat(chunks);
};

test("parseWorldPackArchive reads worldpack json and packaged assets", async () => {
  const zipfile = new yazl.ZipFile();
  zipfile.addBuffer(Buffer.from(JSON.stringify({ name: "Pack", runtime: { runtimeAssets: { backgroundUrl: "assets/bg.png" } } }), "utf8"), "worldpack.json");
  zipfile.addBuffer(Buffer.from("fake-image"), "assets/bg.png");
  const archiveBuffer = await bufferFromZip(zipfile);

  const parsed = await parseWorldPackArchive(archiveBuffer);
  assert.equal(parsed.payload.name, "Pack");
  assert.equal(parsed.assets.has("assets/bg.png"), true);
  assert.equal(parsed.assets.has("bg.png"), true);
});

test("normalizeImportedWorldPackPayload rewrites packaged asset references", async () => {
  const written = [];
  const result = await normalizeImportedWorldPackPayload({
    payload: {
      name: "Pack",
      coverUrl: "assets/cover.png",
      runtime: {
        runtimeTheme: { accentColor: "#fff" },
        runtimeAssets: {
          backgroundUrl: "assets/bg.png",
          bgmUrl: "assets/theme.mp3"
        }
      }
    },
    assetMap: new Map([
      ["assets/cover.png", Buffer.from("cover")],
      ["assets/bg.png", Buffer.from("bg")],
      ["assets/theme.mp3", Buffer.from("mp3")]
    ]),
    normalizeRuntimePresentationConfig: (value) => value,
    persistAsset: async ({ originalName, kind }) => {
      const url = `/uploads/${originalName}`;
      written.push({ originalName, kind, url });
      return {
        url,
        asset: { id: originalName, name: originalName, kind, url }
      };
    }
  });

  assert.equal(result.payload.coverUrl, "/uploads/cover.png");
  assert.equal(result.payload.runtime.runtimeAssets.backgroundUrl, "/uploads/bg.png");
  assert.equal(result.payload.runtime.runtimeAssets.bgmUrl, "/uploads/theme.mp3");
  assert.deepEqual(
    written.map((item) => item.kind),
    ["runtime-background", "runtime-audio", "world-cover"]
  );
});

test("buildWorldPackExportArchive emits zip with rewritten runtime asset paths", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "worldpack-export-"));
  await fs.writeFile(path.join(tempDir, "bg.png"), Buffer.from("bg"));
  await fs.writeFile(path.join(tempDir, "cover.png"), Buffer.from("cover"));

  const archiveBuffer = await buildWorldPackExportArchive({
    payload: {
      name: "Pack",
      coverUrl: "/uploads/cover.png",
      runtime: {
        runtimeAssets: {
          backgroundUrl: "/uploads/bg.png"
        }
      },
      worldbooks: []
    },
    uploadDir: tempDir
  });

  const zip = await yauzl.fromBuffer(archiveBuffer);
  const entries = [];
  for await (const entry of zip) {
    entries.push(entry.filename);
    if (entry.filename === "worldpack.json") {
      const stream = await entry.openReadStream();
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      assert.equal(payload.coverUrl, "assets/cover.png");
      assert.equal(payload.runtime.runtimeAssets.backgroundUrl, "assets/background.png");
    }
  }
  await zip.close();

  assert.equal(entries.includes("worldpack.json"), true);
  assert.equal(entries.includes("assets/cover.png"), true);
  assert.equal(entries.includes("assets/background.png"), true);
});
