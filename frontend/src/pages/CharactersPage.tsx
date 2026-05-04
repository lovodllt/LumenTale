import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, Image, Import, Languages, LayoutGrid, List, LoaderCircle, MessageSquarePlus, Plus, Search, SlidersHorizontal, Tags, Trash2, WandSparkles, X } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { api, downloadJson } from "../lib/api";
import type { Asset, Character } from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";
import { AssetPickerModal } from "../components/AssetPickerModal";
import { Avatar } from "../components/Shell";
import { RichText } from "../components/RichText";
import characterMoon from "../assets/covers/character-moon.svg";
import characterEmber from "../assets/covers/character-ember.svg";
import characterRain from "../assets/covers/character-rain.svg";

type CharactersPageProps = {
  characters: Character[];
  assets: Asset[];
  onCharacterUpdate: (character: Character) => void;
  onRefresh: () => Promise<void>;
};

const tabs = ["基本信息", "提示词", "开场白"];
const characterCovers = [characterMoon, characterEmber, characterRain];
const descriptionModes = ["编辑", "预览"] as const;
const openingModes = ["编辑", "预览"] as const;
const detailDateFormatter = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit"
});

const formatCharacterDetailTime = (value?: string) => {
  if (!value) return "未记录";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "未记录" : detailDateFormatter.format(date);
};

