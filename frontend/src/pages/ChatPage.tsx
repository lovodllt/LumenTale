import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  Eye,
  Image,
  LoaderCircle,
  ListRestart,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Paperclip,
  RefreshCcw,
  Send,
  Trash2,
  X
} from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { TooltipLabel } from "../components/TooltipLabel";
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
import { modelParameterHelp } from "../lib/modelParameterHelp";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";
import { AssetPickerModal } from "../components/AssetPickerModal";
import { RichText } from "../components/RichText";
import { formatTime } from "../lib/format";
import { Avatar, EmptyState } from "../components/Shell";
import { conversationRoute, readRememberedConversationId, rememberConversationId } from "../lib/runtime";
import { RuntimeIframe } from "../components/RuntimeIframe";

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

type AssetTarget = "message" | "avatar" | "background" | "user-avatar";
type InspectorView = "context" | "memory" | "appearance" | "model" | "prompt";

type ParsedRenderBlock = {
  text: string;
  renderHtml: string | null;
};

const renderBlockPattern = /```lumentale-render\s*([\s\S]*?)```/i;

const parseRenderBlock = (content: string): ParsedRenderBlock => {
  const match = content.match(renderBlockPattern);
  if (!match) {
    return { text: content, renderHtml: null };
  }

  const rawPayload = String(match[1] ?? "").trim();
  let renderHtml: string | null = null;
  try {
    const parsed = JSON.parse(rawPayload);
    renderHtml = typeof parsed?.html === "string" ? parsed.html : null;
  } catch {
    renderHtml = null;
  }

  return {
    text: content.replace(renderBlockPattern, "").trim(),
    renderHtml
  };
};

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
  const composerPresetRef = useRef<HTMLDivElement>(null);
  const latestConversationRef = useRef<Conversation | undefined>(undefined);
  const [activeId, setActiveId] = useState(conversationId ?? "");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [chatNotice, setChatNotice] = useAutoDismissMessage();
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState("");
  const [promptPreview, setPromptPreview] = useState<PromptPreview | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState("");
  const [showAssetPicker, setShowAssetPicker] = useState(false);
  const [showPresetPicker, setShowPresetPicker] = useState(false);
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
  const [hideContextPane, setHideContextPane] = useState(true);
  const [inspectorView, setInspectorView] = useState<InspectorView>("context");
  const [memoryDrafts, setMemoryDrafts] = useState<Record<string, string>>({});

  const activeConversation =
    conversations.find((conversation) => conversation.id === (conversationId ?? activeId));
  const sortedConversations = useMemo(
    () =>
      conversations
        .slice()
        .sort((left, right) => new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime()),
    [conversations]
  );
  const character = characters.find((item) => item.id === activeConversation?.characterId);
  const activeWorldPack = worldPacks.find((pack) => pack.id === activeConversation?.worldPackId);
  const linkedWorldbookIds = new Set(activeWorldPack?.worldbookIds ?? []);
  const linkedWorldbooks = worldbooks.filter((book) => linkedWorldbookIds.has(book.id));
  const activePreset =
    presets.find((preset) => preset.id === activeConversation?.presetId) ??
    presets.find((preset) => preset.active) ??
    presets[0];
  const enabledProviderIds = useMemo(
    () => new Set(providers.filter((provider) => provider.enabled).map((provider) => provider.id)),
    [providers]
  );
  const enabledProviderNames = useMemo(
    () => new Set(providers.filter((provider) => provider.enabled).map((provider) => provider.name)),
    [providers]
  );
  const enabledComposerPresets = useMemo(
    () =>
      presets.filter((preset) =>
        preset.providerId ? enabledProviderIds.has(preset.providerId) : enabledProviderNames.has(preset.providerName)
      ),
    [enabledProviderIds, enabledProviderNames, presets]
  );
  const activeComposerPresetId = activeConversation?.presetId ?? activePreset?.id ?? "";
  const effectiveProviderId = activeConversation?.providerId || activePreset?.providerId || "";
  const effectiveModel = activeConversation?.model || activePreset?.model || "";
  const effectiveTemperature = activeConversation?.temperature ?? activePreset?.temperature ?? 0.7;
  const effectiveTopP = activeConversation?.topP ?? activePreset?.topP ?? 0.9;
  const effectiveMaxTokens = activeConversation?.maxTokens ?? activePreset?.maxTokens ?? 1024;
  const effectiveFrequencyPenalty = activeConversation?.frequencyPenalty ?? activePreset?.frequencyPenalty ?? 0;
  const effectivePresencePenalty = activeConversation?.presencePenalty ?? activePreset?.presencePenalty ?? 0;
  const activeProvider = providers.find((provider) => provider.id === effectiveProviderId) ?? providers[0];
  const imageGenerationEnabled = activeConversation?.imageGenerationEnabled === true;
  const currentSourceLabel = character?.name ?? activeWorldPack?.name ?? "空白聊天";
  const currentSourceSubtitle = character?.subtitle ?? activeWorldPack?.subtitle ?? "";
  const currentConversationTitle = activeConversation?.title?.trim() || currentSourceLabel;
  const currentConversationSubtitle =
    currentConversationTitle !== currentSourceLabel
      ? currentSourceLabel
      : currentSourceSubtitle || (character ? "角色聊天" : activeWorldPack ? "世界聊天" : "空白聊天");
  const runtime = activeWorldPack?.runtime ?? character?.runtime;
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
  const chatRuntimeRender = runtime?.runtimeChatRender;
  const useSceneRuntimeLayer = Boolean(
    chatRuntimeRender?.enabled &&
    chatRuntimeRender?.shellEntryHtml &&
    (chatRuntimeRender.placement ?? "scene-layer") === "scene-layer"
  );
  const chatSceneImageUrl =
    useSceneRuntimeLayer
      ? ""
      : activeConversation?.backgroundUrl ||
        runtime?.runtimeAssets?.backgroundUrl ||
        runtime?.runtimeAssets?.stageImageUrl ||
        "";
  const hasPageSceneLayer = useSceneRuntimeLayer || Boolean(chatSceneImageUrl);
  const chatScenePayload = useMemo(
    () => ({
      protocol: "render-block-v1",
      conversationId: activeConversation?.id ?? "",
      card: activeWorldPack
        ? {
            type: "worldpack",
            id: activeWorldPack.id,
            name: activeWorldPack.name,
            subtitle: activeWorldPack.subtitle,
            description: activeWorldPack.description
          }
        : character
          ? {
              type: "character",
              id: character.id,
              name: character.name,
              subtitle: character.subtitle,
              description: character.description
            }
          : null,
      runtime,
      conversation: activeConversation
        ? {
            id: activeConversation.id,
              title: activeConversation.title,
            backgroundUrl: activeConversation.backgroundUrl ?? "",
            runtimeState: activeConversation.runtimeState,
            messages: activeConversation.messages
          }
        : null
    }),
    [activeConversation, activeWorldPack, character, runtime]
  );

  useEffect(() => {
    if (conversationId) {
      setActiveId(conversationId);
      return;
    }
    const rememberedId = readRememberedConversationId();
    const fallbackConversation = conversations
      .slice()
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];
    const rememberedConversation =
      conversations.find((conversation) => conversation.id === rememberedId) ??
      fallbackConversation;

    if (rememberedConversation) {
      setActiveId(rememberedConversation.id);
      navigate(conversationRoute(rememberedConversation, characters, worldPacks), { replace: true });
      return;
    }

    if (activeId && !conversations.some((conversation) => conversation.id === activeId)) {
      setActiveId("");
    }
  }, [conversationId, conversations, activeId, navigate, characters, worldPacks]);

  useEffect(() => {
    if (activeConversation?.id) {
      rememberConversationId(activeConversation.id);
    }
  }, [activeConversation?.id]);

  useEffect(() => {
    latestConversationRef.current = activeConversation;
  }, [activeConversation]);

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

  useEffect(() => {
    if (!showPresetPicker) return undefined;

    const handlePointerDown = (event: PointerEvent) => {
      if (!composerPresetRef.current?.contains(event.target as Node)) {
        setShowPresetPicker(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowPresetPicker(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [showPresetPicker]);

  useEffect(() => {
    setShowPresetPicker(false);
  }, [activeConversation?.id]);

  const avatarAssets = assets.filter((asset) => asset.kind === "character-avatar" || asset.kind === "background");
  const backgroundAssets = assets.filter((asset) => asset.kind === "background" || asset.kind === "world-cover" || asset.kind === "chat-image");
  const [pendingAsset, setPendingAsset] = useState<Asset | null>(null);
  const [pendingConversationId, setPendingConversationId] = useState("");
  const [pendingMode, setPendingMode] = useState<"send" | "regenerate" | null>(null);
  const [optimisticUserMessage, setOptimisticUserMessage] = useState<Message | null>(null);
  const latestUserMessageId = useMemo(() => {
    if (!activeConversation) return "";
    for (let index = activeConversation.messages.length - 1; index >= 0; index -= 1) {
      if (activeConversation.messages[index].role === "user") {
        return activeConversation.messages[index].id;
      }
    }
    return "";
  }, [activeConversation]);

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
    assetTarget === "avatar" || assetTarget === "user-avatar" ? avatarAssets : backgroundAssets;

  const displayMessages = useMemo(() => {
    if (!activeConversation) return [];

    let nextMessages = [...activeConversation.messages];
    let latestPersistedUserContent = "";
    for (let index = nextMessages.length - 1; index >= 0; index -= 1) {
      if (nextMessages[index].role === "user") {
        latestPersistedUserContent = nextMessages[index].content;
        break;
      }
    }

    if (
      optimisticUserMessage &&
      pendingConversationId === activeConversation.id &&
      pendingMode === "send" &&
      !nextMessages.some((message) => message.id === optimisticUserMessage.id) &&
      latestPersistedUserContent !== optimisticUserMessage.content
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
  const latestAssistantMessageId = useMemo(() => {
    if (!activeConversation) return "";
    for (let index = activeConversation.messages.length - 1; index >= 0; index -= 1) {
      if (activeConversation.messages[index].role === "assistant") {
        return activeConversation.messages[index].id;
      }
    }
    return "";
  }, [activeConversation]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if ((!draft.trim() && !pendingAsset) || !activeConversation || sending) return;
    if (imageGenerationEnabled && !draft.trim()) {
      setChatNotice("生图模型需要文字提示词");
      return;
    }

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

  const startEdit = (message: Message) => {
    setEditingMessageId(message.id);
    setEditingContent(message.content);
  };

  const saveEdit = async () => {
    if (!activeConversation || !editingMessageId) return;
    const targetMessage = activeConversation.messages.find((message) => message.id === editingMessageId);
    if (!targetMessage) return;
    const trimmedContent = editingContent.trim();
    if (!trimmedContent) {
      setChatNotice("消息内容不能为空");
      return;
    }

    const isLatestUserMessage = targetMessage.role === "user" && targetMessage.id === latestUserMessageId;
    const conversation = await api.editMessage(activeConversation.id, editingMessageId, trimmedContent);
    onConversationUpdate(conversation);
    setEditingMessageId(null);
    setEditingContent("");

    if (isLatestUserMessage) {
      setSending(true);
      setChatNotice("");
      setPendingConversationId(activeConversation.id);
      setPendingMode("regenerate");
      try {
        const result = await api.regenerate(activeConversation.id);
        onConversationUpdate(result.conversation);
      } catch (error) {
        setChatNotice(error instanceof Error ? error.message : "重新生成失败");
      } finally {
        setPendingMode(null);
        setPendingConversationId("");
        setSending(false);
      }
      return;
    }

    setChatNotice(targetMessage.role === "assistant" ? "已更新回复，后续上下文将按新内容继续" : "已更新消息");
  };

  const deleteMessage = async (messageId: string) => {
    if (!activeConversation) return;
    const conversation = await api.deleteMessage(activeConversation.id, messageId);
    onConversationUpdate(conversation);
  };

  const openConversation = (conversation: Conversation) => {
    setActiveId(conversation.id);
    navigate(conversationRoute(conversation, characters, worldPacks));
  };

  const createBlankConversation = async () => {
    const conversation = await api.createConversation({ title: "空白聊天" });
    onConversationUpdate(conversation);
    await onRefresh();
    setActiveId(conversation.id);
    navigate(conversationRoute(conversation, characters, worldPacks));
  };

  const renameConversation = async () => {
    if (!activeConversation) return;
    const nextTitle = window.prompt("输入新的聊天名称", activeConversation.title);
    if (!nextTitle || nextTitle.trim() === activeConversation.title) return;
    const updated = await api.updateConversation(activeConversation.id, { title: nextTitle.trim() });
    onConversationUpdate(updated);
    setChatNotice("已重命名聊天");
  };

  const deleteConversation = async () => {
    if (!activeConversation) return;
    const confirmed = window.confirm(`删除聊天「${currentConversationTitle}」？`);
    if (!confirmed) return;
    await api.deleteConversation(activeConversation.id);
    await onRefresh();
    setChatNotice("已删除聊天");

    const remainingConversations = sortedConversations.filter((conversation) => conversation.id !== activeConversation.id);
    const nextConversation = remainingConversations[0];
    if (nextConversation) {
      setActiveId(nextConversation.id);
      navigate(conversationRoute(nextConversation, characters, worldPacks), { replace: true });
      return;
    }

    setActiveId("");
    navigate("/chat", { replace: true });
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
    const baseName = currentConversationTitle.trim() || "conversation";
    await api.exportConversation(activeConversation.id, `${baseName}.conversation.json`);
  };

  const updateConversationConfig = async (payload: Partial<Conversation>) => {
    if (!activeConversation) return;
    const updated = await api.updateConversation(activeConversation.id, payload);
    const latestConversation = latestConversationRef.current;
    if (latestConversation?.id === updated.id && updated.messages.length < latestConversation.messages.length) {
      onConversationUpdate({
        ...updated,
        messages: latestConversation.messages
      });
      return;
    }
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

  const toggleImageGenerationMode = async () => {
    if (!activeConversation) return;
    if (!effectiveModel) {
      setChatNotice("请先选择预设模型");
      return;
    }
    const nextEnabled = !imageGenerationEnabled;
    if (nextEnabled) {
      setPendingAsset(null);
    }
    setShowPresetPicker(false);
    const updated = await api.updateConversation(activeConversation.id, {
      imageGenerationEnabled: nextEnabled
    });
    onConversationUpdate(updated);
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

  const renderConversationVisual = () => {
    if (activeConversation?.customAvatarUrl) {
      return <Avatar name={currentConversationTitle} color={character?.avatarColor ?? "#7f95a1"} imageUrl={activeConversation.customAvatarUrl} />;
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
  const conversationStats = [
    { label: "消息", value: activeConversation?.messages.length ?? 0 },
    { label: "记忆", value: activeMemoryItems.length },
    { label: "设定", value: linkedWorldbooks.length }
  ];
  const contextMessages = promptPreview?.messages ?? [];
  const promptSummaryText = activeSummary?.short?.trim() || (activeSummary?.long ? "已有摘要" : "未生成");

  return (
    <div className={`chat-layout${hideConversationPane ? " chat-hide-conversations" : ""}${hideContextPane ? " chat-hide-context" : ""}`}>
      <aside className="conversation-pane">
        <div className="conversation-pane-shell">
          <div className="pane-heading">
            <div>
              <h2>聊天</h2>
            </div>
            <div className="button-row">
              <button className="ghost-button" type="button" onClick={() => void createBlankConversation()}>
                新建空聊天
              </button>
              <button
                className="icon-button pane-collapse-button"
                onClick={() => setHideConversationPane((current) => !current)}
                title={hideConversationPane ? "显示会话栏" : "隐藏会话栏"}
              >
                {hideConversationPane ? <PanelRightOpen size={16} /> : <PanelRightClose size={16} />}
              </button>
            </div>
          </div>

          <div className="conversation-list">
            {sortedConversations.length > 0 ? (
              sortedConversations.map((conversation) => {
                const conversationCharacter = characters.find((item) => item.id === conversation.characterId);
                const conversationWorldPack = worldPacks.find((item) => item.id === conversation.worldPackId);
                const conversationLabel = conversationCharacter?.name ?? conversationWorldPack?.name ?? "空白聊天";
                const conversationTitle = conversation.title?.trim() || conversationLabel;
                const conversationSubtitle =
                  conversationTitle !== conversationLabel
                    ? conversationLabel
                    : conversationWorldPack
                      ? "世界包聊天"
                      : conversationCharacter
                        ? "角色聊天"
                        : "空白聊天";
                return (
                  <button
                    key={conversation.id}
                    type="button"
                    className={`conversation-item${conversation.id === activeConversation?.id ? " active" : ""}`}
                    onClick={() => openConversation(conversation)}
                  >
                    <strong className="conversation-item-title">{conversationTitle}</strong>
                    <span className="conversation-item-subtitle">{conversationSubtitle}</span>
                    <span className="conversation-item-meta">
                      <span>{`${conversation.messages.length} 条消息`}</span>
                      <span>{formatTime(conversation.updatedAt)}</span>
                    </span>
                  </button>
                );
              })
            ) : (
              <div className="empty-inline">当前还没有可用聊天。</div>
            )}
          </div>
        </div>
      </aside>

      <section className="chat-main">
        <div className="chat-scene-layer" aria-hidden="true">
          {useSceneRuntimeLayer ? (
            <RuntimeIframe
              className="chat-scene-frame"
              src={chatRuntimeRender?.shellEntryHtml}
              protocol="render-block-v1"
              payload={chatScenePayload}
              title={`${currentConversationTitle} 聊天场景`}
            />
          ) : chatSceneImageUrl ? (
            <div
              className="chat-scene-image"
              style={{ backgroundImage: `url(${chatSceneImageUrl})` }}
            />
          ) : (
            <div className="chat-scene-fallback" />
          )}
          <div className="chat-scene-scrim" />
        </div>
        <div className="chat-main-shell">
        {hasActiveConversation ? (
          <>
            <div className="chat-header">
              <div className="chat-header-main">
                {renderConversationVisual()}
                <div className="chat-title-block">
                  <h2>{currentConversationTitle}</h2>
                </div>
              </div>
              <div className="chat-header-stats">
                {conversationStats.map((item) => (
                  <div key={item.label} className="chat-header-stat">
                    <span>{item.label}</span>
                    <strong>{item.value}</strong>
                  </div>
                ))}
              </div>
              <div className="chat-header-actions">
                <button
                  className="icon-button"
                  onClick={() => setHideConversationPane((current) => !current)}
                  title={hideConversationPane ? "显示会话栏" : "隐藏会话栏"}
                >
                  {hideConversationPane ? <PanelRightOpen size={16} /> : <PanelRightClose size={16} />}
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
                <button className="ghost-button" onClick={renameConversation} disabled={!activeConversation}>
                  <Pencil size={16} /> 重命名
                </button>
                <button className="ghost-button" onClick={exportConversation} disabled={!activeConversation}>
                  <Download size={16} /> 导出
                </button>
                <button className="danger-button" onClick={deleteConversation} disabled={!activeConversation}>
                  <Trash2 size={16} /> 删除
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
                          <span>{imageGenerationEnabled ? "正在生成图片..." : "正在生成回复..."}</span>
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
                          const renderBlock = message.role === "assistant" ? parseRenderBlock(parsed.text || message.content) : null;
                          const messageText = renderBlock ? renderBlock.text : parsed.text;
                          return (
                            <div className="message-content-stack">
                              {parsed.imageUrl && <img className="message-image" src={parsed.imageUrl} alt={parsed.imageName} />}
                              {messageText && (
                                message.role === "assistant"
                                  ? <RichText content={messageText} className="message-rich-text" />
                                  : <p>{messageText}</p>
                              )}
                              {!parsed.imageUrl && !messageText && (
                                message.role === "assistant"
                                  ? <RichText content={message.content} className="message-rich-text" />
                                  : <p>{message.content}</p>
                              )}
                              {message.role === "assistant" && renderBlock?.renderHtml && !hasPageSceneLayer && (
                                <div className="message-render-surface">
                                  <RuntimeIframe
                                    className="message-render-frame"
                                    src={runtime?.runtimeChatRender?.shellEntryHtml}
                                    protocol="render-block-v1"
                                    payload={{ html: renderBlock.renderHtml }}
                                    title="消息渲染"
                                  />
                                </div>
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
                          {(message.role === "assistant" || message.id === latestUserMessageId) && (
                            <button onClick={() => startEdit(message)} title="编辑">
                              <Pencil size={14} />
                            </button>
                          )}
                          {message.role === "assistant" && message.id === latestAssistantMessageId && (
                            <button onClick={() => regenerate()} title="重新生成" disabled={sending}>
                              <RefreshCcw size={14} />
                            </button>
                          )}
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
                <button
                  type="button"
                  className="icon-button"
                  title={imageGenerationEnabled ? "文生图模式下不支持上传聊天图片" : "上传聊天图片"}
                  disabled={imageGenerationEnabled}
                  onClick={() => { setAssetTarget("message"); assetUploadRef.current?.click(); }}
                >
                  <Paperclip size={17} />
                </button>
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
                  placeholder={
                    imageGenerationEnabled
                      ? "输入生图提示词..."
                      : pendingAsset
                        ? "给这张图补一句说明..."
                        : "输入消息..."
                  }
                />
              </div>
              <div className="composer-preset-shell" ref={composerPresetRef}>
                <div className="composer-preset-controls">
                  <button
                    type="button"
                    className={`composer-preset-button${showPresetPicker ? " active" : ""}`}
                    title={enabledComposerPresets.length > 0 ? activePreset?.name ?? "选择预设" : "没有可用预设"}
                    disabled={enabledComposerPresets.length === 0}
                    onClick={() => setShowPresetPicker((current) => !current)}
                  >
                    <span>{enabledComposerPresets.length > 0 ? activePreset?.name ?? "选择预设" : "无预设"}</span>
                  </button>
                  <span
                    className="button-tooltip-anchor"
                    data-tooltip="文生图，需当前预设支持文生图"
                  >
                    <button
                      type="button"
                      className={`icon-button composer-image-mode-button${imageGenerationEnabled ? " active" : ""}`}
                      aria-label="文生图，需当前预设支持文生图"
                      aria-pressed={imageGenerationEnabled}
                      onClick={() => void toggleImageGenerationMode()}
                    >
                      <Image size={16} />
                    </button>
                  </span>
                </div>
                {showPresetPicker && (
                  <div className="composer-preset-popover" role="listbox" aria-label="预设列表">
                    {enabledComposerPresets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={`composer-preset-item${preset.id === activeComposerPresetId ? " active" : ""}`}
                        onClick={() => {
                          setShowPresetPicker(false);
                          void applyPresetToConversation(preset.id);
                        }}
                      >
                        <span>{preset.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button className="send-button" disabled={sending} title="发送">
                <Send size={18} />
              </button>
            </form>
            {chatNotice && <div className="chat-inline-notice">{chatNotice}</div>}
          </>
        ) : (
          <div className="chat-empty-state">
            <EmptyState title="新建空聊天，或从角色卡、世界页进入已有会话。" />
            <button className="primary-button" type="button" onClick={() => void createBlankConversation()}>
              新建空聊天
            </button>
          </div>
        )}
        </div>
      </section>

      <aside className="context-pane">
        <div className="context-pane-shell">
          <div className="pane-heading context-pane-heading">
              <div>
                <h2>检查栏</h2>
              </div>
              <button
                className="icon-button pane-collapse-button"
                onClick={() => setHideContextPane((current) => !current)}
                title={hideContextPane ? "显示设置栏" : "隐藏设置栏"}
              >
                {hideContextPane ? <PanelRightOpen size={16} /> : <PanelRightClose size={16} />}
              </button>
          </div>

          <div className="drawer-tabs" role="tablist" aria-label="聊天检查栏">
            {[
              ["context", "上下文"],
              ["memory", "记忆"],
              ["appearance", "外观"],
              ["model", "模型"],
              ["prompt", "提示词"]
            ].map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={inspectorView === value ? "active" : ""}
                onClick={() => setInspectorView(value as InspectorView)}
              >
                {label}
              </button>
            ))}
          </div>

          {inspectorView === "context" && (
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
          )}
          {inspectorView === "memory" && (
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
          )}

          {inspectorView === "appearance" && (
            <section>
              <h3>外观</h3>
              <div className="entry-stack compact">
                <div className="mini-row">
                  <span>角色头像</span>
                  <small>{activeConversation?.customAvatarUrl ? "已覆盖" : "跟随卡片"}</small>
                </div>
                <div className="mini-row">
                  <span>用户头像</span>
                  <small>{activeConversation?.userAvatarUrl ? "已设置" : "未设置"}</small>
                </div>
                <div className="mini-row">
                  <span>背景图</span>
                  <small>{activeConversation?.backgroundUrl ? "已设置" : "未设置"}</small>
                </div>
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
          )}

          {inspectorView === "prompt" && (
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
          )}

          {inspectorView === "model" && (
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
                  <TooltipLabel label="温度" tooltip={modelParameterHelp.temperature} />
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
                  <TooltipLabel label="Top P" tooltip={modelParameterHelp.topP} />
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
                  <TooltipLabel label="最大回复长度" tooltip={modelParameterHelp.maxTokens} />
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
                  <TooltipLabel label="频率惩罚" tooltip={modelParameterHelp.frequencyPenalty} />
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
                  <TooltipLabel label="存在惩罚" tooltip={modelParameterHelp.presencePenalty} />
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
          )}
        </div>
      </aside>

      {showPrompt && promptPreview && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <section className="floating-detail prompt-modal">
            <div className="detail-title">
              <div>
                <h2>本轮上下文检查</h2>
              </div>
              <button className="icon-button" onClick={() => setShowPrompt(false)} title="关闭">
                <X size={17} />
              </button>
            </div>

            <div className="prompt-summary">
              <article>
                <span>已用输入</span>
                <strong>{promptPreview.budget.usedInputTokens}</strong>
                <small>{`目标预算 ${promptPreview.budget.targetInputBudget} tokens`}</small>
              </article>
              <article>
                <span>命中设定</span>
                <strong>{promptPreview.activeEntries.length}</strong>
                <small>{`长期记忆命中 ${promptPreview.memoryItemsUsed.length} 条`}</small>
              </article>
              <article>
                <span>会话摘要</span>
                <strong>{activeSummary?.long ? "已启用" : "未启用"}</strong>
                <small>{promptSummaryText}</small>
              </article>
            </div>

            <div className="prompt-modal-body">
              <div className="prompt-section">
                <div className="prompt-section-heading">
                  <h3>上下文预算</h3>
                </div>
                <article>
                  <strong>{`${promptPreview.budget.usedInputTokens} / ${promptPreview.budget.targetInputBudget} tokens`}</strong>
                  <span>{`窗口估算 ${promptPreview.budget.contextWindowEstimate} · 预留输出 ${promptPreview.budget.reservedOutputBudget}`}</span>
                  <div className="context-budget-bar" aria-hidden="true">
                    <div className="context-budget-fill" style={{ width: `${promptBudgetRatio}%` }} />
                  </div>
                  <p>{`窗口估算 = max(最大回复长度 × 4, 1024)。默认把其中约 60% 留给输入，并额外预留 ${promptPreview.budget.reservedOutputBudget} tokens 给回复。本轮已裁掉 ${promptPreview.droppedMessageCount} 条历史消息。`}</p>
                </article>
              </div>

              <div className="prompt-section">
                <div className="prompt-section-heading">
                  <h3>实际发送内容</h3>
                </div>
                {contextMessages.map((message, index) => (
                  <article key={`${message.role}-${index}`} className={`prompt-message-card ${message.role}`}>
                    <p>{message.content}</p>
                  </article>
                ))}
              </div>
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
              : "选择聊天背景"
        }
        emptyText={
          assetTarget === "avatar" || assetTarget === "user-avatar"
            ? "还没有可用头像，可以直接在聊天页上传。"
            : "还没有可用背景，可以直接在聊天页上传。"
        }
        onClose={() => setShowAssetPicker(false)}
        onSelect={(asset) => {
          if (activeConversation) {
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
      <input
        ref={assetUploadRef}
        className="hidden-input"
        type="file"
        accept="image/*"
        onChange={uploadAssetForTarget}
      />
    </div>
  );
}
