import { Link } from "react-router-dom";
import { Boxes, Database, Image, MessageSquare, Play, Settings, Sparkles } from "lucide-react";
import type { Asset, Character, Conversation, Preset, Provider, WorldPack, Worldbook } from "../lib/types";
import { formatTime } from "../lib/format";

type MyPageProps = {
  characters: Character[];
  worldbooks: Worldbook[];
  worldPacks: WorldPack[];
  conversations: Conversation[];
  assets: Asset[];
  providers: Provider[];
  presets: Preset[];
};

export function MyPage({ characters, worldbooks: _worldbooks, worldPacks, conversations, assets, providers, presets }: MyPageProps) {
  const activePreset = presets.find((preset) => preset.active) ?? presets[0];
  const activeProvider = providers.find((provider) => provider.name === activePreset?.providerName);
  const recent = conversations
    .slice()
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, 5);

  return (
    <div className="my-page">
      <section className="my-hero">
        <div className="brand-mark large">
          <Sparkles size={28} />
        </div>
        <div>
          <span className="library-kicker">本地个人空间</span>
          <h2>LumenTale</h2>
          <p>你的角色卡、世界、对话存档和已上传图片都会保存在本机。聊天页里上传的头像、背景和插图也会留在本地，方便重复使用。</p>
        </div>
        <div className="hero-actions">
          <Link className="primary-button" to={recent[0] ? `/chat/${recent[0].id}` : "/library"}>
            <Play size={16} /> 继续游玩
          </Link>
          <Link className="ghost-button" to="/settings">
            <Settings size={16} /> 设置
          </Link>
        </div>
      </section>

      <section className="stat-grid">
        <article>
          <Boxes size={22} />
          <strong>{characters.length}</strong>
          <span>角色卡</span>
        </article>
        <article>
          <Boxes size={22} />
          <strong>{worldPacks.length}</strong>
          <span>世界</span>
        </article>
        <article>
          <MessageSquare size={22} />
          <strong>{conversations.length}</strong>
          <span>对话存档</span>
        </article>
        <article>
          <Image size={22} />
          <strong>{assets.length}</strong>
          <span>已上传图片</span>
        </article>
      </section>

      <div className="my-dashboard">
        <section className="detail-block">
          <div className="section-head compact">
            <div>
              <h2>最近对话</h2>
              <p>从这里快速回到刚玩过的存档。</p>
            </div>
          </div>
          <div className="save-list">
            {recent.map((conversation) => {
              const character = characters.find((item) => item.id === conversation.characterId);
              const world = worldPacks.find((item) => item.id === conversation.worldPackId);
              const playLabel = character?.name ?? world?.name ?? "聊天";
              return (
                <Link className="save-row" key={conversation.id} to={`/chat/${conversation.id}`}>
                  <MessageSquare size={18} />
                  <div>
                    <strong>{conversation.title}</strong>
                    <span>{playLabel} · {conversation.messages.length} 条消息</span>
                  </div>
                  <small>{formatTime(conversation.updatedAt)}</small>
                </Link>
              );
            })}
            {recent.length === 0 && <div className="empty-inline">还没有对话存档。</div>}
          </div>
        </section>

        <section className="detail-block">
          <div className="section-head compact">
            <div>
              <h2>运行状态</h2>
              <p>本地服务和模型预设概览。</p>
            </div>
          </div>
          <div className="status-list">
            <div>
              <Database size={18} />
              <span>数据目录</span>
              <strong>backend/data</strong>
            </div>
            <div>
              <Sparkles size={18} />
              <span>当前预设</span>
              <strong>{activePreset?.name ?? "未配置"}</strong>
            </div>
            <div>
              <Settings size={18} />
              <span>提供商</span>
              <strong>{activeProvider?.name ?? "未配置"}</strong>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