export function CharactersPage({ characters, assets, onCharacterUpdate, onRefresh }: CharactersPageProps) {
  const { characterId } = useParams();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState(tabs[0]);
  const selected = characters.find((character) => character.id === characterId);
  const [draft, setDraft] = useState<Character | null>(selected ?? null);
  const [notice, setNotice] = useAutoDismissMessage();
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showAssetPicker, setShowAssetPicker] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [descriptionMode, setDescriptionMode] = useState<(typeof descriptionModes)[number]>("编辑");
  const [openingMode, setOpeningMode] = useState<(typeof openingModes)[number]>("编辑");
  const [avatarLightboxOpen, setAvatarLightboxOpen] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [autoTagging, setAutoTagging] = useState(false);
  const [translating, setTranslating] = useState(false);
  const lastSavedDraftRef = useRef<string>("");

  const normalizeCharacterDraft = (character: Character | null) =>
    character
      ? {
          ...character,
          promptPrefix: character.promptPrefix ?? "",
          promptNotes: character.promptNotes ?? character.personality ?? "",
          promptSuffix: character.promptSuffix ?? character.scenario ?? ""
        }
      : null;

  useEffect(() => {
    setDraft(normalizeCharacterDraft(selected ?? null));
  }, [selected?.id]);

  useEffect(() => {
    lastSavedDraftRef.current = selected ? JSON.stringify(normalizeCharacterDraft(selected)) : "";
  }, [selected?.id, selected?.updatedAt]);

  const filtered = useMemo(
    () =>
      characters.filter((character) =>
        `${character.name} ${character.subtitle} ${character.tags.join(" ")}`
          .toLowerCase()
          .includes(query.toLowerCase())
      ),
    [characters, query]
  );

  const knownTags = useMemo(
    () =>
      [...new Set(characters.flatMap((character) => character.tags ?? []).filter((tag) => tag !== "原创"))].sort((a, b) =>
        a.localeCompare(b, "zh-Hans-CN")
      ),
    [characters]
  );

  const openCharacter = (character: Character) => {
    setDraft(normalizeCharacterDraft(character));
    setActiveTab(tabs[0]);
    navigate(`/characters/${character.id}`);
  };

  const closeCharacter = () => {
    setDraft(null);
    setAvatarLightboxOpen(false);
    navigate("/characters");
  };

  const updateDraft = (field: keyof Character) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (!draft) return;
    setDraft({ ...draft, [field]: event.target.value });
  };

  useEffect(() => {
    if (!draft) return;
    const serialized = JSON.stringify(draft);
    if (serialized === lastSavedDraftRef.current) return;
    const timer = window.setTimeout(async () => {
      try {
        setSavingDraft(true);
        const updated = await api.saveCharacter(draft);
        lastSavedDraftRef.current = JSON.stringify(normalizeCharacterDraft(updated));
        onCharacterUpdate(updated);
        setDraft(normalizeCharacterDraft(updated));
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
    setDraft(updated);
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
      setDraft(normalizeCharacterDraft(updated));
      lastSavedDraftRef.current = JSON.stringify(normalizeCharacterDraft(updated));
      setNotice("已根据简介补全标签");
    } finally {
      setAutoTagging(false);
    }
  };

  const openTagPicker = () => {
    if (!draft) return;
    setTagPickerOpen(true);
  };

  const translateCharacter = async () => {
    if (!draft) return;
    setTranslating(true);
    try {
      const updated = await api.translateCharacter(draft.id);
      onCharacterUpdate(updated);
      setDraft(normalizeCharacterDraft(updated));
      lastSavedDraftRef.current = JSON.stringify(normalizeCharacterDraft(updated));
      setNotice("已翻译角色名称与简介");
    } finally {
      setTranslating(false);
    }
  };

  const startConversation = async () => {
    if (!draft) return;
    const conversation = await api.createConversation({ characterId: draft.id });
    await onRefresh();
    navigate(`/chat/${conversation.id}`);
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
    const translate = window.confirm("导入后是否立即使用当前预设翻译名称与简介？");
    const created = await api.importCharacter(file, { translate });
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
      ).slice(0, 12),
    [draft?.tags, knownTags, tagInput]
  );
  const updatedAtLabel = formatCharacterDetailTime(draft?.updatedAt);

  return (
    <div className="collection-page">
      <section className="library-main">
        <div className="section-head">
          <div>
            <h2>角色卡</h2>
            <p>单角色玩法入口。卡片只展示封面和名字，详情在悬浮窗里编辑。</p>
          </div>
          <div className="button-row">
            {selectionMode ? (
              <>
                <button className="danger-button" onClick={removeSelected} disabled={selectedIds.length === 0}>
                  <Trash2 size={16} /> 删除选中
                </button>
                <button className="ghost-button" onClick={() => { setSelectionMode(false); setSelectedIds([]); }}>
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

        <div className="filterbar">
          <label>
            <Search size={16} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索角色..." />
          </label>
          <button className="icon-button" title="网格">
            <LayoutGrid size={16} />
          </button>
          <button className="icon-button" title="列表">
            <List size={16} />
          </button>
        </div>

        <div className="character-grid">
          {filtered.map((character, index) => (
            <button
              className={`collection-card ${character.id === selected?.id ? "active" : ""} ${selectedIds.includes(character.id) ? "item-selected" : ""}`}
              key={character.id}
              onClick={() => (selectionMode ? toggleSelected(character.id) : openCharacter(character))}
            >
              {selectionMode && (
                <span className={`selection-indicator ${selectedIds.includes(character.id) ? "active" : ""}`}>
                  {selectedIds.includes(character.id) && <Check size={14} />}
                </span>
              )}
              <div className="collection-cover" style={{ background: character.avatarColor }}>
                <img src={character.avatarUrl ?? characterCovers[index % characterCovers.length]} alt="" />
              </div>
              <strong>{character.name}</strong>
            </button>
          ))}
        </div>
      </section>

      {draft && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <section className="floating-detail character-detail">
            <div className="detail-title">
              <div className="detail-title-copy character-hero-copy">
                <span className="library-kicker">角色卡</span>
                <div className="character-hero-heading">
                  <h2>{draft.name}</h2>
                </div>
              </div>
              <div className="button-row character-detail-actions">
                <div className="button-row character-action-cluster">
                  <button className="primary-button" onClick={startConversation}>
                    <MessageSquarePlus size={16} /> 开始聊天
                  </button>
                  <button className="ghost-button" onClick={exportCharacter}>
                    <Download size={16} /> 导出
                  </button>
                  <button className="danger-button" onClick={deleteCharacter}>
                    <Trash2 size={16} /> 删除
                  </button>
                </div>
                <div className="button-row character-action-cluster compact">
                  <button className="icon-button" type="button" onClick={() => setShowAssetPicker(true)} title="更换图片">
                    <Image size={17} />
                  </button>
                  <button className="icon-button" type="button" onClick={autoTag} title="将调用当前预设模型进行自动标签" disabled={autoTagging}>
                    {autoTagging ? <LoaderCircle size={17} className="message-loading-icon" /> : <WandSparkles size={17} />}
                  </button>
                  <button className="icon-button" type="button" onClick={translateCharacter} title="将调用当前预设模型进行翻译" disabled={translating}>
                    {translating ? <LoaderCircle size={17} className="message-loading-icon" /> : <Languages size={17} />}
                  </button>
                  <button className="icon-button" onClick={closeCharacter} title="关闭">
                    <X size={17} />
                  </button>
                </div>
              </div>
            </div>

            <div className="tabs">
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

            <div className="detail-body">
              {activeTab === "基本信息" && (
                <div className="overview-layout character-overview-layout">
                  <div className="overview-side character-overview-side">
                    <section className="character-side-card character-portrait-card">
                      <button
                        className="character-avatar-button"
                        type="button"
                        onClick={() => setAvatarLightboxOpen(true)}
                        title="点击放大预览头像"
                      >
                        <Avatar name={draft.name} color={draft.avatarColor} imageUrl={draft.avatarUrl} />
                      </button>
                    </section>
                    <div className="character-side-card tag-editor-card tag-editor-inline character-tag-rail">
                      <div className="tag-flow-shell">
                        {draft.tags.map((tag) => (
                          <button className="tag-pill-button" key={tag} type="button" onClick={() => removeTag(tag)}>
                            <span>{tag}</span>
                            <X size={12} />
                          </button>
                        ))}
                        <button className="tag-picker-trigger tag-picker-inline-trigger" type="button" onClick={openTagPicker} title="添加标签">
                          <Plus size={12} />
                        </button>
                      </div>
                      {tagPickerOpen && (
                        <div className="tag-picker-panel">
                          <div className="tag-picker-composer">
                            <details className="tag-picker-library">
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
                                        if (!draft) return;
                                        if (draft.tags.includes(tag)) return;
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
                  <div className="form-grid one character-main-column">
                    <section className="character-tab-panel character-identity-panel">
                      <div className="character-identity-grid compact">
                        <label>
                          名称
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
                        <textarea className="collapsible-textarea spacious-textarea" value={draft.description} onChange={updateDraft("description")} />
                      ) : (
                        <div className="character-rich-preview scroll-preview description-preview">
                          <RichText content={draft.description} className="rich-copy" />
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              )}
              {activeTab === "提示词" && (
                <div className="form-grid one">
                  <section className="character-tab-panel">
                    <div className="character-panel-head">
                      <strong>前置词</strong>
                    </div>
                    <textarea className="prompt-textarea" value={draft.promptPrefix ?? ""} onChange={updateDraft("promptPrefix")} />
                  </section>
                  <section className="character-tab-panel">
                    <div className="character-panel-head">
                      <strong>核心提示词</strong>
                    </div>
                    <textarea className="prompt-textarea prompt-textarea-main" value={draft.promptNotes ?? draft.personality ?? ""} onChange={updateDraft("promptNotes")} />
                  </section>
                  <section className="character-tab-panel">
                    <div className="character-panel-head">
                      <strong>后置词</strong>
                    </div>
                    <textarea className="prompt-textarea" value={draft.promptSuffix ?? draft.scenario ?? ""} onChange={updateDraft("promptSuffix")} />
                  </section>
                </div>
              )}
              {activeTab === "开场白" && (
                <div className="entry-stack character-tab-panel">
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
                    <textarea className="tall-textarea spacious-textarea" value={draft.firstMessage} onChange={updateDraft("firstMessage")} />
                  ) : (
                    <div className="character-rich-preview scroll-preview opening-preview">
                      <RichText content={draft.firstMessage} className="rich-copy" />
                    </div>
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
        emptyText="还没有可用头像，先在聊天页上传一张图片。"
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

    </div>
  );
}
