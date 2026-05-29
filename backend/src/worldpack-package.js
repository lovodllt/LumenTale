import fs from "node:fs/promises";
import path from "node:path";
import yauzl from "yauzl-promise";
import yazl from "yazl";

const packageJsonFileNames = new Set(["worldpack.json", "manifest.json"]);

const runtimeAssetFieldMap = new Map([
  ["backgroundUrl", "background"],
  ["stageImageUrl", "stage-image"],
  ["portraitUrl", "portrait"],
  ["mapImageUrl", "map"],
  ["bgmUrl", "bgm"],
  ["ambientUrl", "ambient"]
]);

const runtimeFrontendFieldMap = new Map([
  ["runtimeIntro.entryHtml", "frontend/intro/index.html"],
  ["runtimeChatRender.shellEntryHtml", "frontend/chat/index.html"]
]);

export const worldPackAssetKindByRuntimeField = {
  backgroundUrl: "runtime-background",
  stageImageUrl: "runtime-stage-image",
  portraitUrl: "runtime-portrait",
  mapImageUrl: "runtime-map",
  bgmUrl: "runtime-audio",
  ambientUrl: "runtime-audio"
};

export const inferMimeTypeFromPath = (entryPath) => {
  const ext = path.extname(entryPath).toLowerCase();
  return (
    {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".gif": "image/gif",
      ".svg": "image/svg+xml",
      ".mp3": "audio/mpeg",
      ".wav": "audio/wav",
      ".ogg": "audio/ogg",
      ".m4a": "audio/mp4",
      ".aac": "audio/aac",
      ".flac": "audio/flac"
    }[ext] ?? "application/octet-stream"
  );
};

export const bufferFromStream = async (stream) => {
  const chunks = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
};

const resolvePackJsonPayload = (entries) => {
  const direct = entries.find((entry) => packageJsonFileNames.has(path.posix.basename(entry.path).toLowerCase()));
  if (direct) return direct;
  const nested = entries.find((entry) => entry.path.toLowerCase().endsWith("/worldpack.json"));
  return nested ?? null;
};

