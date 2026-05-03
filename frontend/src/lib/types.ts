export type Character = {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  personality: string;
  scenario: string;
  firstMessage: string;
  exampleDialog: string;
  tags: string[];
  avatarColor: string;
  avatarUrl?: string;
  source?: SourceInfo;
  createdAt: string;
  updatedAt: string;
};

export type SourceInfo = {
  name: string;
  url: string;
  license?: string;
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
  source?: SourceInfo;
  createdAt: string;
  updatedAt: string;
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
  messages: Message[];
  createdAt: string;
  updatedAt: string;
};

export type Provider = {
  id: string;
  name: string;
  type: string;
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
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
  providers: Provider[];
  presets: Preset[];
  assets: Asset[];
};

export type PromptPreview = {
  character?: Character;
  worldPack?: WorldPack;
  preset?: Preset;
  activeEntries: Array<WorldbookEntry & { worldbookId: string; worldbookName: string }>;
  messages: Array<{ role: Message["role"]; content: string }>;
  approxTokens: number;
};

export type SystemStatus = {
  ok: boolean;
  appName: string;
  time: string;
  mode: string;
  dataPath: string;
  uploadsPath: string;
  activePreset: { id: string; name: string; model: string } | null;
  activeProvider: { id: string; name: string; baseUrl: string; enabled: boolean } | null;
};

export type ExploreItem = {
  id: string;
  source: string;
  sourceLabel?: string;
  type: "character" | "worldbook";
  name: string;
  author: string;
  description: string;
  originalDescription?: string;
  tags: string[];
  thumbnailUrl: string;
  imageUrl?: string;
  adult: boolean;
  warnings: string[];
  license: string;
  sourceUrl: string;
  imported: boolean;
};

export type ExploreSearchResponse = {
  configured: boolean;
  sourceConfigured?: boolean;
  items: ExploreItem[];
  availableTags?: string[];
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
  | { type: "character"; item: Character; alreadyImported: boolean; downloadUrl?: string }
  | { type: "worldbook"; item: Worldbook; alreadyImported: boolean };
