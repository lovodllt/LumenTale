import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractBackgroundSummary, hasCjkText } from "./explore.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const manifestPath = path.join(rootDir, "data", "explore-cache", "manifest.json");
const lineBreakPattern = /\r?\n/;
const requestTimeoutMs = 30_000;
const localizationMode = process.env.EXPLORE_LOCALIZE_MODE === "full" ? "full" : "cards";
const manualNameOverrides = {
  "Umamusume/Agnes Digital": "爱丽数码",
  "Umamusume/Agnes Tachyon": "爱丽速子",
  "Umamusume/Gold Ship": "黄金船",
  "Umamusume/Satono Diamond": "里见光钻",
  "Umamusume/Silence Suzuka": "无声铃鹿",
  "Umamusume/Kitasan Black": "北部玄驹",
  "Umamusume/Nice Nature": "优秀素质",
  "Umamusume/Gentildonna": "贵妇人",
  "Umamusume/Gold City": "黄金城",
  "Umamusume/Hishi Amazon": "菱亚马逊",
  "Umamusume/Orfèvre": "黄金巨匠",
  "Umamusume/Sirius Symboli": "天狼星象征",
  "Umamusume/Taiki Shuttle": "大树快车",
  "Umamusume/Dantsu Flame": "丹灿火焰",
  "Umamusume/Tokai Teio": "东海帝王",
  "Umamusume/Maruzensky": "丸善斯基",
  "Umamusume/Mayano Top Gun": "摩耶重炮",
  "Umamusume/Curren Chan": "真机伶",
  "Umamusume/Dream Journey": "梦想之旅",
  "Umamusume/Orfevre": "黄金巨匠",
  "ZZZ/Anby Demara": "安比·德马拉",
  "ZZZ/Anton Ivanov": "安东·伊万诺夫",
  "ZZZ/Astra Yao": "耀嘉音",
  "ZZZ/Belle": "铃",
  "ZZZ/Burnice White": "柏妮思·怀特",
  "ZZZ/Caesar King": "凯撒",
  "ZZZ/Cipher": "薇薇安",
  "ZZZ/Pulchra Fellini": "波可娜·费里尼",
  "ZZZ/Alexandrina Sebastiane": "亚历山德丽娜·塞巴斯蒂安",
  "ZZZ/Alice Thymefield": "爱丽丝·泰姆菲尔德",
  "ZZZ/Nicole Demara": "妮可·德玛拉",
  "ZZZ/Grace Howard": "格莉丝·霍华德",
  "ZZZ/Jane Doe": "简",
  "ZZZ/Lighter": "莱特",
  "ZZZ/Seth Lowell": "赛斯·洛威尔",
  "ZZZ/Hoshimi Miyabi": "星见雅",
  "ZZZ/Pulchra and Burnice": "波可娜与柏妮思",
  "ZZZ/Pulchra Fellini and Jane Doe": "波可娜与简",
  "Original Content/Cipher": "西弗",
  "Original Content/Belle": "贝儿",
  "Original Content/Elfy": "艾尔菲",
  "Original Content/Lumia": "露米娅",
  "Original Content/Dialyn": "黛娅琳",
  "ZZZ/Venus": "维纳斯",
  "ZZZ/Vivian Banshee": "薇薇安·班希",
  "ZZZ/Ye Shunguang": "叶顺光",
  "ZZZ/Yixuan": "仪玄",
  "ZZZ/Zhu Yuan": "朱鸢",
  "Original Content/Seraphina Lyravell": "塞拉菲娜·莱拉维尔",
  "Original Content/Sylvain Laval": "西尔万·拉瓦尔",
  "Original Content/Rei Nakamura": "丽·中村",
  "Original Content/Yidhari Murphy": "伊达里·墨菲",
  "Umamusume/TM Opera O": "好歌剧"
};

