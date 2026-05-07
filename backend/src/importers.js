import { randomUUID } from "node:crypto";
import { now } from "./store.js";

const franchiseTagRules = [
  { tag: "赛马娘", patterns: [/\bumamusume\b|\buma musume\b|\btracen\b|\bhorse girl\b/i] },
  { tag: "绝区零", patterns: [/\bzenless zone zero\b|\bzzz\b|\bnew eridu\b|\blumina square\b/i] },
  { tag: "崩坏：星穹铁道", patterns: [/\bhonkai[: ]*star rail\b|\bstar rail\b|\bhsr\b/i] },
  { tag: "鬼灭之刃", patterns: [/\bdemon slayer\b|\bkimetsu\b|\bhashira\b/i] },
  { tag: "原神", patterns: [/\bgenshin\b|\bteyvat\b/i] },
  { tag: "Vocaloid", patterns: [/\bvocaloid\b|\bhatsune miku\b|\bmiku\b/i] }
];

const tagAliasRules = [
  { canonical: "赛马娘", patterns: [/^\s*umamusume\s*$/i, /^\s*uma\s*$/i, /^\s*uma musume\s*$/i] },
  { canonical: "绝区零", patterns: [/^\s*zzz\s*$/i, /^\s*zenless zone zero\s*$/i] },
  { canonical: "崩坏：星穹铁道", patterns: [/^\s*hsr\s*$/i, /^\s*honkai[: ]*star rail\s*$/i, /^\s*star rail\s*$/i] },
  { canonical: "鬼灭之刃", patterns: [/^\s*demon slayer\s*$/i, /^\s*kimetsu(?: no yaiba)?\s*$/i] },
  { canonical: "原神", patterns: [/^\s*genshin\s*$/i, /^\s*genshin impact\s*$/i] }
];

const inferredTagRules = [
  { tag: "18+", patterns: [/nsfw|adult|explicit|sexual|spicy|smut|erotic|mature/i] },
  { tag: "可爱", patterns: [/cute|sweet|adorable|bubbly|cheerful|playful|soft smile|moe/i] },
  { tag: "御姐", patterns: [/mature woman|older woman|onee-?san|ara ara|elegant|alluring|seductive|confident woman/i] },
  { tag: "萝莉", patterns: [/loli|childlike|petite girl|young girl|little girl/i] },
  { tag: "温柔", patterns: [/gentle|kind|warm|tender|caring|soft-spoken|comforting|cozy/i] },
  { tag: "高冷", patterns: [/stoic|cold|aloof|distant|reserved|icy/i] },
  { tag: "傲娇", patterns: [/tsundere|hot and cold|sharp tongue/i] },
  { tag: "病娇", patterns: [/yandere|obsessive love|dangerously devoted/i] },
  { tag: "女性", patterns: [/\bfemale\b|\bwomen\b|she\/her|girl|woman|heroine|princess|queen/i] },
  { tag: "男性", patterns: [/\bmale\b|he\/him|boy|man|prince|king/i] },
  { tag: "恋爱", patterns: [/romance|dating|lover|love interest|flirting|relationship/i] },
  { tag: "战斗", patterns: [/battle|combat|warrior|soldier|assassin|fight|duel/i] },
  { tag: "冒险", patterns: [/adventure|journey|quest|explorer|expedition|traveler/i] },
  { tag: "校园", patterns: [/school|academy|student|classroom|college/i] },
  { tag: "职场", patterns: [/office|corporate|workplace|manager|executive|engineer|scientist|maid/i] },
  { tag: "悬疑", patterns: [/mystery|detective|investigation|crime|secret/i] },
  { tag: "科幻", patterns: [/sci[- ]?fi|science fiction|cyberpunk|android|space|galaxy|mecha|future|spaceship|robot/i] },
  { tag: "西式奇幻", patterns: [/fantasy|magic|mage|dragon|elf|demon|kingdom|sword|knight|witch/i] },
  { tag: "修仙", patterns: [/cultivation|immortal|xianxia|dao|sect|spirit root/i] },
  { tag: "都市", patterns: [/modern city|urban|metropolis|downtown|city life/i] },
  { tag: "同人", patterns: [/umamusume|demon slayer|honkai|genshin|zenless zone zero|\bzzz\b|vocaloid|anime|manga|fanon|canon/i] },
  { tag: "游戏", patterns: [/game universe|rpg|jrpg|umamusume|honkai|genshin|zenless zone zero|\bzzz\b/i] },
  { tag: "动漫", patterns: [/anime|manga|hashira|umamusume|vocaloid|demon slayer/i] }
];

