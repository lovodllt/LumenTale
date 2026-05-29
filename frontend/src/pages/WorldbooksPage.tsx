import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Check, Download, FolderOpen, Import, Plus, Search, SlidersHorizontal, Trash2, X } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { api, downloadJson } from "../lib/api";
import type { Worldbook } from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";
import worldArchive from "../assets/covers/world-archive.svg";
import worldCampus from "../assets/covers/world-campus.svg";

type WorldbooksPageProps = {
  worldbooks: Worldbook[];
  onWorldbookUpdate: (worldbook: Worldbook) => void;
  onRefresh: () => Promise<void>;
};

const tabs = ["概览", "条目", "导入检查", "导出"];
const worldbookCovers = [worldCampus, worldArchive];

export function WorldbooksPage({ worldbooks, onWorldbookUpdate, onRefresh }: WorldbooksPageProps) {
  const { worldbookId } = useParams();
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const detailBodyRef = useRef<HTMLDivElement>(null);
  const selected = worldbooks.find((book) => book.id === worldbookId);
  const [draft, setDraft] = useState<Worldbook | null>(selected ?? null);
  const [notice, setNotice] = useAutoDismissMessage();
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState(tabs[0]);
  const [inspectQuery, setInspectQuery] = useState("");
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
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

  const openBook = (worldbook: Worldbook) => {
    if (selectionMode) {
      toggleSelected(worldbook.id);
      return;
    }
    setDraft(worldbook);
    setActiveTab(tabs[0]);
    navigate(`/worldbooks/${worldbook.id}`);
  };

  const closeBook = () => {
    navigate("/worldbooks");
    setDraft(null);
  };

  const updateDraft = (field: keyof Worldbook) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (!draft) return;
    setDraft({ ...draft, [field]: event.target.value });
  };

  useEffect(() => {
    if (!draft) return;
    const serialized = JSON.stringify(draft);
    if (serialized === lastSavedDraftRef.current) return;
    const timer = window.setTimeout(async () => {
      try {
        setSaving(true);
        const updated = await api.saveWorldbook(draft);
        lastSavedDraftRef.current = JSON.stringify(updated);
        onWorldbookUpdate(updated);
        setDraft(updated);
      } finally {
        setSaving(false);
      }
    }, 420);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const exportWorldbook = async () => {
    if (!draft) return;
    await downloadJson(`/api/worldbooks/${draft.id}/export`, `${draft.name}.worldbook.json`);
  };

  const deleteWorldbook = async () => {
    if (!draft) return;
    const confirmed = window.confirm(`删除世界书「${draft.name}」？已挂接这个设定集的世界会自动解除引用。`);
    if (!confirmed) return;
    await api.deleteWorldbook(draft.id);
    await onRefresh();
    navigate("/worldbooks");
  };

  const createWorldbook = async () => {
    const created = await api.createWorldbook({
      name: "新世界书",
      description: "用于组织大型世界包的设定资料。",
      entries: [
        {
          id: crypto.randomUUID(),
          title: "核心设定",
          keys: ["核心设定"],
          content: "在这里填写世界观、势力、规则或重要地点。",
          priority: 100,
          enabled: true,
          position: "system"
        }
      ]
    });
    onWorldbookUpdate(created);
    navigate(`/worldbooks/${created.id}`);
    setDraft(created);
  };

  const importWorldbook = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const created = await api.importWorldbook(file);
    await onRefresh();
    navigate(`/worldbooks/${created.id}`);
    setNotice(`已导入 ${created.name}`);
    event.target.value = "";
  };

  const addEntry = () => {
    if (!draft) return;
    setDraft({
      ...draft,
      entries: [
        ...draft.entries,
        {
          id: crypto.randomUUID(),
          title: "新条目",
          keys: ["关键词"],
          content: "填写触发后插入上下文的内容。",
          priority: 50,
          enabled: true,
          position: "system"
        }
      ]
    });
  };

  const deleteEntry = (entryId: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      entries: draft.entries.filter((entry) => entry.id !== entryId)
    });
  };

  const updateEntry = (entryId: string, field: "title" | "keys" | "content" | "priority" | "enabled" | "position") =>
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      if (!draft) return;
      setDraft({
        ...draft,
        entries: draft.entries.map((entry) =>
          entry.id === entryId
            ? {
                ...entry,
                [field]:
                  field === "keys"
                    ? event.target.value.split(/[,，、]/).map((item) => item.trim()).filter(Boolean)
                    : field === "priority"
                      ? Number(event.target.value)
                      : field === "enabled" && event.target instanceof HTMLInputElement
                        ? event.target.checked
                        : event.target.value
              }
            : entry
        )
      });
    };

  const toggleSelected = (id: string) => {
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  };

  const removeSelected = async () => {
    if (selectedIds.length === 0) return;
    const confirmed = window.confirm(`删除已选中的 ${selectedIds.length} 个设定集？`);
    if (!confirmed) return;
    for (const id of selectedIds) {
      await api.deleteWorldbook(id);
    }
    setSelectionMode(false);
    setSelectedIds([]);
    await onRefresh();
    if (selectedIds.includes(draft?.id ?? "")) {
      navigate("/worldbooks");
      setDraft(null);
    }
  };

  const filteredWorldbooks = useMemo(
    () =>
      worldbooks.filter((book) =>
        `${book.name} ${book.description} ${book.entries.map((entry) => entry.title).join(" ")}`
          .toLowerCase()
          .includes(query.toLowerCase())
      ),
    [worldbooks, query]
  );

  const inspectedEntries =
    draft?.entries.filter((entry) =>
      `${entry.title} ${entry.keys.join(" ")} ${entry.content}`
        .toLowerCase()
        .includes(inspectQuery.toLowerCase())
    ) ?? [];

  const revealSourceDirectory = async (filePath: string) => {
    try {
      const result = await api.revealSourceFileInDesktop(filePath);
      setNotice(result.mode === "reveal" ? "已定位到当前文件" : "已打开当前文件所在目录");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开本地目录失败");
    }
  };

  return (
    <div className="collection-page worldbooks-page-refined">
      <section className="library-main characters-library-main worldbooks-library-main">
        <div className="section-head characters-head worldbooks-head">
          <div>
            <h2>设定库</h2>
            <p>世界书条目库。它更偏向世界观构筑，允许没有预设人物，也可以承载大量预设人物；导入现在同时支持 JSON 和 PNG。</p>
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
                  onChange={importWorldbook}
                />
                <button className="ghost-button" onClick={() => fileInputRef.current?.click()}>
                  <Import size={16} /> 导入
                </button>
                <button className="primary-button" onClick={createWorldbook}>
                  <Plus size={16} /> 新设定集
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
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索设定集或条目..." />
          </label>
        </div>

        <div className="character-grid characters-explore-grid worldbooks-explore-grid">
          {filteredWorldbooks.map((book, index) => {
            const active = selectedIds.includes(book.id);
            return (
              <button
                className={`collection-card explore-like-character-card worldbook-collection-card ${book.id === selected?.id ? "active" : ""} ${active ? "item-selected" : ""}`}
                key={book.id}
                onClick={() => openBook(book)}
                type="button"
              >
                {selectionMode && (
                  <span className={`selection-indicator ${active ? "active" : ""}`}>
                    {active && <Check size={14} />}
                  </span>
                )}
                <div className="explore-card-media character-card-media">
                  <div className="explore-thumb collection-cover worldbook-cover character-cover-frame">
                    <img src={worldbookCovers[index % worldbookCovers.length]} alt="" />
                    <div className="explore-card-overlay" />
                    <div className="explore-card-copy character-card-copy">
                      <strong>{book.name}</strong>
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {draft ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <section className="floating-detail worldbook-detail worldbook-detail-refined">
            <div className="detail-title worldbook-detail-titlebar">
              <div className="detail-title-copy character-hero-copy">
                <span className="library-kicker">设定集</span>
                <div className="character-hero-heading">
                  <h2>{draft.name}</h2>
                  <p className="character-detail-subcopy">条目维护、导入检查、来源和导出都收在这里处理。</p>
                </div>
              </div>
              <div className="button-row character-detail-actions refined">
                <div className="button-row character-action-cluster primary-actions">
                  <button className="primary-button" onClick={addEntry}>
                    <Plus size={16} /> 新建条目
                  </button>
                  <button className="ghost-button" onClick={exportWorldbook}>
                    <Download size={16} /> 导出
                  </button>
                  <button className="danger-button" onClick={deleteWorldbook}>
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
                  <button className="icon-button" onClick={closeBook} title="关闭">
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
              {activeTab === "概览" && (
                <div className="overview-layout worldbook-overview worldbook-overview-refined">
                  <aside className="worldbook-cover-panel worldbook-cover-panel-refined">
                    <div className="collection-cover worldbook-cover worldbook-summary-cover">
                      <img src={worldbookCovers[0]} alt="" />
                    </div>
                    <div className="worldbook-summary-meta">
                      <strong>{draft.entries.length}</strong>
                      <span>世界书条目</span>
                    </div>
                  </aside>
                  <div className="form-grid one worldbook-main-stack">
                    <section className="character-tab-panel">
                      <label>
                        <span className="section-label">名称</span>
                        <input value={draft.name} onChange={updateDraft("name")} />
                      </label>
                    </section>
                    <section className="entry-stack character-tab-panel character-description-panel">
                      <div className="character-panel-head">
                        <strong>设定简介</strong>
                      </div>
                      <textarea className="collapsible-textarea spacious-textarea refined-editor-textarea" value={draft.description} onChange={updateDraft("description")} />
                    </section>
                  </div>
                </div>
              )}

              {activeTab === "条目" && (
                <div className="entry-stack worldbook-entry-stack-refined">
                  {draft.entries.map((entry) => (
                    <article className="worldbook-entry-card character-tab-panel" key={entry.id}>
                      <div className="entry-card-head">
                        <BookOpen size={18} />
                        <strong>{entry.title || "未命名条目"}</strong>
                        <button className="icon-button" onClick={() => deleteEntry(entry.id)} title="删除条目">
                          <Trash2 size={14} />
                        </button>
                      </div>
                      <div className="entry-fields">
                        <label>
                          条目名
                          <input value={entry.title} onChange={updateEntry(entry.id, "title")} />
                        </label>
                        <label>
                          关键词
                          <input value={entry.keys.join("、")} onChange={updateEntry(entry.id, "keys")} />
                        </label>
                        <label>
                          优先级
                          <input type="number" value={entry.priority} onChange={updateEntry(entry.id, "priority")} />
                        </label>
                        <label>
                          插入位置
                          <select value={entry.position} onChange={updateEntry(entry.id, "position")}>
                            <option value="system">系统提示</option>
                            <option value="before_char">角色前</option>
                            <option value="after_char">角色后</option>
                          </select>
                        </label>
                        <label className="provider-toggle-row worldbook-entry-toggle">
                          <input
                            type="checkbox"
                            checked={entry.enabled}
                            onChange={updateEntry(entry.id, "enabled")}
                          />
                          <span>启用条目</span>
                        </label>
                        <label className="wide">
                          内容
                          <textarea value={entry.content} onChange={updateEntry(entry.id, "content")} />
                        </label>
                      </div>
                    </article>
                  ))}
                  {draft.entries.length === 0 && <div className="empty-inline">这本世界书还没有条目。</div>}
                </div>
              )}

              {activeTab === "导入检查" && (
                <div className="entry-stack worldbook-inspect-stack-refined">
                  <article className="character-tab-panel">
                    <strong>导入结果检查</strong>
                    <p>这里直接读取当前世界书条目，方便确认导入是否完整、关键词是否合理。</p>
                    <div className="mode-grid">
                      <article className="active">
                        <strong>{draft.entries.length}</strong>
                        <span>总条目数</span>
                      </article>
                      <article>
                        <strong>{draft.entries.filter((entry) => entry.enabled).length}</strong>
                        <span>启用条目</span>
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

                  <div className="inspect-entry-list">
                    {inspectedEntries.map((entry) => (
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
                    {inspectedEntries.length === 0 && (
                      <div className="empty-inline">没有匹配到条目，可以换个关键词再试。</div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === "导出" && (
                <div className="entry-stack worldbook-export-stack-refined">
                  <article className="character-tab-panel">
                    <strong>导出世界书</strong>
                    <p>导出会保留当前名称、描述、条目、关键词和优先级，方便迁移或备份。</p>
                  </article>
                  <button className="primary-button worldbook-export-button" onClick={exportWorldbook}>
                    <Download size={16} /> 导出世界书 JSON
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
