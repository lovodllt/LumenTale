import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, Import, Languages, LayoutGrid, List, MessageSquarePlus, Plus, Save, Search, SlidersHorizontal, Tags, Trash2, X } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { api, downloadJson } from "../lib/api";
import type { Asset, Character } from "../lib/types";
import { AssetPickerModal } from "../components/AssetPickerModal";
import { Avatar } from "../components/Shell";
import characterMoon from "../assets/covers/character-moon.svg";
import characterEmber from "../assets/covers/character-ember.svg";
import characterRain from "../assets/covers/character-rain.svg";

type CharactersPageProps = {
  characters: Character[];
  assets: Asset[];
  onCharacterUpdate: (character: Character) => void;
  onRefresh: () => Promise<void>;
};

const tabs = ["基本信息", "提示词", "开场白", "示例对话", "来源", "导出"];
const characterCovers = [characterMoon, characterEmber, characterRain];

export function CharactersPage({ characters, assets, onCharacterUpdate, onRefresh }: CharactersPageProps) {
  const { characterId } = useParams();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState(tabs[0]);
  const selected = characters.find((character) => character.id === characterId);
  const [draft, setDraft] = useState<Character | null>(selected ?? null);
  const [notice, setNotice] = useState("");
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showAssetPicker, setShowAssetPicker] = useState(false);
  const [tagInput, setTagInput] = useState("");

  useEffect(() => {
    setDraft(selected ?? null);
  }, [selected?.id]);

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
    setDraft(character);
    setActiveTab(tabs[0]);
    navigate(`/characters/${character.id}`);
  };

  const closeCharacter = () => {
    setDraft(null);
    navigate("/characters");
  };

  const updateDraft = (field: keyof Character) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (!draft) return;
    setDraft({ ...draft, [field]: event.target.value });
  };

  const save = async () => {
    if (!draft) return;
    const updated = await api.saveCharacter(draft);
    onCharacterUpdate(updated);
    setNotice("已保存角色卡");
  };

  const addTag = () => {
    if (!draft) return;
    const next = tagInput.trim();
    if (!next || draft.tags.includes(next)) return;
    if (next === "原创" || next === "原创内容") {
      setNotice("“原创”标签已停用，请使用更具体的角色或题材标签");
      return;
    }
    if (draft.tags.length >= 6) {
      setNotice("标签最多保留 6 个，请先删除一个再添加");
      return;
    }
    setDraft({ ...draft, tags: [...draft.tags, next] });
    setTagInput("");
  };

  const removeTag = (tag: string) => {
    if (!draft) return;
    setDraft({ ...draft, tags: draft.tags.filter((item) => item !== tag) });
  };

  const autoTag = async () => {
    if (!draft) return;
    const updated = await api.autoTagCharacter(draft.id);
    onCharacterUpdate(updated);
    setDraft(updated);
    setNotice("已根据简介补全标签");
  };

  const translateCharacter = async () => {
    if (!draft) return;
    const updated = await api.translateCharacter(draft.id);
    onCharacterUpdate(updated);
    setDraft(updated);
    setNotice("已翻译角色名称与简介");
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
      tags: ["未整理"],
      avatarColor: "#6aa8a0"
    });
    onCharacterUpdate(created);
    navigate(`/characters/${created.id}`);
    setDraft(created);
  };

  const importCharacter = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const translate = window.confirm("导入后是否立即使用当前预设翻译名称与简介？");
    const created = await api.importCharacter(file, { translate });
    await onRefresh();
    navigate(`/characters/${created.id}`);
    setDraft(created);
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
        {notice && <div className="inline-notice">{notice}</div>}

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
              <div>
                <span className="library-kicker">角色卡</span>
                <h2>{draft.name}</h2>
              </div>
              <div className="button-row">
                <button className="ghost-button" onClick={startConversation}>
                  <MessageSquarePlus size={16} /> 开始聊天
                </button>
                <button className="ghost-button" onClick={exportCharacter}>
                  <Download size={16} /> 导出
                </button>
                <button className="danger-button" onClick={deleteCharacter}>
                  <Trash2 size={16} /> 删除
                </button>
                <button className="primary-button" onClick={save}>
                  <Save size={16} /> 保存
                </button>
                <button className="icon-button" onClick={closeCharacter} title="关闭">
                  <X size={17} />
                </button>
              </div>
            </div>

            <div className="tabs">
              {tabs.map((tab) => (
                <button className={tab === activeTab ? "active" : ""} key={tab} onClick={() => setActiveTab(tab)}>
                  {tab}
                </button>
              ))}
            </div>

            <div className="detail-body">
              {activeTab === "基本信息" && (
                <div className="overview-layout">
                  <div className="avatar-editor overview-side">
                    <Avatar name={draft.name} color={draft.avatarColor} imageUrl={draft.avatarUrl} />
                    <button className="ghost-button" type="button" onClick={() => setShowAssetPicker(true)}>
                      选择已上传头像
                    </button>
                    {draft.source && <small>来源：{draft.source.name}</small>}
                  </div>
                  <div className="form-grid one">
                    <label>
                      名称
                      <input value={draft.name} onChange={updateDraft("name")} />
                    </label>
                    <label>
                      副标题
                      <input value={draft.subtitle} onChange={updateDraft("subtitle")} />
                    </label>
                    <label>
                      描述
                      <textarea value={draft.description} onChange={updateDraft("description")} />
                    </label>
                    <div className="entry-stack">
                      <div className="button-row">
                        <button className="ghost-button" type="button" onClick={autoTag}>
                          <Tags size={16} /> 自动标签
                        </button>
                        <button className="ghost-button" type="button" onClick={translateCharacter}>
                          <Languages size={16} /> 翻译名称与简介
                        </button>
                      </div>
                      <label>
                        标签
                        <div className="meta-tags explore-selected-tags">
                          {draft.tags.map((tag) => (
                            <button className="tag-pill-button" key={tag} type="button" onClick={() => removeTag(tag)}>
                              {tag}
                              <X size={12} />
                            </button>
                          ))}
                        </div>
                      </label>
                      <div className="explore-tagbar">
                        <label className="global-search">
                          <Tags size={16} />
                          <input
                            value={tagInput}
                            onChange={(event) => setTagInput(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                addTag();
                              }
                            }}
                            list="character-tag-options"
                            placeholder="选择已有标签或手动输入"
                          />
                          <datalist id="character-tag-options">
                            {knownTags.map((tag) => <option key={tag} value={tag} />)}
                          </datalist>
                        </label>
                        <button className="ghost-button" type="button" onClick={addTag}>
                          添加标签
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
              {activeTab === "提示词" && (
                <div className="form-grid one">
                  <label>
                    性格
                    <textarea value={draft.personality} onChange={updateDraft("personality")} />
                  </label>
                  <label>
                    场景
                    <textarea value={draft.scenario} onChange={updateDraft("scenario")} />
                  </label>
                </div>
              )}
              {activeTab === "开场白" && (
                <label className="stack-label">
                  开场白
                  <textarea value={draft.firstMessage} onChange={updateDraft("firstMessage")} />
                </label>
              )}
              {activeTab === "示例对话" && (
                <label className="stack-label">
                  示例对话
                  <textarea value={draft.exampleDialog} onChange={updateDraft("exampleDialog")} />
                </label>
              )}
              {activeTab === "来源" && (
                <div className="entry-stack">
                  <article>
                    <strong>{draft.source?.name ?? "本地创建"}</strong>
                    <p>{draft.source?.url ?? "这张角色卡没有外部来源记录。"}</p>
                    {draft.source?.license && <p>{draft.source.license}</p>}
                  </article>
                </div>
              )}
              {activeTab === "导出" && <div className="upload-zone">可以从这里导出当前角色卡 JSON。</div>}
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
        onSelect={(asset) => {
          if (!draft) return;
          setDraft({ ...draft, avatarUrl: asset.url });
          setShowAssetPicker(false);
        }}
      />

    </div>
  );
}
