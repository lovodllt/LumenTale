import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Boxes,
  Check,
  Download,
  Eye,
  Import,
  ImagePlus,
  LoaderCircle,
  ListRestart,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Paperclip,
  Plus,
  RefreshCcw,
  Send,
  SlidersHorizontal,
  Trash2,
  X
} from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import type {
  Asset,
  Character,
  Conversation,
  ConversationMemoryItem,
  Message,
  Preset,
  PromptPreview,
  Provider,
  ProviderModel,
  WorldPack,
  Worldbook
} from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";
import { AssetPickerModal } from "../components/AssetPickerModal";
import { RichText } from "../components/RichText";
import { formatTime } from "../lib/format";
import { Avatar, EmptyState } from "../components/Shell";

type ChatPageProps = {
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

type CreateMode = "character" | "world";
type AssetTarget = "message" | "avatar" | "background" | "user-avatar";

export function ChatPage({
  assets,
  characters,
  conversations,
  providers,
  worldbooks,
  worldPacks,
  presets,
  onRefresh,
  onConversationUpdate
}: ChatPageProps) {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const assetUploadRef = useRef<HTMLInputElement>(null);
  const conversationImportRef = useRef<HTMLInputElement>(null);
  const [activeId, setActiveId] = useState(conversationId ?? conversations[0]?.id ?? "");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [chatNotice, setChatNotice] = useAutoDismissMessage();
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState("");
  const [promptPreview, setPromptPreview] = useState<PromptPreview | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState("");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showAssetPicker, setShowAssetPicker] = useState(false);
  const [assetTarget, setAssetTarget] = useState<AssetTarget>("message");
  const [providerModels, setProviderModels] = useState<ProviderModel[]>([]);
  const [modelsNotice, setModelsNotice] = useAutoDismissMessage();
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelDraft, setModelDraft] = useState("");
  const [temperatureDraft, setTemperatureDraft] = useState("");
  const [topPDraft, setTopPDraft] = useState("");
  const [maxTokensDraft, setMaxTokensDraft] = useState("");
  const [frequencyPenaltyDraft, setFrequencyPenaltyDraft] = useState("");
  const [presencePenaltyDraft, setPresencePenaltyDraft] = useState("");
  const [promptPrefixDraft, setPromptPrefixDraft] = useState("");
  const [promptNotesDraft, setPromptNotesDraft] = useState("");
  const [promptSuffixDraft, setPromptSuffixDraft] = useState("");
  const [hideConversationPane, setHideConversationPane] = useState(false);
  const [hideContextPane, setHideContextPane] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [createMode, setCreateMode] = useState<CreateMode>(characters.length > 0 ? "character" : "world");
  const [newCharacterId, setNewCharacterId] = useState(characters[0]?.id ?? "");
  const [newWorldPackId, setNewWorldPackId] = useState(worldPacks[0]?.id ?? "");
  const [newPresetId, setNewPresetId] = useState(presets.find((item) => item.active)?.id ?? presets[0]?.id ?? "");
  const [selectedConversationIds, setSelectedConversationIds] = useState<string[]>([]);
  const [memoryDrafts, setMemoryDrafts] = useState<Record<string, string>>({});

  const activeConversation =
    conversations.find((conversation) => conversation.id === (conversationId ?? activeId)) ??
    conversations[0];
  const character = characters.find((item) => item.id === activeConversation?.characterId);
  const activeWorldPack = worldPacks.find((pack) => pack.id === activeConversation?.worldPackId);
  const linkedWorldbookIds = new Set(activeWorldPack?.worldbookIds ?? []);
  const linkedWorldbooks = worldbooks.filter((book) => linkedWorldbookIds.has(book.id));
  const activePreset =
    presets.find((preset) => preset.id === activeConversation?.presetId) ??
    presets.find((preset) => preset.active) ??
    presets[0];
  const effectiveProviderId = activeConversation?.providerId || activePreset?.providerId || "";
  const effectiveModel = activeConversation?.model || activePreset?.model || "";
  const effectiveTemperature = activeConversation?.temperature ?? activePreset?.temperature ?? 0.7;
  const effectiveTopP = activeConversation?.topP ?? activePreset?.topP ?? 0.9;
  const effectiveMaxTokens = activeConversation?.maxTokens ?? activePreset?.maxTokens ?? 1024;
  const effectiveFrequencyPenalty = activeConversation?.frequencyPenalty ?? activePreset?.frequencyPenalty ?? 0;
  const effectivePresencePenalty = activeConversation?.presencePenalty ?? activePreset?.presencePenalty ?? 0;
  const activeProvider = providers.find((provider) => provider.id === effectiveProviderId) ?? providers[0];
  const currentLabel = character?.name ?? activeWorldPack?.name ?? "未命名聊天";
  const currentSubtitle = character?.subtitle ?? activeWorldPack?.subtitle ?? "";
  const activeSummary = activeConversation?.summary;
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

  useEffect(() => {
    if (conversationId) {
      setActiveId(conversationId);
      return;
    }
    if (!conversations.some((conversation) => conversation.id === activeId)) {
      setActiveId(conversations[0]?.id ?? "");
    }
  }, [conversationId, conversations, activeId]);

  useEffect(() => {
    if (!showCreateModal) {
      setCreateMode(characters.length > 0 ? "character" : "world");
      setNewCharacterId(characters[0]?.id ?? "");
      setNewWorldPackId(worldPacks[0]?.id ?? "");
      setNewPresetId(presets.find((item) => item.active)?.id ?? presets[0]?.id ?? "");
    }
  }, [showCreateModal, characters, worldPacks, presets]);

  useEffect(() => {
    setProviderModels([]);
    setModelsNotice("");
  }, [effectiveProviderId, activeConversation?.id]);

  useEffect(() => {
    setModelDraft(effectiveModel);
  }, [effectiveModel, activeConversation?.id]);

  useEffect(() => {
    setTemperatureDraft(String(effectiveTemperature));
  }, [effectiveTemperature, activeConversation?.id]);

  useEffect(() => {
    setTopPDraft(String(effectiveTopP));
  }, [effectiveTopP, activeConversation?.id]);

  useEffect(() => {
    setMaxTokensDraft(String(effectiveMaxTokens));
  }, [effectiveMaxTokens, activeConversation?.id]);

  useEffect(() => {
    setFrequencyPenaltyDraft(String(effectiveFrequencyPenalty));
  }, [effectiveFrequencyPenalty, activeConversation?.id]);

  useEffect(() => {
    setPresencePenaltyDraft(String(effectivePresencePenalty));
  }, [effectivePresencePenalty, activeConversation?.id]);

  useEffect(() => {
    setPromptPrefixDraft(activeConversation?.promptPrefix ?? "");
    setPromptNotesDraft(activeConversation?.promptNotes ?? "");
    setPromptSuffixDraft(activeConversation?.promptSuffix ?? "");
  }, [activeConversation?.id, activeConversation?.promptPrefix, activeConversation?.promptNotes, activeConversation?.promptSuffix]);

  useEffect(() => {
    setSummaryDraft(activeSummary?.long ?? "");
  }, [activeSummary?.long, activeConversation?.id]);

  useEffect(() => {
    setMemoryDrafts(
      Object.fromEntries((activeMemoryItems ?? []).map((item) => [item.id, item.content]))
    );
  }, [activeConversation?.id, activeMemoryItems]);

  const recentConversations = useMemo(
    () =>
      conversations.slice().sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()),
    [conversations]
  );

  const messageAssets = assets.filter((asset) => asset.kind === "chat-image" || asset.kind === "background");
  const avatarAssets = assets.filter((asset) => asset.kind === "character-avatar" || asset.kind === "background");
  const backgroundAssets = assets.filter((asset) => asset.kind === "background" || asset.kind === "world-cover" || asset.kind === "chat-image");
  const [pendingAsset, setPendingAsset] = useState<Asset | null>(null);
  const [pendingConversationId, setPendingConversationId] = useState("");
  const [pendingMode, setPendingMode] = useState<"send" | "regenerate" | null>(null);
  const [optimisticUserMessage, setOptimisticUserMessage] = useState<Message | null>(null);

  const buildOutgoingContent = () => {
    const text = draft.trim();
    if (pendingAsset && text) {
      return `![asset:${pendingAsset.name}](${pendingAsset.url})\n${text}`;
    }
    if (pendingAsset) {
      return `![asset:${pendingAsset.name}](${pendingAsset.url})`;
    }
    return text;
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

  const visiblePickerAssets =
    assetTarget === "avatar" || assetTarget === "user-avatar"
      ? avatarAssets
      : assetTarget === "background"
        ? backgroundAssets
        : messageAssets;

  const displayMessages = useMemo(() => {
    if (!activeConversation) return [];

    let nextMessages = [...activeConversation.messages];

    if (
      optimisticUserMessage &&
      pendingConversationId === activeConversation.id &&
      pendingMode === "send" &&
      !nextMessages.some((message) => message.id === optimisticUserMessage.id)
    ) {
      nextMessages.push(optimisticUserMessage);
    }

    if (pendingConversationId === activeConversation.id && pendingMode === "regenerate") {
      for (let index = nextMessages.length - 1; index >= 0; index -= 1) {
        if (nextMessages[index].role === "assistant") {
          nextMessages.splice(index, 1);
          break;
        }
      }
    }

    if (sending && pendingConversationId === activeConversation.id) {
      nextMessages.push({
        id: "__assistant-pending__",
        role: "assistant",
        content: "",
        createdAt: new Date().toISOString()
      });
    }

    return nextMessages;
  }, [activeConversation, optimisticUserMessage, pendingConversationId, pendingMode, sending]);

  const formatUsageLine = (message: Message) => {
    const usage = message.usage;
    if (!usage) return "";
    const parts = [];
    if (usage.promptTokens) parts.push(`输入 ${usage.promptTokens}`);
    if (usage.completionTokens) parts.push(`输出 ${usage.completionTokens}`);
    if (usage.totalTokens) parts.push(`合计 ${usage.totalTokens} tokens`);
    return parts.join(" · ");
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if ((!draft.trim() && !pendingAsset) || !activeConversation || sending) return;

    setSending(true);
    setChatNotice("");
    const content = buildOutgoingContent();
    const temporaryUserMessage = {
      id: `pending-${Date.now()}`,
      role: "user" as const,
      content,
      createdAt: new Date().toISOString()
    };
    setPendingConversationId(activeConversation.id);
    setPendingMode("send");
    setOptimisticUserMessage(temporaryUserMessage);
    setDraft("");
    setPendingAsset(null);
    try {
      const result = await api.sendMessage(activeConversation.id, content);
      onConversationUpdate(result.conversation);
      setOptimisticUserMessage(null);
      setPendingMode(null);
      setPendingConversationId("");
    } catch (error) {
      setDraft(content);
      setChatNotice(error instanceof Error ? error.message : "发送失败");
      setOptimisticUserMessage(null);
      setPendingMode(null);
      setPendingConversationId("");
    } finally {
      setSending(false);
    }
  };

  const createConversation = async () => {
    const preset = presets.find((item) => item.id === newPresetId) ?? presets.find((item) => item.active) ?? presets[0];
    const selectedCharacterId = createMode === "character" ? newCharacterId : "";
    const selectedWorldPackId = createMode === "world" ? newWorldPackId : "";

    if (!selectedCharacterId && !selectedWorldPackId) return;

    const conversation = await api.createConversation({
      characterId: selectedCharacterId,
      worldPackId: selectedWorldPackId,
      preset
    });
    setShowCreateModal(false);
    setActiveId(conversation.id);
    navigate(`/chat/${conversation.id}`);
    await onRefresh();
  };

  const openConversation = (conversation: Conversation) => {
    if (selectionMode) {
      toggleConversationSelection(conversation.id);
      return;
    }
    setActiveId(conversation.id);
    navigate(`/chat/${conversation.id}`);
  };

  const startEdit = (message: Message) => {
    setEditingMessageId(message.id);
    setEditingContent(message.content);
  };

  const saveEdit = async () => {
    if (!activeConversation || !editingMessageId) return;
    const conversation = await api.editMessage(activeConversation.id, editingMessageId, editingContent);
    onConversationUpdate(conversation);
    setEditingMessageId(null);
    setEditingContent("");
  };

  const deleteMessage = async (messageId: string) => {
    if (!activeConversation) return;
    const conversation = await api.deleteMessage(activeConversation.id, messageId);
    onConversationUpdate(conversation);
  };

  const regenerate = async () => {
    if (!activeConversation || sending) return;
    setSending(true);
    setChatNotice("");
    setPendingConversationId(activeConversation.id);
    setPendingMode("regenerate");
    try {
      const result = await api.regenerate(activeConversation.id);
      onConversationUpdate(result.conversation);
    } catch (error) {
      setChatNotice(error instanceof Error ? error.message : "重生成失败");
    } finally {
      setPendingMode(null);
      setPendingConversationId("");
      setSending(false);
    }
  };

  const openPromptPreview = async () => {
    if (!activeConversation) return;
    setPromptPreview(await api.fetchConversationContext(activeConversation.id));
    setShowPrompt(true);
  };

  const exportConversation = async () => {
    if (!activeConversation) return;
    const baseName = (activeConversation.title || currentLabel || "conversation").trim() || "conversation";
    await api.exportConversation(activeConversation.id, `${baseName}.conversation.json`);
  };

  const importConversation = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const conversation = await api.importConversation(file);
      await onRefresh();
      setActiveId(conversation.id);
      navigate(`/chat/${conversation.id}`);
      setChatNotice(`已导入聊天「${conversation.title}」`);
    } catch (error) {
      setChatNotice(error instanceof Error ? error.message : "导入聊天失败");
    } finally {
      event.target.value = "";
    }
  };

  const updateConversationConfig = async (payload: Partial<Conversation>) => {
    if (!activeConversation) return;
    const updated = await api.updateConversation(activeConversation.id, payload);
    onConversationUpdate(updated);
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
    setChatNotice("已更新会话摘要");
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

  const saveMemoryItem = async (memoryItem: ConversationMemoryItem) => {
    if (!activeConversation) return;
    const content = (memoryDrafts[memoryItem.id] ?? memoryItem.content).trim();
    const updated = await api.updateConversationMemory(activeConversation.id, memoryItem.id, { content });
    onConversationUpdate(updated);
    setChatNotice("已更新记忆");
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
    setChatNotice("已删除记忆");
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

  const resetConversationModelConfig = async () => {
    if (!activeConversation || !activePreset) return;
    await updateConversationConfig({
      presetId: activePreset.id,
      providerId: activePreset.providerId ?? "",
      model: activePreset.model,
      temperature: activePreset.temperature,
      topP: activePreset.topP,
      maxTokens: activePreset.maxTokens,
      frequencyPenalty: activePreset.frequencyPenalty,
      presencePenalty: activePreset.presencePenalty
    });
  };

  const persistModelDraft = async () => {
    if (!activeConversation) return;
    const trimmed = modelDraft.trim();
    if (trimmed === effectiveModel) return;
    await updateConversationConfig({ model: trimmed });
  };

  const persistNumericConfig = async (
    field: "temperature" | "topP" | "maxTokens" | "frequencyPenalty" | "presencePenalty",
    draftValue: string,
    min: number,
    max: number,
    fallback: number
  ) => {
    if (!activeConversation) return;
    const numeric = Number(draftValue);
    const normalized = Number.isFinite(numeric) ? Math.min(max, Math.max(min, numeric)) : fallback;
    const currentValue =
      field === "temperature" ? effectiveTemperature :
      field === "topP" ? effectiveTopP :
      field === "maxTokens" ? effectiveMaxTokens :
      field === "frequencyPenalty" ? effectiveFrequencyPenalty :
      effectivePresencePenalty;
    if (normalized === currentValue) {
      if (field === "temperature") setTemperatureDraft(String(currentValue));
      if (field === "topP") setTopPDraft(String(currentValue));
      if (field === "maxTokens") setMaxTokensDraft(String(currentValue));
      if (field === "frequencyPenalty") setFrequencyPenaltyDraft(String(currentValue));
      if (field === "presencePenalty") setPresencePenaltyDraft(String(currentValue));
      return;
    }
    if (field === "temperature") setTemperatureDraft(String(normalized));
    if (field === "topP") setTopPDraft(String(normalized));
    if (field === "maxTokens") setMaxTokensDraft(String(normalized));
    if (field === "frequencyPenalty") setFrequencyPenaltyDraft(String(normalized));
    if (field === "presencePenalty") setPresencePenaltyDraft(String(normalized));
    await updateConversationConfig({ [field]: normalized } as Partial<Conversation>);
  };

  const openAssetPicker = (target: AssetTarget) => {
    setAssetTarget(target);
    setShowAssetPicker(true);
  };

  const uploadAssetForTarget = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const kind =
      assetTarget === "avatar" || assetTarget === "user-avatar"
        ? "character-avatar"
        : assetTarget === "background"
          ? "background"
          : "chat-image";
    const asset = await api.uploadAsset(file, kind);
    await onRefresh();

    if (assetTarget === "message") {
      setPendingAsset(asset);
    } else if (activeConversation) {
      const payload =
        assetTarget === "avatar"
          ? { customAvatarUrl: asset.url }
          : assetTarget === "user-avatar"
            ? { userAvatarUrl: asset.url }
            : { backgroundUrl: asset.url };
      const updated = await api.updateConversation(activeConversation.id, payload);
      onConversationUpdate(updated);
    }

    event.target.value = "";
  };

  const toggleConversationSelection = (conversationIdToToggle: string) => {
    setSelectedConversationIds((current) =>
      current.includes(conversationIdToToggle)
        ? current.filter((item) => item !== conversationIdToToggle)
        : [...current, conversationIdToToggle]
    );
  };

  const removeSelectedConversations = async () => {
    if (selectedConversationIds.length === 0) return;
    const confirmed = window.confirm(`删除已选中的 ${selectedConversationIds.length} 个聊天？`);
    if (!confirmed) return;

    const removedActive = activeConversation ? selectedConversationIds.includes(activeConversation.id) : false;
    const remaining = recentConversations.filter((item) => !selectedConversationIds.includes(item.id));

    for (const conversationItemId of selectedConversationIds) {
      await api.deleteConversation(conversationItemId);
    }

    setSelectionMode(false);
    setSelectedConversationIds([]);
    await onRefresh();

    if (removedActive) {
      navigate(remaining[0] ? `/chat/${remaining[0].id}` : "/chat");
    }
  };

  const renderConversationVisual = () => {
    if (activeConversation?.customAvatarUrl) {
      return <Avatar name={currentLabel} color={character?.avatarColor ?? "#7f95a1"} imageUrl={activeConversation.customAvatarUrl} />;
    }
    if (character) {
      return <Avatar name={character.name} color={character.avatarColor} imageUrl={character.avatarUrl} />;
    }
    if (activeWorldPack) {
      return (
        <div className="chat-cover-badge cover-art world">
          {activeWorldPack.coverUrl ? <img src={activeWorldPack.coverUrl} alt="" /> : <span>{activeWorldPack.name.slice(0, 1)}</span>}
        </div>
      );
    }
    return <Avatar name="?" color="#7f95a1" />;
  };

  const renderUserAvatar = () => (
    <Avatar name="我" color="#63786f" imageUrl={activeConversation?.userAvatarUrl} />
  );

  const hasActiveConversation = Boolean(activeConversation);

  return (
    <div className={`chat-layout${hideConversationPane ? " chat-hide-conversations" : ""}${hideContextPane ? " chat-hide-context" : ""}`}>
      <aside className="conversation-pane">
        <div className="pane-toolbar">
          {selectionMode ? (
            <>
              <button className="danger-button" onClick={removeSelectedConversations} disabled={selectedConversationIds.length === 0}>
                <Trash2 size={16} /> 删除选中
              </button>
              <button className="ghost-button" onClick={() => { setSelectionMode(false); setSelectedConversationIds([]); }}>
                取消
              </button>
            </>
          ) : (
            <>
              <input
                ref={conversationImportRef}
                className="hidden-input"
                type="file"
                accept=".json,application/json"
                onChange={importConversation}
              />
              <button className="ghost-button" onClick={() => conversationImportRef.current?.click()}>
                <Import size={16} /> 导入聊天
              </button>
              <button className="primary-button" onClick={() => setShowCreateModal(true)}>
                <Plus size={16} /> 新建聊天
              </button>
              <button className="icon-button" title="选择聊天" onClick={() => setSelectionMode(true)}>
                <SlidersHorizontal size={16} />
              </button>
            </>
          )}
        </div>

        <div className="conversation-list">
          {recentConversations.map((conversation) => (
            <button
              className={`conversation-item ${conversation.id === activeConversation?.id ? "active" : ""} ${selectedConversationIds.includes(conversation.id) ? "item-selected" : ""}`}
              key={conversation.id}
              onClick={() => openConversation(conversation)}
            >
              {selectionMode && (
                <span className={`selection-indicator ${selectedConversationIds.includes(conversation.id) ? "active" : ""}`}>
                  {selectedConversationIds.includes(conversation.id) && <Check size={14} />}
                </span>
              )}
              <span>{conversation.title}</span>
              <small>{formatTime(conversation.updatedAt)}</small>
            </button>
          ))}
        </div>
      </aside>

      <section
        className={`chat-main ${activeConversation?.backgroundUrl ? "chat-main-with-bg" : ""}`}
        style={activeConversation?.backgroundUrl ? { backgroundImage: `linear-gradient(rgb(247 251 252 / 0.9), rgb(247 251 252 / 0.9)), url(${activeConversation.backgroundUrl})` } : undefined}
      >
        {hasActiveConversation ? (
          <>
            <div className="chat-header">
              {renderConversationVisual()}
              <div>
                <h2>{currentLabel}</h2>
                <p>{currentSubtitle || "聊天记录"}</p>
              </div>
              <div className="chat-header-actions">
                <button
                  className="icon-button"
                  onClick={() => setHideConversationPane((current) => !current)}
                  title={hideConversationPane ? "显示聊天列表" : "隐藏聊天列表"}
                >
                  {hideConversationPane ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
                </button>
                <button
                  className="icon-button"
                  onClick={() => setHideContextPane((current) => !current)}
                  title={hideContextPane ? "显示设置栏" : "隐藏设置栏"}
                >
                  {hideContextPane ? <PanelRightOpen size={16} /> : <PanelRightClose size={16} />}
                </button>
                <button className="ghost-button" onClick={openPromptPreview}>
                  <Eye size={16} /> 上下文
                </button>
                <button className="ghost-button" onClick={exportConversation}>
                  <Download size={16} /> 导出聊天
                </button>
                <button className="ghost-button" onClick={regenerate} disabled={sending}>
                  <RefreshCcw size={16} /> 重生成
                </button>
              </div>
            </div>

            <div className="messages">
              {displayMessages.map((message) => (
                <article className={`message ${message.role}`} key={message.id}>
                  {message.role === "assistant" && renderConversationVisual()}
                  <div className="message-stack">
                    <div className="message-bubble">
                      {message.id === "__assistant-pending__" ? (
                        <div className="message-loading">
                          <LoaderCircle size={16} className="message-loading-icon" />
                          <span>正在生成回复...</span>
                        </div>
                      ) : editingMessageId === message.id ? (
                        <div className="message-editor">
                          <textarea value={editingContent} onChange={(event) => setEditingContent(event.target.value)} />
                          <div className="button-row">
                            <button className="primary-button" onClick={saveEdit}>保存</button>
                            <button className="ghost-button" onClick={() => setEditingMessageId(null)}>取消</button>
                          </div>
                        </div>
                      ) : (
                        (() => {
                          const parsed = parseMessageContent(message.content);
                          return (
                            <div className="message-content-stack">
                              {parsed.imageUrl && <img className="message-image" src={parsed.imageUrl} alt={parsed.imageName} />}
                              {parsed.text && (
                                message.role === "assistant"
                                  ? <RichText content={parsed.text} className="message-rich-text" />
                                  : <p>{parsed.text}</p>
                              )}
                              {!parsed.imageUrl && !parsed.text && (
                                message.role === "assistant"
                                  ? <RichText content={message.content} className="message-rich-text" />
                                  : <p>{message.content}</p>
                              )}
                            </div>
                          );
                        })()
                      )}
                    </div>
                    {message.id !== "__assistant-pending__" && editingMessageId !== message.id && (
                      <div className="message-meta">
                        <div className="message-usage">
                          {message.role === "assistant" && message.usage ? formatUsageLine(message) : ""}
                        </div>
                        <div className="message-tools">
                          <button onClick={() => startEdit(message)} title="编辑">
                            <Pencil size={14} />
                          </button>
                          <button onClick={() => deleteMessage(message.id)} title="删除">
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  {message.role === "user" && activeConversation?.showUserAvatar && renderUserAvatar()}
                </article>
              ))}
            </div>

            <form className="composer" onSubmit={handleSubmit}>
              <div className="composer-actions">
                <button type="button" className="icon-button" title="上传聊天图片" onClick={() => { setAssetTarget("message"); assetUploadRef.current?.click(); }}>
                  <Paperclip size={17} />
                </button>
                <button type="button" className="icon-button" title="插入聊天图片" onClick={() => openAssetPicker("message")}>
                  <ImagePlus size={17} />
                </button>
                <input
                  ref={assetUploadRef}
                  className="hidden-input"
                  type="file"
                  accept="image/*"
                  onChange={uploadAssetForTarget}
                />
              </div>
              <div className="composer-main">
                {pendingAsset && (
                  <div className="pending-asset-chip">
                    <img src={pendingAsset.url} alt={pendingAsset.name} />
                    <span>{pendingAsset.name}</span>
                    <button type="button" className="icon-button" onClick={() => setPendingAsset(null)} title="移除图片">
                      <X size={14} />
                    </button>
                  </div>
                )}
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder={pendingAsset ? "给这张图补一句说明..." : "输入消息..."}
                />
              </div>
              <button className="send-button" disabled={sending} title="发送">
                <Send size={18} />
              </button>
            </form>
            {chatNotice && <div className="chat-inline-notice">{chatNotice}</div>}
          </>
        ) : (
          <EmptyState title="还没有聊天记录。可以从角色卡、世界，或者这里的新建聊天开始。" />
        )}
      </section>

      <aside className="context-pane">
        {character && (
          <section>
            <h3>角色</h3>
            <div className="profile-mini">
              <Avatar name={character.name} color={character.avatarColor} imageUrl={character.avatarUrl} />
              <div>
                <strong>{character.name}</strong>
                <span>{character.description}</span>
              </div>
            </div>
          </section>
        )}

        {activeWorldPack && (
          <section>
            <h3>世界</h3>
            <div className="mini-row">
              <span>{activeWorldPack.name}</span>
              <small>{activeWorldPack.worldbookIds.length} 组设定</small>
            </div>
          </section>
        )}

        <section>
          <h3>设定</h3>
          {linkedWorldbooks.map((book) => (
            <div className="mini-row" key={book.id}>
              <span>{book.name}</span>
              <small>{book.entries.length} 条目</small>
            </div>
          ))}
          {linkedWorldbooks.length === 0 && <div className="empty-inline">暂无设定</div>}
        </section>

        <section>
          <h3>上下文</h3>
          <div className="mini-row">
            <span>摘要压缩</span>
            <small>{activeContextSettings.enableSummary ? "已启用" : "已关闭"}</small>
          </div>
          <label className="toggle-row">
            <span>启用摘要压缩</span>
            <input
              type="checkbox"
              checked={activeContextSettings.enableSummary}
              onChange={(event) => void updateContextSettings({ enableSummary: event.target.checked })}
              disabled={!activeConversation}
            />
          </label>
          <label className="toggle-row">
            <span>启用长期记忆</span>
            <input
              type="checkbox"
              checked={activeContextSettings.enableMemory}
              onChange={(event) => void updateContextSettings({ enableMemory: event.target.checked })}
              disabled={!activeConversation}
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
              disabled={!activeConversation}
            />
          </label>
          <div className="entry-stack compact">
            <article>
              <strong>当前摘要</strong>
              <textarea
                value={summaryDraft}
                onChange={(event) => setSummaryDraft(event.target.value)}
                placeholder="后台会自动维护摘要，你也可以手动调整。"
                disabled={!activeConversation}
              />
              <div className="button-row">
                <button className="ghost-button" type="button" onClick={() => setSummaryDraft(activeSummary?.long ?? "")} disabled={!activeConversation}>
                  重置
                </button>
                <button className="primary-button" type="button" onClick={() => void updateConversationSummary()} disabled={!activeConversation}>
                  保存摘要
                </button>
              </div>
            </article>
          </div>
        </section>

        <section>
          <h3>记忆</h3>
          {activeMemoryItems.length > 0 ? (
            <div className="entry-stack compact">
              {activeMemoryItems.map((memoryItem) => (
                <article key={memoryItem.id} className="memory-item-card">
                  <div className="mini-row">
                    <span>{memoryItem.type}</span>
                    <small>{memoryItem.scope === "global" ? "全局" : "会话"}</small>
                  </div>
                  <textarea
                    value={memoryDrafts[memoryItem.id] ?? memoryItem.content}
                    onChange={(event) => setMemoryDrafts((current) => ({ ...current, [memoryItem.id]: event.target.value }))}
                    disabled={!activeConversation}
                  />
                  <div className="button-row">
                    <button className="ghost-button" type="button" onClick={() => void saveMemoryItem(memoryItem)} disabled={!activeConversation}>
                      保存
                    </button>
                    <button className="ghost-button" type="button" onClick={() => void toggleMemoryItem(memoryItem, { pinned: !memoryItem.pinned })} disabled={!activeConversation}>
                      {memoryItem.pinned ? "取消置顶" : "置顶"}
                    </button>
                    <button className="ghost-button" type="button" onClick={() => void toggleMemoryItem(memoryItem, { disabled: !memoryItem.disabled })} disabled={!activeConversation}>
                      {memoryItem.disabled ? "启用" : "禁用"}
                    </button>
                    <button className="danger-button" type="button" onClick={() => void deleteMemoryItem(memoryItem)} disabled={!activeConversation}>
                      删除
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-inline">当前还没有长期记忆。</div>
          )}
        </section>

        <section>
          <h3>外观</h3>
          <div className="chat-appearance-preview">
            <div className="chat-appearance-avatar">
              {renderConversationVisual()}
              <span>角色头像</span>
            </div>
            <div className="chat-appearance-avatar">
              {renderUserAvatar()}
              <span>{activeConversation?.showUserAvatar ? "用户头像已显示" : "用户头像已隐藏"}</span>
            </div>
            <div className="chat-appearance-bg">
              {activeConversation?.backgroundUrl ? <img src={activeConversation.backgroundUrl} alt="聊天背景" /> : <div className="chat-appearance-bg-empty">未设定背景</div>}
            </div>
          </div>
          <div className="entry-stack compact">
            <label className="toggle-row">
              <span>显示用户头像</span>
              <input
                type="checkbox"
                checked={Boolean(activeConversation?.showUserAvatar)}
                onChange={(event) => activeConversation && updateConversationConfig({ showUserAvatar: event.target.checked })}
                disabled={!activeConversation}
              />
            </label>
            <button className="ghost-button" type="button" onClick={() => openAssetPicker("avatar")}>
              更换头像
            </button>
            <button className="ghost-button" type="button" onClick={() => { setAssetTarget("avatar"); assetUploadRef.current?.click(); }}>
              上传头像
            </button>
            <button
              className="ghost-button"
              type="button"
              onClick={() => activeConversation && updateConversationConfig({ customAvatarUrl: "" })}
              disabled={!activeConversation?.customAvatarUrl}
            >
              清除头像
            </button>
            <button className="ghost-button" type="button" onClick={() => openAssetPicker("user-avatar")}>
              选择用户头像
            </button>
            <button className="ghost-button" type="button" onClick={() => { setAssetTarget("user-avatar"); assetUploadRef.current?.click(); }}>
              上传用户头像
            </button>
            <button
              className="ghost-button"
              type="button"
              onClick={() => activeConversation && updateConversationConfig({ userAvatarUrl: "" })}
              disabled={!activeConversation?.userAvatarUrl}
            >
              清除用户头像
            </button>
            <button className="ghost-button" type="button" onClick={() => openAssetPicker("background")}>
              设定背景
            </button>
            <button className="ghost-button" type="button" onClick={() => { setAssetTarget("background"); assetUploadRef.current?.click(); }}>
              上传背景
            </button>
            <button
              className="ghost-button"
              type="button"
              onClick={() => activeConversation && updateConversationConfig({ backgroundUrl: "" })}
              disabled={!activeConversation?.backgroundUrl}
            >
              清除背景
            </button>
          </div>
        </section>

        <section>
          <h3>聊天提示词</h3>
          <div className="entry-stack compact">
            <label>
              前置词
              <textarea
                className="prompt-textarea"
                value={promptPrefixDraft}
                onChange={(event) => setPromptPrefixDraft(event.target.value)}
                onBlur={() => void updateConversationConfig({ promptPrefix: promptPrefixDraft })}
                disabled={!activeConversation}
              />
            </label>
            <label>
              提示词
              <textarea
                className="prompt-textarea prompt-textarea-main"
                value={promptNotesDraft}
                onChange={(event) => setPromptNotesDraft(event.target.value)}
                onBlur={() => void updateConversationConfig({ promptNotes: promptNotesDraft })}
                disabled={!activeConversation}
              />
            </label>
            <label>
              后置词
              <textarea
                className="prompt-textarea"
                value={promptSuffixDraft}
                onChange={(event) => setPromptSuffixDraft(event.target.value)}
                onBlur={() => void updateConversationConfig({ promptSuffix: promptSuffixDraft })}
                disabled={!activeConversation}
              />
            </label>
          </div>
        </section>

        <section>
          <h3>模型</h3>
          <div className="mini-row">
            <span>{activePreset?.name ?? "未配置"}</span>
            <small>{`${activeProvider?.name ?? "未选渠道"} · ${effectiveModel || "未填模型"}`}</small>
          </div>
          <label className="range-line">
            预设
            <select
              value={activeConversation?.presetId ?? activePreset?.id ?? ""}
              onChange={(event) => void applyPresetToConversation(event.target.value)}
              disabled={!activeConversation}
            >
              {presets.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>
          <label className="range-line">
            渠道
            <select
              value={effectiveProviderId}
              onChange={(event) => updateConversationConfig({ providerId: event.target.value })}
              disabled={!activeConversation}
            >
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
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void persistModelDraft();
                }
              }}
              placeholder="例如 gpt-5.4-mini"
              disabled={!activeConversation}
              list="conversation-model-options"
            />
          </label>
          {providerModels.length > 0 && (
            <label className="range-line">
              渠道模型
              <select
                value={providerModels.some((item) => item.id === effectiveModel) ? effectiveModel : ""}
                onChange={(event) => {
                  setModelDraft(event.target.value);
                  void updateConversationConfig({ model: event.target.value });
                }}
                disabled={!activeConversation}
              >
                <option value="">从已读取模型中选择</option>
                {providerModels.map((item) => (
                  <option key={item.id} value={item.id}>{item.label || item.id}</option>
                ))}
              </select>
            </label>
          )}
          <datalist id="conversation-model-options">
            {providerModels.map((item) => (
              <option key={item.id} value={item.id} />
            ))}
          </datalist>
          <div className="button-row">
            <button className="ghost-button" type="button" onClick={fetchConversationModels} disabled={!activeConversation || !activeProvider || loadingModels}>
              {loadingModels ? "读取中..." : "读取模型"}
            </button>
            <button className="ghost-button" type="button" onClick={resetConversationModelConfig} disabled={!activeConversation || !activePreset}>
              <ListRestart size={15} /> 重置为预设
            </button>
          </div>
          {modelsNotice && <div className="empty-inline">{modelsNotice}</div>}
          <label className="range-line">
            <div className="range-head">
              <span>温度</span>
              <strong>{effectiveTemperature.toFixed(2)}</strong>
            </div>
            <div className="range-control">
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={effectiveTemperature}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setTemperatureDraft(String(value));
                  void updateConversationConfig({ temperature: value });
                }}
                disabled={!activeConversation}
              />
              <input
                type="number"
                min="0"
                max="1"
                step="0.01"
                value={temperatureDraft}
                onChange={(event) => setTemperatureDraft(event.target.value)}
                onBlur={() => void persistNumericConfig("temperature", temperatureDraft, 0, 1, effectiveTemperature)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void persistNumericConfig("temperature", temperatureDraft, 0, 1, effectiveTemperature);
                  }
                }}
                disabled={!activeConversation}
              />
            </div>
          </label>
          <label className="range-line">
            <div className="range-head">
              <span>Top P</span>
              <strong>{effectiveTopP.toFixed(2)}</strong>
            </div>
            <div className="range-control">
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={effectiveTopP}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setTopPDraft(String(value));
                  void updateConversationConfig({ topP: value });
                }}
                disabled={!activeConversation}
              />
              <input
                type="number"
                min="0"
                max="1"
                step="0.01"
                value={topPDraft}
                onChange={(event) => setTopPDraft(event.target.value)}
                onBlur={() => void persistNumericConfig("topP", topPDraft, 0, 1, effectiveTopP)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void persistNumericConfig("topP", topPDraft, 0, 1, effectiveTopP);
                  }
                }}
                disabled={!activeConversation}
              />
            </div>
          </label>
          <label className="range-line">
            <div className="range-head">
              <span>最大回复长度</span>
              <strong>{effectiveMaxTokens}</strong>
            </div>
            <div className="range-control">
              <input
                type="range"
                min="128"
                max="8192"
                step="64"
                value={effectiveMaxTokens}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setMaxTokensDraft(String(value));
                  void updateConversationConfig({ maxTokens: value });
                }}
                disabled={!activeConversation}
              />
              <input
                type="number"
                min="128"
                max="8192"
                step="64"
                value={maxTokensDraft}
                onChange={(event) => setMaxTokensDraft(event.target.value)}
                onBlur={() => void persistNumericConfig("maxTokens", maxTokensDraft, 128, 8192, effectiveMaxTokens)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void persistNumericConfig("maxTokens", maxTokensDraft, 128, 8192, effectiveMaxTokens);
                  }
                }}
                disabled={!activeConversation}
              />
            </div>
          </label>
          <label className="range-line">
            <div className="range-head">
              <span>Frequency Penalty</span>
              <strong>{effectiveFrequencyPenalty.toFixed(2)}</strong>
            </div>
            <div className="range-control">
              <input
                type="range"
                min="-2"
                max="2"
                step="0.01"
                value={effectiveFrequencyPenalty}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setFrequencyPenaltyDraft(String(value));
                  void updateConversationConfig({ frequencyPenalty: value });
                }}
                disabled={!activeConversation}
              />
              <input
                type="number"
                min="-2"
                max="2"
                step="0.01"
                value={frequencyPenaltyDraft}
                onChange={(event) => setFrequencyPenaltyDraft(event.target.value)}
                onBlur={() => void persistNumericConfig("frequencyPenalty", frequencyPenaltyDraft, -2, 2, effectiveFrequencyPenalty)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void persistNumericConfig("frequencyPenalty", frequencyPenaltyDraft, -2, 2, effectiveFrequencyPenalty);
                  }
                }}
                disabled={!activeConversation}
              />
            </div>
          </label>
          <label className="range-line">
            <div className="range-head">
              <span>Presence Penalty</span>
              <strong>{effectivePresencePenalty.toFixed(2)}</strong>
            </div>
            <div className="range-control">
              <input
                type="range"
                min="-2"
                max="2"
                step="0.01"
                value={effectivePresencePenalty}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setPresencePenaltyDraft(String(value));
                  void updateConversationConfig({ presencePenalty: value });
                }}
                disabled={!activeConversation}
              />
              <input
                type="number"
                min="-2"
                max="2"
                step="0.01"
                value={presencePenaltyDraft}
                onChange={(event) => setPresencePenaltyDraft(event.target.value)}
                onBlur={() => void persistNumericConfig("presencePenalty", presencePenaltyDraft, -2, 2, effectivePresencePenalty)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void persistNumericConfig("presencePenalty", presencePenaltyDraft, -2, 2, effectivePresencePenalty);
                  }
                }}
                disabled={!activeConversation}
              />
            </div>
          </label>
        </section>
      </aside>

      {showCreateModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <section className="floating-detail create-chat-modal">
            <div className="detail-title">
              <div>
                <h2>新建聊天</h2>
              </div>
              <button className="icon-button" onClick={() => setShowCreateModal(false)} title="关闭">
                <X size={17} />
              </button>
            </div>

            <div className="choice-mode-tabs">
              <button
                className={createMode === "character" ? "active" : ""}
                onClick={() => setCreateMode("character")}
                disabled={characters.length === 0}
              >
                <Bot size={16} /> 角色卡
              </button>
              <button
                className={createMode === "world" ? "active" : ""}
                onClick={() => setCreateMode("world")}
                disabled={worldPacks.length === 0}
              >
                <Boxes size={16} /> 世界
              </button>
            </div>

            <div className="choice-grid">
              {createMode === "character" ? (
                characters.map((item) => (
                  <button
                    key={item.id}
                    className={`choice-card ${newCharacterId === item.id ? "active" : ""}`}
                    onClick={() => setNewCharacterId(item.id)}
                  >
                    <div className="collection-cover">
                      {item.avatarUrl ? (
                        <img src={item.avatarUrl} alt="" />
                      ) : (
                        <Avatar name={item.name} color={item.avatarColor} />
                      )}
                    </div>
                    <strong>{item.name}</strong>
                    <small>{item.subtitle || "角色卡"}</small>
                  </button>
                ))
              ) : (
                worldPacks.map((item) => (
                  <button
                    key={item.id}
                    className={`choice-card ${newWorldPackId === item.id ? "active" : ""}`}
                    onClick={() => setNewWorldPackId(item.id)}
                  >
                    <div className="collection-cover cover-art world">
                      {item.coverUrl ? <img src={item.coverUrl} alt="" /> : <span>{item.name.slice(0, 1)}</span>}
                    </div>
                    <strong>{item.name}</strong>
                    <small>{item.subtitle || "世界"}</small>
                  </button>
                ))
              )}
            </div>

            <div className="form-grid one create-chat-options">
              <label>
                模型
                <select value={newPresetId} onChange={(event) => setNewPresetId(event.target.value)}>
                  {presets.map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="detail-footer">
              <button className="ghost-button" onClick={() => setShowCreateModal(false)}>取消</button>
              <button
                className="primary-button"
                onClick={createConversation}
                disabled={createMode === "character" ? !newCharacterId : !newWorldPackId}
              >
                创建
              </button>
            </div>
          </section>
        </div>
      )}

      {showPrompt && promptPreview && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <section className="floating-detail prompt-modal">
            <div className="detail-title">
              <div>
                <h2>上下文</h2>
              </div>
              <button className="icon-button" onClick={() => setShowPrompt(false)} title="关闭">
                <X size={17} />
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
              <h3>注入记忆</h3>
              {promptPreview.memoryItemsUsed.length > 0 ? (
                promptPreview.memoryItemsUsed.map((item) => (
                  <article key={item.id}>
                    <strong>{item.type}</strong>
                    <span>{item.scope === "global" ? "全局记忆" : "会话记忆"}</span>
                    <p>{item.content}</p>
                  </article>
                ))
              ) : (
                <div className="empty-inline">当前没有注入长期记忆。</div>
              )}
            </div>

            <div className="prompt-section">
              <h3>会话摘要</h3>
              {promptPreview.summary?.long ? (
                <article>
                  <strong>{promptPreview.summary.short || "自动摘要"}</strong>
                  <span>{promptPreview.summary.updatedAt ? formatTime(promptPreview.summary.updatedAt) : "未记录时间"}</span>
                  <p>{promptPreview.summary.long}</p>
                </article>
              ) : (
                <div className="empty-inline">当前没有会话摘要。</div>
              )}
            </div>

            <div className="prompt-section">
              <h3>发送内容</h3>
              {promptPreview.messages.map((message, index) => (
                <article key={`${message.role}-${index}`}>
                  <strong>{message.role}</strong>
                  <p>{message.content}</p>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}

      <AssetPickerModal
        assets={visiblePickerAssets}
        isOpen={showAssetPicker}
        title={
          assetTarget === "avatar"
            ? "选择聊天头像"
            : assetTarget === "user-avatar"
              ? "选择用户头像"
              : assetTarget === "background"
                ? "选择聊天背景"
                : "选择聊天插图"
        }
        emptyText={
          assetTarget === "avatar" || assetTarget === "user-avatar"
            ? "还没有可用头像，可以直接在聊天页上传。"
            : assetTarget === "background"
              ? "还没有可用背景，可以直接在聊天页上传。"
              : "还没有可用聊天插图，可以直接在聊天页上传。"
        }
        onClose={() => setShowAssetPicker(false)}
        onSelect={(asset) => {
          if (assetTarget === "message") {
            setPendingAsset(asset);
          } else if (activeConversation) {
            void updateConversationConfig(
              assetTarget === "avatar"
                ? { customAvatarUrl: asset.url }
                : assetTarget === "user-avatar"
                  ? { userAvatarUrl: asset.url }
                  : { backgroundUrl: asset.url }
            );
          }
          setShowAssetPicker(false);
        }}
      />
    </div>
  );
}
