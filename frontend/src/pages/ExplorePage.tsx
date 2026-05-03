import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Download, ExternalLink, Eye, Filter, Search, Sparkles, Tag, X } from "lucide-react";
import { api } from "../lib/api";
import type { Character, ExploreDetailResponse, ExploreItem, Worldbook } from "../lib/types";
import { EmptyState } from "../components/Shell";

type ExplorePageProps = {
  onCharacterUpdate: (character: Character) => void;
  onWorldbookUpdate: (worldbook: Worldbook) => void;
  onRefresh: () => Promise<void>;
};

const sources = [
  { id: "all", label: "全部来源" },
  { id: "github-st-presets", label: "ST Presets 角色卡" },
  { id: "github-st-worldbooks", label: "ST Presets 世界书" },
  { id: "github-teknium", label: "Teknium 角色卡" },
  { id: "chub", label: "Chub" },
  { id: "char_tavern", label: "Character Tavern" },
  { id: "janitorai", label: "JanitorAI" },
  { id: "risuai", label: "RisuAI" },
  { id: "booru", label: "Booru" },
  { id: "webring", label: "Webring" },
  { id: "generic", label: "Generic" }
];

const buildFallbackDetail = (item: ExploreItem): ExploreDetailResponse => ({
  item,
  detail: {
    description: item.originalDescription || item.description || "",
    originalDescription: item.originalDescription || "",
    firstMessage: "",
    personality: "",
    scenario: ""
  }
});

const buildLocalizedDetailFromItem = (item: ExploreItem, base?: ExploreDetailResponse | null): ExploreDetailResponse =>
  base
    ? {
        ...base,
        item: {
          ...base.item,
          name: item.name,
          description: item.description,
          originalDescription: base.item.originalDescription ?? item.originalDescription
        }
      }
    : buildFallbackDetail(item);

