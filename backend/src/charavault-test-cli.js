import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";
import { parsePngCharacterCard } from "./importers.js";
import {
  buildCharavaultSlug,
  defaultCharavaultOutputDir,
  detectBrowserUserDataDir,
  isPngBuffer
} from "./charavault-test-utils.js";

const usage = `Usage:
  node backend/src/charavault-test-cli.js [options] <character-url> [character-url...]

Options:
  --outdir <path>              Output directory. Default: OS temp dir
  --api-base-url <url>         Import API base URL. Default: http://127.0.0.1:8787
  --user-data-dir <path>       Existing Chrome/Chromium user data dir to reuse
  --channel <name>             Browser channel, e.g. chrome or msedge
  --headless                   Run browser headless
  --skip-import                Only download cards, do not call /api/import/character
  --repeat-first               Re-import the first successful download once
  --timeout-ms <number>        Per-page timeout in ms. Default: 30000
  --help                       Show this help
`;

const downloadButtonSelectors = [
  'a[download]',
  'a[href$=".png"]',
  'a[href*="/cards/"]',
  'a[href*="download"]',
  'button:has-text("Download")',
  'a:has-text("Download")',
  'button:has-text("Card")',
  'a:has-text("Card")'
];

const challengePatterns = [
  /just a moment/i,
  /enable javascript and cookies/i,
  /cf-mitigated/i
];

const parseArgs = (argv) => {
  const options = {
    outdir: defaultCharavaultOutputDir(),
    apiBaseUrl: "http://127.0.0.1:8787",
    userDataDir: process.env.CHARAVAULT_USER_DATA_DIR || detectBrowserUserDataDir(),
    channel: process.env.CHARAVAULT_BROWSER_CHANNEL || "",
    headless: false,
    skipImport: false,
    repeatFirst: false,
    timeoutMs: 30000,
    urls: []
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--outdir") {
      options.outdir = path.resolve(argv[++index] ?? "");
    } else if (arg === "--api-base-url") {
      options.apiBaseUrl = String(argv[++index] ?? "").trim();
    } else if (arg === "--user-data-dir") {
      options.userDataDir = path.resolve(argv[++index] ?? "");
    } else if (arg === "--channel") {
      options.channel = String(argv[++index] ?? "").trim();
    } else if (arg === "--headless") {
      options.headless = true;
    } else if (arg === "--skip-import") {
      options.skipImport = true;
    } else if (arg === "--repeat-first") {
      options.repeatFirst = true;
    } else if (arg === "--timeout-ms") {
      options.timeoutMs = Number(argv[++index] ?? 30000) || 30000;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg.startsWith("--")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      options.urls.push(arg);
    }
  }

  return options;
};

const ensureReadyPage = async (page) => {
  const content = await page.content();
  if (challengePatterns.some((pattern) => pattern.test(content))) {
    throw new Error("Cloudflare challenge is still active. Open CharaVault in this browser profile and complete it first.");
  }
};

const collectPageMetadata = async (page, sourceUrl) => {
  const payload = await page.evaluate(() => {
    const title =
      document.querySelector("h1")?.textContent?.trim() ||
      document.querySelector('meta[property="og:title"]')?.getAttribute("content")?.trim() ||
      document.title?.trim() ||
      "";
    const authorCandidates = [...document.querySelectorAll("a, span, div, p")]
      .map((node) => node.textContent?.trim() || "")
      .filter(Boolean)
      .slice(0, 300);
    const author =
      authorCandidates.find((text) => /^by\s+/i.test(text))?.replace(/^by\s+/i, "").trim() ||
      authorCandidates.find((text) => /author/i.test(text))?.replace(/^author[:\s]+/i, "").trim() ||
      "";
    const bodyText = document.body?.innerText || "";
    const adult = /nsfw|18\+|mature|explicit/i.test(bodyText);
    const downloadLinks = [...document.querySelectorAll("a")]
      .map((node) => ({
        href: node.getAttribute("href") || "",
        text: node.textContent?.trim() || "",
        download: node.getAttribute("download") || ""
      }))
      .filter((item) => item.href);

    return { title, author, adult, downloadLinks };
  });

  return {
    title: payload.title,
    author: payload.author,
    adult: payload.adult,
    sourceUrl,
    downloadLinks: payload.downloadLinks
  };
};

const resolveCandidateDownloadUrl = ({ pageUrl, downloadLinks = [] }) => {
  const ranked = downloadLinks
    .map((link) => {
      const score =
        (/\.png($|\?)/i.test(link.href) ? 4 : 0) +
        (/download/i.test(link.text) ? 3 : 0) +
        (/card/i.test(link.text) ? 2 : 0) +
        (/download/i.test(link.href) ? 2 : 0) +
        (link.download ? 1 : 0);
      return { ...link, score };
    })
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score);

  const match = ranked[0];
  if (!match) return "";

  try {
    return new URL(match.href, pageUrl).toString();
  } catch {
    return "";
  }
};

