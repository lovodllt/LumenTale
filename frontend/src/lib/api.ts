import type {
  Asset,
  BackupExportResult,
  BackupImportResult,
  BackupSelection,
  BootstrapData,
  Character,
  Conversation,
  ConversationConfigTemplate,
  ConversationContextSettings,
  ConversationMemoryItem,
  ExploreDetailResponse,
  ExploreImportResponse,
  ExploreSearchResponse,
  Preset,
  ProviderModel,
  PromptPreview,
  Provider,
  SystemStatus,
  WorldPack,
  Worldbook
} from "./types";

const request = async <T>(path: string, options?: RequestInit): Promise<T> => {
  const response = await fetch(path, {
    headers: {
      "content-type": "application/json",
      ...(options?.headers ?? {})
    },
    ...options
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error ?? `Request failed: ${response.status}`);
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    const text = await response.text();
    throw new Error(text.trim() || "服务返回了非 JSON 响应。");
  }

  return response.json() as Promise<T>;
};

export const downloadJson = async (path: string, filename: string) => {
  const response = await fetch(path);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error ?? "Download failed.");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

export const downloadFile = async (path: string, filename: string) => {
  const response = await fetch(path);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error ?? "Download failed.");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

export const revealSourceFileInDesktop = async (filePath: string): Promise<{ ok: boolean; mode: "reveal" | "open-directory" }> => {
  if (!filePath.trim()) {
    throw new Error("当前没有可打开的本地源文件路径。");
  }
  if (window.lumentaleDesktop?.revealSourceFile) {
    return window.lumentaleDesktop.revealSourceFile(filePath);
  }
  return request<{ ok: boolean; mode: "reveal" | "open-directory" }>("/api/system/reveal-source-file", {
    method: "POST",
    body: JSON.stringify({ filePath })
  });
};

