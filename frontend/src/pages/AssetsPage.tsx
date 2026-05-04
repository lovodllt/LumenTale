import { ChangeEvent, useMemo, useRef, useState } from "react";
import { Bot, Boxes, ChevronDown, Image, ImagePlus, MessageSquare, Trash2, Upload } from "lucide-react";
import { api } from "../lib/api";
import type { Asset, Character, Conversation, WorldPack } from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";

const assetKinds = [
  {
    id: "character-avatar",
    label: "角色头像",
    description: "给角色卡复用头像与立绘。",
    icon: Bot
  },
  {
    id: "world-cover",
    label: "世界封面",
    description: "给世界包统一封面视觉。",
    icon: Boxes
  },
  {
    id: "chat-image",
    label: "聊天插图",
    description: "在聊天里插入图片消息或场景图。",
    icon: MessageSquare
  },
  {
    id: "background",
    label: "背景图库",
    description: "给后续主题、场景与页面背景预留。",
    icon: Image
  }
] as const;

type AssetsPageProps = {
  assets: Asset[];
  characters: Character[];
  worldPacks: WorldPack[];
  conversations: Conversation[];
  onAssetUpload: (asset: Asset) => void;
  onRefresh: () => Promise<void>;
};

export function AssetsPage({
  assets,
  characters,
  worldPacks,
  conversations,
  onAssetUpload,
  onRefresh
}: AssetsPageProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useAutoDismissMessage();
  const [error, setError] = useState("");
  const [workingAssetId, setWorkingAssetId] = useState("");
  const [uploadKind, setUploadKind] = useState<(typeof assetKinds)[number]["id"]>("character-avatar");

  const displayAssetName = (asset: Asset) => {
    const raw = asset.displayName || asset.name || "未命名素材";
    return /(?:Ã|Â|æ|å|ç|ð|�)/.test(raw) ? "历史导入图片" : raw;
  };

  const messageAssetUrls = (content: string) => {
    const urls: string[] = [];
    for (const match of content.matchAll(/!\[asset:(.*?)\]\((.*?)\)/g)) {
      if (match[2]) urls.push(match[2]);
    }
    return urls;
  };

  const upload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");
    setNotice("");
    try {
      const asset = await api.uploadAsset(file, uploadKind);
      onAssetUpload(asset);
      setNotice(`已上传 ${displayAssetName(asset)}`);
      event.target.value = "";
    } catch (err) {
      setError(err instanceof Error ? err.message : "上传失败");
    }
  };

  const usageMap = useMemo<Record<string, { count: number; labels: string[] }>>(() => {
    return Object.fromEntries(
      assets.map((asset) => {
        const labels: string[] = [];
        for (const character of characters) {
          if (character.avatarUrl === asset.url) labels.push(`角色：${character.name}`);
        }
        for (const worldPack of worldPacks) {
          if (worldPack.coverUrl === asset.url) labels.push(`世界：${worldPack.name}`);
        }
        for (const conversation of conversations) {
          if (conversation.customAvatarUrl === asset.url) labels.push(`聊天头像：${conversation.title}`);
          if (conversation.backgroundUrl === asset.url) labels.push(`聊天背景：${conversation.title}`);
          const messageUses = conversation.messages.filter((message) =>
            messageAssetUrls(message.content).includes(asset.url)
          ).length;
          if (messageUses > 0) labels.push(`图片消息：${conversation.title} x${messageUses}`);
        }
        return [asset.id, { count: labels.length, labels }];
      })
    );
  }, [assets, characters, worldPacks, conversations]);

  const groupedAssets = useMemo(() => {
    return assetKinds.map((kind) => ({
      ...kind,
      items: assets.filter((asset) => asset.kind === kind.id)
    }));
  }, [assets]);

  const removeAsset = async (asset: Asset) => {
    const usage = usageMap[asset.id];
    if (usage?.count > 0) {
      setError("这个素材仍在被引用，请先解除头像、封面、背景或消息引用。");
      return;
    }
    const confirmed = window.confirm(`删除素材「${displayAssetName(asset)}」？`);
    if (!confirmed) return;
    setWorkingAssetId(asset.id);
    setError("");
    setNotice("");
    try {
      await api.deleteAsset(asset.id);
      await onRefresh();
      setNotice("已删除未引用素材。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setWorkingAssetId("");
    }
  };

  return (
    <div className="simple-page">
      <div className="section-head">
        <div>
          <h2>素材库</h2>
          <p>这里是整个项目共用的本地图片仓。角色头像、世界封面和聊天插图都从这里复用，不再分散上传。</p>
        </div>
        <div className="button-row asset-toolbar-row">
          <label className="toolbar-select asset-kind-select">
            <select value={uploadKind} onChange={(event) => setUploadKind(event.target.value as (typeof assetKinds)[number]["id"])}>
              {assetKinds.map((kind) => (
                <option key={kind.id} value={kind.id}>{kind.label}</option>
              ))}
            </select>
            <ChevronDown size={16} aria-hidden="true" />
          </label>
          <input ref={inputRef} className="hidden-input" type="file" accept="image/*" onChange={upload} />
          <button className="primary-button" onClick={() => inputRef.current?.click()}>
            <Upload size={16} /> 上传图片
          </button>
        </div>
      </div>
      {notice && <div className="inline-notice">{notice}</div>}
      {error && <div className="inline-notice danger">{error}</div>}

      <section className="settings-grid asset-purpose-grid">
        {assetKinds.map((kind) => {
          const Icon = kind.icon;
          const count = assets.filter((asset) => asset.kind === kind.id).length;
          return (
            <section key={kind.id}>
              <Icon size={20} />
              <div>
                <strong>{kind.label}</strong>
                <p>{kind.description}</p>
                <span>{count} 张图片</span>
              </div>
            </section>
          );
        })}
      </section>

      {groupedAssets.map((group) => (
        <section className="asset-section" key={group.id}>
          <div className="section-head compact">
            <div>
              <h2>{group.label}</h2>
              <p>{group.description}</p>
            </div>
          </div>
          <div className="asset-grid">
            {group.items.map((asset) => (
              <article key={asset.id} className="asset-card">
                <img className="asset-thumb" src={asset.url} alt={asset.name} />
                <div className="asset-card-body">
                  <strong title={asset.name}>{displayAssetName(asset)}</strong>
                  <span>{Math.round(asset.size / 1024)} KB · 已引用 {usageMap[asset.id]?.count ?? 0} 次</span>
                  <div className="asset-use-list">
                    {(usageMap[asset.id]?.labels ?? []).slice(0, 3).map((label) => (
                      <small key={label}>{label}</small>
                    ))}
                    {(usageMap[asset.id]?.labels.length ?? 0) > 3 && (
                      <small>还有 {(usageMap[asset.id]?.labels.length ?? 0) - 3} 处引用</small>
                    )}
                  </div>
                </div>
                <button
                  className="icon-button asset-delete-button"
                  onClick={() => void removeAsset(asset)}
                  disabled={(usageMap[asset.id]?.count ?? 0) > 0 || workingAssetId === asset.id}
                  title={(usageMap[asset.id]?.count ?? 0) > 0 ? "仍被引用，不能删除" : "删除素材"}
                >
                  <Trash2 size={15} />
                </button>
              </article>
            ))}
            {group.items.length === 0 && (
              <article className="asset-card asset-card-empty">
                <ImagePlus size={24} />
                <strong>还没有 {group.label}</strong>
                <span>上传后就能在角色卡、世界包和聊天里直接复用。</span>
              </article>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