const downloadViaRequest = async ({ page, url }) => {
  const response = await page.context().request.get(url);
  if (!response.ok()) {
    throw new Error(`Download request failed with ${response.status()} ${response.statusText()}`);
  }
  const buffer = Buffer.from(await response.body());
  const contentType = response.headers()["content-type"] || "";
  return { buffer, contentType, downloadUrl: url };
};

const downloadViaClick = async (page, timeoutMs) => {
  for (const selector of downloadButtonSelectors) {
    const locator = page.locator(selector).first();
    if ((await locator.count()) === 0) continue;
    try {
      const [download] = await Promise.all([
        page.waitForEvent("download", { timeout: Math.min(timeoutMs, 15000) }),
        locator.click({ timeout: 5000 })
      ]);
      const stream = await download.createReadStream();
      if (!stream) {
        throw new Error("Playwright download stream was not available.");
      }
      const chunks = [];
      for await (const chunk of stream) chunks.push(chunk);
      return {
        buffer: Buffer.concat(chunks),
        contentType: "image/png",
        downloadUrl: download.url()
      };
    } catch {
      continue;
    }
  }

  throw new Error("Could not locate or trigger a card download button on the page.");
};

const fetchCardBuffer = async ({ page, pageUrl, downloadLinks, timeoutMs }) => {
  const candidateUrl = resolveCandidateDownloadUrl({ pageUrl, downloadLinks });
  if (candidateUrl) {
    try {
      const result = await downloadViaRequest({ page, url: candidateUrl });
      if (isPngBuffer(result.buffer)) {
        return result;
      }
    } catch {}
  }

  const fallback = await downloadViaClick(page, timeoutMs);
  if (!isPngBuffer(fallback.buffer)) {
    throw new Error("Downloaded file is not a PNG character card.");
  }
  return fallback;
};

const writeJson = async (targetPath, value) => {
  await fs.writeFile(targetPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
};

const importCharacter = async ({ apiBaseUrl, filePath, sourceUrl, sourceName = "CharaVault", license = "" }) => {
  const fileBuffer = await fs.readFile(filePath);
  const beforeCount = await fetchCharacterCount(apiBaseUrl);

  const form = new FormData();
  form.append("file", new Blob([fileBuffer], { type: "image/png" }), path.basename(filePath));
  form.append("sourceName", sourceName);
  form.append("sourceUrl", sourceUrl);
  if (license) {
    form.append("sourceLicense", license);
  }

  const response = await fetch(`${apiBaseUrl.replace(/\/+$/, "")}/api/import/character`, {
    method: "POST",
    body: form
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `Import failed with HTTP ${response.status}`);
  }

  const characters = await fetchCharacters(apiBaseUrl);
  const sourceMatches = characters.filter((item) => item.source?.url === sourceUrl);
  const latestSourceMatch = sourceMatches[0] ?? null;
  return {
    importedCharacter: payload,
    beforeCount,
    afterCount: characters.length,
    sourceMatchCount: sourceMatches.length,
    latestSourceMatch,
    verification: latestSourceMatch
      ? {
          name: latestSourceMatch.name,
          source: latestSourceMatch.source ?? null,
          sourceFormat: latestSourceMatch.sourceFormat ?? "",
          tagCount: Array.isArray(latestSourceMatch.tags) ? latestSourceMatch.tags.length : 0,
          tags: Array.isArray(latestSourceMatch.tags) ? latestSourceMatch.tags : [],
          firstMessageLength: String(latestSourceMatch.firstMessage ?? "").length,
          descriptionLength: String(latestSourceMatch.description ?? "").length,
          personalityLength: String(latestSourceMatch.personality ?? "").length
        }
      : null
  };
};

const fetchCharacters = async (apiBaseUrl) => {
  const response = await fetch(`${apiBaseUrl.replace(/\/+$/, "")}/api/characters`);
  if (!response.ok) {
    throw new Error(`Failed to list characters from ${apiBaseUrl}: HTTP ${response.status}`);
  }
  return response.json();
};

const fetchCharacterCount = async (apiBaseUrl) => (await fetchCharacters(apiBaseUrl)).length;

const processUrl = async ({ context, url, outdir, timeoutMs, apiBaseUrl, skipImport, index }) => {
  const page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    await ensureReadyPage(page);
    await page.waitForLoadState("networkidle", { timeout: Math.min(timeoutMs, 15000) }).catch(() => {});

    const pageUrl = page.url();
    const metadata = await collectPageMetadata(page, pageUrl);
    const slug = buildCharavaultSlug({ url: pageUrl, title: metadata.title, index });
    const itemDir = path.join(outdir, "downloads", slug);
    await fs.mkdir(itemDir, { recursive: true });

    const download = await fetchCardBuffer({
      page,
      pageUrl,
      downloadLinks: metadata.downloadLinks,
      timeoutMs
    });

    if (!isPngBuffer(download.buffer)) {
      throw new Error("Downloaded file is not a PNG.");
    }

    const parsedPayload = parsePngCharacterCard(download.buffer);
    const originalPath = path.join(itemDir, "original.png");
    await fs.writeFile(originalPath, download.buffer);

    const meta = {
      source: "charavault",
      sourceUrl: pageUrl,
      downloadUrl: download.downloadUrl,
      fetchedAt: new Date().toISOString(),
      title: metadata.title || parsedPayload?.data?.name || parsedPayload?.name || slug,
      author: metadata.author,
      adult: metadata.adult,
      parsedName: parsedPayload?.data?.name || parsedPayload?.name || "",
      parsedSpec: parsedPayload?.spec || parsedPayload?.data?.spec || "",
      file: "original.png"
    };
    await writeJson(path.join(itemDir, "meta.json"), meta);

    const result = {
      ok: true,
      slug,
      itemDir,
      filePath: originalPath,
      meta,
      parsedPreview: {
        name: parsedPayload?.data?.name || parsedPayload?.name || "",
        firstMessage: parsedPayload?.data?.first_mes || parsedPayload?.first_mes || "",
        descriptionLength: String(parsedPayload?.data?.description || parsedPayload?.description || "").length,
        personalityLength: String(parsedPayload?.data?.personality || parsedPayload?.personality || "").length
      }
    };

    if (!skipImport) {
      result.import = await importCharacter({
        apiBaseUrl,
        filePath: originalPath,
        sourceUrl: pageUrl
      });
    }

    return result;
  } finally {
    await page.close().catch(() => {});
  }
};