export const api = {
  revealSourceFileInDesktop,
  reconcileImportState: () =>
    request<{ ok: boolean; counts: { charactersUpdated: number; worldbooksUpdated: number; worldPacksUpdated: number } }>(
      "/api/maintenance/reconcile-import-state",
      {
        method: "POST",
        body: JSON.stringify({})
      }
    ),
  bootstrap: () => request<BootstrapData>("/api/bootstrap"),
  searchExplore: (params: { q?: string; source?: string; status?: "all" | "pending" | "imported"; page?: number; perPage?: number; includeAdult?: boolean; tags?: string[]; excludeTags?: string[] }) => {
    const search = new URLSearchParams({
      q: params.q ?? "",
      source: params.source ?? "all",
      status: params.status ?? "all",
      page: String(params.page ?? 1),
      perPage: String(params.perPage ?? 24),
      includeAdult: String(Boolean(params.includeAdult)),
      tags: (params.tags ?? []).join(","),
      excludeTags: (params.excludeTags ?? []).join(",")
    });
    return request<ExploreSearchResponse>(`/api/explore/search?${search.toString()}`);
  },
  fetchExploreItem: (source: string, id: string) =>
    request<ExploreDetailResponse>(`/api/explore/items/${encodeURIComponent(source)}/${encodeURIComponent(id)}`),
  translateExploreItem: (source: string, id: string) =>
    request<ExploreDetailResponse>(`/api/explore/items/${encodeURIComponent(source)}/${encodeURIComponent(id)}/translate`, {
      method: "POST"
    }),
  importExploreItem: (source: string, id: string) =>
    request<ExploreImportResponse>(`/api/explore/items/${encodeURIComponent(source)}/${encodeURIComponent(id)}/import`, {
      method: "POST",
      body: JSON.stringify({})
    }),
  sendMessage: (conversationId: string, content: string) =>
    request<{ conversation: Conversation }>(`/api/conversations/${conversationId}/messages`, {
      method: "POST",
      body: JSON.stringify({ content })
    }),
  createConversation: (payload: { characterId?: string; worldPackId?: string; preset?: Preset; config?: ConversationConfigTemplate; title?: string }) =>
    request<Conversation>("/api/conversations", {
      method: "POST",
      body: JSON.stringify({
        characterId: payload.characterId ?? "",
        worldPackId: payload.worldPackId ?? "",
        title: payload.title ?? "",
        presetId: payload.preset?.id,
        providerId: payload.preset?.providerId,
        model: payload.preset?.model,
        temperature: payload.preset?.temperature,
        topP: payload.preset?.topP,
        maxTokens: payload.preset?.maxTokens,
        frequencyPenalty: payload.preset?.frequencyPenalty,
        presencePenalty: payload.preset?.presencePenalty,
        ...(payload.config ?? {})
      })
    }),
  updateConversation: (conversationId: string, payload: Partial<Conversation>) =>
    request<Conversation>(`/api/conversations/${conversationId}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    }),
  deleteConversation: (conversationId: string) =>
    request<{ ok: boolean; deletedId: string }>(`/api/conversations/${conversationId}`, {
      method: "DELETE"
    }),
  exportConversation: (conversationId: string, filename: string) =>
    downloadJson(`/api/conversations/${conversationId}/export`, filename),
  previewPrompt: (conversationId: string) =>
    request<PromptPreview>(`/api/conversations/${conversationId}/prompt`),
  fetchConversationContext: (conversationId: string) =>
    request<PromptPreview & { conversation: Conversation }>(`/api/conversations/${conversationId}/context`),
  editMessage: (conversationId: string, messageId: string, content: string) =>
    request<Conversation>(`/api/conversations/${conversationId}/messages/${messageId}`, {
      method: "PATCH",
      body: JSON.stringify({ content })
    }),
  deleteMessage: (conversationId: string, messageId: string) =>
    request<Conversation>(`/api/conversations/${conversationId}/messages/${messageId}`, {
      method: "DELETE"
    }),
  regenerate: (conversationId: string) =>
    request<{ conversation: Conversation }>(`/api/conversations/${conversationId}/regenerate`, {
      method: "POST"
    }),
  updateConversationMemory: (conversationId: string, memoryId: string, payload: Partial<ConversationMemoryItem>) =>
    request<Conversation>(`/api/conversations/${conversationId}/memory/${memoryId}`, {
      method: "PATCH",
      body: JSON.stringify(payload)
    }),
  deleteConversationMemory: (conversationId: string, memoryId: string) =>
    request<Conversation>(`/api/conversations/${conversationId}/memory/${memoryId}`, {
      method: "DELETE"
    }),
  saveCharacter: (character: Character) =>
    request<Character>(`/api/characters/${character.id}`, {
      method: "PUT",
      body: JSON.stringify(character)
    }),
  autoTagCharacter: (characterId: string) =>
    request<Character>(`/api/characters/${characterId}/auto-tags`, { method: "POST" }),
  translateCharacter: (characterId: string) =>
    request<Character>(`/api/characters/${characterId}/translate`, { method: "POST" }),
  deleteCharacter: (characterId: string) =>
    request<{ ok: boolean; deletedId: string }>(`/api/characters/${characterId}`, {
      method: "DELETE"
    }),
  createCharacter: (character: Partial<Character>) =>
    request<Character>("/api/characters", {
      method: "POST",
      body: JSON.stringify(character)
    }),
  importCharacter: async (file: File) => {
    const body = new FormData();
    body.append("file", file);
    const response = await fetch("/api/import/character", { method: "POST", body });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error ?? "Import failed.");
    }
    return response.json() as Promise<Character>;
  },
  saveWorldbook: (worldbook: Worldbook) =>
    request<Worldbook>(`/api/worldbooks/${worldbook.id}`, {
      method: "PUT",
      body: JSON.stringify(worldbook)
    }),
  deleteWorldbook: (worldbookId: string) =>
    request<{ ok: boolean; deletedId: string }>(`/api/worldbooks/${worldbookId}`, {
      method: "DELETE"
    }),
  createWorldbook: (worldbook: Partial<Worldbook>) =>
    request<Worldbook>("/api/worldbooks", {
      method: "POST",
      body: JSON.stringify(worldbook)
    }),
  importWorldbook: async (file: File) => {
    const body = new FormData();
    body.append("file", file);
    const response = await fetch("/api/import/worldbook", { method: "POST", body });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error ?? "Import failed.");
    }
    return response.json() as Promise<Worldbook>;
  },
  importWorldPack: async (file: File) => {
    const body = new FormData();
    body.append("file", file);
    const response = await fetch("/api/import/worldpack", { method: "POST", body });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error ?? "Import failed.");
    }
    return response.json() as Promise<WorldPack>;
  },
  exportBackup: (selection: BackupSelection) =>
    request<BackupExportResult>("/api/backup/export", {
      method: "POST",
      body: JSON.stringify({ selection })
    }),
  importBackup: async (file: File) => {
    const body = new FormData();
    body.append("file", file);
    const response = await fetch("/api/import/backup", { method: "POST", body });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error ?? "Import failed.");
    }
    return response.json() as Promise<BackupImportResult>;
  },
  importConversation: async (file: File) => {
    const body = new FormData();
    body.append("file", file);
    const response = await fetch("/api/import/conversation", { method: "POST", body });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error ?? "Import failed.");
    }
    return response.json() as Promise<Conversation>;
  },
  createWorldPack: (worldPack: Partial<WorldPack>) =>
    request<WorldPack>("/api/worldpacks", {
      method: "POST",
      body: JSON.stringify(worldPack)
    }),
  saveWorldPack: (worldPack: WorldPack) =>
    request<WorldPack>(`/api/worldpacks/${worldPack.id}`, {
      method: "PUT",
      body: JSON.stringify(worldPack)
    }),
  exportWorldPackPackage: (worldPackId: string, filename: string) =>
    downloadFile(`/api/worldpacks/${worldPackId}/export?format=zip`, filename),
  deleteWorldPack: (worldPackId: string) =>
    request<{ ok: boolean; deletedId: string }>(`/api/worldpacks/${worldPackId}`, {
      method: "DELETE"
    }),
  savePresets: (providers: Provider[], presets: Preset[]) =>
    request<{ providers: Provider[]; presets: Preset[] }>("/api/presets", {
      method: "PUT",
      body: JSON.stringify({ providers, presets })
    }),
  fetchProviderModels: (provider: Provider) =>
    request<{ models: ProviderModel[] }>("/api/providers/models", {
      method: "POST",
      body: JSON.stringify({ provider })
    }),
  testProviderChat: (provider: Provider, model?: string, prompt?: string) =>
    request<{ ok: boolean; model: string; text: string }>("/api/providers/test-chat", {
      method: "POST",
      body: JSON.stringify({ provider, model, prompt })
    }),
  fetchSystemStatus: () => request<SystemStatus>("/api/system/status"),
  cleanupEmptyConversations: () =>
    request<{ ok: boolean; deletedCount: number; deletedIds: string[] }>("/api/maintenance/cleanup-empty-conversations", {
      method: "POST"
    }),
  cleanupUnusedAssets: () =>
    request<{ ok: boolean; deletedCount: number; deletedIds: string[] }>("/api/maintenance/cleanup-unused-assets", {
      method: "POST"
    }),
  deleteAsset: (assetId: string) =>
    request<{ ok: boolean; deletedId: string }>(`/api/assets/${assetId}`, {
      method: "DELETE"
    }),
  uploadAsset: async (file: File, kind = "image") => {
    const body = new FormData();
    body.append("file", file);
    body.append("kind", kind);
    const response = await fetch("/api/assets", { method: "POST", body });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error ?? "Upload failed.");
    }
    return response.json() as Promise<Asset>;
  }
};
