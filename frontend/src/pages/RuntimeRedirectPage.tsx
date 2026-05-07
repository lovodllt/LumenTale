import { Navigate, useParams } from "react-router-dom";
import type { Character, Conversation, WorldPack } from "../lib/types";
import { conversationRoute } from "../lib/runtime";

type RuntimeRedirectPageProps = {
  characters: Character[];
  conversations: Conversation[];
  worldPacks: WorldPack[];
};

export function RuntimeRedirectPage({
  characters,
  conversations,
  worldPacks
}: RuntimeRedirectPageProps) {
  const { conversationId } = useParams();
  const conversation = conversations.find((item) => item.id === conversationId);
  if (!conversation) {
    return <Navigate to="/chat" replace />;
  }
  return <Navigate to={conversationRoute(conversation, characters, worldPacks)} replace />;
}
