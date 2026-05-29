import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Bot,
  Boxes,
  ChevronRight,
  FolderTree,
  HardDrive,
  MessageSquare,
  Settings,
  SlidersHorizontal,
  Sparkles
} from "lucide-react";
import { api } from "../lib/api";
import type { Character, Conversation, Preset, Provider, SystemStatus, WorldPack, Worldbook } from "../lib/types";

type MyPageProps = {
  characters: Character[];
  worldbooks: Worldbook[];
  worldPacks: WorldPack[];
  conversations: Conversation[];
  providers: Provider[];
  presets: Preset[];
};

const formatPathLabel = (path = "") => {
  if (!path) return "用户目录";
  const normalized = path.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length <= 4) return normalized;
  return `.../${segments.slice(-4).join("/")}`;
};

export function MyPage({ characters, worldbooks, worldPacks, conversations, providers, presets }: MyPageProps) {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [statusError, setStatusError] = useState("");

  useEffect(() => {
    let active = true;
    void api
      .fetchSystemStatus()
      .then((payload) => {
        if (!active) return;
        setStatus(payload);
        setStatusError("");
      })
      .catch((error) => {
        if (!active) return;
        setStatusError(error instanceof Error ? error.message : "运行状态读取失败");
      });
    return () => {
      active = false;
    };
  }, []);

  const activePreset = useMemo(() => presets.find((preset) => preset.active) ?? presets[0], [presets]);
  const activeProvider = useMemo(
    () => providers.find((provider) => provider.id === activePreset?.providerId || provider.name === activePreset?.providerName),
    [providers, activePreset]
  );

  const importedCharacterCount = characters.filter((item) => Boolean(item.source?.localPath)).length;
  const linkedConversationCount = conversations.filter((item) => item.characterId || item.worldPackId).length;
  const populatedWorldbookCount = worldbooks.filter((item) => item.entries.length > 0).length;

  const quickLinks = [
    {
      to: "/characters",
      title: "角色卡",
      subtitle: importedCharacterCount > 0 ? `${importedCharacterCount} 张导入卡已落到本地` : "进入角色库整理和继续聊天",
      icon: Bot
    },
    {
      to: "/chat",
      title: "聊天",
      subtitle: linkedConversationCount > 0 ? `${linkedConversationCount} 个关联聊天可继续` : "从最近会话继续或新建聊天",
      icon: MessageSquare
    },
    {
      to: "/presets",
      title: "预设",
      subtitle: activePreset ? `当前：${activePreset.name}` : "先配置可用渠道和默认预设",
      icon: SlidersHorizontal
    },
    {
      to: "/settings",
      title: "设置",
      subtitle: "查看用户目录、备份和运行状态",
      icon: Settings
    }
  ];

  return (
    <div className="my-page">
      <section className="my-page-hero">
        <div className="my-page-hero-copy">
          <h2>我的</h2>
        </div>
        <div className="my-page-hero-meta">
          <div className="my-page-hero-pill">
            <Sparkles size={16} />
            <span>{activePreset?.name ?? "未配置默认预设"}</span>
          </div>
        </div>
      </section>

      <section className="my-overview-grid">
        <article className="my-overview-card tone-cyan">
          <div className="my-overview-head">
            <div className="my-overview-icon">
              <Bot size={24} />
            </div>
            <div className="my-overview-copy">
              <span>角色卡</span>
              <small>{importedCharacterCount} 张带本地来源副本</small>
            </div>
          </div>
          <strong>{characters.length}</strong>
        </article>
        <article className="my-overview-card tone-teal">
          <div className="my-overview-head">
            <div className="my-overview-icon">
              <Boxes size={24} />
            </div>
            <div className="my-overview-copy">
              <span>世界</span>
              <small>{populatedWorldbookCount} 条设定已挂载到世界数据</small>
            </div>
          </div>
          <strong>{worldPacks.length}</strong>
        </article>
        <article className="my-overview-card tone-emerald">
          <div className="my-overview-head">
            <div className="my-overview-icon">
              <MessageSquare size={24} />
            </div>
            <div className="my-overview-copy">
              <span>聊天存档</span>
              <small>{linkedConversationCount} 个和角色或世界关联</small>
            </div>
          </div>
          <strong>{conversations.length}</strong>
        </article>
      </section>

      <div className="my-page-layout">
        <section className="detail-block my-section my-shell-section">
          <div className="my-section-head">
            <h3>快捷入口</h3>
          </div>
          <div className="my-quick-grid">
            {quickLinks.map((item) => {
              const Icon = item.icon;
              return (
                <Link key={item.to} className="my-quick-card" to={item.to}>
                  <div className="my-quick-card-head">
                    <div className="my-quick-icon">
                      <Icon size={17} />
                    </div>
                    <ChevronRight size={16} />
                  </div>
                  <strong>{item.title}</strong>
                  <span>{item.subtitle}</span>
                </Link>
              );
            })}
          </div>
        </section>

        <aside className="my-side-stack">
          <section className="detail-block my-section my-shell-section">
            <div className="my-section-head">
              <h3>当前运行</h3>
            </div>
            <div className="my-status-stack">
              <article className="my-status-card compact">
                <div className="my-status-icon">
                  <Sparkles size={18} />
                </div>
                <span>当前预设</span>
                <strong>{status?.activePreset?.name ?? activePreset?.name ?? "未配置"}</strong>
                <small>{status?.activePreset?.model ?? activePreset?.model ?? "未选择模型"}</small>
              </article>
              <article className="my-status-card compact">
                <div className="my-status-icon">
                  <HardDrive size={18} />
                </div>
                <span>当前渠道</span>
                <strong>{status?.activeProvider?.name ?? activeProvider?.name ?? "未配置"}</strong>
                <small>{status?.activeProvider?.enabled ?? activeProvider?.enabled ? "已启用" : "未启用"}</small>
              </article>
            </div>
            {statusError && <div className="inline-notice danger">{statusError}</div>}
          </section>
        </aside>

        <section className="detail-block my-section my-shell-section my-storage-section">
          <div className="my-section-head">
            <h3>本地目录</h3>
          </div>
          <div className="my-storage-grid">
            <article className="compact">
              <div className="my-storage-icon">
                <FolderTree size={18} />
              </div>
              <span>用户数据目录</span>
              <strong title={status?.dataRoot ?? ""}>{status?.dataRoot ?? "读取中..."}</strong>
            </article>
            <article className="compact">
              <div className="my-storage-icon">
                <HardDrive size={18} />
              </div>
              <span>主数据文件</span>
              <strong title={status?.dataPath ?? ""}>{status?.dataPath ?? "读取中..."}</strong>
            </article>
          </div>
        </section>
      </div>
    </div>
  );
}