const blockedTags = new Set(["原创", "原创内容"]);
const contradictoryPairs = [["女性", "男性"]];

const canonicalizeTag = (tag) => {
  const value = String(tag ?? "").trim();
  if (!value) return "";
  for (const rule of tagAliasRules) {
    if (rule.patterns.some((pattern) => pattern.test(value))) {
      return rule.canonical;
    }
  }
  return value;
};

export const normalizeTags = (tags = []) =>
  [...new Set(
    (Array.isArray(tags) ? tags : [tags])
      .flatMap((tag) => String(tag ?? "").split(/[,\u3001\uff0c]/))
      .map((tag) => canonicalizeTag(tag))
      .filter((tag) => tag && !blockedTags.has(tag))
  )];

const clampTags = (tags = [], limit = 6) => normalizeTags(tags).slice(0, limit);

const removeContradictions = (tags = []) => {
  const result = [...tags];
  for (const pair of contradictoryPairs) {
    const present = pair.filter((tag) => result.includes(tag));
    if (present.length <= 1) continue;
    for (const tag of present.slice(1)) {
      result.splice(result.indexOf(tag), 1);
    }
  }
  return result;
};

const inferFranchiseTags = (payload = {}) => {
  const data = payload.data ?? payload;
  const searchText = [
    data.name,
    data.description,
    data.personality,
    data.scenario,
    data.world_scenario,
    data.creator_notes,
    data.first_mes,
    data.subtitle,
    ...(Array.isArray(data.tags) ? data.tags : []),
    ...(Array.isArray(payload.tags) ? payload.tags : [])
  ]
    .filter(Boolean)
    .join("\n");

  const matches = franchiseTagRules
    .filter(({ patterns }) => patterns.some((pattern) => pattern.test(searchText)))
    .map(({ tag }) => tag);

  return matches.length > 0 ? ["同人", ...matches] : [];
};

export const inferDescriptiveTags = (payload = {}) => {
  const data = payload.data ?? payload;
  const searchText = [
    data.name,
    data.description,
    data.personality,
    data.scenario,
    data.world_scenario,
    data.creator_notes,
    data.first_mes,
    data.subtitle
  ].filter(Boolean).join("\n");

  return clampTags(removeContradictions(
    inferredTagRules
      .filter(({ patterns }) => patterns.some((pattern) => pattern.test(searchText)))
      .map(({ tag }) => tag)
  ));
};

export const suggestCharacterTags = (payload = {}) => {
  const data = payload.data ?? payload;
  const rawTags = normalizeTags(data.tags ?? payload.tags ?? []);
  const franchiseTags = inferFranchiseTags(payload);
  const inferred = inferDescriptiveTags(payload).filter(
    (tag) => !["女性", "男性"].includes(tag) || !rawTags.some((raw) => raw.includes(tag))
  );
  return clampTags(removeContradictions([...franchiseTags, ...inferred, ...rawTags]));
};

const decodeBase64Json = (value) => {
  const decoded = Buffer.from(value, "base64").toString("utf8");
  return JSON.parse(decoded);
};

