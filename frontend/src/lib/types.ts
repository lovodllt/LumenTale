export type Character = {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  personality: string;
  scenario: string;
  promptPrefix?: string;
  promptNotes?: string;
  promptSuffix?: string;
  firstMessage: string;
  exampleDialog: string;
  tags: string[];
  avatarColor: string;
  avatarUrl?: string;
  defaultConversationConfig?: ConversationConfigTemplate;
  runtime?: RuntimePresentationConfig;
  source?: SourceInfo;
  createdAt: string;
  updatedAt: string;
};

export type SourceInfo = {
  name: string;
  url: string;
  license?: string;
  localPath?: string;
  localPathRelative?: string;
};

export type WorldbookEntry = {
  id: string;
  title: string;
  keys: string[];
  content: string;
  priority: number;
  enabled: boolean;
  position: string;
};

export type Worldbook = {
  id: string;
  name: string;
  description: string;
  entries: WorldbookEntry[];
  source?: SourceInfo;
  createdAt: string;
  updatedAt: string;
};

export type WorldPack = {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  tags: string[];
  coverColor: string;
  coverUrl?: string;
  worldbookIds: string[];
  presetId: string;
  openingScene: string;
  defaultConversationConfig?: ConversationConfigTemplate;
  runtime?: RuntimePresentationConfig;
  source?: SourceInfo;
  createdAt: string;
  updatedAt: string;
};

export type RuntimePresentationConfig = {
  runtimeMode?: "template" | "frontend";
  runtimeIntro?: {
    enabled?: boolean;
    entryHtml?: string;
    title?: string;
    resultMode?: "copy-only";
  };
  runtimeChatRender?: {
    enabled?: boolean;
    protocol?: "render-block-v1";
    placement?: "scene-layer" | "inline-message";
    shellEntryHtml?: string;
  };
  runtimeTheme?: {
    tone?: "calm" | "vivid" | "mystic" | "neutral";
    accentColor?: string;
    surfaceColor?: string;
    backgroundStyle?: "plain" | "image" | "gradient";
    textColor?: string;
  };
  runtimeLayout?: {
    showStageMedia?: boolean;
    showPortraitPanel?: boolean;
    showStatusPanel?: boolean;
    showQuickActions?: boolean;
    showAmbientPlayer?: boolean;
    stageAlignment?: "center" | "split";
  };
  runtimeAssets?: {
    backgroundUrl?: string;
    stageImageUrl?: string;
    portraitUrl?: string;
    mapImageUrl?: string;
    bgmUrl?: string;
    ambientUrl?: string;
  };
  runtimeContent?: {
    stageTitle?: string;
    summary?: string;
    introLabel?: string;
    statusItems?: Array<{ label: string; value: string }>;
    quickActions?: Array<{ id: string; label: string; prompt?: string }>;
  };
};

export type Message = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
  createdAt: string;
};

export type Conversation = {
  id: string;
  title: string;
  characterId?: string;
  worldPackId?: string;
  imageGenerationEnabled?: boolean;
  customAvatarUrl?: string;
  userAvatarUrl?: string;
  showUserAvatar?: boolean;
  backgroundUrl?: string;
  presetId?: string;
  providerId?: string;
  model?: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  promptPrefix?: string;
  promptNotes?: string;
  promptSuffix?: string;
  summary?: {
    short: string;
    long: string;
    updatedAt: string;
    sourceUpToMessageId: string;
  };
  runtimeState?: {
    phase: "intro" | "chat";
    introResultText?: string;
    enteredChatAt?: string;
  };
  memoryItems?: ConversationMemoryItem[];
  contextSettings?: ConversationContextSettings;
  messages: Message[];
  createdAt: string;
  updatedAt: string;
};

export type ConversationConfigTemplate = {
  imageGenerationEnabled?: boolean;
  customAvatarUrl?: string;
  userAvatarUrl?: string;
  showUserAvatar?: boolean;
  backgroundUrl?: string;
  presetId?: string;
  providerId?: string;
  model?: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  promptPrefix?: string;
  promptNotes?: string;
  promptSuffix?: string;
  contextSettings?: ConversationContextSettings;
};

export type ConversationMemoryItem = {
  id: string;
  scope: "conversation" | "global";
  type: "user_profile" | "relationship" | "goal" | "world_state" | "preference" | "constraint";
  content: string;
  confidence: number;
  sourceMessageIds: string[];
  updatedAt: string;
  lastUsedAt: string;
  pinned?: boolean;
  disabled?: boolean;
};

