import type { Character, Conversation, RuntimePresentationConfig, WorldPack } from "./types";

export const lastConversationIdStorageKey = "lumentale-last-conversation-id";

export const hasRuntimeConfig = (runtime?: RuntimePresentationConfig) => Boolean(runtime);
export const hasRuntimeIntro = (runtime?: RuntimePresentationConfig) =>
  Boolean(runtime?.runtimeIntro?.enabled && runtime.runtimeIntro.entryHtml);
export const hasRuntimeChatRenderer = (runtime?: RuntimePresentationConfig) =>
  Boolean(runtime?.runtimeChatRender?.enabled);

export const shouldUseRuntimePageForCharacter = (character?: Character | null) =>
  hasRuntimeIntro(character?.runtime);

export const shouldUseRuntimePageForWorldPack = (worldPack?: WorldPack | null) =>
  hasRuntimeIntro(worldPack?.runtime);

export const conversationPhase = (conversation?: Conversation | null) =>
  conversation?.runtimeState?.phase === "chat" ? "chat" : "intro";

export const conversationRoute = (
  conversation: Conversation,
  characters: Character[],
  worldPacks: WorldPack[]
) => {
  const character = characters.find((item) => item.id === conversation.characterId);
  const worldPack = worldPacks.find((item) => item.id === conversation.worldPackId);
  const runtime = worldPack?.runtime ?? character?.runtime;

  if (hasRuntimeIntro(runtime) && conversationPhase(conversation) === "intro") {
    return `/launch/${conversation.id}`;
  }
  return `/chat/${conversation.id}`;
};

export const rememberConversationId = (conversationId: string) => {
  if (!conversationId || typeof window === "undefined") return;
  window.localStorage.setItem(lastConversationIdStorageKey, conversationId);
};

export const readRememberedConversationId = () => {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(lastConversationIdStorageKey) ?? "";
};
