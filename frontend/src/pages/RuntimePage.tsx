import { CSSProperties, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Download, Eye, List, ListRestart, MessageSquarePlus, Music4, PanelRightClose, PanelRightOpen, Pin, RefreshCcw, Send, Settings2, Volume2, VolumeX, X } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import type { Asset, Character, Conversation, ConversationMemoryItem, Preset, PromptPreview, Provider, ProviderModel, RuntimePresentationConfig, WorldPack, Worldbook } from "../lib/types";
import { Avatar, EmptyState } from "../components/Shell";
import { RichText } from "../components/RichText";
import { formatTime } from "../lib/format";
import { TooltipLabel } from "../components/TooltipLabel";
import { modelParameterHelp } from "../lib/modelParameterHelp";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";
import { conversationRoute } from "../lib/runtime";

type RuntimePageProps = {
  assets: Asset[];
  characters: Character[];
  conversations: Conversation[];
  providers: Provider[];
  worldbooks: Worldbook[];
  worldPacks: WorldPack[];
  presets: Preset[];
  onRefresh: () => Promise<void>;
  onConversationUpdate: (conversation: Conversation) => void;
};

const parseMessageContent = (content: string) => {
  const match = content.match(/^!\[asset:(.*?)\]\((.*?)\)(?:\n([\s\S]*))?$/);
  if (!match) {
    return { imageName: "", imageUrl: "", text: content };
  }
  return {
    imageName: match[1] ?? "",
    imageUrl: match[2] ?? "",
    text: match[3] ?? ""
  };
};

const resolveRuntime = (character?: Character | null, worldPack?: WorldPack | null): RuntimePresentationConfig | undefined =>
  worldPack?.runtime ?? character?.runtime;

