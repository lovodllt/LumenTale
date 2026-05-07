import { Link } from "react-router-dom";
import { Boxes, Database, Image, MessageSquare, Settings, Sparkles } from "lucide-react";
import type { Asset, Character, Conversation, Preset, Provider, WorldPack, Worldbook } from "../lib/types";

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

  return (
    <div className="my-page">
      <section className="my-hero">
        <div className="brand-mark large">
          <Sparkles size={28} />
        </div>
        <div>
          <span className="library-kicker">本地个人空间</span>
          <h2>LumenTale</h2>
          <p>你的角色卡、世界、对话存档和已上传图片都会保存在本机。对话存档现在跟随各自的角色卡或世界包管理。</p>
        </div>
        <div className="hero-actions">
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
              <h2>运行状态</h2>
              <p>本地服务和模型预设概览。</p>
            </div>
          </div>
          <div className="status-list">
            <div>
              <Database size={18} />
              <span>数据目录</span>
              <strong>用户私有目录</strong>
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
