import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Download,
  FolderOpen,
  Image,
  Import,
  Languages,
  LoaderCircle,
  MessageSquarePlus,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Tags,
  Trash2,
  WandSparkles,
  X
} from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { api, downloadJson } from "../lib/api";
import { TooltipLabel } from "../components/TooltipLabel";
import { modelParameterHelp } from "../lib/modelParameterHelp";
import type { Asset, Character, Conversation, ConversationConfigTemplate, Preset, Provider } from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";
import { AssetPickerModal } from "../components/AssetPickerModal";
import { Avatar } from "../components/Shell";
import { RichText } from "../components/RichText";
import { conversationRoute } from "../lib/runtime";
import characterMoon from "../assets/covers/character-moon.svg";
import characterEmber from "../assets/covers/character-ember.svg";
import characterRain from "../assets/covers/character-rain.svg";
import { formatTime } from "../lib/format";

type CharactersPageProps = {
  characters: Character[];
  conversations: Conversation[];
  assets: Asset[];
  knownTags: string[];
  providers: Provider[];
  presets: Preset[];
  onCharacterUpdate: (character: Character) => void;
  onRefresh: () => Promise<void>;
};

const tabs = ["基本信息", "提示词", "开场白", "默认配置", "存档"];
const characterCovers = [characterMoon, characterEmber, characterRain];
const descriptionModes = ["编辑", "预览"] as const;
const openingModes = ["编辑", "预览"] as const;
const detailDateFormatter = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit"
});

const defaultContextSettings = {
  enableSummary: true,
  enableMemory: true,
  summaryStyle: "balanced" as const,
  memoryMode: "auto" as const,
  maxMemoryItems: 6
};

const defaultConfigTemplate: ConversationConfigTemplate = {
  customAvatarUrl: "",
  userAvatarUrl: "",
  showUserAvatar: false,
  backgroundUrl: "",
  presetId: "",
  providerId: "",
  model: "",
  temperature: 0.7,
  topP: 0.9,
  maxTokens: 1024,
  frequencyPenalty: 0,
  presencePenalty: 0,
  promptPrefix: "",
  promptNotes: "",
  promptSuffix: "",
  contextSettings: defaultContextSettings
};

const formatCharacterDetailTime = (value?: string) => {
  if (!value) return "未记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "未记录" : detailDateFormatter.format(date);
};

const normalizeCharacterDraft = (character: Character | null) =>
  character
    ? {
        ...character,
        promptPrefix: character.promptPrefix ?? "",
        promptNotes: character.promptNotes ?? character.personality ?? "",
        promptSuffix: character.promptSuffix ?? character.scenario ?? "",
        defaultConversationConfig: {
          ...defaultConfigTemplate,
          ...(character.defaultConversationConfig ?? {}),
          contextSettings: {
            ...defaultContextSettings,
            ...(character.defaultConversationConfig?.contextSettings ?? {})
          }
        }
      }
    : null;