export function RuntimePage({
  assets,
  characters,
  conversations,
  providers,
  worldbooks,
  worldPacks,
  presets,
  onRefresh,
  onConversationUpdate
}: RuntimePageProps) {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useAutoDismissMessage();
  const [showConversationOverlay, setShowConversationOverlay] = useState(false);
  const [showSettingsOverlay, setShowSettingsOverlay] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [promptPreview, setPromptPreview] = useState<PromptPreview | null>(null);
  const [settingsTab, setSettingsTab] = useState<"overview" | "context" | "memory" | "model">("overview");
  const [summaryDraft, setSummaryDraft] = useState("");
  const [memoryDrafts, setMemoryDrafts] = useState<Record<string, string>>({});
  const [providerModels, setProviderModels] = useState<ProviderModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsNotice, setModelsNotice] = useAutoDismissMessage();
  const [modelDraft, setModelDraft] = useState("");
  const [temperatureDraft, setTemperatureDraft] = useState("");
  const [topPDraft, setTopPDraft] = useState("");
  const [maxTokensDraft, setMaxTokensDraft] = useState("");
  const [audioEnabled, setAudioEnabled] = useState(false);
  const [showRailDetails, setShowRailDetails] = useState(true);
  const [showSceneDetails, setShowSceneDetails] = useState(true);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const activeConversation = conversations.find((conversation) => conversation.id === conversationId) ?? conversations[0];
  const character = characters.find((item) => item.id === activeConversation?.characterId);
  const activeWorldPack = worldPacks.find((item) => item.id === activeConversation?.worldPackId);
  const runtime = resolveRuntime(character, activeWorldPack);
  const runtimeTheme = runtime?.runtimeTheme;
  const runtimeAssets = runtime?.runtimeAssets;
  const runtimeContent = runtime?.runtimeContent;
  const runtimeLayout = runtime?.runtimeLayout;
  const linkedWorldbooks = worldbooks.filter((book) => activeWorldPack?.worldbookIds.includes(book.id));
  const recentConversations = conversations
    .filter((item) =>
      activeWorldPack ? item.worldPackId === activeWorldPack.id :
      character ? item.characterId === character.id :
      false
    )
    .slice()
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  const activePreset =
    presets.find((preset) => preset.id === activeConversation?.presetId) ??
    presets.find((preset) => preset.active) ??
    presets[0];
  const activeProvider =
    providers.find((provider) => provider.id === (activeConversation?.providerId || activePreset?.providerId || "")) ??
    providers[0];

  const displayTitle = activeWorldPack?.name ?? character?.name ?? activeConversation?.title ?? "运行页";
  const displaySummary =
    runtimeContent?.summary ||
    activeWorldPack?.description ||
    character?.description ||
    activeConversation?.summary?.short ||
    "沉浸式运行视图";
  const stageArtUrl =
    runtimeAssets?.stageImageUrl ||
    runtimeAssets?.mapImageUrl ||
    activeConversation?.backgroundUrl ||
    activeWorldPack?.coverUrl ||
    character?.avatarUrl ||
    "";
  const coverArtUrl =
    runtimeAssets?.portraitUrl ||
    runtimeAssets?.stageImageUrl ||
    activeWorldPack?.coverUrl ||
    character?.avatarUrl ||
    "";
  const backgroundUrl = activeConversation?.backgroundUrl || runtimeAssets?.backgroundUrl || stageArtUrl;
  const openingNote = activeWorldPack?.openingScene || character?.firstMessage || activeConversation?.summary?.short || displaySummary;
  const seededMessages = activeConversation.messages.length > 0
    ? activeConversation.messages.slice(-8)
    : [
        {
          id: "seeded-opening",
          role: "assistant" as const,
          content: openingNote,
          createdAt: activeConversation.updatedAt
        }
      ];

  const statusItems = useMemo(() => {
    if (runtimeContent?.statusItems && runtimeContent.statusItems.length > 0) return runtimeContent.statusItems;
    return [
      { label: "消息", value: String(activeConversation?.messages.length ?? 0) },
      { label: activeWorldPack ? "设定" : "预设", value: activeWorldPack ? String(linkedWorldbooks.length) : String(activePreset ? 1 : 0) },
      { label: "模型", value: activeProvider?.name ?? "未配置" }
    ];
  }, [runtimeContent?.statusItems, activeConversation?.messages.length, activeWorldPack, linkedWorldbooks.length, activePreset, activeProvider?.name]);

  const quickActions = runtimeContent?.quickActions ?? [];
  const canPlayAudio = Boolean(runtimeAssets?.bgmUrl || runtimeAssets?.ambientUrl);
  const activeAudioUrl = runtimeAssets?.bgmUrl || runtimeAssets?.ambientUrl || "";
  const activeMemoryItems = activeConversation?.memoryItems ?? [];
  const activeContextSettings = activeConversation?.contextSettings ?? {
    enableSummary: true,
    enableMemory: true,
    summaryStyle: "balanced" as const,
    memoryMode: "auto" as const,
    maxMemoryItems: 6
  };
  const promptBudgetRatio = promptPreview
    ? Math.min(100, Math.max(0, Math.round((promptPreview.budget.usedInputTokens / Math.max(promptPreview.budget.targetInputBudget, 1)) * 100)))
    : 0;
  const runtimeSurfaceStyle = useMemo(
    () =>
      ({
        "--runtime-accent": runtimeTheme?.accentColor || "#7fb6a0",
        "--runtime-accent-strong": runtimeTheme?.accentColor || "#5d8375",
        "--runtime-text": runtimeTheme?.textColor || "#eef6f2",
        "--runtime-panel":
          runtimeTheme?.surfaceColor ||
          (runtimeTheme?.tone === "neutral" ? "rgb(14 18 17 / 0.9)" : "rgb(12 16 15 / 0.9)")
      }) as CSSProperties,
    [runtimeTheme?.accentColor, runtimeTheme?.surfaceColor, runtimeTheme?.textColor, runtimeTheme?.tone]
  );
  const linkedBookNames = linkedWorldbooks.slice(0, 4).map((book) => book.name);
  const localAssetCount = assets.filter((asset) => asset.kind.startsWith("world") || asset.kind.startsWith("character") || asset.kind === "background").length;

  useEffect(() => {
    setSummaryDraft(activeConversation?.summary?.long ?? "");
    setMemoryDrafts(Object.fromEntries(activeMemoryItems.map((item) => [item.id, item.content])));
    setModelDraft(activeConversation?.model || activePreset?.model || "");
    setTemperatureDraft(String(activeConversation?.temperature ?? activePreset?.temperature ?? 0.7));
    setTopPDraft(String(activeConversation?.topP ?? activePreset?.topP ?? 0.9));
    setMaxTokensDraft(String(activeConversation?.maxTokens ?? activePreset?.maxTokens ?? 1024));
  }, [activeConversation?.id, activeConversation?.summary?.long, activeMemoryItems, activeConversation?.model, activeConversation?.temperature, activeConversation?.topP, activeConversation?.maxTokens, activePreset?.model, activePreset?.temperature, activePreset?.topP, activePreset?.maxTokens]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const media = window.matchMedia("(max-width: 760px)");
    const sync = () => {
      setShowRailDetails(!media.matches);
      setShowSceneDetails(!media.matches);
    };
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [activeConversation?.id]);

  useEffect(() => {
    if (!canPlayAudio) {
      setAudioEnabled(false);
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = 0.45;
    if (audioEnabled) {
      void audio.play().catch(() => {
        setAudioEnabled(false);
      });
      return;
    }
    audio.pause();
  }, [audioEnabled, canPlayAudio, activeAudioUrl]);

  const sendMessage = async (content: string) => {
    if (!activeConversation || !content.trim() || sending) return;
    setSending(true);
    setNotice("");
    try {
      const result = await api.sendMessage(activeConversation.id, content.trim());
      onConversationUpdate(result.conversation);
      setDraft("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "发送失败");
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    await sendMessage(draft);
  };

  const regenerate = async () => {
    if (!activeConversation || sending) return;
    setSending(true);
    try {
      const result = await api.regenerate(activeConversation.id);
      onConversationUpdate(result.conversation);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "重生成失败");
    } finally {
      setSending(false);
    }
  };

  const exportConversation = async () => {
    if (!activeConversation) return;
    const baseName = (activeConversation.title || displayTitle || "conversation").trim() || "conversation";
    await api.exportConversation(activeConversation.id, `${baseName}.conversation.json`);
  };

  const openConversation = (conversation: Conversation) => {
    setShowConversationOverlay(false);
    navigate(conversationRoute(conversation, characters, worldPacks));
  };

  const updateConversationConfig = async (payload: Partial<Conversation>) => {
    if (!activeConversation) return;
    const updated = await api.updateConversation(activeConversation.id, payload);
    onConversationUpdate(updated);
  };

  const updateContextSettings = async (patch: Partial<Conversation["contextSettings"]>) => {
    if (!activeConversation) return;
    await updateConversationConfig({
      contextSettings: {
        ...activeContextSettings,
        ...patch
      }
    } as Partial<Conversation>);
  };

  const updateConversationSummary = async () => {
    if (!activeConversation) return;
    await updateConversationConfig({
      summary: {
        short: summaryDraft.trim().slice(0, 120),
        long: summaryDraft.trim(),
        updatedAt: new Date().toISOString(),
        sourceUpToMessageId: activeConversation.messages[activeConversation.messages.length - 1]?.id ?? activeConversation.summary?.sourceUpToMessageId ?? ""
      }
    } as Partial<Conversation>);
    setNotice("已更新会话摘要");
  };

  const saveMemoryItem = async (memoryItem: ConversationMemoryItem) => {
    if (!activeConversation) return;
    const content = (memoryDrafts[memoryItem.id] ?? memoryItem.content).trim();
    const updated = await api.updateConversationMemory(activeConversation.id, memoryItem.id, { content });
    onConversationUpdate(updated);
    setNotice("已更新记忆");
  };

  const toggleMemoryItem = async (memoryItem: ConversationMemoryItem, patch: Partial<ConversationMemoryItem>) => {
    if (!activeConversation) return;
    const updated = await api.updateConversationMemory(activeConversation.id, memoryItem.id, patch);
    onConversationUpdate(updated);
  };

  const deleteMemoryItem = async (memoryItem: ConversationMemoryItem) => {
    if (!activeConversation) return;
    const updated = await api.deleteConversationMemory(activeConversation.id, memoryItem.id);
    onConversationUpdate(updated);
    setNotice("已删除记忆");
  };

  const openPromptContext = async () => {
    if (!activeConversation) return;
    setPromptPreview(await api.fetchConversationContext(activeConversation.id));
    setShowPromptPreview(true);
  };

  const fetchConversationModels = async () => {
    if (!activeProvider) return;
    setLoadingModels(true);
    setModelsNotice("");
    try {
      const result = await api.fetchProviderModels(activeProvider);
      setProviderModels(result.models);
      setModelsNotice(result.models.length > 0 ? `已读取 ${result.models.length} 个模型` : "当前渠道没有返回模型列表");
    } catch (error) {
      setModelsNotice(error instanceof Error ? error.message : "读取模型失败");
    } finally {
      setLoadingModels(false);
    }
  };

  const applyPresetToConversation = async (presetId: string) => {
    const preset = presets.find((item) => item.id === presetId);
    if (!preset || !activeConversation) return;
    await updateConversationConfig({
      presetId: preset.id,
      providerId: preset.providerId ?? "",
      model: preset.model,
      temperature: preset.temperature,
      topP: preset.topP,
      maxTokens: preset.maxTokens,
      frequencyPenalty: preset.frequencyPenalty,
      presencePenalty: preset.presencePenalty
    });
  };

  const persistModelDraft = async () => {
    if (!activeConversation) return;
    const trimmed = modelDraft.trim();
    if (trimmed === (activeConversation.model || activePreset?.model || "")) return;
    await updateConversationConfig({ model: trimmed });
  };

  const persistNumericConfig = async (
    field: "temperature" | "topP" | "maxTokens",
    draftValue: string,
    min: number,
    max: number,
    fallback: number
  ) => {
    if (!activeConversation) return;
    const numeric = Number(draftValue);
    const normalized = Number.isFinite(numeric) ? Math.min(max, Math.max(min, numeric)) : fallback;
    await updateConversationConfig({ [field]: normalized } as Partial<Conversation>);
  };

  if (!activeConversation) {
    return <EmptyState title="还没有可运行的会话。" />;
  }

  return (
    <div className="runtime-page" style={runtimeSurfaceStyle}>
      <aside className="runtime-side-rail">
        <div className="runtime-side-cover">
          <div className="runtime-side-cover-image">
            <img src={coverArtUrl} alt="" />
          </div>
          <div className="runtime-side-copy">
            <span className="library-kicker">{activeWorldPack ? "世界运行页" : "角色运行页"}</span>
            <h2>{displayTitle}</h2>
            <p>{displaySummary}</p>
          </div>
        </div>

        <div className="runtime-side-actions">
          <button className="primary-button" onClick={() => setShowConversationOverlay(true)}>
            <List size={16} /> 会话
          </button>
          <button className="ghost-button" onClick={() => setShowSettingsOverlay(true)}>
            <Settings2 size={16} /> 设置
          </button>
          {activeWorldPack ? (
            <button className="ghost-button" onClick={() => navigate(`/worldpacks/${activeWorldPack.id}`)}>
              <Eye size={16} /> 卡片详情
            </button>
          ) : character ? (
            <button className="ghost-button" onClick={() => navigate(`/characters/${character.id}`)}>
              <Eye size={16} /> 卡片详情
            </button>
          ) : null}
        </div>

        <button
          type="button"
          className="runtime-mobile-toggle"
          onClick={() => setShowRailDetails((current) => !current)}
        >
          <span>运行信息</span>
          {showRailDetails ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>

        {runtimeLayout?.showStatusPanel !== false && showRailDetails && (
          <>
            <div className="runtime-status-list">
              {statusItems.map((item) => (
                <article key={item.label}>
                  <span>{item.label}</span>
                  <strong>{item.value}</strong>
                </article>
              ))}
            </div>

            <div className="runtime-rail-sections">
              <article className="runtime-side-section">
                <span className="runtime-side-section-label">运行概况</span>
                <div className="runtime-side-list">
                  <div>
                    <span>会话数</span>
                    <strong>{recentConversations.length}</strong>
                  </div>
                  <div>
                    <span>长期记忆</span>
                    <strong>{activeMemoryItems.length}</strong>
                  </div>
                  <div>
                    <span>本地素材</span>
                    <strong>{localAssetCount}</strong>
                  </div>
                </div>
              </article>

              <article className="runtime-side-section">
                <span className="runtime-side-section-label">当前入口</span>
                <p>{openingNote}</p>
              </article>

              {linkedBookNames.length > 0 && (
                <article className="runtime-side-section">
                  <span className="runtime-side-section-label">挂接设定</span>
                  <div className="runtime-chip-row">
                    {linkedBookNames.map((name) => (
                      <span key={name} className="runtime-chip">{name}</span>
                    ))}
                  </div>
                </article>
              )}
            </div>
          </>
        )}

        {quickActions.length > 0 && runtimeLayout?.showQuickActions !== false && (
          <div className="runtime-quick-actions">
            {quickActions.map((item) => (
              <button key={item.id} className="ghost-button" onClick={() => void sendMessage(item.prompt || item.label)}>
                {item.label}
              </button>
            ))}
          </div>
        )}
      </aside>

      <section
        className="runtime-stage"
        style={
          backgroundUrl
            ? { backgroundImage: `linear-gradient(rgb(7 10 9 / 0.72), rgb(7 10 9 / 0.86)), url(${backgroundUrl})` }
            : undefined
        }
      >
        <div className="runtime-stage-inner">
          <div className={`runtime-stage-shell ${runtimeLayout?.stageAlignment === "split" ? "split" : "center"}`}>
            <div className="runtime-stage-copy">
              <span className="runtime-stage-label">{runtimeContent?.introLabel || "当前舞台"}</span>
              <h1>{runtimeContent?.stageTitle || displayTitle}</h1>
              <p>{displaySummary}</p>
              <div className="runtime-chip-row runtime-chip-row-hero">
                <span className="runtime-chip">{activeWorldPack ? "世界包运行" : "角色运行"}</span>
                <span className="runtime-chip">{activeProvider?.name ?? "未配置模型"}</span>
                <span className="runtime-chip">{activeContextSettings.enableMemory ? "长期记忆已启用" : "长期记忆关闭"}</span>
                {linkedWorldbooks.length > 0 && <span className="runtime-chip">{`${linkedWorldbooks.length} 组世界书`}</span>}
              </div>
            </div>

            {runtimeLayout?.showStageMedia !== false && stageArtUrl && (
              <div className="runtime-stage-media">
                <img src={stageArtUrl} alt="" />
              </div>
            )}
          </div>

          <div className="runtime-stage-grid">
            <section className="runtime-scene-panel">
              <div className="runtime-panel-head">
                <div>
                  <span className="runtime-stage-label">场景入口</span>
                  <h3>舞台与设定</h3>
                </div>
                <button
                  type="button"
                  className="runtime-panel-toggle"
                  onClick={() => setShowSceneDetails((current) => !current)}
                >
                  {showSceneDetails ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>
              </div>

              {showSceneDetails && (
                <>
                  <div className="runtime-scene-copy">
                    <p>{openingNote}</p>
                  </div>

                  <div className="runtime-scene-stats">
                    <article>
                      <span>最近更新</span>
                      <strong>{formatTime(activeConversation.updatedAt)}</strong>
                    </article>
                    <article>
                      <span>消息总数</span>
                      <strong>{activeConversation.messages.length}</strong>
                    </article>
                    <article>
                      <span>摘要状态</span>
                      <strong>{activeContextSettings.enableSummary ? "已启用" : "关闭"}</strong>
                    </article>
                  </div>
                </>
              )}
            </section>

            <section className="runtime-log-panel">
              <div className="runtime-panel-head">
                <div>
                  <span className="runtime-stage-label">会话片段</span>
                  <h3>最近消息</h3>
                </div>
                <button type="button" className="ghost-button" onClick={() => setShowConversationOverlay(true)}>
                  <List size={16} /> 全部会话
                </button>
              </div>

              <div className="runtime-message-strip">
                <div className="runtime-message-list">
                  {seededMessages.map((message) => {
                    const parsed = parseMessageContent(message.content);
                    return (
                      <article className={`runtime-message ${message.role}`} key={message.id}>
                        <div className="runtime-message-avatar">
                          {message.role === "user"
                            ? <Avatar name="我" color="#63786f" imageUrl={activeConversation.userAvatarUrl} />
                            : <Avatar name={displayTitle} color={character?.avatarColor ?? activeWorldPack?.coverColor ?? "#7f95a1"} imageUrl={activeConversation.customAvatarUrl || character?.avatarUrl || activeWorldPack?.coverUrl} />}
                        </div>
                        <div className="runtime-message-bubble">
                          {parsed.imageUrl && <img className="runtime-message-image" src={parsed.imageUrl} alt={parsed.imageName} />}
                          {message.role === "assistant"
                            ? <RichText content={parsed.text || message.content} className="message-rich-text" />
                            : <p>{parsed.text || message.content}</p>}
                          <small>{formatTime(message.createdAt)}</small>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </section>
          </div>
        </div>

        <form className="runtime-composer" onSubmit={handleSubmit}>
          <div className="runtime-toolbar">
            {canPlayAudio && (
              <button type="button" className={`ghost-button ${audioEnabled ? "active" : ""}`} onClick={() => setAudioEnabled((current) => !current)}>
                {audioEnabled ? <VolumeX size={16} /> : <Music4 size={16} />} {audioEnabled ? "静音" : "音频"}
              </button>
            )}
            <button type="button" className="ghost-button" onClick={() => setShowConversationOverlay(true)}>
              <List size={16} /> 会话
            </button>
            <button type="button" className="ghost-button" onClick={openPromptContext}>
              <Eye size={16} /> 上下文
            </button>
            <button type="button" className="ghost-button" onClick={exportConversation}>
              <Download size={16} /> 导出
            </button>
            <button type="button" className="ghost-button" onClick={regenerate} disabled={sending}>
              <RefreshCcw size={16} /> 重生成
            </button>
          </div>
          <div className="runtime-composer-row">
            <input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="继续输入..." />
            <button className="send-button" disabled={sending}>
              <Send size={18} />
            </button>
          </div>
          {canPlayAudio && (
            <div className={`runtime-audio-bar ${audioEnabled ? "playing" : ""}`}>
              <div className="runtime-audio-copy">
                {audioEnabled ? <Volume2 size={16} /> : <Music4 size={16} />}
                <span>{runtimeAssets?.bgmUrl ? "背景音乐" : "环境音"}</span>
              </div>
              <small>{audioEnabled ? "播放中" : "待机"}</small>
              <audio ref={audioRef} src={activeAudioUrl} loop preload="metadata" />
            </div>
          )}
          {notice && <div className="chat-inline-notice">{notice}</div>}
        </form>
      </section>

      {showConversationOverlay && (
        <div className="runtime-overlay-backdrop" onClick={() => setShowConversationOverlay(false)}>
          <section className="runtime-overlay-panel" onClick={(event) => event.stopPropagation()}>
            <div className="runtime-overlay-head">
              <h3>会话</h3>
              <div className="button-row">
                <button
                  className="ghost-button"
                  onClick={async () => {
                    const conversation = activeWorldPack
                      ? await api.createConversation({ worldPackId: activeWorldPack.id })
                      : character
                        ? await api.createConversation({ characterId: character.id })
                        : null;
                    if (!conversation) return;
                    await onRefresh();
                    navigate(conversationRoute(conversation, characters, worldPacks));
                  }}
                >
                  <MessageSquarePlus size={16} /> 新建
                </button>
                <button className="icon-button" onClick={() => setShowConversationOverlay(false)} title="关闭">
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="runtime-overlay-list">
              {recentConversations.map((conversation) => (
                <button
                  key={conversation.id}
                  className={`conversation-item ${conversation.id === activeConversation.id ? "active" : ""}`}
                  onClick={() => openConversation(conversation)}
                >
                  <span className="conversation-item-title">{conversation.title}</span>
                  <small>{formatTime(conversation.updatedAt)}</small>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {showSettingsOverlay && (
        <div className="runtime-overlay-backdrop" onClick={() => setShowSettingsOverlay(false)}>
          <section className="runtime-overlay-panel runtime-overlay-panel-narrow" onClick={(event) => event.stopPropagation()}>
            <div className="runtime-overlay-head">
              <h3>设置</h3>
              <button className="icon-button" onClick={() => setShowSettingsOverlay(false)} title="关闭">
                <X size={16} />
              </button>
            </div>
            <div className="drawer-tabs runtime-drawer-tabs">
              {[
                ["overview", "概览"],
                ["context", "上下文"],
                ["memory", "记忆"],
                ["model", "模型"]
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={settingsTab === value ? "active" : ""}
                  onClick={() => setSettingsTab(value as typeof settingsTab)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="runtime-settings-stack">
              {settingsTab === "overview" && (
                <>
                  <article>
                    <strong>当前模型</strong>
                    <p>{`${activeProvider?.name ?? "未配置"} · ${activeConversation.model || activePreset?.model || "未填写模型"}`}</p>
                  </article>
                  <article>
                    <strong>世界设定</strong>
                    <p>{activeWorldPack ? `${linkedWorldbooks.length} 组世界书已挂接` : "当前为角色运行页"}</p>
                  </article>
                  <article>
                    <strong>舞台资源</strong>
                    <p>{`${backgroundUrl ? "已挂接背景" : "默认背景"} · ${stageArtUrl ? "已挂接主视觉" : "无主视觉"} · ${canPlayAudio ? "包含音频" : "无音频"}`}</p>
                  </article>
                  <article>
                    <div className="button-row">
                      <button className="ghost-button" onClick={() => navigate(`/chat/${activeConversation.id}`)}>
                        <PanelRightOpen size={16} /> 打开工作台视图
                      </button>
                      <button className="ghost-button" onClick={() => setShowSettingsOverlay(false)}>
                        <PanelRightClose size={16} /> 收起
                      </button>
                    </div>
                  </article>
                </>
              )}

              {settingsTab === "context" && (
                <>
                  <article>
                    <label className="toggle-row">
                      <span>启用摘要压缩</span>
                      <input
                        type="checkbox"
                        checked={activeContextSettings.enableSummary}
                        onChange={(event) => void updateContextSettings({ enableSummary: event.target.checked })}
                      />
                    </label>
                    <label className="toggle-row">
                      <span>启用长期记忆</span>
                      <input
                        type="checkbox"
                        checked={activeContextSettings.enableMemory}
                        onChange={(event) => void updateContextSettings({ enableMemory: event.target.checked })}
                      />
                    </label>
                    <label className="range-line">
                      最大记忆条数
                      <input
                        type="number"
                        min="1"
                        max="12"
                        value={activeContextSettings.maxMemoryItems}
                        onChange={(event) => void updateContextSettings({ maxMemoryItems: Number(event.target.value) || 6 })}
                      />
                    </label>
                  </article>
                  <article>
                    <strong>当前摘要</strong>
                    <textarea
                      className="prompt-textarea"
                      value={summaryDraft}
                      onChange={(event) => setSummaryDraft(event.target.value)}
                      placeholder="后台会自动维护摘要，你也可以手动调整。"
                    />
                    <div className="button-row">
                      <button className="ghost-button" type="button" onClick={() => setSummaryDraft(activeConversation.summary?.long ?? "")}>
                        重置
                      </button>
                      <button className="primary-button" type="button" onClick={() => void updateConversationSummary()}>
                        保存摘要
                      </button>
                    </div>
                  </article>
                </>
              )}

              {settingsTab === "memory" && (
                <>
                  {activeMemoryItems.length > 0 ? activeMemoryItems.map((memoryItem) => (
                    <article key={memoryItem.id} className="memory-item-card">
                      <div className="mini-row">
                        <span>{memoryItem.type}</span>
                        <small>{memoryItem.scope === "global" ? "全局" : "会话"}</small>
                      </div>
                      <textarea
                        value={memoryDrafts[memoryItem.id] ?? memoryItem.content}
                        onChange={(event) => setMemoryDrafts((current) => ({ ...current, [memoryItem.id]: event.target.value }))}
                      />
                      <div className="button-row">
                        <button className="ghost-button" type="button" onClick={() => void saveMemoryItem(memoryItem)}>
                          保存
                        </button>
                        <button className="ghost-button" type="button" onClick={() => void toggleMemoryItem(memoryItem, { pinned: !memoryItem.pinned })}>
                          <Pin size={14} /> {memoryItem.pinned ? "取消置顶" : "置顶"}
                        </button>
                        <button className="danger-button" type="button" onClick={() => void deleteMemoryItem(memoryItem)}>
                          删除
                        </button>
                      </div>
                    </article>
                  )) : (
                    <article><p>当前还没有长期记忆。</p></article>
                  )}
                </>
              )}

              {settingsTab === "model" && (
                <>
                  <article>
                    <label className="range-line">
                      预设
                      <select value={activeConversation.presetId ?? activePreset?.id ?? ""} onChange={(event) => void applyPresetToConversation(event.target.value)}>
                        {presets.map((item) => (
                          <option key={item.id} value={item.id}>{item.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="range-line">
                      渠道
                      <select value={activeConversation.providerId || activePreset?.providerId || ""} onChange={(event) => void updateConversationConfig({ providerId: event.target.value })}>
                        {providers.map((item) => (
                          <option key={item.id} value={item.id}>{item.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="range-line">
                      模型标识
                      <input
                        type="text"
                        value={modelDraft}
                        onChange={(event) => setModelDraft(event.target.value)}
                        onBlur={() => void persistModelDraft()}
                      />
                    </label>
                    <div className="button-row">
                      <button className="ghost-button" type="button" onClick={fetchConversationModels} disabled={loadingModels}>
                        {loadingModels ? "读取中..." : "读取模型"}
                      </button>
                      <button
                        className="ghost-button"
                        type="button"
                        onClick={() => activePreset && updateConversationConfig({
                          presetId: activePreset.id,
                          providerId: activePreset.providerId ?? "",
                          model: activePreset.model,
                          temperature: activePreset.temperature,
                          topP: activePreset.topP,
                          maxTokens: activePreset.maxTokens,
                          frequencyPenalty: activePreset.frequencyPenalty,
                          presencePenalty: activePreset.presencePenalty
                        })}
                      >
                        <ListRestart size={14} /> 重置预设
                      </button>
                    </div>
                    {modelsNotice && <div className="empty-inline">{modelsNotice}</div>}
                    {providerModels.length > 0 && (
                      <label className="range-line">
                        渠道模型
                        <select
                          value={providerModels.some((item) => item.id === (activeConversation.model || activePreset?.model || "")) ? (activeConversation.model || activePreset?.model || "") : ""}
                          onChange={(event) => void updateConversationConfig({ model: event.target.value })}
                        >
                          <option value="">从已读取模型中选择</option>
                          {providerModels.map((item) => (
                            <option key={item.id} value={item.id}>{item.label || item.id}</option>
                          ))}
                        </select>
                      </label>
                    )}
                  </article>
                  <article>
                    <label className="range-line">
                      <TooltipLabel label="温度" tooltip={modelParameterHelp.temperature} />
                      <input
                        type="number"
                        min="0"
                        max="1"
                        step="0.01"
                        value={temperatureDraft}
                        onChange={(event) => setTemperatureDraft(event.target.value)}
                        onBlur={() => void persistNumericConfig("temperature", temperatureDraft, 0, 1, activeConversation.temperature ?? activePreset?.temperature ?? 0.7)}
                      />
                    </label>
                    <label className="range-line">
                      <TooltipLabel label="Top P" tooltip={modelParameterHelp.topP} />
                      <input
                        type="number"
                        min="0"
                        max="1"
                        step="0.01"
                        value={topPDraft}
                        onChange={(event) => setTopPDraft(event.target.value)}
                        onBlur={() => void persistNumericConfig("topP", topPDraft, 0, 1, activeConversation.topP ?? activePreset?.topP ?? 0.9)}
                      />
                    </label>
                    <label className="range-line">
                      <TooltipLabel label="最大回复长度" tooltip={modelParameterHelp.maxTokens} />
                      <input
                        type="number"
                        min="128"
                        max="8192"
                        step="64"
                        value={maxTokensDraft}
                        onChange={(event) => setMaxTokensDraft(event.target.value)}
                        onBlur={() => void persistNumericConfig("maxTokens", maxTokensDraft, 128, 8192, activeConversation.maxTokens ?? activePreset?.maxTokens ?? 1024)}
                      />
                    </label>
                  </article>
                </>
              )}
            </div>
          </section>
        </div>
      )}

      {showPromptPreview && promptPreview && (
        <div className="runtime-overlay-backdrop" onClick={() => setShowPromptPreview(false)}>
          <section className="runtime-overlay-panel runtime-overlay-panel-wide" onClick={(event) => event.stopPropagation()}>
            <div className="runtime-overlay-head">
              <h3>上下文</h3>
              <button className="icon-button" onClick={() => setShowPromptPreview(false)} title="关闭">
                <X size={16} />
              </button>
            </div>
            <div className="prompt-section">
              <h3>预算</h3>
              <article>
                <strong>上下文预算</strong>
                <span>{`${promptPreview.budget.usedInputTokens} / ${promptPreview.budget.targetInputBudget} tokens`}</span>
                <div className="context-budget-bar" aria-hidden="true">
                  <div className="context-budget-fill" style={{ width: `${promptBudgetRatio}%` }} />
                </div>
                <p>{`估算窗口 ${promptPreview.budget.contextWindowEstimate}，预留输出 ${promptPreview.budget.reservedOutputBudget}，裁掉历史 ${promptPreview.droppedMessageCount} 条。`}</p>
              </article>
            </div>
            <div className="prompt-section">
              <h3>命中设定</h3>
              {promptPreview.activeEntries.length > 0 ? (
                promptPreview.activeEntries.map((entry) => (
                  <article key={`${entry.worldbookId}-${entry.id}`}>
                    <strong>{entry.worldbookName} / {entry.title}</strong>
                    <span>{entry.keys.join("、")}</span>
                    <p>{entry.content}</p>
                  </article>
                ))
              ) : (
                <div className="empty-inline">当前没有命中设定条目。</div>
              )}
            </div>
            <div className="prompt-section">
              <h3>长期记忆</h3>
              {promptPreview.memoryItemsUsed.length > 0 ? (
                promptPreview.memoryItemsUsed.map((item) => (
                  <article key={item.id}>
                    <strong>{item.type}</strong>
                    <span>{item.scope === "global" ? "全局" : "会话"}</span>
                    <p>{item.content}</p>
                  </article>
                ))
              ) : (
                <div className="empty-inline">当前没有注入长期记忆。</div>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