const run = async () => {
  const options = parseArgs(process.argv.slice(2));
  if (options.help || options.urls.length === 0) {
    console.log(usage);
    process.exit(options.help ? 0 : 1);
  }
  if (!options.userDataDir) {
    throw new Error("Could not determine a browser user data dir. Pass --user-data-dir explicitly.");
  }

  await fs.mkdir(path.join(options.outdir, "downloads"), { recursive: true });

  const context = await chromium.launchPersistentContext(options.userDataDir, {
    acceptDownloads: true,
    headless: options.headless,
    ...(options.channel ? { channel: options.channel } : {})
  });

  const results = [];
  try {
    for (let index = 0; index < options.urls.length; index += 1) {
      const url = options.urls[index];
      try {
        const result = await processUrl({
          context,
          url,
          outdir: options.outdir,
          timeoutMs: options.timeoutMs,
          apiBaseUrl: options.apiBaseUrl,
          skipImport: options.skipImport,
          index
        });
        results.push(result);
        console.log(`[ok] ${url} -> ${result.filePath}`);
      } catch (error) {
        results.push({
          ok: false,
          sourceUrl: url,
          error: error instanceof Error ? error.message : String(error)
        });
        console.error(`[failed] ${url}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const firstSuccess = results.find((item) => item.ok && item.filePath && item.meta?.sourceUrl);
    if (options.repeatFirst && firstSuccess && !options.skipImport) {
      try {
        firstSuccess.repeatImport = await importCharacter({
          apiBaseUrl: options.apiBaseUrl,
          filePath: firstSuccess.filePath,
          sourceUrl: firstSuccess.meta.sourceUrl
        });
      } catch (error) {
        firstSuccess.repeatImport = {
          ok: false,
          error: error instanceof Error ? error.message : String(error)
        };
      }
    }

    const indexPayload = results.map((item) =>
      item.ok
        ? {
            slug: item.slug,
            sourceUrl: item.meta.sourceUrl,
            title: item.meta.title,
            adult: item.meta.adult,
            filePath: item.filePath,
            itemDir: item.itemDir,
            imported: Boolean(item.import),
            repeatImported: Boolean(item.repeatImport)
          }
        : {
            sourceUrl: item.sourceUrl,
            error: item.error
          }
    );
    await writeJson(path.join(options.outdir, "downloads", "index.json"), indexPayload);
    await writeJson(path.join(options.outdir, "downloads", "report.json"), {
      generatedAt: new Date().toISOString(),
      apiBaseUrl: options.apiBaseUrl,
      userDataDir: options.userDataDir,
      results
    });
  } finally {
    await context.close().catch(() => {});
  }
};

run().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