export type ConversationContextSettings = {
  enableSummary: boolean;
  enableMemory: boolean;
  summaryStyle: "balanced";
  memoryMode: "auto";
  maxMemoryItems: number;
  targetInputBudget?: number;
};

export type Provider = {
  id: string;
  name: string;
  type: string;
  baseUrl: string;
  apiKey: string;
  group?: string;
  enabled: boolean;
  importedModels?: ProviderModel[];
  status?: {
    state: "ok" | "error" | "disabled" | "unknown";
    message: string;
    checkedAt?: string;
  };
};

export type ProviderModel = {
  id: string;
  label?: string;
  ownedBy?: string;
};

export type Preset = {
  id: string;
  name: string;
  providerId?: string;
  providerName: string;
  model: string;
  temperature: number;
  topP: number;
  maxTokens: number;
  frequencyPenalty: number;
  presencePenalty: number;
  active: boolean;
};

export type Asset = {
  id: string;
  name: string;
  displayName?: string;
  kind: string;
  mimeType: string;
  size: number;
  url: string;
  createdAt: string;
};

export type BootstrapData = {
  characters: Character[];
  worldbooks: Worldbook[];
  worldPacks: WorldPack[];
  conversations: Conversation[];
  tagLibrary: string[];
  providers: Provider[];
  presets: Preset[];
  assets: Asset[];
};

export type PromptPreview = {
  character?: Character;
  worldPack?: WorldPack;
  preset?: Preset;
  activeEntries: Array<WorldbookEntry & { worldbookId: string; worldbookName: string }>;
  memoryItemsUsed: ConversationMemoryItem[];
  summary?: Conversation["summary"];
  contextSettings?: ConversationContextSettings;
  messages: Array<{ role: Message["role"]; content: string }>;
  approxTokens: number;
  budget: {
    contextWindowEstimate: number;
    reservedOutputBudget: number;
    targetInputBudget: number;
    usedInputTokens: number;
  };
  droppedMessageCount: number;
};

export type SystemStatus = {
  ok: boolean;
  appName: string;
  time: string;
  mode: string;
  dataRoot: string;
  dataPath: string;
  providerSecretsPath: string;
  uploadsPath: string;
  activePreset: { id: string; name: string; model: string } | null;
  activeProvider: { id: string; name: string; baseUrl: string; enabled: boolean } | null;
};

export type BackupSelection = {
  charactersAndWorlds: boolean;
  conversations: boolean;
  providersAndPresets: boolean;
  assets: boolean;
  importSources: boolean;
  secrets: boolean;
};

export type BackupExportResult = {
  ok: boolean;
  fileName: string;
  filePath: string;
  selection: BackupSelection;
};

export type BackupImportResult = {
  ok: boolean;
  backupPath: string;
  counts: Record<string, number>;
  rehydration: {
    charactersUpdated: number;
    worldbooksUpdated: number;
    charactersSkipped: number;
    worldbooksSkipped: number;
  } | null;
};

export type ExploreItem = {
  id: string;
  source: string;
  sourceLabel?: string;
  type: "character" | "worldbook";
  name: string;
  originalName?: string;
  cardName?: string;
  author: string;
  description: string;
  cardSummary?: string;
  originalDescription?: string;
  tags: string[];
  thumbnailUrl: string;
  imageUrl?: string;
  adult: boolean;
  warnings: string[];
  license: string;
  sourceUrl: string;
  openSourceUrl?: string;
  downloadUrl?: string;
  imported: boolean;
};

export type ExploreSearchResponse = {
  configured: boolean;
  sourceConfigured?: boolean;
  items: ExploreItem[];
  availableTags?: string[];
  availableSources?: Array<{ id: string; label: string }>;
  total: number;
  page: number;
  perPage: number;
  pages: number;
};

export type ExploreDetailResponse = {
  item: ExploreItem;
  detail: {
    description: string;
    originalDescription?: string;
    firstMessage: string;
    personality: string;
    scenario: string;
  };
};

export type ExploreImportResponse =
  | { type: "character"; item: Character; alreadyImported: boolean; sourceSaved?: boolean; downloadUrl?: string }
  | { type: "worldbook"; item: Worldbook; alreadyImported: boolean; sourceSaved?: boolean; worldPackCreated?: boolean };
