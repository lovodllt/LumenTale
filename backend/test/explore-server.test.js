import assert from "node:assert/strict";
import http from "node:http";
import { access, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const dataDir = await mkdtemp(path.join(os.tmpdir(), "lumentale-explore-server-"));
process.env.LUMENTALE_DATA_DIR = dataDir;
process.env.PORT = "0";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..", "..");

const { startServer } = await import("../src/server.js");

const serverHandle = await startServer({ port: 0 });
const baseUrl = `http://127.0.0.1:${serverHandle.port}`;

const stopServer = async () => {
  await new Promise((resolve, reject) => {
    serverHandle.server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  await rm(dataDir, { recursive: true, force: true });
};

test.after(async () => {
  await stopServer();
});

const fetchJson = async (url, options) => {
  const response = await fetch(url, options);
  const text = await response.text();
  let payload = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }
  return { response, payload };
};
const tinyPngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXKQAAAAASUVORK5CYII=";
const assertLocalFileExists = async (targetPath) => {
  assert.equal(typeof targetPath, "string");
  assert.equal(targetPath.trim().length > 0, true);
  await access(targetPath);
};
const assertFilesEqual = async (leftPath, rightPath) => {
  const [left, right] = await Promise.all([readFile(leftPath), readFile(rightPath)]);
  assert.deepEqual(left, right);
};
const readStoreJson = async () => {
  const storePath = path.join(dataDir, "store.json");
  return JSON.parse(await readFile(storePath, "utf8"));
};
const createCharacter = async (overrides = {}) => {
  const created = await fetchJson(`${baseUrl}/api/characters`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "测试角色",
      description: "",
      firstMessage: "",
      ...overrides
    })
  });
  assert.equal(created.response.status, 201);
  return created.payload;
};
const createWorldbook = async (overrides = {}) => {
  const created = await fetchJson(`${baseUrl}/api/worldbooks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "测试世界书",
      description: "",
      entries: [],
      ...overrides
    })
  });
  assert.equal(created.response.status, 201);
  return created.payload;
};

test("formal library entries use library source and imported filter reflects user-layer imports", async () => {
  const searchUrl = new URL("/api/explore/search", baseUrl);
  searchUrl.searchParams.set("q", "Android");
  searchUrl.searchParams.set("status", "all");
  const { response, payload } = await fetchJson(searchUrl);

  assert.equal(response.status, 200);
  assert.equal(Array.isArray(payload.items), true);
  assert.equal(payload.items.length >= 1, true);
  const android = payload.items.find((item) => item.name === "仿生人");
  assert.ok(android);
  assert.equal(android.source, "library");
  assert.equal(android.imported, false);

  const pendingUrl = new URL("/api/explore/search", baseUrl);
  pendingUrl.searchParams.set("q", "Android");
  pendingUrl.searchParams.set("status", "pending");
  const pendingResult = await fetchJson(pendingUrl);
  assert.equal(pendingResult.payload.items.some((item) => item.name === "仿生人"), true);

  const importedUrl = new URL("/api/explore/search", baseUrl);
  importedUrl.searchParams.set("q", "Android");
  importedUrl.searchParams.set("status", "imported");
  const importedBefore = await fetchJson(importedUrl);
  assert.equal(importedBefore.payload.items.some((item) => item.name === "仿生人"), false);
});

test("all explore search includes older cached formal entries, not only new library items", async () => {
  const searchUrl = new URL("/api/explore/search", baseUrl);
  searchUrl.searchParams.set("q", "阿拉克妮娅");
  searchUrl.searchParams.set("status", "all");
  const { response, payload } = await fetchJson(searchUrl);

  assert.equal(response.status, 200);
  assert.equal(Array.isArray(payload.items), true);
  assert.equal(payload.items.some((item) => item.name.includes("阿拉克妮娅")), true);
});

test("local explore search only returns entries with preview images", async () => {
  const searchUrl = new URL("/api/explore/search", baseUrl);
  searchUrl.searchParams.set("q", "");
  searchUrl.searchParams.set("status", "all");
  const { response, payload } = await fetchJson(searchUrl);

  assert.equal(response.status, 200);
  assert.equal(Array.isArray(payload.items), true);
  assert.equal(payload.items.every((item) => typeof item.thumbnailUrl === "string" && item.thumbnailUrl.length > 0), true);
});

test("library entries currently import as characters and save source locally", async () => {
  const source = "library";
  const id = "c994eb18";
  const first = await fetchJson(`${baseUrl}/api/explore/items/${source}/${encodeURIComponent(id)}/import`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({})
  });

  if (first.response.status !== 201) {
    assert.fail(`unexpected import failure: ${JSON.stringify(first.payload)}`);
  }
  assert.equal(first.payload.type, "character");
  assert.equal(first.payload.alreadyImported, false);
  assert.equal(first.payload.sourceSaved, true);
  assert.match(
    String(first.payload.item.source?.url ?? ""),
    /github\.com\/lovodllt\/LumenTale_card\/blob\/main\/characters\/A(?:-|\s|%20)Narrated(?:-|\s|%20)Life__c994eb18\.png$/
  );
  await assertLocalFileExists(first.payload.item.source?.localPath);
  await assertFilesEqual(
    first.payload.item.source?.localPath,
    path.join(projectRoot, "source", "characters", "A-Narrated-Life__c994eb18.png")
  );

  const repeated = await fetchJson(`${baseUrl}/api/explore/items/${source}/${encodeURIComponent(id)}/import`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({})
  });

  assert.equal(repeated.response.status, 200);
  assert.equal(repeated.payload.type, "character");
  assert.equal(repeated.payload.alreadyImported, true);
  assert.equal(repeated.payload.sourceSaved, true);
});

test("importing a library character reads the file source directly and saves the original bytes locally", async () => {
  const source = "library";
  const id = "962720be";
  const imported = await fetchJson(`${baseUrl}/api/explore/items/${source}/${encodeURIComponent(id)}/import`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({})
  });

  if (imported.response.status !== 201) {
    assert.fail(`unexpected import failure: ${JSON.stringify(imported.payload)}`);
  }
  assert.equal(imported.payload.type, "character");
  assert.equal(imported.payload.alreadyImported, false);
  assert.equal(imported.payload.sourceSaved, true);
  assert.equal(imported.payload.item.name, "仿生人");
  assert.match(String(imported.payload.item.avatarUrl ?? ""), /^\/uploads\/.+/);
  await assertLocalFileExists(imported.payload.item.source?.localPath);
  await assertFilesEqual(
    imported.payload.item.source?.localPath,
    path.join(projectRoot, "source", "characters", "Android__962720be.png")
  );
});

test("reimporting a library character returns alreadyImported and keeps sourceSaved true", async () => {
  const source = "library";
  const id = "962720be";
  const imported = await fetchJson(`${baseUrl}/api/explore/items/${source}/${encodeURIComponent(id)}/import`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({})
  });

  assert.equal(imported.response.status, 200);
  assert.equal(imported.payload.type, "character");
  assert.equal(imported.payload.alreadyImported, true);
  assert.equal(imported.payload.sourceSaved, true);
  assert.equal(imported.payload.item.name, "仿生人");
  await assertLocalFileExists(imported.payload.item.source?.localPath);
});

test("explore imported state resets after local import source is deleted and reconcile clears stale paths", async () => {
  const source = "library";
  const id = "962720be";

  const firstImport = await fetchJson(`${baseUrl}/api/explore/items/${source}/${encodeURIComponent(id)}/import`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({})
  });
  assert.equal(firstImport.response.status, 200);

  const beforeDeleteUrl = new URL("/api/explore/search", baseUrl);
  beforeDeleteUrl.searchParams.set("q", "Android");
  beforeDeleteUrl.searchParams.set("status", "imported");
  const importedBeforeDelete = await fetchJson(beforeDeleteUrl);
  assert.equal(importedBeforeDelete.payload.items.some((item) => item.name === "仿生人"), true);

  const importedLocalPath = String(firstImport.payload.item.source?.localPath ?? "");
  await unlink(importedLocalPath);

  const afterDeleteAllUrl = new URL("/api/explore/search", baseUrl);
  afterDeleteAllUrl.searchParams.set("q", "Android");
  afterDeleteAllUrl.searchParams.set("status", "all");
  const allAfterDelete = await fetchJson(afterDeleteAllUrl);
  const androidAfterDelete = allAfterDelete.payload.items.find((item) => item.name === "仿生人");
  assert.ok(androidAfterDelete);
  assert.equal(androidAfterDelete.imported, false);

  const afterDeleteImportedUrl = new URL("/api/explore/search", baseUrl);
  afterDeleteImportedUrl.searchParams.set("q", "Android");
  afterDeleteImportedUrl.searchParams.set("status", "imported");
  const importedAfterDelete = await fetchJson(afterDeleteImportedUrl);
  assert.equal(importedAfterDelete.payload.items.some((item) => item.name === "仿生人"), false);

  const reconciled = await fetchJson(`${baseUrl}/api/maintenance/reconcile-import-state`, {
    method: "POST"
  });
  assert.equal(reconciled.response.status, 200);
  assert.equal(reconciled.payload.ok, true);
  assert.equal(reconciled.payload.counts.charactersUpdated >= 1, true);

  const bootstrapAfterReconcile = await fetchJson(`${baseUrl}/api/bootstrap`);
  const characterAfterReconcile = bootstrapAfterReconcile.payload.characters.find((item) => item.name === "仿生人");
  assert.ok(characterAfterReconcile);
  assert.equal(characterAfterReconcile.source?.localPath, undefined);
  assert.equal(characterAfterReconcile.source?.localPathRelative, undefined);
});

test("direct character import stores the uploaded source file in the user data directory", async () => {
  const body = new FormData();
  body.append(
    "file",
    new Blob(
      [
        JSON.stringify({
          name: "本地测试角色",
          description: "用于验证角色导入源文件落盘。",
          personality: "冷静",
          scenario: "测试环境",
          first_mes: "测试开始。"
        })
      ],
      { type: "application/json" }
    ),
    "local-character.json"
  );

  const imported = await fetchJson(`${baseUrl}/api/import/character`, {
    method: "POST",
    body
  });

  assert.equal(imported.response.status, 201);
  assert.equal(imported.payload.name, "本地测试角色");
  assert.equal(imported.payload.source?.name, "本地导入");
  assert.match(String(imported.payload.source?.localPath ?? ""), /import-sources\/characters\//);
  assert.match(String(imported.payload.source?.localPathRelative ?? ""), /^import-sources\/characters\//);
  await assertLocalFileExists(imported.payload.source?.localPath);

  const storeJson = await readStoreJson();
  const storedCharacter = (storeJson.characters ?? []).find((item) => item.id === imported.payload.id);
  assert.ok(storedCharacter);
  assert.equal(path.isAbsolute(String(storedCharacter.source?.localPath ?? "")), false);
  assert.match(String(storedCharacter.source?.localPath ?? ""), /^import-sources\/characters\//);
});

test("direct worldbook import stores the uploaded source file in the user data directory", async () => {
  const body = new FormData();
  body.append(
    "file",
    new Blob(
      [
        JSON.stringify({
          name: "本地测试世界书",
          description: "用于验证世界书导入源文件落盘。",
          entries: [
            {
              title: "核心设定",
              keys: ["核心设定"],
              content: "这是测试条目。",
              priority: 100,
              enabled: true,
              position: "system"
            }
          ]
        })
      ],
      { type: "application/json" }
    ),
    "local-worldbook.json"
  );

  const imported = await fetchJson(`${baseUrl}/api/import/worldbook`, {
    method: "POST",
    body
  });

  assert.equal(imported.response.status, 201);
  assert.equal(imported.payload.name, "本地测试世界书");
  assert.equal(imported.payload.source?.name, "本地导入");
  assert.match(String(imported.payload.source?.localPath ?? ""), /import-sources\/worldbooks\//);
  assert.match(String(imported.payload.source?.localPathRelative ?? ""), /^import-sources\/worldbooks\//);
  await assertLocalFileExists(imported.payload.source?.localPath);

  const storeJson = await readStoreJson();
  const storedWorldbook = (storeJson.worldbooks ?? []).find((item) => item.id === imported.payload.id);
  assert.ok(storedWorldbook);
  assert.equal(path.isAbsolute(String(storedWorldbook.source?.localPath ?? "")), false);
  assert.match(String(storedWorldbook.source?.localPath ?? ""), /^import-sources\/worldbooks\//);
});

test("provider test-chat returns discovered model name when preset model is empty", async () => {
  const modelServer = await new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      response.setHeader("content-type", "application/json; charset=utf-8");
      if (request.url === "/v1/models") {
        response.end(JSON.stringify({
          data: [{ id: "mock-alpha", owned_by: "local-mock" }]
        }));
        return;
      }
      if (request.url === "/v1/chat/completions") {
        response.end(JSON.stringify({
          choices: [{ message: { role: "assistant", content: "已连接。" } }]
        }));
        return;
      }
      response.statusCode = 404;
      response.end(JSON.stringify({ error: "not found" }));
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

  const address = modelServer.address();
  const providerBaseUrl = `http://127.0.0.1:${address.port}/v1`;

  try {
    const saved = await fetchJson(`${baseUrl}/api/presets`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        providers: [
          {
            id: "provider-test-chat",
            name: "测试渠道",
            type: "openai-compatible",
            baseUrl: providerBaseUrl,
            apiKey: "dummy-key",
            enabled: true
          }
        ],
        presets: [
          {
            id: "preset-test-chat",
            name: "测试预设",
            providerId: "provider-test-chat",
            providerName: "测试渠道",
            model: "",
            temperature: 0.7,
            topP: 0.9,
            maxTokens: 1024,
            frequencyPenalty: 0,
            presencePenalty: 0,
            active: true
          }
        ]
      })
    });

    assert.equal(saved.response.status, 200);

    const tested = await fetchJson(`${baseUrl}/api/providers/test-chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: {
          id: "provider-test-chat",
          name: "测试渠道",
          type: "openai-compatible",
          baseUrl: providerBaseUrl,
          apiKey: "••••••••••••••••",
          enabled: true
        }
      })
    });

    assert.equal(tested.response.status, 200);
    assert.equal(tested.payload.ok, true);
    assert.equal(tested.payload.model, "mock-alpha");
    assert.equal(tested.payload.text, "已连接。");
  } finally {
    await new Promise((resolve, reject) => {
      modelServer.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
});

test("conversation send falls back to discovered provider model when preset model is empty", async () => {
  const modelServer = await new Promise((resolve) => {
    const server = http.createServer(async (request, response) => {
      response.setHeader("content-type", "application/json; charset=utf-8");
      if (request.url === "/v1/models") {
        response.end(JSON.stringify({
          data: [{ id: "mock-chat-model", owned_by: "local-mock" }]
        }));
        return;
      }
      if (request.url === "/v1/chat/completions") {
        response.end(JSON.stringify({
          choices: [{ message: { role: "assistant", content: "已回退到可用模型。" } }]
        }));
        return;
      }
      response.statusCode = 404;
      response.end(JSON.stringify({ error: "not found" }));
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

  const address = modelServer.address();
  const providerBaseUrl = `http://127.0.0.1:${address.port}/v1`;

  try {
    const saved = await fetchJson(`${baseUrl}/api/presets`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        providers: [
          {
            id: "provider-send-fallback",
            name: "回退渠道",
            type: "openai-compatible",
            baseUrl: providerBaseUrl,
            apiKey: "dummy-key",
            enabled: true
          }
        ],
        presets: [
          {
            id: "preset-send-fallback",
            name: "空模型预设",
            providerId: "provider-send-fallback",
            providerName: "回退渠道",
            model: "",
            temperature: 0.7,
            topP: 0.9,
            maxTokens: 1024,
            frequencyPenalty: 0,
            presencePenalty: 0,
            active: true
          }
        ]
      })
    });

    assert.equal(saved.response.status, 200);

    const created = await fetchJson(`${baseUrl}/api/conversations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "空白聊天" })
    });

    assert.equal(created.response.status, 201);
    assert.equal(created.payload.title, "空白聊天");

    const sent = await fetchJson(`${baseUrl}/api/conversations/${created.payload.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "测试一下" })
    });

    assert.equal(sent.response.status, 201);
    assert.equal(sent.payload.assistantMessage.content, "已回退到可用模型。");
    assert.equal(sent.payload.conversation.messages.at(-1)?.content, "已回退到可用模型。");
  } finally {
    await new Promise((resolve, reject) => {
      modelServer.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
});

test("provider test-chat accepts image generation models", async () => {
  const modelServer = await new Promise((resolve) => {
    const server = http.createServer(async (request, response) => {
      response.setHeader("content-type", "application/json; charset=utf-8");
      if (request.url === "/v1/images/generations") {
        response.end(JSON.stringify({
          data: [{ b64_json: tinyPngBase64 }]
        }));
        return;
      }
      response.statusCode = 404;
      response.end(JSON.stringify({ error: "not found" }));
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

  const address = modelServer.address();
  const providerBaseUrl = `http://127.0.0.1:${address.port}/v1`;

  try {
    const tested = await fetchJson(`${baseUrl}/api/providers/test-chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: {
          id: "provider-test-image",
          name: "生图测试渠道",
          type: "openai-compatible",
          baseUrl: providerBaseUrl,
          apiKey: "dummy-key",
          enabled: true
        },
        model: "gpt-image-1",
        imageGeneration: true
      })
    });

    assert.equal(tested.response.status, 200);
    assert.equal(tested.payload.ok, true);
    assert.equal(tested.payload.model, "gpt-image-1");
    assert.equal(tested.payload.text, "已生成测试图片。");
  } finally {
    await new Promise((resolve, reject) => {
      modelServer.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
});

test("provider test-chat returns clear guidance when an image-only model is sent to chat completions", async () => {
  const modelServer = await new Promise((resolve) => {
    const server = http.createServer(async (request, response) => {
      response.setHeader("content-type", "application/json; charset=utf-8");
      if (request.url === "/v1/chat/completions") {
        response.statusCode = 400;
        response.end(JSON.stringify({
          error: {
            message: "model gpt-image-2 is only supported on /v1/images/generations and /v1/images/edits"
          }
        }));
        return;
      }
      response.statusCode = 404;
      response.end(JSON.stringify({ error: "not found" }));
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

  const address = modelServer.address();
  const providerBaseUrl = `http://127.0.0.1:${address.port}/v1`;

  try {
    const tested = await fetchJson(`${baseUrl}/api/providers/test-chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        provider: {
          id: "provider-test-image-only-chat",
          name: "图片模型误用测试",
          type: "openai-compatible",
          baseUrl: providerBaseUrl,
          apiKey: "dummy-key",
          enabled: true
        },
        model: "gpt-image-2"
      })
    });

    assert.equal(tested.response.status, 400);
    assert.equal(
      tested.payload.error,
      "当前预设模型仅支持文生图。请点击预设旁的图片按钮开启文生图，或切换到可聊天的模型。"
    );
  } finally {
    await new Promise((resolve, reject) => {
      modelServer.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
});

test("conversation send uses image generation endpoint for image models and stores returned image", async () => {
  const modelServer = await new Promise((resolve) => {
    const server = http.createServer(async (request, response) => {
      response.setHeader("content-type", "application/json; charset=utf-8");
      if (request.url === "/v1/images/generations") {
        response.end(JSON.stringify({
          data: [{
            b64_json: tinyPngBase64,
            revised_prompt: "一颗红色五角星"
          }]
        }));
        return;
      }
      response.statusCode = 404;
      response.end(JSON.stringify({ error: "not found" }));
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

  const address = modelServer.address();
  const providerBaseUrl = `http://127.0.0.1:${address.port}/v1`;

  try {
    const saved = await fetchJson(`${baseUrl}/api/presets`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        providers: [
          {
            id: "provider-image-send",
            name: "生图会话渠道",
            type: "openai-compatible",
            baseUrl: providerBaseUrl,
            apiKey: "dummy-key",
            enabled: true,
            importedModels: [{ id: "gpt-image-1", label: "GPT Image 1" }]
          }
        ],
        presets: [
          {
            id: "preset-image-send",
            name: "生图会话预设",
            providerId: "provider-image-send",
            providerName: "生图会话渠道",
            model: "gpt-image-1",
            temperature: 0.7,
            topP: 0.9,
            maxTokens: 1024,
            frequencyPenalty: 0,
            presencePenalty: 0,
            active: true
          }
        ]
      })
    });
    assert.equal(saved.response.status, 200);

    const created = await fetchJson(`${baseUrl}/api/conversations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "生图聊天",
        imageGenerationEnabled: true
      })
    });
    assert.equal(created.response.status, 201);

    const sent = await fetchJson(`${baseUrl}/api/conversations/${created.payload.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "请画一颗红色五角星" })
    });

    assert.equal(sent.response.status, 201);
    assert.match(String(sent.payload.assistantMessage.content ?? ""), /^!\[asset:请画一颗红色五角星\]\(\/uploads\/.+\)\n一颗红色五角星$/);
    const imageUrl = String(sent.payload.assistantMessage.content ?? "").match(/\((\/uploads\/[^)]+)\)/)?.[1] ?? "";
    assert.match(imageUrl, /^\/uploads\/.+/);
    await assertLocalFileExists(path.join(dataDir, imageUrl.replace(/^\//, "")));
  } finally {
    await new Promise((resolve, reject) => {
      modelServer.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
});

test("conversation image generation retries transient openai_error and succeeds", async () => {
  let requestCount = 0;
  const modelServer = await new Promise((resolve) => {
    const server = http.createServer(async (request, response) => {
      response.setHeader("content-type", "application/json; charset=utf-8");
      if (request.url === "/v1/images/generations") {
        requestCount += 1;
        if (requestCount === 1) {
          response.statusCode = 400;
          response.end(JSON.stringify({
            error: {
              message: "openai_error"
            }
          }));
          return;
        }
        response.end(JSON.stringify({
          data: [{
            b64_json: tinyPngBase64,
            revised_prompt: "一颗红色五角星"
          }]
        }));
        return;
      }
      response.statusCode = 404;
      response.end(JSON.stringify({ error: "not found" }));
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

  const address = modelServer.address();
  const providerBaseUrl = `http://127.0.0.1:${address.port}/v1`;

  try {
    const saved = await fetchJson(`${baseUrl}/api/presets`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        providers: [
          {
            id: "provider-image-retry",
            name: "生图重试渠道",
            type: "openai-compatible",
            baseUrl: providerBaseUrl,
            apiKey: "dummy-key",
            enabled: true,
            importedModels: [{ id: "gpt-image-1", label: "GPT Image 1" }]
          }
        ],
        presets: [
          {
            id: "preset-image-retry",
            name: "生图重试预设",
            providerId: "provider-image-retry",
            providerName: "生图重试渠道",
            model: "gpt-image-1",
            temperature: 0.7,
            topP: 0.9,
            maxTokens: 1024,
            frequencyPenalty: 0,
            presencePenalty: 0,
            active: true
          }
        ]
      })
    });
    assert.equal(saved.response.status, 200);

    const created = await fetchJson(`${baseUrl}/api/conversations`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "生图重试聊天",
        imageGenerationEnabled: true
      })
    });
    assert.equal(created.response.status, 201);

    const sent = await fetchJson(`${baseUrl}/api/conversations/${created.payload.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "请画一颗红色五角星" })
    });

    assert.equal(sent.response.status, 201);
    assert.match(String(sent.payload.assistantMessage.content ?? ""), /^!\[asset:请画一颗红色五角星\]\(\/uploads\/.+\)\n一颗红色五角星$/);
    assert.equal(requestCount, 2);
  } finally {
    await new Promise((resolve, reject) => {
      modelServer.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
});

test("character translate retries when first model reply leaves english headings behind", async () => {
  let completionCount = 0;
  const modelServer = await new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      response.setHeader("content-type", "application/json; charset=utf-8");
      if (request.url === "/v1/chat/completions") {
        completionCount += 1;
        const content = completionCount === 1
          ? JSON.stringify({
              description: "Why {{user}} Matters: 他们像光一样重要。\nHow They Show Care: 她会送花。\nPossessiveness: 她会护着 {{user}}。",
              firstMessage: "Hello，{{user}}。"
            })
          : JSON.stringify({
              description: "为什么 {{user}} 如此重要：他们像光一样重要。\n她如何表达关心：她会送花。\n占有欲：她会护着 {{user}}。",
              firstMessage: "你好，{{user}}。"
            });
        response.end(JSON.stringify({
          choices: [{ message: { role: "assistant", content } }]
        }));
        return;
      }
      response.statusCode = 404;
      response.end(JSON.stringify({ error: "not found" }));
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

  const address = modelServer.address();
  const providerBaseUrl = `http://127.0.0.1:${address.port}/v1`;

  try {
    const saved = await fetchJson(`${baseUrl}/api/presets`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        providers: [
          {
            id: "provider-translate-retry",
            name: "翻译测试渠道",
            type: "openai-compatible",
            baseUrl: providerBaseUrl,
            apiKey: "dummy-key",
            enabled: true
          }
        ],
        presets: [
          {
            id: "preset-translate-retry",
            name: "翻译测试预设",
            providerId: "provider-translate-retry",
            providerName: "翻译测试渠道",
            model: "mock-translate",
            temperature: 0.7,
            topP: 0.9,
            maxTokens: 1024,
            frequencyPenalty: 0,
            presencePenalty: 0,
            active: true
          }
        ]
      })
    });
    assert.equal(saved.response.status, 200);

    const targetCharacter = await createCharacter({
      name: "Elowen",
      description: "Why {{user}} Matters: They matter.\nHow They Show Care: She gives flowers.\nPossessiveness: She guards {{user}}.",
      firstMessage: "Hello, {{user}}."
    });

    const updated = await fetchJson(`${baseUrl}/api/characters/${targetCharacter.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        description: "Why {{user}} Matters: They matter.\nHow They Show Care: She gives flowers.\nPossessiveness: She guards {{user}}.",
        firstMessage: "Hello, {{user}}."
      })
    });
    assert.equal(updated.response.status, 200);

    const translated = await fetchJson(`${baseUrl}/api/characters/${targetCharacter.id}/translate`, {
      method: "POST"
    });

    assert.equal(translated.response.status, 200);
    assert.equal(completionCount, 2);
    assert.match(String(translated.payload.description ?? ""), /为什么 \{\{user\}\} 如此重要/);
    assert.doesNotMatch(String(translated.payload.description ?? ""), /Why \{\{user\}\} Matters/);
    assert.match(String(translated.payload.firstMessage ?? ""), /^你好/);
  } finally {
    await new Promise((resolve, reject) => {
      modelServer.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
});

test("character auto-tags uses preset model and only accepts allowed json tags", async () => {
  let completionCount = 0;
  const modelServer = await new Promise((resolve) => {
    const server = http.createServer((request, response) => {
      response.setHeader("content-type", "application/json; charset=utf-8");
      if (request.url === "/v1/chat/completions") {
        completionCount += 1;
        const content = completionCount === 1
          ? JSON.stringify({
              tags: ["猫娘", "绝区零", "自造标签", "18+", "女仆", "病娇", "原创", "更多无效标签"]
            })
          : JSON.stringify({
              tags: ["绝区零", "猫娘", "病娇"]
            });
        response.end(JSON.stringify({
          choices: [{ message: { role: "assistant", content } }]
        }));
        return;
      }
      response.statusCode = 404;
      response.end(JSON.stringify({ error: "not found" }));
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });

  const address = modelServer.address();
  const providerBaseUrl = `http://127.0.0.1:${address.port}/v1`;

  try {
    const saved = await fetchJson(`${baseUrl}/api/presets`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        providers: [
          {
            id: "provider-auto-tag",
            name: "自动标签测试渠道",
            type: "openai-compatible",
            baseUrl: providerBaseUrl,
            apiKey: "dummy-key",
            enabled: true
          }
        ],
        presets: [
          {
            id: "preset-auto-tag",
            name: "自动标签测试预设",
            providerId: "provider-auto-tag",
            providerName: "自动标签测试渠道",
            model: "mock-auto-tag",
            temperature: 0.7,
            topP: 0.9,
            maxTokens: 1024,
            frequencyPenalty: 0,
            presencePenalty: 0,
            active: true
          }
        ]
      })
    });
    assert.equal(saved.response.status, 200);

    const targetCharacter = await createCharacter({
      name: "自动标签测试角色",
      description: "她来自绝区零，带有明显猫娘气质，也有轻微病娇倾向。",
      tags: []
    });

    const updated = await fetchJson(`${baseUrl}/api/characters/${targetCharacter.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...targetCharacter,
        description: "她来自绝区零，带有明显猫娘气质，也有轻微病娇倾向。",
        tags: []
      })
    });
    assert.equal(updated.response.status, 200);

    const tagged = await fetchJson(`${baseUrl}/api/characters/${targetCharacter.id}/auto-tags`, {
      method: "POST"
    });

    assert.equal(tagged.response.status, 200);
    assert.equal(completionCount, 1);
    assert.deepEqual(tagged.payload.tags, ["猫娘", "绝区零", "18+", "病娇"]);
    assert.equal(tagged.payload.tags.includes("自造标签"), false);
    assert.equal(tagged.payload.tags.includes("原创"), false);
    assert.equal(tagged.payload.tags.length <= 6, true);
  } finally {
    await new Promise((resolve, reject) => {
      modelServer.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
});

test("rehydrate import sources backfills legacy imported items and keeps stored paths relative", async () => {
  const legacyCharacterSourceUrl = `file://${path.join(projectRoot, "source", "characters", "Android__962720be.png")}`;
  const legacyWorldbookSourceUrl = `file://${path.join(projectRoot, "source", "characters", "A-Narrated-Life__c994eb18.png")}`;

  const legacyCharacter = await createCharacter({ name: "旧导入角色" });
  const legacyWorldbook = await createWorldbook({ name: "旧导入世界书" });
  const legacyCharacterId = legacyCharacter.id;
  const legacyWorldbookId = legacyWorldbook.id;

  const hackedStore = await readStoreJson();
  hackedStore.characters = (hackedStore.characters ?? []).map((item) =>
    item.id === legacyCharacterId
      ? {
          ...item,
          source: {
            name: "旧角色来源",
            url: legacyCharacterSourceUrl
          }
        }
      : item
  );
  hackedStore.worldbooks = (hackedStore.worldbooks ?? []).map((item) =>
    item.id === legacyWorldbookId
      ? {
          ...item,
          source: {
            name: "旧世界书来源",
            url: legacyWorldbookSourceUrl
          }
        }
      : item
  );
  await writeFile(path.join(dataDir, "store.json"), JSON.stringify(hackedStore, null, 2), "utf8");

  const { startServer: startReloadedServer } = await import("../src/server.js");
  await new Promise((resolve, reject) => {
    serverHandle.server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  const reloadedHandle = await startReloadedServer({ port: 0 });
  serverHandle.server = reloadedHandle.server;
  serverHandle.port = reloadedHandle.port;

  const reloadedBaseUrl = `http://127.0.0.1:${serverHandle.port}`;
  const bootstrapLegacy = await fetchJson(`${reloadedBaseUrl}/api/bootstrap`);
  assert.equal(bootstrapLegacy.response.status, 200);
  const legacyCharacterBeforeRehydrate = bootstrapLegacy.payload.characters.find((item) => item.id === legacyCharacterId);
  const legacyWorldbookBeforeRehydrate = bootstrapLegacy.payload.worldbooks.find((item) => item.id === legacyWorldbookId);
  assert.ok(legacyCharacterBeforeRehydrate);
  assert.ok(legacyWorldbookBeforeRehydrate);
  assert.equal(legacyCharacterBeforeRehydrate.source?.localPath, undefined);
  assert.equal(legacyWorldbookBeforeRehydrate.source?.localPath, undefined);

  const rehydrated = await fetchJson(`${reloadedBaseUrl}/api/maintenance/rehydrate-import-sources`, {
    method: "POST"
  });
  assert.equal(rehydrated.response.status, 200);
  assert.equal(rehydrated.payload.ok, true);
  assert.equal(rehydrated.payload.counts.charactersUpdated >= 1, true);
  assert.equal(rehydrated.payload.counts.worldbooksUpdated >= 1, true);

  const bootstrapAfter = await fetchJson(`${reloadedBaseUrl}/api/bootstrap`);
  assert.equal(bootstrapAfter.response.status, 200);
  const rehydratedCharacter = bootstrapAfter.payload.characters.find((item) => item.id === legacyCharacterId);
  const rehydratedWorldbook = bootstrapAfter.payload.worldbooks.find((item) => item.id === legacyWorldbookId);
  assert.ok(rehydratedCharacter);
  assert.ok(rehydratedWorldbook);
  assert.match(String(rehydratedCharacter.source?.localPath ?? ""), /import-sources\/characters\//);
  assert.match(String(rehydratedCharacter.source?.localPathRelative ?? ""), /^import-sources\/characters\//);
  assert.match(String(rehydratedWorldbook.source?.localPath ?? ""), /import-sources\/worldbooks\//);
  assert.match(String(rehydratedWorldbook.source?.localPathRelative ?? ""), /^import-sources\/worldbooks\//);

  const storedAfter = await readStoreJson();
  const storedCharacterAfter = (storedAfter.characters ?? []).find((item) => item.id === legacyCharacterId);
  const storedWorldbookAfter = (storedAfter.worldbooks ?? []).find((item) => item.id === legacyWorldbookId);
  assert.ok(storedCharacterAfter);
  assert.ok(storedWorldbookAfter);
  assert.equal(path.isAbsolute(String(storedCharacterAfter.source?.localPath ?? "")), false);
  assert.equal(path.isAbsolute(String(storedWorldbookAfter.source?.localPath ?? "")), false);
});
