import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  Download,
  Eye,
  Import,
  PackagePlus,
  Plus,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  X
} from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, downloadJson } from "../lib/api";
import type { Asset, Conversation, Preset, WorldPack, Worldbook } from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";
import { AssetPickerModal } from "../components/AssetPickerModal";
import worldArchive from "../assets/covers/world-archive.svg";
import worldCampus from "../assets/covers/world-campus.svg";
import { formatTime } from "../lib/format";

type WorldPacksPageProps = {
  worldPacks: WorldPack[];
  worldbooks: Worldbook[];
  assets: Asset[];
  presets: Preset[];
  conversations: Conversation[];
  onWorldPackUpdate: (worldPack: WorldPack) => void;
  onRefresh: () => Promise<void>;
};

const tabs = ["基本信息", "开局", "设定", "导入检查", "来源", "导出"];
const worldPackCovers = [worldCampus, worldArchive];

export function WorldPacksPage({
  worldPacks,
  worldbooks,
  assets,
  presets,
  conversations,
  onWorldPackUpdate,
  onRefresh
}: WorldPacksPageProps) {
  const { worldPackId } = useParams();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selected = worldPacks.find((pack) => pack.id === worldPackId);
  const [draft, setDraft] = useState<WorldPack | null>(selected ?? null);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState(tabs[0]);
  const [inspectQuery, setInspectQuery] = useState("");
  const [notice, setNotice] = useAutoDismissMessage();
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showAssetPicker, setShowAssetPicker] = useState(false);

  useEffect(() => {
    setDraft(selected ?? null);
    setActiveTab(tabs[0]);
    setInspectQuery("");
  }, [selected?.id]);

  const filtered = useMemo(
    () =>
      worldPacks.filter((pack) =>
        `${pack.name} ${pack.subtitle} ${pack.description} ${pack.tags.join(" ")}`
          .toLowerCase()
          .includes(query.toLowerCase())
      ),
    [worldPacks, query]
  );

  const activePreset = presets.find((preset) => preset.id === draft?.presetId) ?? presets.find((preset) => preset.active) ?? presets[0];
  const linkedWorldbooks = worldbooks.filter((book) => draft?.worldbookIds.includes(book.id));
  const packConversations = conversations
    .filter((conversation) => conversation.worldPackId === draft?.id)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  const inspectedBooks = linkedWorldbooks
    .map((book) => ({
      ...book,
      visibleEntries: book.entries.filter((entry) =>
        `${entry.title} ${entry.keys.join(" ")} ${entry.content}`
          .toLowerCase()
          .includes(inspectQuery.toLowerCase())
      )
    }))
    .filter((book) => !inspectQuery || book.visibleEntries.length > 0);

  const openPack = (worldPack: WorldPack) => {
    if (selectionMode) {
      toggleSelected(worldPack.id);
      return;
    }
    setDraft(worldPack);
    setActiveTab(tabs[0]);
    navigate(`/worldpacks/${worldPack.id}`);
  };

  const closePack = () => {
    setDraft(null);
    navigate("/worldpacks");
  };

  const updateDraft = (field: keyof WorldPack) =>
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      if (!draft) return;
      setDraft({ ...draft, [field]: event.target.value });
    };

  const updateTags = (event: ChangeEvent<HTMLInputElement>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      tags: event.target.value.split(/[,，、]/).map((tag) => tag.trim()).filter(Boolean)
    });
  };

  const toggleWorldbook = (worldbookId: string) => {
    if (!draft) return;
    const exists = draft.worldbookIds.includes(worldbookId);
    setDraft({
      ...draft,
      worldbookIds: exists
        ? draft.worldbookIds.filter((id) => id !== worldbookId)
        : [...draft.worldbookIds, worldbookId]
    });
  };

  const createWorldPack = async () => {
    const created = await api.createWorldPack({
      name: "新世界",
      subtitle: "大型世界",
      description: "把背景设定、开局、来源和存档组织成一个独立的世界容器。",
      tags: ["世界"],
      worldbookIds: [],
      presetId: presets.find((preset) => preset.active)?.id ?? presets[0]?.id ?? "",
      openingScene: ""
    });
    onWorldPackUpdate(created);
    navigate(`/worldpacks/${created.id}`);
    setDraft(created);
  };

  const importWorldPack = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const created = await api.importWorldPack(file);
      await onRefresh();
      navigate(`/worldpacks/${created.id}`);
      setDraft(created);
      setNotice(`已导入 ${created.name}`);
      event.target.value = "";
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "导入世界包失败");
    }
  };

  const save = async () => {
    if (!draft) return;
    const updated = await api.saveWorldPack(draft);
    onWorldPackUpdate(updated);
    setNotice("已保存世界包");
  };

  const exportWorldPack = async () => {
    if (!draft) return;
    await downloadJson(`/api/worldpacks/${draft.id}/export`, `${draft.name}.worldpack.json`);
  };

  const startWorldConversation = async () => {
    if (!draft) return;
    const conversation = await api.createConversation({ worldPackId: draft.id });
    await onRefresh();
    navigate(`/chat/${conversation.id}`);
  };

  const deleteWorldPack = async () => {
    if (!draft) return;
    const confirmed = window.confirm(`删除世界包「${draft.name}」？已有存档会保留，但不再显示这个世界的上下文。`);
    if (!confirmed) return;
    await api.deleteWorldPack(draft.id);
    await onRefresh();
    closePack();
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const removeSelected = async () => {
    if (selectedIds.length === 0) return;
    const confirmed = window.confirm(`删除已选中的 ${selectedIds.length} 个世界包？`);
    if (!confirmed) return;
    for (const id of selectedIds) {
      await api.deleteWorldPack(id);
    }
    const removingCurrent = selectedIds.includes(draft?.id ?? "");
    setSelectedIds([]);
    setSelectionMode(false);
    await onRefresh();
    if (removingCurrent) {
      closePack();
    }
  };

  const coverAssets = assets.filter((asset) => asset.kind === "world-cover" || asset.kind === "background");

  return (
    <div className="collection-page">
      <section className="library-main">
        <div className="section-head">
          <div>
            <h2>世界包</h2>
            <p>大型玩法入口。卡片只展示封面和名字，详情在悬浮窗里编辑。</p>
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
                  accept=".json,application/json"
                  onChange={importWorldPack}
                />
                <button className="ghost-button" onClick={() => fileInputRef.current?.click()}>
                  <Import size={16} /> 导入世界
                </button>
                <button className="primary-button" onClick={createWorldPack}>
                  <Plus size={16} /> 新建世界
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
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索世界包..." />
          </label>
        </div>

        <div className="character-grid">
          {filtered.map((pack, index) => {
            const active = selectedIds.includes(pack.id);
            return (
              <button
                className={`collection-card ${pack.id === selected?.id ? "active" : ""} ${active ? "item-selected" : ""}`}
                key={pack.id}
                onClick={() => openPack(pack)}
              >
                {selectionMode && (
                  <span className={`selection-indicator ${active ? "active" : ""}`}>
                    {active && <Check size={14} />}
                  </span>
                )}
                <div className="collection-cover world" style={{ background: pack.coverColor }}>
                  <img src={pack.coverUrl || worldPackCovers[index % worldPackCovers.length]} alt="" />
                </div>
                <strong>{pack.name}</strong>
              </button>
            );
          })}
        </div>
      </section>

      {draft && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <section className="floating-detail worldpack-detail">
            <div className="detail-title">
              <div>
                <span className="library-kicker">世界包</span>
                <h2>{draft.name}</h2>
              </div>
              <div className="button-row">
                <button className="ghost-button" onClick={startWorldConversation}>
                  <PackagePlus size={16} /> 开始游玩
                </button>
                <button className="ghost-button" onClick={exportWorldPack}>
                  <Download size={16} /> 导出
                </button>
                <button className="danger-button" onClick={deleteWorldPack}>
                  <Trash2 size={16} /> 删除
                </button>
                <button className="primary-button" onClick={save}>
                  <Save size={16} /> 保存
                </button>
                <button className="icon-button" onClick={closePack} title="关闭">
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
                <div className="overview-layout worldpack-overview-layout">
                  <div className="avatar-editor overview-side">
                    <div className="cover-art large world" style={{ background: draft.coverColor }}>
                      <img src={draft.coverUrl || worldPackCovers[0]} alt="" />
                    </div>
                    <button className="ghost-button" type="button" onClick={() => setShowAssetPicker(true)}>
                      选择已上传封面
                    </button>
                  </div>
                  <div className="form-grid one worldpack-basic-grid">
                    <label>
                      名称
                      <input value={draft.name} onChange={updateDraft("name")} />
                    </label>
                    <label>
                      副标题
                      <input value={draft.subtitle} onChange={updateDraft("subtitle")} />
                    </label>
                    <label>
                      标签
                      <input value={draft.tags.join("、")} onChange={updateTags} />
                    </label>
                    <label>
                      模型预设
                      <select value={draft.presetId} onChange={updateDraft("presetId")}>
                        <option value="">使用当前默认预设</option>
                        {presets.filter((preset) => preset.model).map((preset) => (
                          <option key={preset.id} value={preset.id}>{preset.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="wide worldpack-description-field">
                      描述
                      <textarea value={draft.description} onChange={updateDraft("description")} />
                    </label>
                  </div>
                </div>
              )}

              {activeTab === "开局" && (
                <label className="stack-label">
                  开局场景
                  <textarea value={draft.openingScene} onChange={updateDraft("openingScene")} />
                </label>
              )}

              {activeTab === "设定" && (
                <div className="linked-list">
                  {worldbooks.map((book) => (
                    <label className="linked-row" key={book.id}>
                      <input
                        type="checkbox"
                        checked={draft.worldbookIds.includes(book.id)}
                        onChange={() => toggleWorldbook(book.id)}
                      />
                      <span>{book.name}</span>
                      <small>{book.entries.length} 条目</small>
                    </label>
                  ))}
                </div>
              )}

              {activeTab === "导入检查" && (
                <div className="entry-stack">
                  <div className="filterbar single">
                    <label>
                      <Search size={16} />
                      <input
                        value={inspectQuery}
                        onChange={(event) => setInspectQuery(event.target.value)}
                        placeholder="搜索条目名、关键词或内容..."
                      />
                    </label>
                  </div>

                  <article className="detail-block">
                    <div className="mode-grid">
                      <article className="active">
                        <strong>{linkedWorldbooks.length}</strong>
                        <span>当前已挂接设定集</span>
                      </article>
                      <article>
                        <strong>{linkedWorldbooks.reduce((sum, book) => sum + book.entries.length, 0)}</strong>
                        <span>总条目数</span>
                      </article>
                      <article>
                        <strong>{packConversations.length}</strong>
                        <span>世界存档数</span>
                      </article>
                    </div>
                  </article>

                  {inspectedBooks.map((book) => (
                    <article className="inspect-book-card" key={book.id}>
                      <div className="inspect-book-head">
                        <div>
                          <strong>{book.name}</strong>
                          <p>{book.description || "这组设定没有额外简介。"}</p>
                        </div>
                      </div>
                      <div className="inspect-entry-list">
                        {book.visibleEntries.map((entry) => (
                          <section className="inspect-entry-card" key={entry.id}>
                            <div className="inspect-entry-head">
                              <strong>{entry.title}</strong>
                              <small>优先级 {entry.priority}</small>
                            </div>
                            <div className="meta-tags">
                              {entry.keys.map((key) => (
                                <span key={key}>{key}</span>
                              ))}
                            </div>
                            <p>{entry.content}</p>
                          </section>
                        ))}
                      </div>
                    </article>
                  ))}
                </div>
              )}

              {activeTab === "来源" && (
                <div className="entry-stack">
                  <article>
                    <strong>{draft.source?.name ?? "本地创建"}</strong>
                    <p>{draft.source?.url ?? "这个世界包没有外部来源记录。"}</p>
                    {draft.source?.license && <p>{draft.source.license}</p>}
                  </article>
                </div>
              )}

              {activeTab === "导出" && (
                <div className="entry-stack">
                  <article>
                    <strong>导出世界包</strong>
                    <p>导出会保留当前名称、描述、开局、标签与挂接设定，方便迁移或备份。</p>
                  </article>
                  <button className="primary-button" onClick={exportWorldPack}>
                    <Download size={16} /> 导出世界包 JSON
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      <AssetPickerModal
        assets={coverAssets}
        isOpen={showAssetPicker}
        title="选择世界封面"
        emptyText="还没有可用封面，先在聊天页上传一张图片。"
        onClose={() => setShowAssetPicker(false)}
        onSelect={(asset) => {
          if (!draft) return;
          setDraft({ ...draft, coverUrl: asset.url });
          setShowAssetPicker(false);
        }}
      />
    </div>
  );
}