const readPngTextChunks = (buffer) => {
  const signature = buffer.subarray(0, 8).toString("hex");
  if (signature !== "89504e470d0a1a0a") {
    throw new Error("Not a PNG file.");
  }

  const chunks = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buffer.subarray(offset + 8, offset + 8 + length);

    if (type === "tEXt") {
      const separator = data.indexOf(0);
      if (separator > -1) {
        chunks.push({
          keyword: data.subarray(0, separator).toString("latin1"),
          text: data.subarray(separator + 1).toString("latin1")
        });
      }
    }

    if (type === "iTXt") {
      const parts = [];
      let start = 0;
      for (let index = 0; index < data.length; index += 1) {
        if (data[index] === 0) {
          parts.push(data.subarray(start, index));
          start = index + 1;
          if (parts.length === 5) {
            break;
          }
        }
      }
      chunks.push({
        keyword: parts[0]?.toString("utf8") ?? "itxt",
        text: data.subarray(start).toString("utf8")
      });
    }

    offset += 12 + length;
  }

  return chunks;
};

export const parsePngCharacterCard = (buffer) => {
  const chunks = readPngTextChunks(buffer);
  const chara = chunks.find((chunk) =>
    ["chara", "ccv2", "ccv3"].includes(chunk.keyword.toLowerCase())
  );

  if (!chara) {
    throw new Error("No character metadata was found in this PNG.");
  }

  try {
    return decodeBase64Json(chara.text);
  } catch {
    return JSON.parse(chara.text);
  }
};

export const normalizeCharacter = (payload) => {
  const data = payload.data ?? payload;
  const name = data.name ?? payload.name ?? "未命名角色";
  const promptPrefix = data.promptPrefix ?? data.system_prompt_prefix ?? data.systemPromptPrefix ?? "";
  const promptNotes = data.promptNotes ?? data.prompt_notes ?? data.system_prompt ?? data.systemPrompt ?? "";
  const promptSuffix = data.promptSuffix ?? data.system_prompt_suffix ?? data.systemPromptSuffix ?? "";

  return {
    id: randomUUID(),
    name,
    subtitle: "",
    description: data.description ?? "",
    personality: data.personality ?? "",
    scenario: data.scenario ?? data.world_scenario ?? "",
    promptPrefix,
    promptNotes,
    promptSuffix,
    firstMessage: data.first_mes ?? data.firstMessage ?? data.greeting ?? "",
    exampleDialog: data.mes_example ?? data.exampleDialog ?? "",
    tags: normalizeTags([
      ...normalizeTags(data.tags ?? payload.tags ?? []),
      ...suggestCharacterTags(payload)
    ]),
    avatarColor: "#8fb8c9",
    defaultConversationConfig: normalizeConversationConfigTemplate(data.defaultConversationConfig ?? payload.defaultConversationConfig),
    runtime: normalizeRuntimePresentationConfig(data.runtime ?? payload.runtime),
    sourceFormat: payload.spec ?? data.spec ?? "json",
    createdAt: now(),
    updatedAt: now()
  };
};

const cleanText = (value) => (typeof value === "string" ? value.trim() : "");

export const normalizeConversationContextSettings = (value = {}) => ({
  enableSummary: value?.enableSummary !== false,
  enableMemory: value?.enableMemory !== false,
  summaryStyle: "balanced",
  memoryMode: "auto",
  maxMemoryItems: Math.min(12, Math.max(1, Number(value?.maxMemoryItems) || 6)),
  targetInputBudget: value?.targetInputBudget === undefined ? undefined : Math.min(12000, Math.max(512, Number(value.targetInputBudget) || 0))
});