export function CharactersPage({
  characters,
  conversations,
  assets,
  knownTags,
  providers,
  presets,
  onCharacterUpdate,
  onRefresh
}: CharactersPageProps) {
  const { characterId } = useParams();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const detailBodyRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState(tabs[0]);
  const selected = characters.find((character) => character.id === characterId);
  const [draft, setDraft] = useState<Character | null>(normalizeCharacterDraft(selected ?? null));
  const [notice, setNotice] = useAutoDismissMessage();
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showAssetPicker, setShowAssetPicker] = useState(false);
  const [configAssetPickerOpen, setConfigAssetPickerOpen] = useState(false);
  const [configAssetTarget, setConfigAssetTarget] = useState<"customAvatarUrl" | "userAvatarUrl" | "backgroundUrl">("customAvatarUrl");
  const [tagInput, setTagInput] = useState("");
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [descriptionMode, setDescriptionMode] = useState<(typeof descriptionModes)[number]>("编辑");
  const [openingMode, setOpeningMode] = useState<(typeof openingModes)[number]>("编辑");
  const [avatarLightboxOpen, setAvatarLightboxOpen] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [autoTagging, setAutoTagging] = useState(false);
  const [translating, setTranslating] = useState(false);
  const lastSavedDraftRef = useRef<string>("");

  useEffect(() => {
    setDraft(normalizeCharacterDraft(selected ?? null));
  }, [selected?.id]);

  useEffect(() => {
    lastSavedDraftRef.current = selected ? JSON.stringify(normalizeCharacterDraft(selected)) : "";
  }, [selected?.id, selected?.updatedAt]);

  useEffect(() => {
    detailBodyRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [activeTab, draft?.id]);

  const filtered = useMemo(
    () =>
      characters.filter((character) =>
        `${character.name} ${character.subtitle} ${character.tags.join(" ")}`
          .toLowerCase()
          .includes(query.toLowerCase())
      ),
    [characters, query]
  );

  const openCharacter = (character: Character) => {
    setDraft(normalizeCharacterDraft(character));
    setActiveTab(tabs[0]);
    navigate(`/characters/${character.id}`);
  };

  const closeCharacter = () => {
    setDraft(null);
    setAvatarLightboxOpen(false);
    setTagPickerOpen(false);
    navigate("/characters");
  };

  const updateDraft = (field: keyof Character) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (!draft) return;
    setDraft({ ...draft, [field]: event.target.value });
  };

  const updateDefaultConfig = (patch: Partial<ConversationConfigTemplate>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      defaultConversationConfig: {
        ...defaultConfigTemplate,
        ...(draft.defaultConversationConfig ?? {}),
        ...patch,
        contextSettings: {
          ...defaultContextSettings,
          ...(draft.defaultConversationConfig?.contextSettings ?? {}),
          ...(patch.contextSettings ?? {})
        }
      }
    });
  };

  useEffect(() => {
    if (!draft) return;
    const serialized = JSON.stringify(draft);
    if (serialized === lastSavedDraftRef.current) return;
    const timer = window.setTimeout(async () => {
      try {
        setSavingDraft(true);
        const updated = await api.saveCharacter(draft);
        const normalized = normalizeCharacterDraft(updated);
        lastSavedDraftRef.current = JSON.stringify(normalized);
        onCharacterUpdate(updated);
        setDraft(normalized);
      } finally {
        setSavingDraft(false);
      }
    }, 420);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const persistTags = async (nextTags: string[]) => {
    if (!draft) return;
    const updated = await api.saveCharacter({ ...draft, tags: nextTags });
    onCharacterUpdate(updated);
    setDraft(normalizeCharacterDraft(updated));
    return updated;
  };

  const addTag = async () => {
    if (!draft) return;
    const next = tagInput.trim();
    if (!next || draft.tags.includes(next)) return;
    if (next === "原创" || next === "原创内容") {
      setNotice("“原创”标签已停用，请使用更具体的角色或题材标签");
      return;
    }
    await persistTags([...draft.tags, next]);
    setTagInput("");
    setNotice("已添加标签");
  };

  const removeTag = async (tag: string) => {
    if (!draft) return;
    await persistTags(draft.tags.filter((item) => item !== tag));
    setNotice("已删除标签");
  };

  const autoTag = async () => {
    if (!draft) return;
    setAutoTagging(true);
    try {
      const updated = await api.autoTagCharacter(draft.id);
      onCharacterUpdate(updated);
      const normalized = normalizeCharacterDraft(updated);
      setDraft(normalized);
      lastSavedDraftRef.current = JSON.stringify(normalized);
      setNotice("已根据简介补全标签");
    } finally {
      setAutoTagging(false);
    }
  };

  const translateCharacter = async () => {
    if (!draft) return;
    setTranslating(true);
    try {
      const updated = await api.translateCharacter(draft.id);
      onCharacterUpdate(updated);
      const normalized = normalizeCharacterDraft(updated);
      setDraft(normalized);
      lastSavedDraftRef.current = JSON.stringify(normalized);
      setNotice("已翻译角色名称与简介");
    } finally {
      setTranslating(false);
    }
  };

  const startConversation = async () => {
    if (!draft) return;
    const conversation = await api.createConversation({
      characterId: draft.id,
      config: draft.defaultConversationConfig
    });
    await onRefresh();
    navigate(conversationRoute(conversation, [draft, ...characters.filter((item) => item.id !== draft.id)], []));
  };

  const exportCharacter = async () => {
    if (!draft) return;
    await downloadJson(`/api/characters/${draft.id}/export`, `${draft.name}.character.json`);
  };

  const deleteCharacter = async () => {
    if (!draft) return;
    const confirmed = window.confirm(`删除角色卡「${draft.name}」及其对话存档？`);
    if (!confirmed) return;
    await api.deleteCharacter(draft.id);
    await onRefresh();
    closeCharacter();
  };

  const createCharacter = async () => {
    const created = await api.createCharacter({
      name: "新角色",
      subtitle: "角色卡",
      description: "在这里填写角色简介。",
      firstMessage: "你好，我在。",
      promptNotes: "",
      tags: ["未整理"],
      avatarColor: "#6aa8a0"
    });
    onCharacterUpdate(created);
    navigate(`/characters/${created.id}`);
    setDraft(normalizeCharacterDraft(created));
  };

  const importCharacter = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const created = await api.importCharacter(file);
    await onRefresh();
    navigate(`/characters/${created.id}`);
    setDraft(normalizeCharacterDraft(created));
    setNotice(`已导入 ${created.name}`);
    event.target.value = "";
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const removeSelected = async () => {
    if (selectedIds.length === 0) return;
    const confirmed = window.confirm(`删除已选中的 ${selectedIds.length} 个角色卡？`);
    if (!confirmed) return;
    for (const id of selectedIds) {
      await api.deleteCharacter(id);
    }
    setSelectionMode(false);
    setSelectedIds([]);
    await onRefresh();
    if (selectedIds.includes(draft?.id ?? "")) {
      closeCharacter();
    }
  };

  const avatarAssets = assets.filter((asset) => asset.kind === "character-avatar" || asset.kind === "background");
  const filteredKnownTags = useMemo(
    () =>
      knownTags.filter((tag) =>
        !draft?.tags.includes(tag) &&
        (!tagInput.trim() || tag.toLowerCase().includes(tagInput.trim().toLowerCase()))
      ),
    [draft?.tags, knownTags, tagInput]
  );
  const updatedAtLabel = formatCharacterDetailTime(draft?.updatedAt);
  const characterConversations = useMemo(
    () =>
      conversations
        .filter((conversation) => conversation.characterId === draft?.id)
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()),
    [conversations, draft?.id]
  );
  const latestConversation = characterConversations[0];

  const openConversationRecord = (conversation: Conversation) => {
    navigate(conversationRoute(conversation, characters, []));
  };

  const createNewConversationRecord = async () => {
    if (!draft) return;
    const conversation = await api.createConversation({
      characterId: draft.id,
      config: draft.defaultConversationConfig
    });
    await onRefresh();
    navigate(conversationRoute(conversation, [draft, ...characters.filter((item) => item.id !== draft.id)], []));
  };

  const deleteConversationRecord = async (conversation: Conversation) => {
    const confirmed = window.confirm(`删除存档「${conversation.title}」？`);
    if (!confirmed) return;
    await api.deleteConversation(conversation.id);
    await onRefresh();
    setNotice("已删除存档");
  };

  const exportConversationRecord = async (conversation: Conversation) => {
    await api.exportConversation(conversation.id, `${conversation.title || draft?.name || "conversation"}.conversation.json`);
  };

  const revealSourceDirectory = async (filePath: string) => {
    try {
      const result = await api.revealSourceFileInDesktop(filePath);
      setNotice(result.mode === "reveal" ? "已定位到当前文件" : "已打开当前文件所在目录");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开本地目录失败");
    }
  };

  const renameConversationRecord = async (conversation: Conversation) => {
    const nextTitle = window.prompt("输入新的存档名称", conversation.title);
    if (!nextTitle || nextTitle.trim() === conversation.title) return;
    await api.updateConversation(conversation.id, { title: nextTitle.trim() });
    await onRefresh();
    setNotice("已重命名存档");
  };

  const config = {
    ...defaultConfigTemplate,
    ...(draft?.defaultConversationConfig ?? {}),
    contextSettings: {
      ...defaultContextSettings,
      ...(draft?.defaultConversationConfig?.contextSettings ?? {})
    }
  };

  const activePreset = presets.find((preset) => preset.id === config.presetId) ?? presets.find((preset) => preset.active) ?? presets[0];
  const effectiveProviderId = config.providerId || activePreset?.providerId || "";

  const renderConfigAssetSummary = (label: string, key: "customAvatarUrl" | "userAvatarUrl" | "backgroundUrl") => (
    <article className="character-config-asset-card">
      <div>
        <strong>{label}</strong>
        <small>{config[key] ? "已设置" : "未设置"}</small>
      </div>
      <div className="button-row">
        <button
          className="ghost-button"
          type="button"
          onClick={() => {
            setConfigAssetTarget(key);
            setConfigAssetPickerOpen(true);
          }}
        >
          选择
        </button>
        <button className="ghost-button" type="button" onClick={() => updateDefaultConfig({ [key]: "" })} disabled={!config[key]}>
          清除
        </button>
      </div>
    </article>
  );

  return (
    <div className="collection-page characters-page-refined">
      <section className="library-main characters-library-main">
        <div className="section-head characters-head">
          <div>
            <h2>角色卡</h2>
          </div>
          <div className="button-row">
            {selectionMode ? (
              <>
                <button className="danger-button" onClick={removeSelected} disabled={selectedIds.length === 0}>
                  <Trash2 size={16} /> 删除选中
                </button>
                <button
                  className="ghost-button"
                  onClick={() => {
                    setSelectionMode(false);
                    setSelectedIds([]);
                  }}
                >
                  取消
                </button>
              </>
            ) : (
              <>
                <input
                  ref={fileInputRef}
                  className="hidden-input"
                  type="file"
                  accept=".json,.png,application/json,image/png"
                  onChange={importCharacter}
                />
                <button className="ghost-button" onClick={() => fileInputRef.current?.click()}>
                  <Import size={16} /> 导入角色
                </button>
                <button className="primary-button" onClick={createCharacter}>
                  <Plus size={16} /> 新建角色
                </button>
                <button className="icon-button" onClick={() => setSelectionMode(true)} title="选择删除">
                  <SlidersHorizontal size={16} />
                </button>
              </>
            )}
          </div>
        </div>
        {notice && !draft && <div className="inline-notice">{notice}</div>}

        <div className="filterbar characters-filterbar">
          <label>
            <Search size={16} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索角色名称或标签..." />
          </label>
        </div>

        <div className="character-grid characters-explore-grid">
          {filtered.map((character, index) => {
            const active = selectedIds.includes(character.id);
            const cover = character.avatarUrl ?? characterCovers[index % characterCovers.length];
            return (
              <button
                className={`collection-card explore-like-character-card ${character.id === selected?.id ? "active" : ""} ${active ? "item-selected" : ""}`}
                key={character.id}
                onClick={() => (selectionMode ? toggleSelected(character.id) : openCharacter(character))}
                type="button"
              >
                {selectionMode && (
                  <span className={`selection-indicator ${active ? "active" : ""}`}>
                    {active && <Check size={14} />}
                  </span>
                )}
                <div className="explore-card-media character-card-media">
                  <div className="explore-thumb collection-cover character-cover-frame" style={{ background: character.avatarColor }}>
                    <img src={cover} alt="" />
                    <div className="explore-card-overlay" />
                    <div className="explore-card-copy character-card-copy">
                      <strong>{character.name}</strong>
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {draft && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <section className="floating-detail character-detail character-detail-refined">
            <div className="detail-title character-detail-titlebar">
              <div className="detail-title-copy character-hero-copy">
                <span className="library-kicker">角色卡</span>
                <div className="character-hero-heading">
                  <h2>{draft.name}</h2>
                  <p className="character-detail-subcopy">角色维护、默认配置和本地存档都在这里处理。</p>
                </div>
              </div>
              <div className="button-row character-detail-actions refined">
                <div className="button-row character-action-cluster primary-actions">
                  <button className="primary-button" onClick={createNewConversationRecord}>
                    <MessageSquarePlus size={16} /> 新建存档
                  </button>
                  <button className="ghost-button" onClick={() => latestConversation && openConversationRecord(latestConversation)} disabled={!latestConversation}>
                    <Play size={16} /> 继续上次
                  </button>
                  <button className="ghost-button" onClick={exportCharacter}>
                    <Download size={16} /> 导出
                  </button>
                  <button className="danger-button" onClick={deleteCharacter}>
                    <Trash2 size={16} /> 删除
                  </button>
                </div>
                <div className="button-row character-action-cluster compact icon-actions">
                  <span className="button-tooltip-anchor" data-tooltip="更换头像" data-tooltip-direction="bottom">
                    <button className="icon-button" type="button" onClick={() => setShowAssetPicker(true)}>
                      <Image size={17} />
                    </button>
                  </span>
                  <span className="button-tooltip-anchor" data-tooltip="将调用预设模型进行自动标签" data-tooltip-direction="bottom">
                    <button className="icon-button" type="button" onClick={autoTag} disabled={autoTagging}>
                      {autoTagging ? <LoaderCircle size={17} className="message-loading-icon" /> : <WandSparkles size={17} />}
                    </button>
                  </span>
                  <span className="button-tooltip-anchor" data-tooltip="将调用预设模型进行翻译" data-tooltip-direction="bottom">
                    <button className="icon-button" type="button" onClick={translateCharacter} disabled={translating}>
                      {translating ? <LoaderCircle size={17} className="message-loading-icon" /> : <Languages size={17} />}
                    </button>
                  </span>
                  <span className="button-tooltip-anchor" data-tooltip="打开当前文件保存位置" data-tooltip-direction="bottom">
                    <button
                      className="icon-button"
                      type="button"
                      onClick={(event) => {
                        event.currentTarget.blur();
                        if (draft.source?.localPath) void revealSourceDirectory(draft.source.localPath);
                      }}
                      disabled={!draft.source?.localPath}
                    >
                      <FolderOpen size={17} />
                    </button>
                  </span>
                  <button className="icon-button" onClick={closeCharacter} title="关闭">
                    <X size={17} />
                  </button>
                </div>
              </div>
            </div>

            <div className="tabs character-tabs-refined">
              {tabs.map((tab) => (
                <button className={tab === activeTab ? "active" : ""} key={tab} onClick={() => setActiveTab(tab)}>
                  {tab}
                </button>
              ))}
            </div>

            <div className="modal-notice-stack">
              {notice && <div className="inline-notice modal-inline-notice">{notice}</div>}
              {savingDraft && <div className="inline-notice modal-inline-notice saving-inline-notice">正在保存修改…</div>}
            </div>

            <div className="detail-body character-detail-body-refined" ref={detailBodyRef}>
              {activeTab === "基本信息" && (
                <div className="overview-layout character-overview-layout refined-overview-layout">
                  <div className="overview-side character-overview-side refined-side-column">
                    <section className="character-side-card character-portrait-card refined-portrait-card">
                      <button
                        className="character-avatar-button"
                        type="button"
                        onClick={() => setAvatarLightboxOpen(true)}
                        title="点击放大预览头像"
                      >
                        <Avatar name={draft.name} color={draft.avatarColor} imageUrl={draft.avatarUrl} />
                      </button>
                    </section>
                    <div className="character-side-card tag-editor-card tag-editor-inline character-tag-rail refined-tag-rail">
                      <div className="tag-flow-shell">
                        {draft.tags.map((tag) => (
                          <button className="tag-pill-button" key={tag} type="button" onClick={() => removeTag(tag)}>
                            <span>{tag}</span>
                            <X size={12} />
                          </button>
                        ))}
                        <button className="tag-picker-trigger tag-picker-inline-trigger" type="button" onClick={() => setTagPickerOpen(true)} title="添加标签">
                          <Plus size={12} />
                        </button>
                      </div>
                      {tagPickerOpen && (
                        <div className="tag-picker-panel">
                          <div className="tag-picker-composer">
                            <details className="tag-picker-library" open>
                              <summary className="tag-picker-library-toggle">
                                <span>已有标签</span>
                                <strong>{filteredKnownTags.length}</strong>
                              </summary>
                              {filteredKnownTags.length > 0 ? (
                                <div className="tag-picker-options">
                                  {filteredKnownTags.map((tag) => (
                                    <button
                                      key={tag}
                                      className="tag-suggestion-pill"
                                      type="button"
                                      onClick={() => {
                                        if (!draft || draft.tags.includes(tag)) return;
                                        void persistTags([...draft.tags, tag]);
                                        setTagInput("");
                                        setNotice("已添加标签");
                                      }}
                                    >
                                      {tag}
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                <div className="tag-picker-empty">没有更多可选标签</div>
                              )}
                            </details>
                            <div className="tag-picker-input-row">
                              <label className="tag-picker-input-shell">
                                <Tags size={15} />
                                <input
                                  value={tagInput}
                                  onChange={(event) => setTagInput(event.target.value)}
                                  onKeyDown={(event) => {
                                    if (event.key === "Enter") {
                                      event.preventDefault();
                                      void addTag();
                                    }
                                  }}
                                  placeholder="输入新标签"
                                />
                              </label>
                              <button className="tag-picker-submit" type="button" onClick={() => void addTag()}>
                                添加
                              </button>
                              <button className="icon-button tag-picker-close" type="button" onClick={() => setTagPickerOpen(false)} title="关闭">
                                <X size={14} />
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                    <section className="character-meta-card">
                      <article className="character-hero-pill character-side-time-pill">
                        <span>最后更新</span>
                        <strong>{updatedAtLabel}</strong>
                      </article>
                    </section>
                  </div>
                  <div className="form-grid one character-main-column refined-main-column">
                    <section className="character-tab-panel character-identity-panel">
                      <div className="character-identity-grid compact">
                        <label>
                          <span className="section-label">名称</span>
                          <input className="character-name-input" value={draft.name} onChange={updateDraft("name")} />
                        </label>
                      </div>
                    </section>
                    <section className="entry-stack character-tab-panel character-description-panel">
                      <div className="character-panel-head">
                        <strong>角色描述</strong>
                        <div className="button-row description-mode-toggle">
                          {descriptionModes.map((mode) => (
                            <button
                              key={mode}
                              className={descriptionMode === mode ? "primary-button" : "ghost-button"}
                              type="button"
                              onClick={() => setDescriptionMode(mode)}
                            >
                              {mode}
                            </button>
                          ))}
                        </div>
                      </div>
                      {descriptionMode === "编辑" ? (
                        <textarea className="collapsible-textarea spacious-textarea refined-editor-textarea" value={draft.description} onChange={updateDraft("description")} />
                      ) : (
                        <div className="character-rich-preview scroll-preview description-preview refined-rich-panel">
                          <RichText content={draft.description} className="rich-copy" />
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              )}

              {activeTab === "提示词" && (
                <div className="form-grid one character-config-stack">
                  <section className="character-tab-panel">
                    <div className="character-panel-head"><strong>前置词</strong></div>
                    <textarea className="prompt-textarea refined-editor-textarea" value={draft.promptPrefix ?? ""} onChange={updateDraft("promptPrefix")} />
                  </section>
                  <section className="character-tab-panel">
                    <div className="character-panel-head"><strong>核心提示词</strong></div>
                    <textarea className="prompt-textarea prompt-textarea-main refined-editor-textarea" value={draft.promptNotes ?? draft.personality ?? ""} onChange={updateDraft("promptNotes")} />
                  </section>
                  <section className="character-tab-panel">
                    <div className="character-panel-head"><strong>后置词</strong></div>
                    <textarea className="prompt-textarea refined-editor-textarea" value={draft.promptSuffix ?? draft.scenario ?? ""} onChange={updateDraft("promptSuffix")} />
                  </section>
                </div>
              )}

              {activeTab === "开场白" && (
                <div className="entry-stack character-tab-panel character-opening-panel">
                  <div className="character-panel-head">
                    <strong>开场白</strong>
                    <div className="button-row description-mode-toggle">
                      {openingModes.map((mode) => (
                        <button
                          key={mode}
                          className={openingMode === mode ? "primary-button" : "ghost-button"}
                          type="button"
                          onClick={() => setOpeningMode(mode)}
                        >
                          {mode}
                        </button>
                      ))}
                    </div>
                  </div>
                  {openingMode === "编辑" ? (
                    <textarea className="tall-textarea spacious-textarea refined-editor-textarea" value={draft.firstMessage} onChange={updateDraft("firstMessage")} />
                  ) : (
                    <div className="character-rich-preview scroll-preview opening-preview refined-rich-panel">
                      <RichText content={draft.firstMessage} className="rich-copy" />
                    </div>
                  )}
                </div>
              )}

              {activeTab === "默认配置" && (
                <div className="form-grid one character-config-stack">
                  <section className="character-tab-panel character-default-config-intro">
                    <div className="character-panel-head compact">
                      <strong>新建存档默认配置</strong>
                    </div>
                    <p>这里配置的是从这个角色新建存档时自动继承的默认值。已有存档不会被回写。</p>
                  </section>

                  <section className="character-tab-panel">
                    <div className="character-panel-head"><strong>外观与资源</strong></div>
                    <div className="character-config-asset-grid">
                      {renderConfigAssetSummary("角色头像", "customAvatarUrl")}
                      {renderConfigAssetSummary("用户头像", "userAvatarUrl")}
                      {renderConfigAssetSummary("聊天背景", "backgroundUrl")}
                    </div>
                    <label className="character-config-switch">
                      <span>显示用户头像</span>
                      <input
                        type="checkbox"
                        checked={Boolean(config.showUserAvatar)}
                        onChange={(event) => updateDefaultConfig({ showUserAvatar: event.target.checked })}
                      />
                    </label>
                  </section>

                  <section className="character-tab-panel">
                    <div className="character-panel-head"><strong>模型与参数</strong></div>
                    <label className="range-line">
                      预设
                      <select value={config.presetId ?? ""} onChange={(event) => updateDefaultConfig({ presetId: event.target.value })}>
                        <option value="">使用系统默认预设</option>
                        {presets.map((item) => (
                          <option key={item.id} value={item.id}>{item.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="range-line">
                      渠道
                      <select value={effectiveProviderId} onChange={(event) => updateDefaultConfig({ providerId: event.target.value })}>
                        <option value="">跟随预设</option>
                        {providers.map((item) => (
                          <option key={item.id} value={item.id}>{item.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="range-line">
                      模型标识
                      <input type="text" value={config.model ?? ""} onChange={(event) => updateDefaultConfig({ model: event.target.value })} placeholder="例如 gpt-5.4-mini" />
                    </label>
                    <label className="range-line">
                      <div className="range-head"><TooltipLabel label="温度" tooltip={modelParameterHelp.temperature} /><strong>{Number(config.temperature ?? 0.7).toFixed(2)}</strong></div>
                      <div className="range-control">
                        <input type="range" min="0" max="1" step="0.01" value={config.temperature ?? 0.7} onChange={(event) => updateDefaultConfig({ temperature: Number(event.target.value) })} />
                        <input type="number" min="0" max="1" step="0.01" value={config.temperature ?? 0.7} onChange={(event) => updateDefaultConfig({ temperature: Number(event.target.value) })} />
                      </div>
                    </label>
                    <label className="range-line">
                      <div className="range-head"><TooltipLabel label="Top P" tooltip={modelParameterHelp.topP} /><strong>{Number(config.topP ?? 0.9).toFixed(2)}</strong></div>
                      <div className="range-control">
                        <input type="range" min="0" max="1" step="0.01" value={config.topP ?? 0.9} onChange={(event) => updateDefaultConfig({ topP: Number(event.target.value) })} />
                        <input type="number" min="0" max="1" step="0.01" value={config.topP ?? 0.9} onChange={(event) => updateDefaultConfig({ topP: Number(event.target.value) })} />
                      </div>
                    </label>
                    <label className="range-line">
                      <div className="range-head"><TooltipLabel label="最大回复长度" tooltip={modelParameterHelp.maxTokens} /><strong>{config.maxTokens ?? 1024}</strong></div>
                      <div className="range-control">
                        <input type="range" min="128" max="8192" step="64" value={config.maxTokens ?? 1024} onChange={(event) => updateDefaultConfig({ maxTokens: Number(event.target.value) })} />
                        <input type="number" min="128" max="8192" step="64" value={config.maxTokens ?? 1024} onChange={(event) => updateDefaultConfig({ maxTokens: Number(event.target.value) })} />
                      </div>
                    </label>
                    <label className="range-line">
                      <div className="range-head"><TooltipLabel label="频率惩罚" tooltip={modelParameterHelp.frequencyPenalty} /><strong>{Number(config.frequencyPenalty ?? 0).toFixed(2)}</strong></div>
                      <div className="range-control">
                        <input type="range" min="-2" max="2" step="0.01" value={config.frequencyPenalty ?? 0} onChange={(event) => updateDefaultConfig({ frequencyPenalty: Number(event.target.value) })} />
                        <input type="number" min="-2" max="2" step="0.01" value={config.frequencyPenalty ?? 0} onChange={(event) => updateDefaultConfig({ frequencyPenalty: Number(event.target.value) })} />
                      </div>
                    </label>
                    <label className="range-line">
                      <div className="range-head"><TooltipLabel label="存在惩罚" tooltip={modelParameterHelp.presencePenalty} /><strong>{Number(config.presencePenalty ?? 0).toFixed(2)}</strong></div>
                      <div className="range-control">
                        <input type="range" min="-2" max="2" step="0.01" value={config.presencePenalty ?? 0} onChange={(event) => updateDefaultConfig({ presencePenalty: Number(event.target.value) })} />
                        <input type="number" min="-2" max="2" step="0.01" value={config.presencePenalty ?? 0} onChange={(event) => updateDefaultConfig({ presencePenalty: Number(event.target.value) })} />
                      </div>
                    </label>
                  </section>

                  <section className="character-tab-panel">
                    <div className="character-panel-head"><strong>提示词覆盖</strong></div>
                    <label className="range-line">
                      前置词
                      <textarea className="prompt-textarea refined-editor-textarea" value={config.promptPrefix ?? ""} onChange={(event) => updateDefaultConfig({ promptPrefix: event.target.value })} />
                    </label>
                    <label className="range-line">
                      提示词
                      <textarea className="prompt-textarea prompt-textarea-main refined-editor-textarea" value={config.promptNotes ?? ""} onChange={(event) => updateDefaultConfig({ promptNotes: event.target.value })} />
                    </label>
                    <label className="range-line">
                      后置词
                      <textarea className="prompt-textarea refined-editor-textarea" value={config.promptSuffix ?? ""} onChange={(event) => updateDefaultConfig({ promptSuffix: event.target.value })} />
                    </label>
                  </section>

                  <section className="character-tab-panel">
                    <div className="character-panel-head"><strong>上下文设置</strong></div>
                    <div className="character-config-switch-grid">
                      <label className="character-config-switch">
                        <span>启用摘要</span>
                        <input
                          type="checkbox"
                          checked={Boolean(config.contextSettings?.enableSummary)}
                          onChange={(event) =>
                            updateDefaultConfig({
                              contextSettings: {
                                ...config.contextSettings,
                                enableSummary: event.target.checked
                              }
                            })
                          }
                        />
                      </label>
                      <label className="character-config-switch">
                        <span>启用长期记忆</span>
                        <input
                          type="checkbox"
                          checked={Boolean(config.contextSettings?.enableMemory)}
                          onChange={(event) =>
                            updateDefaultConfig({
                              contextSettings: {
                                ...config.contextSettings,
                                enableMemory: event.target.checked
                              }
                            })
                          }
                        />
                      </label>
                    </div>
                    <label className="range-line">
                      最大记忆条数
                      <div className="range-control">
                        <input
                          type="range"
                          min="1"
                          max="20"
                          step="1"
                          value={config.contextSettings?.maxMemoryItems ?? 6}
                          onChange={(event) =>
                            updateDefaultConfig({
                              contextSettings: {
                                ...config.contextSettings,
                                maxMemoryItems: Number(event.target.value)
                              }
                            })
                          }
                        />
                        <input
                          type="number"
                          min="1"
                          max="20"
                          step="1"
                          value={config.contextSettings?.maxMemoryItems ?? 6}
                          onChange={(event) =>
                            updateDefaultConfig({
                              contextSettings: {
                                ...config.contextSettings,
                                maxMemoryItems: Number(event.target.value)
                              }
                            })
                          }
                        />
                      </div>
                    </label>
                  </section>
                </div>
              )}

              {activeTab === "存档" && (
                <div className="entry-stack character-tab-panel character-save-panel">
                  <div className="character-panel-head">
                    <strong>角色存档</strong>
                    <div className="button-row">
                      <button className="primary-button" type="button" onClick={createNewConversationRecord}>
                        <Plus size={14} /> 新建存档
                      </button>
                    </div>
                  </div>
                  {characterConversations.length > 0 ? (
                    <div className="save-list embedded-save-list character-save-list-refined">
                      {characterConversations.map((conversation) => (
                        <article className="save-row save-row-card" key={conversation.id}>
                          <button type="button" className="save-row-main" onClick={() => openConversationRecord(conversation)}>
                            <div>
                              <strong>{conversation.title}</strong>
                              <span>{conversation.runtimeState?.phase === "intro" ? "介绍阶段" : "聊天阶段"} · {conversation.messages.length} 条消息</span>
                            </div>
                            <small>{formatTime(conversation.updatedAt)}</small>
                          </button>
                          <div className="button-row save-row-actions">
                            <button className="ghost-button" type="button" onClick={() => renameConversationRecord(conversation)}>重命名</button>
                            <button className="ghost-button" type="button" onClick={() => exportConversationRecord(conversation)}>导出</button>
                            <button className="danger-button" type="button" onClick={() => void deleteConversationRecord(conversation)}>删除</button>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="empty-inline character-saves-empty">这个角色还没有本地存档。</div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {draft && avatarLightboxOpen && (
        <div className="modal-backdrop image-lightbox-backdrop" role="dialog" aria-modal="true" onClick={() => setAvatarLightboxOpen(false)}>
          <section className="image-lightbox" onClick={(event) => event.stopPropagation()}>
            <button className="icon-button image-lightbox-close" type="button" onClick={() => setAvatarLightboxOpen(false)} title="关闭">
              <X size={17} />
            </button>
            <div className="image-lightbox-frame">
              {draft.avatarUrl ? (
                <img src={draft.avatarUrl} alt={draft.name} />
              ) : (
                <Avatar name={draft.name} color={draft.avatarColor} imageUrl={draft.avatarUrl} />
              )}
            </div>
          </section>
        </div>
      )}

      <AssetPickerModal
        assets={avatarAssets}
        isOpen={showAssetPicker}
        title="选择角色头像"
        emptyText="还没有可用头像，先在素材库上传一张图片。"
        onClose={() => setShowAssetPicker(false)}
        onUpload={() => {
          setShowAssetPicker(false);
          fileInputRef.current?.click();
        }}
        onSelect={(asset) => {
          if (!draft) return;
          setDraft({ ...draft, avatarUrl: asset.url });
          setShowAssetPicker(false);
        }}
      />

      <AssetPickerModal
        assets={avatarAssets}
        isOpen={configAssetPickerOpen}
        title="选择默认会话资源"
        emptyText="还没有可用资源，先在素材库上传图片。"
        onClose={() => setConfigAssetPickerOpen(false)}
        onUpload={() => setConfigAssetPickerOpen(false)}
        onSelect={(asset) => {
          updateDefaultConfig({ [configAssetTarget]: asset.url });
          setConfigAssetPickerOpen(false);
        }}
      />
    </div>
  );
}