const manualSuffixOverrides = {
  "A Star in Lumina Square": "卢米纳广场之星",
  "A Fated Lumina Square Encounter": "卢米纳广场的命运邂逅",
  "Fiery Outer Ring Fixup": "炽焰外环",
  "The Manic Flame": "狂躁之焰",
  "Hopeful Heart Seeks Stage": "怀抱希望的舞台之心",
  "Tyrant's Golden Arrival": "暴君的黄金降临",
  "Nocturnal Alley Encounter": "夜巷邂逅",
  "Enigmatic Movie Buff": "神秘影迷",
  "Elegant Maid's Duty": "优雅女仆的职责",
  "Symmetrical Seaside Encounter": "对称海滨邂逅",
  "The Music Shop Melody": "唱片店的旋律",
  "Chance Meeting in Blazewood": "布莱兹伍德偶遇",
  "Outer Ring Interrogation": "外环审讯",
  "Opportunistic Intel Exchange": "见机行事的情报交易",
  "Thiren on a Mission": "执行任务的提伦",
  "Chilling at the Beach": "海滩小憩",
  "A Serendipitous Lumina Encounter": "卢米纳的偶遇",
  "The Starry-Eyed Broker": "乐天派经纪人",
  "A Question of Identity": "身份之问",
  "Alone In Shared Dreams": "独困于共有之梦",
  "Mystic Paths Converge": "玄途交汇",
  "Patrolling Lumina Square": "巡逻卢米纳广场",
  "The Last Call": "最后一通来电",
  "Calculated Courtesies": "精算后的礼数",
  "The Shadow Spinner": "影织者",
  "Uma Musume Obsession": "赛马娘狂热",
  "Forbidden Genius at Tracen": "特雷森的禁忌天才",
  "Alternate": "异版",
  "Dominant Omega Influencer": "主导型 Omega 网红",
  "Supreme King's Encounter": "至高王者的相遇"
};
const glossaryReplacements = [
  ["Umamusume", "赛马娘"],
  ["Tracen Academy", "特雷森学园"],
  ["Tracen", "特雷森"],
  ["Burnice White", "柏妮思·怀特"],
  ["Burnis White", "柏妮思·怀特"],
  ["伯尼斯·怀特", "柏妮思·怀特"],
  ["Tokai Teio", "东海帝王"],
  ["东海定雄", "东海帝王"],
  ["Taiki Shuttle", "大树快车"],
  ["Dantsu Flame", "丹灿火焰"],
  ["Orfèvre", "黄金巨匠"],
  ["Orfevre", "黄金巨匠"],
  ["Astra Yao", "耀嘉音"],
  ["Belle", "铃"],
  ["Anby Demara", "安比·德马拉"],
  ["Anton Ivanov", "安东·伊万诺夫"],
  ["Agnes Digital", "爱丽数码"],
  ["Agnes Tachyon", "爱丽速子"],
  ["Pulchra Fellini", "波可娜·费里尼"],
  ["Jane Doe", "简"],
  ["Elfy", "艾尔菲"],
  ["Cipher", "薇薇安"],
  ["Curren Chan", "真机伶"],
  ["Kitasan Black", "北部玄驹"],
  ["Gold City", "黄金城"],
  ["Hishi Amazon", "菱亚马逊"],
  ["Satono Diamond", "里见光钻"],
  ["Silence Suzuka", "无声铃鹿"],
  ["Mayano Top Gun", "摩耶重炮"],
  ["Maruzensky", "丸善斯基"],
  ["Nice Nature", "优秀素质"],
  ["Gold Ship", "黄金船"]
];

const cleanText = (value = "") => String(value ?? "").trim();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const applyGlossary = (value = "") =>
  glossaryReplacements.reduce((text, [from, to]) => text.replaceAll(from, to), String(value ?? ""));

const resilientFetch = async (url, options = {}, retries = 5) => {
  let lastError = null;
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      return await fetch(url, {
        ...options,
        signal: controller.signal
      });
    } catch (error) {
      lastError = error;
      if (attempt >= retries) break;
      await sleep(1000 * attempt);
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError;
};