export const normalizeConversationConfigTemplate = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;

  const normalized = {
    customAvatarUrl: cleanText(value.customAvatarUrl),
    userAvatarUrl: cleanText(value.userAvatarUrl),
    showUserAvatar: value.showUserAvatar === true,
    backgroundUrl: cleanText(value.backgroundUrl),
    presetId: cleanText(value.presetId),
    providerId: cleanText(value.providerId),
    model: cleanText(value.model),
    temperature: Number.isFinite(Number(value.temperature)) ? Math.min(1, Math.max(0, Number(value.temperature))) : undefined,
    topP: Number.isFinite(Number(value.topP)) ? Math.min(1, Math.max(0, Number(value.topP))) : undefined,
    maxTokens: Number.isFinite(Number(value.maxTokens)) ? Math.min(8192, Math.max(64, Number(value.maxTokens))) : undefined,
    frequencyPenalty: Number.isFinite(Number(value.frequencyPenalty)) ? Math.min(2, Math.max(-2, Number(value.frequencyPenalty))) : undefined,
    presencePenalty: Number.isFinite(Number(value.presencePenalty)) ? Math.min(2, Math.max(-2, Number(value.presencePenalty))) : undefined,
    promptPrefix: cleanText(value.promptPrefix),
    promptNotes: cleanText(value.promptNotes),
    promptSuffix: cleanText(value.promptSuffix),
    contextSettings: normalizeConversationContextSettings(value.contextSettings)
  };

  const hasMeaningfulValue = Object.entries(normalized).some(([key, fieldValue]) => {
    if (key === "showUserAvatar") return fieldValue === true;
    if (key === "contextSettings") return Boolean(fieldValue);
    if (typeof fieldValue === "number") return true;
    return Boolean(fieldValue);
  });

  return hasMeaningfulValue ? normalized : undefined;
};

const normalizeRuntimeStatusItems = (items = []) =>
  (Array.isArray(items) ? items : [])
    .map((item) => ({
      label: cleanText(item?.label),
      value: cleanText(item?.value)
    }))
    .filter((item) => item.label || item.value)
    .slice(0, 6);

const normalizeRuntimeQuickActions = (items = []) =>
  (Array.isArray(items) ? items : [])
    .map((item) => ({
      id: cleanText(item?.id) || randomUUID(),
      label: cleanText(item?.label),
      prompt: cleanText(item?.prompt)
    }))
    .filter((item) => item.label)
    .slice(0, 8);

const normalizeRuntimeIntro = (value = {}) => ({
  enabled: value?.enabled === true || Boolean(cleanText(value?.entryHtml)),
  entryHtml: cleanText(value?.entryHtml),
  title: cleanText(value?.title),
  resultMode: value?.resultMode === "copy-only" ? "copy-only" : "copy-only"
});

const normalizeRuntimeChatRender = (value = {}) => ({
  enabled: value?.enabled === true || Boolean(cleanText(value?.shellEntryHtml)),
  protocol: value?.protocol === "render-block-v1" ? "render-block-v1" : "render-block-v1",
  placement: value?.placement === "inline-message" ? "inline-message" : "inline-message",
  shellEntryHtml: cleanText(value?.shellEntryHtml)
});

