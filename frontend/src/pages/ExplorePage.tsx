import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ExternalLink,
  Eye,
  LoaderCircle,
  Search,
  SlidersHorizontal,
  Sparkles,
  Tag,
  X
} from "lucide-react";
import { api } from "../lib/api";
import type { Character, ExploreDetailResponse, ExploreItem, Worldbook } from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";
import { EmptyState } from "../components/Shell";
import { RichText } from "../components/RichText";

type ExplorePageProps = {
  onCharacterUpdate: (character: Character) => void;
  onWorldbookUpdate: (worldbook: Worldbook) => void;
  onRefresh: () => Promise<void>;
  tagLibrary: string[];
};

type SortMode = "default" | "name-asc" | "name-desc" | "author-asc";
type ImportStatusFilter = "all" | "pending" | "imported";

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

const trimExploreTitle = (value?: string) =>
  String(value ?? "")
    .split(/\s*[|｜]\s*/u)[0]
    .trim();

const renderExploreTemplateText = (value = "", item?: ExploreItem | null) => {
  const title = trimExploreTitle(item?.cardName || item?.name || "角色") || "角色";
  return String(value ?? "")
    .replace(/^(#{1,2}\s+).+$/m, `$1${title}`)
    .replace(/\{\{\s*char\s*\}\}\s*的(?=[^：:\n]{1,12}[：:])/giu, "")
    .replace(/\{\{\s*user\s*\}\}\s*的(?=[^：:\n]{1,12}[：:])/giu, "你的")
    .replace(/\{\{\s*char\s*\}\}/giu, title)
    .replace(/\{\{\s*user\s*\}\}/giu, "你")
    .replace(/\{\{\s*persona\s*\}\}/giu, "你")
    .replace(/\{\{\s*random_user_\d+\s*\}\}/giu, "某人")
    .replace(/\{\{[^{}\n]+\}\}/gu, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

const getItemTitle = (item: ExploreItem) => trimExploreTitle(item.cardName || item.name);

const getItemSummary = (item: ExploreItem) =>
  sanitizeExploreDescription(
    renderExploreTemplateText(item.cardSummary || item.description || item.originalDescription || "这个条目没有公开简介。", item)
  );

function ExploreFallbackCover({ item, compact = false }: { item: ExploreItem; compact?: boolean }) {
  return (
    <div className={`explore-fallback-cover ${compact ? "compact" : ""}`}>
      <div className="explore-fallback-backdrop" />
      <div className="explore-fallback-emblem">
        <Sparkles size={compact ? 20 : 28} />
      </div>
      <div className="explore-fallback-copy">
        <span className="explore-fallback-type">{item.type === "worldbook" ? "世界书" : "角色卡"}</span>
        <strong>{getItemTitle(item)}</strong>
        <p>{item.type === "worldbook" ? "正式世界书封面缺失" : "正式角色卡封面缺失"}</p>
      </div>
    </div>
  );
}

export function ExplorePage({ onCharacterUpdate, onWorldbookUpdate, onRefresh, tagLibrary }: ExplorePageProps) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<ExploreItem[]>([]);
  const [total, setTotal] = useState(0);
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
  const [importStatus, setImportStatus] = useState<ImportStatusFilter>("all");
  const [pageInput, setPageInput] = useState("1");
  const [imageFallbacks, setImageFallbacks] = useState<Record<string, "full" | "all">>({});
  const detailCacheRef = useRef(new Map<string, ExploreDetailResponse>());
  const detailRequestRef = useRef(0);
  const searchRequestRef = useRef(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedItem = selected?.item;
  const selectedItemKey = selectedItem ? `${selectedItem.source}:${selectedItem.id}` : "";
  const importingSelected = selectedItemKey !== "" && importingId === selectedItemKey;
  const libraryTags = useMemo(() => tagLibrary.filter(Boolean), [tagLibrary]);
  const visibleTags = useMemo(() => (libraryTags.length > 0 ? libraryTags : availableTags), [availableTags, libraryTags]);
  const visibleItems = useMemo(() => {
    const sorted = [...items];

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
  }, [items, sortMode]);
  const pageItems = useMemo(() => buildPageItems(page, pages), [page, pages]);
  const detailDescription = sanitizeExploreDescription(
    renderExploreTemplateText(selected?.detail.description || selected?.item.description || "", selected?.item)
  );
  const activeSortLabel = sortOptions.find((option) => option.id === sortMode)?.label ?? "默认顺序";

  const search = async (nextPage = 1) => {
    const requestId = ++searchRequestRef.current;
    setLoading(true);
    setNotice("");
    try {
      detailCacheRef.current.clear();
      const activeTags = selectedTags.filter((tag) => tag !== "18+");
      const tagParams = tagMode === "whitelist" ? activeTags : [];
      const excludeTagParams = tagMode === "blacklist" ? activeTags : [];
      const result = await api.searchExplore({
        q: query,
        status: importStatus,
        page: nextPage,
        perPage: 25,
        tags: tagParams,
        excludeTags: excludeTagParams
      });
      if (searchRequestRef.current !== requestId) return;
      setConfigured(result.sourceConfigured ?? result.configured);
      setItems(result.items);
      setImageFallbacks({});
      setAvailableTags(result.availableTags ?? []);
      setPage(result.page);
      setPageInput(String(result.page));
      setPages(Math.max(1, result.pages));
      setTotal(Math.max(0, Number(result.total) || 0));
      setSelected(null);
      setDetailOpen(false);
      setDetailImageSrc("");
    } catch (error) {
      if (searchRequestRef.current !== requestId) return;
      setNotice(error instanceof Error ? error.message : "探索搜索失败");
      setItems([]);
      setTotal(0);
      setPageInput("1");
      setSelected(null);
      setDetailOpen(false);
      setDetailImageSrc("");
    } finally {
      if (searchRequestRef.current === requestId) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    void search(1);
  }, [selectedTags.join("||"), tagMode, importStatus]);

  useEffect(() => {
    if (!selectedItem) {
      setDetailImageSrc("");
      return;
    }
    setDetailImageSrc(selectedItem.imageUrl || selectedItem.thumbnailUrl || "");
  }, [selectedItem?.source, selectedItem?.id, selectedItem?.thumbnailUrl, selectedItem?.imageUrl]);

  useEffect(() => {
    const handleKeydown = (event: KeyboardEvent) => {
      const activeElement = document.activeElement as HTMLElement | null;
      const isEditable =
        activeElement?.tagName === "INPUT" ||
        activeElement?.tagName === "TEXTAREA" ||
        activeElement?.tagName === "SELECT" ||
        activeElement?.isContentEditable;

      if (
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isEditable
      ) {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (event.key !== "Escape") return;

      if (detailOpen) {
        event.preventDefault();
        closeDetail();
        return;
      }

      if (sortOpen || filtersOpen) {
        event.preventDefault();
        setSortOpen(false);
        setFiltersOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [detailOpen, filtersOpen, sortOpen]);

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
    const fallback = buildFallbackDetail(item);

    setNotice("");
    setDetailOpen(true);
    setDetailLoading(true);
    setSortOpen(false);
    setFiltersOpen(false);
    setSelected(buildLocalizedDetailFromItem(item, fallback));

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
      const result = await api.importExploreItem(selectedItem.source, selectedItem.id);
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
      if (result.type === "worldbook") {
        if (result.alreadyImported && result.worldPackCreated) {
          setNotice("这个世界书已存在，已补建对应的世界页入口。");
        } else if (result.alreadyImported) {
          setNotice("这个世界书已经导入过，可在“设定库”或“世界包”里查看。");
        } else {
          setNotice("世界书已导入，并同步生成了世界页入口。");
        }
      } else {
        setNotice(result.alreadyImported ? "这个条目已经导入过。" : "导入完成。");
      }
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
                  <span>排序: {activeSortLabel}</span>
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
                  <span>筛选</span>
                </button>
              </div>
            </div>
            <div className="explore-toolbar-search">
              <label className="global-search explore-search">
                <Search size={16} />
                <input
                  ref={searchInputRef}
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
                  <p>在正式 Explore 库里按导入状态和标签筛选。</p>
                </div>
                {selectedTags.length > 0 && (
                  <button className="ghost-button explore-clear-button" type="button" onClick={() => setSelectedTags([])}>
                    清空标签
                  </button>
                )}
              </div>
              <div className="explore-chip-row explore-tag-library-row">
                {[
                  { id: "all" as const, label: "全部" },
                  { id: "pending" as const, label: "未导入" },
                  { id: "imported" as const, label: "已导入" }
                ].map((option) => (
                  <button
                    key={option.id}
                    className={`filter-pill explore-chip compact ${importStatus === option.id ? "active" : ""}`}
                    type="button"
                    onClick={() => setImportStatus(option.id)}
                  >
                    {option.label}
                  </button>
                ))}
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
              <div className="explore-tag-library">
                <div className="explore-tag-library-head">
                  <strong>所有标签</strong>
                </div>
                <div className="explore-chip-row explore-tag-library-row">
                  {visibleTags.map((tag) => {
                    const active = selectedTags.includes(tag);
                    return (
                      <button
                        key={tag}
                        className={`filter-pill explore-chip compact ${active ? "active" : ""}`}
                        type="button"
                        onClick={() => (active ? removeSelectedTag(tag) : addSelectedTag(tag))}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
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

        {configured && (
          <div className="explore-toolbar-meta">
            <div className="explore-total-chip">当前总数 {total}</div>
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
                      <ExploreFallbackCover item={item} compact />
                    )}
                    <div className="explore-card-overlay" />
                    <div className="explore-card-copy">
                      {item.imported && <span className="explore-card-badge">已导入</span>}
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

        <div className="explore-page-tail-spacer" aria-hidden="true" />
      </section>

      {detailOpen && selected && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={closeDetail}>
          <section className="floating-detail explore-detail-modal" onClick={(event) => event.stopPropagation()}>
            <div className="detail-title explore-detail-title">
              <div className="explore-detail-heading">
                <span className="library-kicker">{selected.item.type === "worldbook" ? "世界书" : "角色卡"}</span>
                <h2>{getItemTitle(selected.item)}</h2>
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
                    <img
                      className="explore-detail-image"
                      src={detailImageSrc}
                      alt=""
                      loading="eager"
                      decoding="async"
                      onError={() => setDetailImageSrc("")}
                    />
                  ) : (
                    <ExploreFallbackCover item={selected.item} />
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

                <div className="button-row explore-detail-actions">
                  <button
                    className="primary-button"
                    onClick={importSelected}
                    disabled={selected.item.imported || importingSelected}
                  >
                    {selected.item.imported ? (
                      <>
                        <Eye size={16} />
                        已导入
                      </>
                    ) : (
                      <>
                        {importingSelected ? <LoaderCircle size={16} className="message-loading-icon" /> : <Eye size={16} />}
                        {importingSelected ? "导入中" : "导入"}
                      </>
                    )}
                  </button>
                  <a
                    className="ghost-button"
                    href={selected.item.openSourceUrl || selected.item.downloadUrl || selected.item.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ExternalLink size={16} />
                    打开来源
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
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
