import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Download,
  FolderOpen,
  Import,
  PackagePlus,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X
} from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import type { Asset, Conversation, Preset, WorldPack, Worldbook } from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";
import { AssetPickerModal } from "../components/AssetPickerModal";
import worldArchive from "../assets/covers/world-archive.svg";
import worldCampus from "../assets/covers/world-campus.svg";
import { formatTime } from "../lib/format";
import { conversationRoute } from "../lib/runtime";

type WorldPacksPageProps = {
  worldPacks: WorldPack[];
  worldbooks: Worldbook[];
  assets: Asset[];
  presets: Preset[];
  conversations: Conversation[];
  onWorldPackUpdate: (worldPack: WorldPack) => void;
  onRefresh: () => Promise<void>;
};

const tabs = ["基本信息", "开局", "设定", "存档", "导入检查", "导出"];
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
  const detailBodyRef = useRef<HTMLDivElement>(null);
  const selected = worldPacks.find((pack) => pack.id === worldPackId);
  const [draft, setDraft] = useState<WorldPack | null>(selected ?? null);
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState(tabs[0]);
  const [inspectQuery, setInspectQuery] = useState("");
  const [notice, setNotice] = useAutoDismissMessage();
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showAssetPicker, setShowAssetPicker] = useState(false);
  const [saving, setSaving] = useState(false);
  const lastSavedDraftRef = useRef<string>("");

  useEffect(() => {
    setDraft(selected ?? null);
    setActiveTab(tabs[0]);
    setInspectQuery("");
  }, [selected?.id]);

  useEffect(() => {
    lastSavedDraftRef.current = selected ? JSON.stringify(selected) : "";
  }, [selected?.id, selected?.updatedAt]);

  useEffect(() => {
    detailBodyRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [activeTab, draft?.id]);

  const filtered = useMemo(
    () =>
      worldPacks.filter((pack) =>
        `${pack.name} ${pack.subtitle} ${pack.description} ${pack.tags.join(" ")}`
          .toLowerCase()
          .includes(query.toLowerCase())
      ),
    [worldPacks, query]
  );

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
  const latestConversation = packConversations[0];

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

  useEffect(() => {
    if (!draft) return;
    const serialized = JSON.stringify(draft);
    if (serialized === lastSavedDraftRef.current) return;
    const timer = window.setTimeout(async () => {
      try {
        setSaving(true);
        const updated = await api.saveWorldPack(draft);
        lastSavedDraftRef.current = JSON.stringify(updated);
        onWorldPackUpdate(updated);
        setDraft(updated);
      } finally {
        setSaving(false);
      }
    }, 420);
    return () => window.clearTimeout(timer);
  }, [draft]);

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

  const exportWorldPack = async () => {
    if (!draft) return;
    await api.exportWorldPackPackage(draft.id, `${draft.name}.worldpack.zip`);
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

  const openConversationRecord = (conversation: Conversation) => {
    navigate(conversationRoute(conversation, [], worldPacks));
  };

  const createNewConversationRecord = async () => {
    if (!draft) return;
    const conversation = await api.createConversation({
      worldPackId: draft.id,
      config: draft.defaultConversationConfig
    });
    await onRefresh();
    navigate(conversationRoute(conversation, [], [draft, ...worldPacks.filter((item) => item.id !== draft.id)]));
  };

  const renameConversationRecord = async (conversation: Conversation) => {
    const nextTitle = window.prompt("输入新的存档名称", conversation.title);
    if (!nextTitle || nextTitle.trim() === conversation.title) return;
    await api.updateConversation(conversation.id, { title: nextTitle.trim() });
    await onRefresh();
    setNotice("已重命名存档");
  };

  const exportConversationRecord = async (conversation: Conversation) => {
    await api.exportConversation(conversation.id, `${conversation.title || draft?.name || "conversation"}.conversation.json`);
  };

  const deleteConversationRecord = async (conversation: Conversation) => {
    const confirmed = window.confirm(`删除存档「${conversation.title}」？`);
    if (!confirmed) return;
    await api.deleteConversation(conversation.id);
    await onRefresh();
    setNotice("已删除存档");
  };

  const revealSourceDirectory = async (filePath: string) => {
    try {
      const result = await api.revealSourceFileInDesktop(filePath);
      setNotice(result.mode === "reveal" ? "已定位到当前文件" : "已打开当前文件所在目录");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开本地目录失败");
    }
  };

  return (
    <div className="collection-page worldpacks-page-refined">
      <section className="library-main characters-library-main worldpacks-library-main">
        <div className="section-head characters-head worldpacks-head">
          <div>
            <h2>世界包</h2>
            <p>大型玩法主入口。世界书设定、导入检查、开局和本地存档都在这个详情窗里统一处理。</p>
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
        {notice && !draft && <div className="inline-notice">{notice}</div>}

        <div className="filterbar characters-filterbar">
          <label>
            <Search size={16} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索世界包..." />
          </label>
        </div>

        <div className="character-grid characters-explore-grid worldpacks-explore-grid">
          {filtered.map((pack, index) => {
            const active = selectedIds.includes(pack.id);
            return (
              <button
                className={`collection-card explore-like-character-card worldpack-collection-card ${pack.id === selected?.id ? "active" : ""} ${active ? "item-selected" : ""}`}
                key={pack.id}
                onClick={() => openPack(pack)}
                type="button"
              >
                {selectionMode && (
                  <span className={`selection-indicator ${active ? "active" : ""}`}>
                    {active && <Check size={14} />}
                  </span>
                )}
                <div className="explore-card-media character-card-media">
                  <div className="explore-thumb collection-cover world character-cover-frame" style={{ background: pack.coverColor }}>
                    <img src={pack.coverUrl || worldPackCovers[index % worldPackCovers.length]} alt="" />
                    <div className="explore-card-overlay" />
                    <div className="explore-card-copy character-card-copy">
                      <strong>{pack.name}</strong>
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
          <section className="floating-detail worldpack-detail worldpack-detail-refined">
            <div className="detail-title worldpack-detail-titlebar">
              <div className="detail-title-copy character-hero-copy">
                <span className="library-kicker">世界包</span>
                <div className="character-hero-heading">
                  <h2>{draft.name}</h2>
                  <p className="character-detail-subcopy">开局、设定挂接、导入检查和本地存档都收进这个统一容器。</p>
                </div>
              </div>
              <div className="button-row character-detail-actions refined">
                <div className="button-row character-action-cluster primary-actions">
                  <button className="primary-button" onClick={createNewConversationRecord}>
                    <PackagePlus size={16} /> 新建存档
                  </button>
                  <button className="ghost-button" onClick={() => latestConversation && openConversationRecord(latestConversation)} disabled={!latestConversation}>
                    <Play size={16} /> 继续上次
                  </button>
                  <button className="ghost-button" onClick={exportWorldPack}>
                    <Download size={16} /> 导出
                  </button>
                  <button className="danger-button" onClick={deleteWorldPack}>
                    <Trash2 size={16} /> 删除
                  </button>
                </div>
                <div className="button-row character-action-cluster compact icon-actions">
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
                  <button className="icon-button" onClick={closePack} title="关闭">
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
              {saving && <div className="inline-notice modal-inline-notice saving-inline-notice">正在保存修改…</div>}
            </div>

            <div className="detail-body character-detail-body-refined" ref={detailBodyRef}>
              {activeTab === "基本信息" && (
                <div className="overview-layout worldpack-overview-layout worldpack-overview-refined">
                  <div className="overview-side worldpack-overview-side refined-side-column">
                    <section className="character-side-card refined-portrait-card worldpack-cover-sidecard">
                      <div className="collection-cover world worldpack-detail-cover" style={{ background: draft.coverColor }}>
                        <img src={draft.coverUrl || worldPackCovers[0]} alt="" />
                      </div>
                      <button className="ghost-button" type="button" onClick={() => setShowAssetPicker(true)}>
                        选择已上传封面
                      </button>
                    </section>
                    <section className="character-side-card worldpack-summary-sidecard">
                      <article className="character-hero-pill character-side-time-pill">
                        <span>挂接设定集</span>
                        <strong>{linkedWorldbooks.length} 组</strong>
                      </article>
                    </section>
                  </div>
                  <div className="form-grid one worldpack-basic-grid worldpack-main-stack">
                    <section className="character-tab-panel">
                      <div className="character-identity-grid compact">
                        <label>
                          <span className="section-label">名称</span>
                          <input className="character-name-input" value={draft.name} onChange={updateDraft("name")} />
                        </label>
                        <label>
                          <span className="section-label">副标题</span>
                          <input value={draft.subtitle} onChange={updateDraft("subtitle")} />
                        </label>
                      </div>
                    </section>
                    <section className="character-tab-panel">
                      <label>
                        <span className="section-label">标签</span>
                        <input value={draft.tags.join("、")} onChange={updateTags} />
                      </label>
                      <label>
                        <span className="section-label">模型预设</span>
                        <select value={draft.presetId} onChange={updateDraft("presetId")}>
                          <option value="">使用当前默认预设</option>
                          {presets.filter((preset) => preset.model).map((preset) => (
                            <option key={preset.id} value={preset.id}>{preset.name}</option>
                          ))}
                        </select>
                      </label>
                    </section>
                    <section className="entry-stack character-tab-panel character-description-panel">
                      <div className="character-panel-head"><strong>世界描述</strong></div>
                      <textarea className="collapsible-textarea spacious-textarea refined-editor-textarea" value={draft.description} onChange={updateDraft("description")} />
                    </section>
                  </div>
                </div>
              )}

              {activeTab === "开局" && (
                <div className="entry-stack character-tab-panel worldpack-opening-panel">
                  <div className="character-panel-head"><strong>开局场景</strong></div>
                  <textarea className="tall-textarea spacious-textarea refined-editor-textarea" value={draft.openingScene} onChange={updateDraft("openingScene")} />
                </div>
              )}

              {activeTab === "设定" && (
                <div className="entry-stack worldpack-linked-stack-refined">
                  <section className="character-tab-panel">
                    <div className="character-panel-head"><strong>挂接设定集</strong></div>
                    <div className="linked-list worldpack-linked-list-refined">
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
                  </section>
                </div>
              )}

              {activeTab === "存档" && (
                <div className="entry-stack character-tab-panel worldpack-save-panel">
                  <div className="character-panel-head">
                    <strong>世界存档</strong>
                    <button className="primary-button" type="button" onClick={createNewConversationRecord}>
                      <Plus size={14} /> 新建存档
                    </button>
                  </div>
                  {packConversations.length > 0 ? (
                    <div className="save-list embedded-save-list character-save-list-refined">
                      {packConversations.map((conversation) => (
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
                    <div className="empty-inline character-saves-empty">这个世界还没有本地存档。</div>
                  )}
                </div>
              )}

              {activeTab === "导入检查" && (
                <div className="entry-stack worldpack-inspect-stack-refined">
                  <article className="character-tab-panel">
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

              {activeTab === "导出" && (
                <div className="entry-stack worldpack-export-stack-refined">
                  <article className="character-tab-panel">
                    <strong>导出世界包</strong>
                    <p>导出会保留当前名称、描述、开局、标签与挂接设定，方便迁移或备份。</p>
                  </article>
                  <button className="primary-button worldbook-export-button" onClick={exportWorldPack}>
                    <Download size={16} /> 导出世界包 ZIP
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
        emptyText="还没有可用封面，先在素材库上传一张图片。"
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