export const normalizeRuntimePresentationConfig = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;

  const runtimeTheme = {
    tone: ["calm", "vivid", "mystic", "neutral"].includes(String(value.runtimeTheme?.tone ?? ""))
      ? value.runtimeTheme.tone
      : "neutral",
    accentColor: cleanText(value.runtimeTheme?.accentColor),
    surfaceColor: cleanText(value.runtimeTheme?.surfaceColor),
    backgroundStyle: ["plain", "image", "gradient"].includes(String(value.runtimeTheme?.backgroundStyle ?? ""))
      ? value.runtimeTheme.backgroundStyle
      : "image",
    textColor: cleanText(value.runtimeTheme?.textColor)
  };

  const runtimeLayout = {
    showStageMedia: value.runtimeLayout?.showStageMedia !== false,
    showPortraitPanel: value.runtimeLayout?.showPortraitPanel !== false,
    showStatusPanel: value.runtimeLayout?.showStatusPanel !== false,
    showQuickActions: value.runtimeLayout?.showQuickActions !== false,
    showAmbientPlayer: value.runtimeLayout?.showAmbientPlayer === true,
    stageAlignment: value.runtimeLayout?.stageAlignment === "split" ? "split" : "center"
  };

  const runtimeAssets = {
    backgroundUrl: cleanText(value.runtimeAssets?.backgroundUrl),
    stageImageUrl: cleanText(value.runtimeAssets?.stageImageUrl),
    portraitUrl: cleanText(value.runtimeAssets?.portraitUrl),
    mapImageUrl: cleanText(value.runtimeAssets?.mapImageUrl),
    bgmUrl: cleanText(value.runtimeAssets?.bgmUrl),
    ambientUrl: cleanText(value.runtimeAssets?.ambientUrl)
  };

  const runtimeContent = {
    stageTitle: cleanText(value.runtimeContent?.stageTitle),
    summary: cleanText(value.runtimeContent?.summary),
    introLabel: cleanText(value.runtimeContent?.introLabel),
    statusItems: normalizeRuntimeStatusItems(value.runtimeContent?.statusItems),
    quickActions: normalizeRuntimeQuickActions(value.runtimeContent?.quickActions)
  };
  const runtimeIntro = normalizeRuntimeIntro(value.runtimeIntro);
  const runtimeChatRender = normalizeRuntimeChatRender(value.runtimeChatRender);

  const hasMeaningfulValue =
    runtimeIntro.enabled ||
    Boolean(runtimeIntro.entryHtml) ||
    runtimeChatRender.enabled ||
    Boolean(runtimeChatRender.shellEntryHtml) ||
    Object.values(runtimeTheme).some(Boolean) ||
    Object.values(runtimeAssets).some(Boolean) ||
    runtimeContent.stageTitle ||
    runtimeContent.summary ||
    runtimeContent.introLabel ||
    runtimeContent.statusItems.length > 0 ||
    runtimeContent.quickActions.length > 0 ||
    runtimeLayout.showStageMedia === false ||
    runtimeLayout.showPortraitPanel === false ||
    runtimeLayout.showStatusPanel === false ||
    runtimeLayout.showQuickActions === false ||
    runtimeLayout.showAmbientPlayer === true ||
    runtimeLayout.stageAlignment === "split";

  if (!hasMeaningfulValue) return undefined;

  return {
    runtimeMode: value.runtimeMode === "frontend" ? "frontend" : "template",
    runtimeIntro,
    runtimeChatRender,
    runtimeTheme,
    runtimeLayout,
    runtimeAssets,
    runtimeContent
  };
};

const normalizeKeys = (...groups) => {
  const values = groups.flatMap((group) => {
    if (!group) return [];
    if (Array.isArray(group)) return group;
    return [group];
  });

  return [...new Set(values.map((value) => cleanText(value)).filter(Boolean))];
};

const formatRecord = (record) =>
  Object.entries(record ?? {})
    .map(([key, value]) => [cleanText(key), cleanText(value)])
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");

