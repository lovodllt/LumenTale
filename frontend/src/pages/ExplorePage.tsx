import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown, Check, ChevronDown, Download, ExternalLink, Eye, Search, SlidersHorizontal, Sparkles, Tag, X } from "lucide-react";
import { api } from "../lib/api";
import type { Character, ExploreDetailResponse, ExploreItem, Worldbook } from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";
import { EmptyState } from "../components/Shell";
import { RichText } from "../components/RichText";

type ExplorePageProps = {
  onCharacterUpdate: (character: Character) => void;
  onWorldbookUpdate: (worldbook: Worldbook) => void;
  onRefresh: () => Promise<void>;
};

type SortMode = "default" | "name-asc" | "name-desc" | "author-asc";

const sortOptions: Array<{ id: SortMode; label: string }> = [
  { id: "default", label: "默认顺序" },
  { id: "name-asc", label: "名称 A-Z" },
  { id: "name-desc", label: "名称 Z-A" },
  { id: "author-asc", label: "作者 A-Z" }
];

const buildPageItems = (page: number, pages: number) => {
  if (pages <= 7) {
    return Array.from({ length: pages }, (_value, index) => index + 1);
  }

  const values = new Set([1, pages, page - 1, page, page + 1]);
  if (page <= 3) {
    values.add(2);
    values.add(3);
    values.add(4);
  }
  if (page >= pages - 2) {
    values.add(pages - 1);
    values.add(pages - 2);
    values.add(pages - 3);
  }

  const sorted = [...values].filter((value) => value >= 1 && value <= pages).sort((left, right) => left - right);
  const result: Array<number | "ellipsis"> = [];
  for (let index = 0; index < sorted.length; index += 1) {
    const current = sorted[index];
    const previous = sorted[index - 1];
    if (index > 0 && current - previous > 1) {
      result.push("ellipsis");
    }
    result.push(current);
  }
  return result;
};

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
          name: base.item.name || item.name,
          description: base.detail.description || item.description,
          originalDescription: base.item.originalDescription ?? item.originalDescription
        }
      }
    : buildFallbackDetail(item);

