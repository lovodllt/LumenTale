import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const apiUrl = "https://lucid.cards/api/character-cards?all=true";
const defaultOutDir = path.join(os.homedir(), "下载", "lucid-cards-104");
const indexPath = path.join(path.resolve("backend", "fixtures", "explore-cache"), "index.json");

const usage = `Usage:
  node backend/src/download-lucid-cards.js [--outdir <path>] [--concurrency <number>]
`;

const cleanSegment = (value = "") =>
  String(value ?? "")
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/\.+$/g, "")
    .trim() || "untitled";

const parseArgs = (argv) => {
  const options = {
    outdir: defaultOutDir,
    concurrency: 6,
    help: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--outdir") {
      options.outdir = path.resolve(String(argv[index + 1] ?? ""));
      index += 1;
    } else if (arg === "--concurrency") {
      options.concurrency = Math.max(1, Number(argv[index + 1] ?? 6) || 6);
      index += 1;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return options;
};

const fetchJson = async (url) => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`);
  }
  return response.json();
};

const fetchBuffer = async (url) => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fetchBufferWithRetry = async (url, retries = 4) => {
  let lastError = null;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      return await fetchBuffer(url);
    } catch (error) {
      lastError = error;
      if (attempt >= retries) break;
      await sleep(700 * attempt);
    }
  }
  throw lastError;
};

const ensureDir = async (targetDir) => {
  await fs.mkdir(targetDir, { recursive: true });
};

const writeJson = async (targetPath, payload) => {
  await fs.writeFile(targetPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
};

const runWithConcurrency = async (items, limit, worker) => {
  const results = new Array(items.length);
  let nextIndex = 0;

  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length || 1)) }, async () => {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current], current);
    }
  });

  await Promise.all(runners);
  return results;
};

const normalizeRawToBlob = (url) =>
  String(url ?? "")
    .replace("https://raw.githubusercontent.com/prolix-oc/ST-Presets/HEAD/", "https://github.com/prolix-oc/ST-Presets/blob/main/")
    .replace(/ /g, "%20");

const loadExistingSourceUrls = async () => {
  try {
    const raw = await fs.readFile(indexPath, "utf8");
    const manifest = JSON.parse(raw);
    return new Set(
      Object.values(manifest)
        .map((entry) => String(entry?.sourceUrl ?? "").trim())
        .filter(Boolean)
    );
  } catch {
    return new Set();
  }
};

const buildItemDir = (rootDir, card) =>
  path.join(
    rootDir,
    cleanSegment(card.creators?.[0] || "Unknown"),
    cleanSegment(card.categoryDisplayName || card.category || "Uncategorized"),
    cleanSegment(card.name || card.slug || "untitled")
  );

const main = async () => {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage);
    process.exit(0);
  }

  const payload = await fetchJson(apiUrl);
  const cards = Array.isArray(payload.cards) ? payload.cards : [];
  const existingSourceUrls = await loadExistingSourceUrls();

  await ensureDir(options.outdir);

  let completed = 0;
  const failures = [];
  const results = await runWithConcurrency(cards, options.concurrency, async (card) => {
    try {
      const itemDir = buildItemDir(options.outdir, card);
      await ensureDir(itemDir);

      const sourceUrl = normalizeRawToBlob(card.jsonUrl);
      const duplicateInLocalExplore = existingSourceUrls.has(sourceUrl) || existingSourceUrls.has(String(card.jsonUrl ?? "").trim());
      const detailUrl = `https://lucid.cards/character-cards/${encodeURIComponent(card.category)}/${encodeURIComponent(card.slug)}`;

      const [jsonBuffer, pngBuffer] = await Promise.all([
        fetchBufferWithRetry(card.jsonUrl),
        fetchBufferWithRetry(card.thumbnailUrl)
      ]);

      await Promise.all([
        fs.writeFile(path.join(itemDir, "card.json"), jsonBuffer),
        fs.writeFile(path.join(itemDir, "card.png"), pngBuffer)
      ]);

      const meta = {
        name: card.name,
        slug: card.slug,
        creator: card.creators?.[0] || "",
        creators: Array.isArray(card.creators) ? card.creators : [],
        category: card.category,
        categoryDisplayName: card.categoryDisplayName,
        tags: Array.isArray(card.tags) ? card.tags : [],
        size: card.size,
        lastModified: card.lastModified,
        source: "lucid.cards",
        detailUrl,
        jsonUrl: card.jsonUrl,
        thumbnailUrl: card.thumbnailUrl,
        githubSourceUrl: sourceUrl,
        alternateCount: card.alternateCount ?? 0,
        duplicateInLocalExplore
      };
      await writeJson(path.join(itemDir, "meta.json"), meta);

      completed += 1;
      if (completed % 10 === 0 || completed === cards.length) {
        console.log(`Downloaded ${completed}/${cards.length}`);
      }

      return meta;
    } catch (error) {
      const failure = {
        name: card.name,
        slug: card.slug,
        category: card.category,
        jsonUrl: card.jsonUrl,
        thumbnailUrl: card.thumbnailUrl,
        error: error instanceof Error ? error.message : String(error)
      };
      failures.push(failure);
      console.warn(`Failed: ${card.name} (${failure.error})`);
      return null;
    }
  });

  const successful = results.filter(Boolean);

  const summary = {
    source: "lucid.cards",
    apiUrl,
    totalCards: cards.length,
    downloadedCards: successful.length,
    failedCards: failures.length,
    categories: [...new Set(cards.map((card) => card.categoryDisplayName || card.category).filter(Boolean))].sort((a, b) =>
      String(a).localeCompare(String(b), "en")
    ),
    creators: [...new Set(cards.flatMap((card) => card.creators || []).filter(Boolean))].sort((a, b) =>
      String(a).localeCompare(String(b), "en")
    ),
    duplicateInLocalExplore: successful.filter((item) => item.duplicateInLocalExplore).length,
    notInLocalExplore: successful.filter((item) => !item.duplicateInLocalExplore).length
  };

  await writeJson(path.join(options.outdir, "index.json"), successful);
  await writeJson(path.join(options.outdir, "failures.json"), failures);
  await writeJson(path.join(options.outdir, "report.json"), summary);

  console.log(JSON.stringify({ outdir: options.outdir, ...summary }, null, 2));
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