const buildSceneEntries = (payload) => {
  const sceneName = payload.name ?? payload.title ?? "导入世界";
  const activeCharacters = Array.isArray(payload.active_characters) ? payload.active_characters : [];
  const entries = [];

  if (payload.description || payload.context) {
    entries.push({
      title: "世界概览",
      keys: normalizeKeys(sceneName, activeCharacters),
      content: [cleanText(payload.description), cleanText(payload.context) && `背景语气：${cleanText(payload.context)}`]
        .filter(Boolean)
        .join("\n\n"),
      priority: 100,
      enabled: true,
      position: "system"
    });
  }

  if (payload.intro) {
    entries.push({
      title: "开局状态",
      keys: normalizeKeys("开局", "起始", "序章", "初始", sceneName),
      content: cleanText(payload.intro),
      priority: 96,
      enabled: true,
      position: "system"
    });
  }

  if (activeCharacters.length > 0) {
    entries.push({
      title: "当前角色阵容",
      keys: normalizeKeys("角色", "阵容", "队伍", ...activeCharacters),
      content: activeCharacters.join("、"),
      priority: 92,
      enabled: true,
      position: "system"
    });
  }

  const timeline = [...(payload.archived_history ?? []), ...(payload.history ?? [])]
    .map((item) => {
      if (typeof item === "string") return item.trim();
      const text = cleanText(item?.text);
      const ts = cleanText(item?.ts);
      return text ? `${ts ? `[${ts}] ` : ""}${text}` : "";
    })
    .filter(Boolean);

  if (timeline.length > 0) {
    entries.push({
      title: "世界时间线",
      keys: normalizeKeys("过去", "历史", "回忆", "时间线"),
      content: timeline.map((line) => `- ${line}`).join("\n"),
      priority: 84,
      enabled: true,
      position: "system"
    });
  }

  for (const [name, character] of Object.entries(payload.character_data ?? {})) {
    const baseAttributes = formatRecord(character?.base_attributes);
    const details = formatRecord(character?.details);
    const exampleDialogue = (character?.example_dialogue ?? [])
      .map((line) => cleanText(line))
      .filter(Boolean)
      .join("\n\n");

    if (character?.description) {
      entries.push({
        title: `${name} / 简介`,
        keys: normalizeKeys(name, character?.base_attributes?.name, character?.base_attributes?.associates),
        content: cleanText(character.description),
        priority: 90,
        enabled: true,
        position: "system"
      });
    }

    if (baseAttributes) {
      entries.push({
        title: `${name} / 属性`,
        keys: normalizeKeys(name, "属性", "设定"),
        content: baseAttributes,
        priority: 86,
        enabled: true,
        position: "system"
      });
    }

    if (details) {
      entries.push({
        title: `${name} / 深层设定`,
        keys: normalizeKeys(name, "背景", "秘密", "目标"),
        content: details,
        priority: 78,
        enabled: true,
        position: "system"
      });
    }

    if (exampleDialogue) {
      entries.push({
        title: `${name} / 示例对白`,
        keys: normalizeKeys(name, "对白", "说话方式", "语气"),
        content: exampleDialogue,
        priority: 72,
        enabled: true,
        position: "system"
      });
    }
  }

  return entries;
};

export const normalizeWorldbook = (payload) => {
  if (payload?.environment === "scene" || payload?.character_data) {
    return {
      id: randomUUID(),
      name: payload.name ?? payload.data?.name ?? payload.title ?? "导入的世界",
      description:
        payload.description ??
        payload.context ??
        payload.data?.description ??
        "从场景型世界文件导入的设定资料。",
      entries: buildSceneEntries(payload).map((entry) => ({
        id: randomUUID(),
        ...entry
      })),
      createdAt: now(),
      updatedAt: now()
    };
  }

  const rawEntries =
    payload.entries ??
    payload.data?.entries ??
    payload.lorebook?.entries ??
    payload.world_info?.entries ??
    [];
  const sourceEntries = Array.isArray(rawEntries) ? rawEntries : Object.values(rawEntries);

  return {
    id: randomUUID(),
    name: payload.name ?? payload.data?.name ?? payload.title ?? "导入的世界书",
    description: payload.description ?? payload.data?.description ?? "",
    entries: sourceEntries.map((entry) => ({
      id: randomUUID(),
      title: entry.comment ?? entry.title ?? entry.name ?? "未命名条目",
      keys: normalizeKeys(entry.keys ?? entry.key ?? entry.keywords ?? []),
      content: entry.content ?? entry.text ?? "",
      priority: entry.order ?? entry.priority ?? 100,
      enabled: entry.disable !== true && entry.enabled !== false,
      position: entry.position ?? "system"
    })),
    createdAt: now(),
    updatedAt: now()
  };
};