const sanitizeExploreDescription = (value?: string) =>
  (value ?? "")
    .replace(/^\s*(?:[#>*\-\s]*)?(?:字符表模板|字符模板)\s*\n+/u, "")
    .trim();

const getItemTitle = (item: ExploreItem) => item.cardName || item.name;

const getItemSummary = (item: ExploreItem) =>
  sanitizeExploreDescription(item.cardSummary || item.description || item.originalDescription || "这个条目没有公开简介。");

export function ExplorePage({ onCharacterUpdate, onWorldbookUpdate, onRefresh }: ExplorePageProps) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<ExploreItem[]>([]);
  const [selected, setSelected] = useState<ExploreDetailResponse | null>(null);
  const [configured, setConfigured] = useState(true);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailImageSrc, setDetailImageSrc] = useState("");
  const [importingId, setImportingId] = useState("");
  const [notice, setNotice] = useAutoDismissMessage();
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagMode, setTagMode] = useState<"whitelist" | "blacklist">("whitelist");
  const [tagInput, setTagInput] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("default");
  const [sortOpen, setSortOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [pageInput, setPageInput] = useState("1");
  const [imageFallbacks, setImageFallbacks] = useState<Record<string, "full" | "all">>({});
  const [translateOnImport, setTranslateOnImport] = useState(false);
  const detailCacheRef = useRef(new Map<string, ExploreDetailResponse>());
  const detailRequestRef = useRef(0);

  const selectedItem = selected?.item;
  const importedIds = useMemo(
    () => new Set(items.filter((item) => item.imported).map((item) => `${item.source}:${item.id}`)),
    [items]
  );
  const suggestedTags = useMemo(
    () =>
      availableTags
        .filter((tag) => tag !== "18+")
        .filter((tag) => !selectedTags.includes(tag))
        .filter((tag) => !tagInput.trim() || tag.toLowerCase().includes(tagInput.trim().toLowerCase()))
        .slice(0, 10),
    [availableTags, selectedTags, tagInput]
  );
  const quickTags = useMemo(
    () => [...selectedTags, ...suggestedTags.filter((tag) => !selectedTags.includes(tag))].slice(0, 12),
    [selectedTags, suggestedTags]
  );
  const visibleItems = useMemo(() => {
    const activeTags = selectedTags.filter((tag) => tag !== "18+");
    const locallyFiltered = tagMode === "blacklist"
      ? items.filter((item) => !activeTags.some((tag) => item.tags.includes(tag)))
      : items;
    const sorted = [...locallyFiltered];

    switch (sortMode) {
      case "name-asc":
        sorted.sort((left, right) => getItemTitle(left).localeCompare(getItemTitle(right), "zh-Hans-CN"));
        break;
      case "name-desc":
        sorted.sort((left, right) => getItemTitle(right).localeCompare(getItemTitle(left), "zh-Hans-CN"));
        break;
      case "author-asc":
        sorted.sort((left, right) => (left.author || "").localeCompare(right.author || "", "zh-Hans-CN"));
        break;
      default:
        break;
    }

    return sorted;
  }, [items, selectedTags, sortMode, tagMode]);
  const pageItems = useMemo(() => buildPageItems(page, pages), [page, pages]);
  const detailDescription = sanitizeExploreDescription(selected?.detail.description || selected?.item.description);
  const activeSortLabel = sortOptions.find((option) => option.id === sortMode)?.label ?? "默认顺序";

  const search = async (nextPage = 1) => {
    setLoading(true);
    setNotice("");
    try {
      const activeTags = selectedTags.filter((tag) => tag !== "18+");
      const tagParams = tagMode === "whitelist" ? activeTags : [];
      const result = await api.searchExplore({
        q: query,
        page: nextPage,
        perPage: 24,
        tags: tagParams
      });
      setConfigured(result.sourceConfigured ?? result.configured);
      setItems(result.items);
      setImageFallbacks({});
      setAvailableTags(result.availableTags ?? []);
      setPage(result.page);
      setPageInput(String(result.page));
      setPages(Math.max(1, result.pages));
      setSelected(null);
      setDetailOpen(false);
      setDetailImageSrc("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "探索搜索失败");
      setItems([]);
      setPageInput("1");
      setSelected(null);
      setDetailOpen(false);
      setDetailImageSrc("");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void search(1);
  }, [selectedTags.join("||"), tagMode]);

  useEffect(() => {
    if (!selectedItem) {
      setDetailImageSrc("");
      return;
    }
    setDetailImageSrc(selectedItem.imageUrl || selectedItem.thumbnailUrl || "");
  }, [selectedItem?.source, selectedItem?.id, selectedItem?.thumbnailUrl, selectedItem?.imageUrl]);

  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    void search(1);
  };

  const addSelectedTag = (value: string) => {
    const next = value.trim();
    if (!next || next === "18+" || selectedTags.includes(next)) return;
    setSelectedTags((current) => [...current, next]);
    setTagInput("");
  };

  const removeSelectedTag = (value: string) => {
    setSelectedTags((current) => current.filter((tag) => tag !== value));
  };

  const jumpToPage = async () => {
    const parsed = Number(pageInput);
    if (!Number.isFinite(parsed)) return;
    await search(Math.min(Math.max(1, Math.floor(parsed)), pages));
  };

  const closeDetail = () => {
    detailRequestRef.current += 1;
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
        setItems((current) =>
          current.map((entry) =>
            `${entry.source}:${entry.id}` === key
              ? {
                  ...entry,
                  name: detail.item.name || entry.name,
                  description: detail.detail.description || entry.description,
                  originalDescription: detail.detail.originalDescription || entry.originalDescription,
                  tags: detail.item.tags,
                  adult: detail.item.adult
                }
              : entry
          )
        );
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
        <div className="explore-banner">
          <div className="explore-banner-copy">
            <div className="explore-banner-artword">LumenTale</div>
          </div>
        </div>

        <form className="explore-toolbar" onSubmit={submitSearch}>
          <div className="explore-toolbar-row">
            <div className="explore-toolbar-actions">
            <div className="explore-menu-shell">
              <button
                className={`ghost-button explore-toolbar-button ${sortOpen ? "active" : ""}`}
                type="button"
                onClick={() => {
                  setSortOpen((current) => !current);
                  setFiltersOpen(false);
                }}
                aria-expanded={sortOpen}
              >
                <ArrowUpDown size={16} />
                <span>Sort: {activeSortLabel}</span>
                <ChevronDown size={15} />
              </button>
              {sortOpen && (
                <div className="explore-popover explore-sort-popover">
                  {sortOptions.map((option) => (
                    <button
                      key={option.id}
                      className={`explore-popover-item ${sortMode === option.id ? "active" : ""}`}
                      type="button"
                      onClick={() => {
                        setSortMode(option.id);
                        setSortOpen(false);
                      }}
                    >
                      <span>{option.label}</span>
                      {sortMode === option.id && <Check size={15} />}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="explore-menu-shell">
              <button
                className={`ghost-button explore-toolbar-button ${filtersOpen ? "active" : ""}`}
                type="button"
                onClick={() => {
                  setFiltersOpen((current) => !current);
                  setSortOpen(false);
                }}
                aria-expanded={filtersOpen}
              >
                <SlidersHorizontal size={16} />
                <span>Filters</span>
              </button>
            </div>
            </div>
            <div className="explore-toolbar-search">
              <label className="global-search explore-search">
                <Search size={16} />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="搜索角色、作者或标签..."
                />
                <kbd>/</kbd>
              </label>
              <button className="primary-button explore-search-submit" type="submit" disabled={loading}>
                {loading ? "搜索中" : "搜索"}
              </button>
            </div>
          </div>
          {filtersOpen && (
            <div className="explore-filters-panel">
              <div className="explore-filters-head">
                <div>
                  <strong>本地筛选</strong>
                  <p>在当前搜索结果上做白名单或黑名单过滤。</p>
                </div>
                {selectedTags.length > 0 && (
                  <button className="ghost-button explore-clear-button" type="button" onClick={() => setSelectedTags([])}>
                    清空标签
                  </button>
                )}
              </div>
              <button
                className={`explore-mode-switch ${tagMode === "blacklist" ? "blacklist" : "whitelist"}`}
                type="button"
                onClick={() => setTagMode((current) => (current === "whitelist" ? "blacklist" : "whitelist"))}
                aria-label={tagMode === "whitelist" ? "当前白名单，切换到黑名单" : "当前黑名单，切换到白名单"}
              >
                <span className="explore-mode-track">
                  <span className="explore-mode-thumb" />
                  <span className="explore-mode-label">{tagMode === "whitelist" ? "白名单" : "黑名单"}</span>
                </span>
              </button>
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
              {selectedTags.length > 0 && (
                <div className="meta-tags explore-selected-tags compact">
                  {selectedTags.map((tag) => (
                    <button key={tag} className="tag-pill-button" type="button" onClick={() => removeSelectedTag(tag)}>
                      {tag}
                      <X size={12} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </form>

        {quickTags.length > 0 && (
          <div className="explore-chip-row">
            {quickTags.map((tag) => {
              const active = selectedTags.includes(tag);
              return (
                <button
                  key={tag}
                  className={`filter-pill explore-chip ${active ? "active" : ""}`}
                  type="button"
                  onClick={() => (active ? removeSelectedTag(tag) : addSelectedTag(tag))}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        )}

        {!configured && (
          <div className="empty-inline">
            当前没有可用的本地探索缓存。请在后端公共探索目录中补充内容。
          </div>
        )}
        {notice && <div className="inline-notice">{notice}</div>}

        <div className="explore-grid">
          {visibleItems.map((item) => {
            const key = `${item.source}:${item.id}`;
            const fallback = imageFallbacks[key];
            const coverSrc =
              fallback === "all"
                ? ""
                : fallback === "full"
                  ? item.thumbnailUrl
                  : item.imageUrl || item.thumbnailUrl;
            return (
              <button
                key={key}
                className={`explore-card ${
                  selectedItem?.id === item.id && selectedItem?.source === item.source ? "active" : ""
                }`}
                onClick={() => openDetail(item)}
                type="button"
              >
                <div className="explore-card-media">
                  <div className="explore-thumb">
                    {coverSrc ? (
                      <img
                        src={coverSrc}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        onError={() =>
                          setImageFallbacks((current) => ({
                            ...current,
                            [key]:
                              coverSrc === item.imageUrl && item.thumbnailUrl && item.thumbnailUrl !== item.imageUrl
                                ? "full"
                                : "all"
                          }))
                        }
                      />
                    ) : (
                      <Sparkles size={24} />
                    )}
                    <div className="explore-card-overlay" />
                    <div className="explore-card-copy">
                      <strong>{getItemTitle(item)}</strong>
                      <p>{getItemSummary(item)}</p>
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {configured && !loading && visibleItems.length === 0 && <EmptyState title="没有找到匹配的探索条目。" />}

        {visibleItems.length > 0 && (
          <div className="explore-pager">
            <button
              className="ghost-button"
              onClick={() => search(Math.max(1, page - 1))}
              disabled={page <= 1 || loading}
              type="button"
            >
              上一页
            </button>
            <div className="explore-page-numbers">
              {pageItems.map((item, index) =>
                item === "ellipsis" ? (
                  <span key={`ellipsis-${index}`} className="explore-page-ellipsis">
                    ...
                  </span>
                ) : (
                  <button
                    key={item}
                    className={`ghost-button ${item === page ? "active" : ""}`}
                    onClick={() => search(item)}
                    disabled={loading || item === page}
                    type="button"
                  >
                    {item}
                  </button>
                )
              )}
            </div>
            <label className="explore-page-jump">
              <span>
                {page} / {pages}
              </span>
              <input
                value={pageInput}
                onChange={(event) => setPageInput(event.target.value.replace(/[^\d]/g, ""))}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void jumpToPage();
                  }
                }}
                placeholder="页码"
              />
              <button className="ghost-button" onClick={() => void jumpToPage()} disabled={loading} type="button">
                跳转
              </button>
            </label>
            <button className="ghost-button" onClick={() => search(page + 1)} disabled={page >= pages || loading} type="button">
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

                <div className="tag-editor-card explore-detail-tag-editor">
                  <div className="meta-tags explore-detail-tags compact">
                    {selected.item.tags.map((tag) => (
                      <span key={tag} className="tag-pill-static">{tag}</span>
                    ))}
                    {selected.item.adult && <span className="tag-pill-static">18+</span>}
                    {!selected.item.thumbnailUrl && <span className="tag-pill-static">无图</span>}
                    {selected.item.imported && <span className="tag-pill-static">已导入</span>}
                  </div>
                </div>

                <label className="explore-import-translate">
                  <input
                    type="checkbox"
                    checked={translateOnImport}
                    onChange={(event) => setTranslateOnImport(event.target.checked)}
                  />
                  <span>导入时翻译角色卡文本</span>
                </label>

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
              </aside>

              <div className="explore-detail-content">
                {detailLoading && <div className="loading-panel explore-detail-loading">正在拉取完整详情…</div>}

                {detailDescription && (
                  <section className="prompt-section explore-detail-block explore-detail-copy">
                    <RichText content={detailDescription} className="explore-summary rich-copy" />
                  </section>
                )}

                {selected.item.type === "character" && selected.detail.firstMessage && (
                  <section className="prompt-section explore-detail-block">
                    <h3>开场白</h3>
                    <RichText content={selected.detail.firstMessage} className="explore-summary rich-copy explore-opening-preview" />
                  </section>
                )}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