export const parseWorldPackArchive = async (buffer) => {
  const zip = await yauzl.fromBuffer(buffer);
  const entries = [];
  for await (const entry of zip) {
    if (/\/$/.test(entry.filename)) continue;
    const stream = await entry.openReadStream();
    const fileBuffer = await bufferFromStream(stream);
    entries.push({ path: entry.filename, buffer: fileBuffer });
  }
  await zip.close();

  const packJsonEntry = resolvePackJsonPayload(entries);
  if (!packJsonEntry) {
    throw new Error("世界包压缩包缺少 worldpack.json。");
  }

  let payload;
  try {
    payload = JSON.parse(packJsonEntry.buffer.toString("utf8"));
  } catch {
    throw new Error("worldpack.json 不是有效的 JSON。");
  }

  const assets = new Map();
  for (const entry of entries) {
    const normalizedPath = entry.path.replace(/^\.?\//, "");
    assets.set(normalizedPath, entry.buffer);
    assets.set(path.posix.basename(normalizedPath), entry.buffer);
  }

  return { payload, assets };
};

const resolveAssetBuffer = (assetMap, assetPath) =>
  assetMap.get(assetPath.replace(/^\.?\//, "")) ??
  assetMap.get(assetPath.replace(/^assets\//i, "")) ??
  assetMap.get(path.posix.basename(assetPath));

const resolveFrontendBuffer = (assetMap, assetPath) =>
  assetMap.get(assetPath.replace(/^\.?\//, "")) ??
  assetMap.get(path.posix.basename(assetPath));

export const normalizeImportedWorldPackPayload = async ({
  payload,
  assetMap,
  normalizeRuntimePresentationConfig,
  persistAsset,
  persistFrontendFile
}) => {
  const importedAssets = [];
  const nextPayload = { ...payload };
  const runtime = normalizeRuntimePresentationConfig(payload.runtime);

  if (runtime?.runtimeAssets) {
    const nextRuntimeAssets = { ...runtime.runtimeAssets };
    for (const [field, value] of Object.entries(runtime.runtimeAssets)) {
      const raw = String(value ?? "").trim();
      if (!raw) continue;
      const candidate = resolveAssetBuffer(assetMap, raw);
      if (!candidate) continue;
      const uploaded = await persistAsset({
        buffer: candidate,
        originalName: path.posix.basename(raw),
        mimeType: inferMimeTypeFromPath(raw),
        kind: worldPackAssetKindByRuntimeField[field] ?? "runtime-asset"
      });
      nextRuntimeAssets[field] = uploaded.url;
      importedAssets.push(uploaded.asset);
    }
    nextPayload.runtime = {
      ...runtime,
      runtimeAssets: nextRuntimeAssets
    };
  } else {
    nextPayload.runtime = runtime;
  }

  if (nextPayload.runtime?.runtimeIntro?.entryHtml && persistFrontendFile) {
    const raw = String(nextPayload.runtime.runtimeIntro.entryHtml).trim();
    const candidate = resolveFrontendBuffer(assetMap, raw);
    if (candidate) {
      nextPayload.runtime.runtimeIntro.entryHtml = await persistFrontendFile({
        buffer: candidate,
        originalPath: raw
      });
    }
  }

  if (nextPayload.runtime?.runtimeChatRender?.shellEntryHtml && persistFrontendFile) {
    const raw = String(nextPayload.runtime.runtimeChatRender.shellEntryHtml).trim();
    const candidate = resolveFrontendBuffer(assetMap, raw);
    if (candidate) {
      nextPayload.runtime.runtimeChatRender.shellEntryHtml = await persistFrontendFile({
        buffer: candidate,
        originalPath: raw
      });
    }
  }

  const coverUrl = String(payload.coverUrl ?? "").trim();
  if (coverUrl) {
    const candidate = resolveAssetBuffer(assetMap, coverUrl);
    if (candidate) {
      const uploaded = await persistAsset({
        buffer: candidate,
        originalName: path.posix.basename(coverUrl),
        mimeType: inferMimeTypeFromPath(coverUrl),
        kind: "world-cover"
      });
      nextPayload.coverUrl = uploaded.url;
      importedAssets.push(uploaded.asset);
    }
  }

  return { payload: nextPayload, importedAssets };
};

const assetPathFromUrl = (assetUrl, defaultFileName) => {
  const ext = path.extname(assetUrl).toLowerCase() || path.extname(defaultFileName).toLowerCase();
  return ext ? `${defaultFileName}${ext}` : defaultFileName;
};

export const buildWorldPackExportArchive = async ({ payload, uploadDir }) => {
  const zipfile = new yazl.ZipFile();
  const bufferPromise = bufferFromStream(zipfile.outputStream);
  const exportedPayload = structuredClone(payload);
  const runtimeAssets = exportedPayload.runtime?.runtimeAssets
    ? { ...exportedPayload.runtime.runtimeAssets }
    : undefined;
  const runtimeIntro = exportedPayload.runtime?.runtimeIntro
    ? { ...exportedPayload.runtime.runtimeIntro }
    : undefined;
  const runtimeChatRender = exportedPayload.runtime?.runtimeChatRender
    ? { ...exportedPayload.runtime.runtimeChatRender }
    : undefined;
  const assetManifest = {};

  if (runtimeAssets) {
    for (const [field, assetUrl] of Object.entries(runtimeAssets)) {
      if (!String(assetUrl || "").startsWith("/uploads/")) continue;
      const fileNameStem = runtimeAssetFieldMap.get(field) ?? field;
      const zipAssetPath = `assets/${assetPathFromUrl(assetUrl, fileNameStem)}`;
      const buffer = await fs.readFile(path.join(uploadDir, path.basename(assetUrl)));
      zipfile.addBuffer(buffer, zipAssetPath);
      assetManifest[field] = zipAssetPath;
      runtimeAssets[field] = zipAssetPath;
    }
    exportedPayload.runtime.runtimeAssets = runtimeAssets;
  }

  if (runtimeIntro?.entryHtml?.startsWith("/runtime-frontends/")) {
    const zipAssetPath = runtimeFrontendFieldMap.get("runtimeIntro.entryHtml") ?? "frontend/intro/index.html";
    const buffer = await fs.readFile(path.join(uploadDir, "..", "runtime-frontends", path.basename(runtimeIntro.entryHtml)));
    zipfile.addBuffer(buffer, zipAssetPath);
    assetManifest["runtimeIntro.entryHtml"] = zipAssetPath;
    runtimeIntro.entryHtml = zipAssetPath;
    exportedPayload.runtime.runtimeIntro = runtimeIntro;
  }

  if (runtimeChatRender?.shellEntryHtml?.startsWith("/runtime-frontends/")) {
    const zipAssetPath = runtimeFrontendFieldMap.get("runtimeChatRender.shellEntryHtml") ?? "frontend/chat/index.html";
    const buffer = await fs.readFile(path.join(uploadDir, "..", "runtime-frontends", path.basename(runtimeChatRender.shellEntryHtml)));
    zipfile.addBuffer(buffer, zipAssetPath);
    assetManifest["runtimeChatRender.shellEntryHtml"] = zipAssetPath;
    runtimeChatRender.shellEntryHtml = zipAssetPath;
    exportedPayload.runtime.runtimeChatRender = runtimeChatRender;
  }

  if (exportedPayload.coverUrl?.startsWith("/uploads/")) {
    const coverPath = `assets/${assetPathFromUrl(exportedPayload.coverUrl, "cover")}`;
    const coverBuffer = await fs.readFile(path.join(uploadDir, path.basename(exportedPayload.coverUrl)));
    zipfile.addBuffer(coverBuffer, coverPath);
    exportedPayload.coverUrl = coverPath;
  }

  zipfile.addBuffer(
    Buffer.from(JSON.stringify({ ...exportedPayload, assetManifest }, null, 2), "utf8"),
    "worldpack.json"
  );
  zipfile.end();
  return bufferPromise;
};