export function ExplorePage({ onCharacterUpdate, onWorldbookUpdate, onRefresh }: ExplorePageProps) {
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("all");
  const [includeAdult, setIncludeAdult] = useState(false);
  const [items, setItems] = useState<ExploreItem[]>([]);
  const [selected, setSelected] = useState<ExploreDetailResponse | null>(null);
  const [configured, setConfigured] = useState(true);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailImageSrc, setDetailImageSrc] = useState("");
  const [importingId, setImportingId] = useState("");
  const [notice, setNotice] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [translateOnImport, setTranslateOnImport] = useState(false);
  const detailCacheRef = useRef(new Map<string, ExploreDetailResponse>());
  const detailRequestRef = useRef(0);
  const imageLoadRef = useRef(0);

  const selectedItem = selected?.item;
  const importedIds = useMemo(
    () => new Set(items.filter((item) => item.imported).map((item) => `${item.source}:${item.id}`)),
    [items]
  );
  const suggestedTags = useMemo(
    () =>
      availableTags
        .filter((tag) => !selectedTags.includes(tag))
        .filter((tag) => !tagInput.trim() || tag.toLowerCase().includes(tagInput.trim().toLowerCase()))
        .slice(0, 10),
    [availableTags, selectedTags, tagInput]
  );

  const search = async (nextPage = 1) => {
    setLoading(true);
    setNotice("");
    try {
      const result = await api.searchExplore({
        q: query,
        source,
        includeAdult,
        page: nextPage,
        perPage: 24,
        tags: selectedTags
      });
      setConfigured(result.sourceConfigured ?? result.configured);
      setItems(result.items);
      setAvailableTags(result.availableTags ?? []);
      setPage(result.page);
      setPages(Math.max(1, result.pages));
      setSelected(null);
      setDetailOpen(false);
      setDetailImageSrc("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "探索搜索失败");
      setItems([]);
      setSelected(null);
      setDetailOpen(false);
      setDetailImageSrc("");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void search(1);
  }, [includeAdult, source, selectedTags.join("||")]);

  useEffect(() => {
    if (!selectedItem) {
      setDetailImageSrc("");
      return;
    }

    const requestId = ++imageLoadRef.current;
    const thumbSrc = selectedItem.thumbnailUrl || selectedItem.imageUrl || "";
    const fullSrc = selectedItem.imageUrl || "";
    setDetailImageSrc(thumbSrc);

    if (!fullSrc || fullSrc === thumbSrc) {
      return;
    }

    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      if (imageLoadRef.current === requestId) {
        setDetailImageSrc(fullSrc);
      }
    };
    image.src = fullSrc;
  }, [selectedItem?.source, selectedItem?.id, selectedItem?.thumbnailUrl, selectedItem?.imageUrl]);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    void search(1);
  };

  const addSelectedTag = (value: string) => {
    const next = value.trim();
    if (!next || selectedTags.includes(next)) return;
    setSelectedTags((current) => [...current, next]);
    setTagInput("");
  };

  const removeSelectedTag = (value: string) => {
    setSelectedTags((current) => current.filter((tag) => tag !== value));
  };

  const closeDetail = () => {
    detailRequestRef.current += 1;
    imageLoadRef.current += 1;
    setDetailOpen(false);
    setDetailLoading(false);
  };

  const openDetail = async (item: ExploreItem) => {
    const key = `${item.source}:${item.id}`;
    const requestId = ++detailRequestRef.current;
    const cached = detailCacheRef.current.get(key);
    const fallback = buildFallbackDetail(item);

    setNotice("");
    setDetailOpen(true);
    setDetailLoading(!cached);
    setSelected(cached ?? fallback);

    if (cached) {
      return;
    }

    try {
      const detail = await api.fetchExploreItem(item.source, item.id);
      detailCacheRef.current.set(key, detail);
      if (detailRequestRef.current === requestId) {
        setSelected(buildLocalizedDetailFromItem(item, detail));
      }
    } catch (error) {
      if (detailRequestRef.current === requestId) {
        setNotice(error instanceof Error ? error.message : "读取详情失败");
        setSelected(buildLocalizedDetailFromItem(item, fallback));
      }
    } finally {
      if (detailRequestRef.current === requestId) {
        setDetailLoading(false);
      }
    }
  };

  const importSelected = async () => {
    if (!selectedItem) return;
    setImportingId(`${selectedItem.source}:${selectedItem.id}`);
    setNotice("");
    try {
      const result = await api.importExploreItem(selectedItem.source, selectedItem.id, {
        translate: translateOnImport && selectedItem.type === "character"
      });
      if (result.type === "character") {
        onCharacterUpdate(result.item);
      } else {
        onWorldbookUpdate(result.item);
      }
      await onRefresh();
      const key = `${selectedItem.source}:${selectedItem.id}`;
      setItems((current) =>
        current.map((item) => (`${item.source}:${item.id}` === key ? { ...item, imported: true } : item))
      );
      setSelected((current) => (current ? { ...current, item: { ...current.item, imported: true } } : current));
      setNotice(result.alreadyImported ? "这个条目已经导入过。" : "导入完成。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "导入失败");
    } finally {
      setImportingId("");
    }
  };

  return (
    <div className="explore-page">
      <section className="explore-browser">
        <div className="section-head">
          <div>
            <h2>探索</h2>
            <p>浏览精选外部索引，预览后再导入到本地资料库。</p>
          </div>
        </div>

        <form className="explore-controls" onSubmit={submitSearch}>
          <label className="global-search">
            <Search size={16} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索角色、作者或标签..."
            />
          </label>
          <label className="explore-adult-toggle">
            <input
              type="checkbox"
              checked={includeAdult}
              onChange={(event) => setIncludeAdult(event.target.checked)}
            />
            <span>显示 18+</span>
          </label>
          <button className="primary-button" type="submit" disabled={loading}>
            {loading ? "搜索中" : "搜索"}
          </button>
        </form>

        <div className="explore-source-pills">
          <span className="explore-filter-label">
            <Filter size={15} />
            来源
          </span>
          <div className="explore-pill-row">
            {sources.map((item) => (
              <button
                key={item.id}
                className={`filter-pill ${source === item.id ? "active" : ""}`}
                type="button"
                onClick={() => setSource(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="explore-tagbar">
          <div className="explore-filter-header">
            <span className="explore-filter-label">
              <Tag size={15} />
              标签
            </span>
          </div>
          <div className="explore-tagbox">
            <label className="global-search">
              <Tag size={16} />
              <input
                value={tagInput}
                onChange={(event) => setTagInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addSelectedTag(tagInput);
                  }
                }}
                placeholder="输入标签后回车添加"
              />
            </label>
            <button className="ghost-button" type="button" onClick={() => addSelectedTag(tagInput)}>
              添加标签
            </button>
          </div>
          {suggestedTags.length > 0 && (
            <div className="explore-suggestion-row">
              {suggestedTags.map((tag) => (
                <button key={tag} className="filter-pill" type="button" onClick={() => addSelectedTag(tag)}>
                  {tag}
                </button>
              ))}
            </div>
          )}
        </div>

        {selectedTags.length > 0 && (
          <div className="meta-tags explore-selected-tags">
            {selectedTags.map((tag) => (
              <button key={tag} className="tag-pill-button" type="button" onClick={() => removeSelectedTag(tag)}>
                {tag}
                <X size={12} />
              </button>
            ))}
          </div>
        )}

        {!configured && (
          <div className="empty-inline">
            当前没有可用的探索来源。你可以配置 `LUMENTALE_EXPLORE_BASE_URL`，或者检查内置 GitHub 源是否可访问。
          </div>
        )}
        {notice && <div className="inline-notice">{notice}</div>}

        <div className="explore-grid">
          {items.map((item) => {
            const key = `${item.source}:${item.id}`;
            const imported = item.imported || importedIds.has(key);
            return (
              <button
                key={key}
                className={`explore-card ${
                  selectedItem?.id === item.id && selectedItem?.source === item.source ? "active" : ""
                }`}
                onClick={() => openDetail(item)}
                type="button"
              >
                <div className="explore-thumb">
                  {item.thumbnailUrl ? (
                    <img src={item.thumbnailUrl} alt="" loading="lazy" decoding="async" />
                  ) : (
                    <Sparkles size={24} />
                  )}
                </div>
                <div className="explore-card-body">
                  <strong>{item.name}</strong>
                  <span>{item.author || item.sourceLabel || item.source}</span>
                  <p>{item.description || "这个条目没有公开简介。"}</p>
                  <div className="meta-tags">
                    <span>{item.type === "worldbook" ? "世界书" : "角色卡"}</span>
                    {!item.thumbnailUrl && <span>无图</span>}
                    {item.adult && <span>18+</span>}
                    {imported && <span>已导入</span>}
                    {item.tags.slice(0, 3).map((tag) => (
                      <span key={tag}>{tag}</span>
                    ))}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {configured && !loading && items.length === 0 && <EmptyState title="没有找到匹配的探索条目。" />}

        {items.length > 0 && (
          <div className="explore-pager">
            <button
              className="ghost-button"
              onClick={() => search(Math.max(1, page - 1))}
              disabled={page <= 1 || loading}
            >
              上一页
            </button>
            <span>
              {page} / {pages}
            </span>
            <button className="ghost-button" onClick={() => search(page + 1)} disabled={page >= pages || loading}>
              下一页
            </button>
          </div>
        )}
      </section>

      {detailOpen && selected && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={closeDetail}>
          <section className="floating-detail explore-detail-modal" onClick={(event) => event.stopPropagation()}>
            <div className="detail-title explore-detail-title">
              <div className="explore-detail-heading">
                <span className="library-kicker">{selected.item.type === "worldbook" ? "世界书" : "角色卡"}</span>
                <h2>{selected.item.name}</h2>
                <p>{selected.item.author || selected.item.sourceLabel || selected.item.source}</p>
              </div>
              <div className="button-row">
                <button className="icon-button" onClick={closeDetail} title="关闭" type="button">
                  <X size={17} />
                </button>
              </div>
            </div>

            <div className="explore-detail-layout">
              <aside className="explore-detail-side">
                <div className="explore-detail-cover">
                  {detailImageSrc ? (
                    <img className="explore-detail-image" src={detailImageSrc} alt="" loading="eager" decoding="async" />
                  ) : (
                    <Sparkles size={32} />
                  )}
                </div>

                <div className="meta-tags explore-detail-tags">
                  {selected.item.tags.map((tag) => (
                    <span key={tag}>{tag}</span>
                  ))}
                  {selected.item.adult && <span>18+</span>}
                  {!selected.item.thumbnailUrl && <span>无图</span>}
                  {selected.item.imported && <span>已导入</span>}
                </div>

                <div className="button-row explore-detail-actions">
                  <button
                    className="primary-button"
                    onClick={importSelected}
                    disabled={selected.item.imported || importingId === `${selected.item.source}:${selected.item.id}`}
                  >
                    {selected.item.imported ? (
                      <>
                        <Eye size={16} />
                        已导入
                      </>
                    ) : (
                      <>
                        <Download size={16} />
                        {importingId ? "导入中" : "导入"}
                      </>
                    )}
                  </button>
                  <a className="ghost-button" href={selected.item.sourceUrl} target="_blank" rel="noreferrer">
                    <ExternalLink size={16} />
                    来源
                  </a>
                </div>

                {selected.item.type === "character" && (
                  <label className="explore-import-translate">
                    <input
                      type="checkbox"
                      checked={translateOnImport}
                      onChange={(event) => setTranslateOnImport(event.target.checked)}
                    />
                    <span>导入时使用当前预设翻译名称与简介</span>
                  </label>
                )}
              </aside>

              <div className="explore-detail-content">
                {detailLoading && <div className="loading-panel explore-detail-loading">正在拉取完整详情…</div>}

                {selected.item.description && (
                  <section className="prompt-section">
                    <h3>简介</h3>
                    <p className="explore-summary">{selected.item.description}</p>
                  </section>
                )}

                <section className="prompt-section">
                  <h3>基本信息</h3>
                  <div className="explore-info-grid">
                    <article>
                      <span>类型</span>
                      <strong>{selected.item.type === "worldbook" ? "世界书" : "角色卡"}</strong>
                    </article>
                    <article>
                      <span>来源</span>
                      <strong>{selected.item.sourceLabel || selected.item.source}</strong>
                    </article>
                    <article>
                      <span>整理者</span>
                      <strong>{selected.item.author || "未标注"}</strong>
                    </article>
                    <article>
                      <span>状态</span>
                      <strong>
                        {selected.item.imported ? "已导入" : "未导入"}
                        {selected.item.adult ? " / 18+" : ""}
                      </strong>
                    </article>
                  </div>
                </section>

                <section className="prompt-section">
                  <h3>来源信息</h3>
                  <p className="explore-source-link">{selected.item.sourceUrl}</p>
                  {selected.item.license && <p>{selected.item.license}</p>}
                </section>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
