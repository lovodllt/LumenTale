import { Copy, Play } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { RuntimeIframe } from "../components/RuntimeIframe";
import { Avatar, EmptyState } from "../components/Shell";
import { api } from "../lib/api";
import type { Asset, Character, Conversation, Preset, Provider, WorldPack, Worldbook } from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";

type LaunchPageProps = {
  assets: Asset[];
  characters: Character[];
  conversations: Conversation[];
  providers: Provider[];
  worldbooks: Worldbook[];
  worldPacks: WorldPack[];
  presets: Preset[];
  onConversationUpdate: (conversation: Conversation) => void;
};

export function LaunchPage({
  assets,
  characters,
  conversations,
  worldbooks,
  worldPacks,
  onConversationUpdate
}: LaunchPageProps) {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const [notice, setNotice] = useAutoDismissMessage();
  const [copyNotice, setCopyNotice] = useState("");
  const activeConversation = conversations.find((conversation) => conversation.id === conversationId);
  const character = characters.find((item) => item.id === activeConversation?.characterId);
  const activeWorldPack = worldPacks.find((item) => item.id === activeConversation?.worldPackId);
  const runtime = activeWorldPack?.runtime ?? character?.runtime;
  const linkedWorldbooks = worldbooks.filter((book) => activeWorldPack?.worldbookIds.includes(book.id));
  const title = runtime?.runtimeIntro?.title || activeWorldPack?.name || character?.name || "介绍页";
  const coverUrl =
    activeWorldPack?.coverUrl ||
    character?.avatarUrl ||
    runtime?.runtimeAssets?.stageImageUrl ||
    runtime?.runtimeAssets?.backgroundUrl ||
    "";
  const bootstrapPayload = useMemo(
    () => ({
      protocol: "intro-host-v1",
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
      worldbooks: linkedWorldbooks.map((book) => ({
        id: book.id,
        name: book.name,
        description: book.description
      })),
      assets: assets.map((asset) => ({
        id: asset.id,
        kind: asset.kind,
        url: asset.url,
        displayName: asset.displayName ?? asset.name
      })),
      conversation: activeConversation
        ? {
            id: activeConversation.id,
            title: activeConversation.title,
            runtimeState: activeConversation.runtimeState
          }
        : null
    }),
    [activeConversation, activeWorldPack, assets, character, linkedWorldbooks, runtime]
  );

  useEffect(() => {
    if (!activeConversation) return;

    const handleMessage = async (event: MessageEvent) => {
      const payload = event.data;
      if (!payload || payload.protocol !== "intro-client-v1") return;

      if (payload.action === "setIntroResult") {
        const updated = await api.updateConversation(activeConversation.id, {
          runtimeState: {
            ...(activeConversation.runtimeState ?? { phase: "intro" }),
            introResultText: String(payload.text ?? "")
          }
        });
        onConversationUpdate(updated);
        return;
      }

      if (payload.action === "copyIntroResult") {
        const text = String(payload.text ?? activeConversation.runtimeState?.introResultText ?? "");
        try {
          await navigator.clipboard.writeText(text);
          setCopyNotice("已复制开局信息");
          setTimeout(() => setCopyNotice(""), 2000);
        } catch (error) {
          setNotice(error instanceof Error ? error.message : "复制失败");
        }
        return;
      }

      if (payload.action === "startChat") {
        const introText = String(payload.text ?? activeConversation.runtimeState?.introResultText ?? "");
        const updated = await api.updateConversation(activeConversation.id, {
          runtimeState: {
            ...(activeConversation.runtimeState ?? { phase: "intro" }),
            introResultText: introText,
            phase: "chat",
            enteredChatAt: new Date().toISOString()
          }
        });
        onConversationUpdate(updated);
        navigate(`/chat/${updated.id}`);
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [activeConversation, navigate, onConversationUpdate, setNotice]);

  if (!activeConversation) {
    return <EmptyState title="当前会话不存在。" />;
  }

  if (activeConversation.runtimeState?.phase === "chat" || !runtime?.runtimeIntro?.entryHtml) {
    return <Navigate to={`/chat/${activeConversation.id}`} replace />;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeConversation.runtimeState?.introResultText ?? "");
      setCopyNotice("已复制开局信息");
      setTimeout(() => setCopyNotice(""), 2000);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "复制失败");
    }
  };

  const startChat = async () => {
    const updated = await api.updateConversation(activeConversation.id, {
      runtimeState: {
        ...(activeConversation.runtimeState ?? { introResultText: "" }),
        phase: "chat",
        enteredChatAt: new Date().toISOString()
      }
    });
    onConversationUpdate(updated);
    navigate(`/chat/${updated.id}`);
  };

  return (
    <div className="launch-layout">
      <aside className="launch-sidebar">
        <div className="launch-card">
          <div className="launch-cover">
            {coverUrl ? <img src={coverUrl} alt="" /> : <div className="launch-cover-empty" />}
          </div>
          <div className="launch-copy">
            {character ? <Avatar name={character.name} color={character.avatarColor} imageUrl={character.avatarUrl} /> : null}
            <div>
              <h2>{title}</h2>
              <p>{activeWorldPack?.subtitle ?? character?.subtitle ?? "开局说明与设定选择"}</p>
            </div>
          </div>
          <div className="launch-meta">
            <span>{activeWorldPack ? `${linkedWorldbooks.length} 组设定` : "角色开局"}</span>
            <span>{runtime.runtimeIntro.resultMode ?? "copy-only"}</span>
          </div>
        </div>

        <section className="launch-result-panel">
          <div className="pane-heading">
            <div>
              <h2>开局信息</h2>
              <p>生成后复制，进入聊天页自行发送。</p>
            </div>
          </div>
          <textarea
            value={activeConversation.runtimeState?.introResultText ?? ""}
            onChange={async (event) => {
              const updated = await api.updateConversation(activeConversation.id, {
                runtimeState: {
                  ...(activeConversation.runtimeState ?? { phase: "intro" }),
                  introResultText: event.target.value
                }
              });
              onConversationUpdate(updated);
            }}
            placeholder="介绍页生成的开局文本会保存在这里。"
          />
          <div className="button-row">
            <button className="ghost-button" type="button" onClick={handleCopy}>
              <Copy size={16} /> {copyNotice || "复制"}
            </button>
            <button className="primary-button" type="button" onClick={startChat}>
              <Play size={16} /> 进入聊天
            </button>
          </div>
          {notice && <div className="chat-inline-notice">{notice}</div>}
        </section>
      </aside>

      <section className="launch-stage">
        <RuntimeIframe
          className="launch-iframe"
          src={runtime.runtimeIntro.entryHtml}
          protocol="intro-host-v1"
          payload={bootstrapPayload}
          title={`${title} 介绍页`}
        />
      </section>
    </div>
  );
}