const translateText = async (text) => {
  const normalized = cleanText(text);
  if (!normalized || hasCjkText(normalized)) return normalized;

  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=${encodeURIComponent(normalized)}`;
    const response = await resilientFetch(url, {
      headers: {
        "user-agent": "Mozilla/5.0",
        accept: "application/json"
      }
    });

    if (!response.ok) {
      throw new Error(`Translation failed with status ${response.status}`);
    }

    const payload = await response.json();
    return cleanText((payload?.[0] ?? []).map((part) => part?.[0] ?? "").join("")) || normalized;
  } catch {
    return normalized;
  }
};

const translateLongMarkdown = async (text) => {
  const normalized = String(text ?? "");
  if (!cleanText(normalized) || hasCjkText(normalized)) return normalized;

  const lines = normalized.split(lineBreakPattern);
  const translatedLines = [];
  const chunkIndexes = [];
  const chunkContents = [];
  let activeIndexes = [];
  let activeText = "";

  const flush = () => {
    if (!activeIndexes.length) return;
    chunkIndexes.push(activeIndexes);
    chunkContents.push(activeText);
    activeIndexes = [];
    activeText = "";
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!cleanText(line)) {
      flush();
      translatedLines[index] = "";
      continue;
    }

    const nextText = activeText ? `${activeText}\n${line}` : line;
    if (nextText.length > 1400) {
      flush();
      activeIndexes = [index];
      activeText = line;
    } else {
      activeIndexes.push(index);
      activeText = nextText;
    }
  }
  flush();

  for (let i = 0; i < chunkContents.length; i += 1) {
    const translated = await translateText(chunkContents[i]);
    const translatedChunkLines = translated.split(lineBreakPattern);
    const indexes = chunkIndexes[i];
    if (translatedChunkLines.length === indexes.length) {
      indexes.forEach((lineIndex, innerIndex) => {
        translatedLines[lineIndex] = translatedChunkLines[innerIndex];
      });
      continue;
    }

    indexes.forEach((lineIndex, innerIndex) => {
      if (innerIndex === 0) {
        translatedLines[lineIndex] = translated;
      } else {
        translatedLines[lineIndex] = "";
      }
    });
  }

  return translatedLines.join("\n");
};

const splitDisplayName = (entry) => {
  const pathParts = cleanText(entry.path).split("/").filter(Boolean);
  const baseName = pathParts.length >= 2 ? pathParts[pathParts.length - 2] : entry.name;
  const rawName = cleanText(entry.name);
  if (rawName.toLowerCase().startsWith(baseName.toLowerCase())) {
    return {
      primary: baseName,
      suffix: cleanText(rawName.slice(baseName.length))
    };
  }
  return {
    primary: baseName,
    suffix: ""
  };
};

const splitPathName = (entry) => {
  const rawPath = cleanText(entry.path);
  const pathParts = rawPath.split("/").filter(Boolean);
  const leaf = pathParts[pathParts.length - 1] ?? entry.name;
  const primary = pathParts[pathParts.length - 2] ?? entry.name;
  const matcher = new RegExp(`^${primary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*-\\s*`, "i");
  const suffix = cleanText(leaf.replace(matcher, ""));
  return {
    primary,
    suffix
  };
};

const translateDisplayNames = async (entry) => {
  const pathParts = cleanText(entry.path).split("/").filter(Boolean);
  const overrideKey = pathParts.length >= 2 ? `${pathParts[pathParts.length - 3] ?? ""}/${pathParts[pathParts.length - 2]}` : "";
  const { primary } = splitDisplayName(entry);
  const pathName = splitPathName(entry);
  const suffixSource = pathName.suffix || cleanText(entry.name).replace(new RegExp(`^${primary.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,"i"), "").replace(/^[｜|:\-—–\s]+/, "").trim();
  const translatedPrimary = manualNameOverrides[overrideKey] ?? (await translateText(primary));
  const translatedSuffix = manualSuffixOverrides[suffixSource] ?? (suffixSource ? await translateText(suffixSource) : "");

  return {
    cardName: applyGlossary(translatedPrimary || cleanText(entry.cardName)),
    name: applyGlossary(translatedSuffix ? `${translatedPrimary}｜${translatedSuffix}` : translatedPrimary)
  };
};

const localizeManifest = async () => {
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  const entries = Object.entries(manifest);

  for (let index = 0; index < entries.length; index += 1) {
    const [key, entry] = entries[index];
    const translatedNames = await translateDisplayNames(entry);
    const translatedDescription =
      localizationMode === "full" ? await translateLongMarkdown(entry.description ?? "") : entry.description;
    const summarySource =
      extractBackgroundSummary(entry.originalDescription || entry.description, 120) ||
      cleanText(entry.cardSummary) ||
      extractBackgroundSummary(entry.description, 120);
    const translatedSummary =
      localizationMode === "full"
        ? extractBackgroundSummary(translatedDescription, 120) || (await translateText(summarySource)) || entry.cardSummary
        : (await translateText(summarySource)) || entry.cardSummary;

    manifest[key] = {
      ...entry,
      name: translatedNames.name || entry.name,
      cardName: translatedNames.cardName || entry.cardName || entry.name,
      description: applyGlossary(translatedDescription || entry.description),
      cardSummary: applyGlossary(translatedSummary || entry.cardSummary)
    };

    if ((index + 1) % 10 === 0 || index === entries.length - 1) {
      console.log(`Localized ${index + 1}/${entries.length} preview entries (${localizationMode})...`);
    }
  }

  await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`Localized manifest written to ${manifestPath}`);
};

await localizeManifest();
