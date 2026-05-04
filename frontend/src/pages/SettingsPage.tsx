import { ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { Database, Download, HardDrive, Image, MessageSquare, Palette, RefreshCcw, Settings, Sparkles, SwatchBook, Trash2, Upload } from "lucide-react";
import { Link } from "react-router-dom";
import { api, downloadJson } from "../lib/api";
import type { Asset, Character, Conversation, Preset, Provider, SystemStatus, WorldPack, Worldbook } from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";

type ThemeMode = "light" | "dark" | "system";
type DensityMode = "comfortable" | "compact";
type SettingsSection = "appearance" | "models" | "storage" | "library" | "about";

type SettingsPageProps = {
  characters: Character[];
  worldbooks: Worldbook[];
  worldPacks: WorldPack[];
  conversations: Conversation[];
  assets: Asset[];
  providers: Provider[];
  presets: Preset[];
  themeMode: ThemeMode;
  resolvedTheme: "light" | "dark";
  densityMode: DensityMode;
  onThemeModeChange: (mode: ThemeMode) => void;
  onDensityModeChange: (mode: DensityMode) => void;
  onPresetsUpdate: (providers: Provider[], presets: Preset[]) => void;
  onRefresh: () => Promise<void>;
};

const assetPattern = /!\[asset:(.*?)\]\((.*?)\)/g;

const referencedAssetUrls = (characters: Character[], worldPacks: WorldPack[], conversations: Conversation[]) => {
  const urls = new Set<string>();

  for (const character of characters) {
    if (character.avatarUrl?.startsWith("/uploads/")) urls.add(character.avatarUrl);
  }

  for (const worldPack of worldPacks) {
    if (worldPack.coverUrl?.startsWith("/uploads/")) urls.add(worldPack.coverUrl);
  }

  for (const conversation of conversations) {
    if (conversation.customAvatarUrl?.startsWith("/uploads/")) urls.add(conversation.customAvatarUrl);
    if (conversation.backgroundUrl?.startsWith("/uploads/")) urls.add(conversation.backgroundUrl);
    for (const message of conversation.messages) {
      for (const match of message.content.matchAll(assetPattern)) {
        const url = match[2] ?? "";
        if (url.startsWith("/uploads/")) urls.add(url);
      }
    }
  }

  return urls;
};

export function SettingsPage({
  characters,
  worldbooks,
  worldPacks,
  conversations,
  assets,
  providers,
  presets,
  themeMode,
  resolvedTheme,
  densityMode,
  onThemeModeChange,
  onDensityModeChange,
  onPresetsUpdate,
  onRefresh
}: SettingsPageProps) {
  const backupInputRef = useRef<HTMLInputElement>(null);
  const [activeSection, setActiveSection] = useState<SettingsSection>("appearance");
  const [selectedPresetId, setSelectedPresetId] = useState(presets.find((preset) => preset.active)?.id ?? presets[0]?.id ?? "");
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [statusNotice, setStatusNotice] = useAutoDismissMessage();
  const [modelNotice, setModelNotice] = useAutoDismissMessage();
  const [maintenanceNotice, setMaintenanceNotice] = useAutoDismissMessage();
  const [workingAction, setWorkingAction] = useState("");

  useEffect(() => {
    setSelectedPresetId(presets.find((preset) => preset.active)?.id ?? presets[0]?.id ?? "");
  }, [presets]);

  useEffect(() => {
    void refreshStatus();
  }, []);

  const activePreset = presets.find((preset) => preset.active) ?? presets[0];
  const activeProvider = providers.find((provider) => provider.name === activePreset?.providerName);
  const emptyConversationCount = conversations.filter((conversation) => conversation.messages.length === 0).length;
  const usedAssetUrls = useMemo(
    () => referencedAssetUrls(characters, worldPacks, conversations),
    [characters, worldPacks, conversations]
  );
  const unusedAssetCount = assets.filter((asset) => !usedAssetUrls.has(asset.url)).length;
  const imageMessagesCount = conversations.reduce(
    (count, conversation) =>
      count + conversation.messages.filter((message) => message.content.includes("![asset:")).length,
    0
  );

  async function refreshStatus() {
    try {
      const nextStatus = await api.fetchSystemStatus();
      setStatus(nextStatus);
      setStatusNotice(`状态已刷新 · ${new Date(nextStatus.time).toLocaleString("zh-CN")}`);
    } catch (error) {
      setStatusNotice(error instanceof Error ? error.message : "状态读取失败");
    }
  }

  async function saveDefaultPreset() {
    if (!selectedPresetId) return;
    setWorkingAction("preset");
    setModelNotice("");
    try {
      const nextPresets = presets.map((preset) => ({ ...preset, active: preset.id === selectedPresetId }));
      const updated = await api.savePresets(providers, nextPresets);
      onPresetsUpdate(updated.providers, updated.presets);
      setModelNotice("默认预设已保存，新建聊天会优先使用它。");
      await refreshStatus();
    } catch (error) {
      setModelNotice(error instanceof Error ? error.message : "保存默认预设失败");
    } finally {
      setWorkingAction("");
    }
  }

  async function runCleanupEmptyConversations() {
    setWorkingAction("empty-conversations");
    setMaintenanceNotice("");
    try {
      const result = await api.cleanupEmptyConversations();
      await onRefresh();
      setMaintenanceNotice(result.deletedCount > 0 ? `已清理 ${result.deletedCount} 个空聊天。` : "没有发现空聊天。");
    } catch (error) {
      setMaintenanceNotice(error instanceof Error ? error.message : "清理空聊天失败");
    } finally {
      setWorkingAction("");
    }
  }

  async function runCleanupUnusedAssets() {
    setWorkingAction("unused-assets");
    setMaintenanceNotice("");
    try {
      const result = await api.cleanupUnusedAssets();
      await onRefresh();
      setMaintenanceNotice(result.deletedCount > 0 ? `已清理 ${result.deletedCount} 张未引用图片。` : "没有发现未引用图片。");
    } catch (error) {
      setMaintenanceNotice(error instanceof Error ? error.message : "清理未引用图片失败");
    } finally {
      setWorkingAction("");
    }
  }

  async function importBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const confirmed = window.confirm("导入备份会替换当前本地数据。系统会先保存一份当前 store 备份，继续吗？");
    if (!confirmed) {
      event.target.value = "";
      return;
    }
    setWorkingAction("backup-import");
    setMaintenanceNotice("");
    try {
      const result = await api.importBackup(file);
      await onRefresh();
      setMaintenanceNotice(`备份已导入。导入前数据已保存到 ${result.backupPath}`);
      event.target.value = "";
    } catch (error) {
      setMaintenanceNotice(error instanceof Error ? error.message : "备份导入失败");
    } finally {
      setWorkingAction("");
    }
  }

  const sections: Array<{ id: SettingsSection; label: string; description: string; icon: typeof Palette }> = [
    { id: "appearance", label: "外观", description: "主题、密度和阅读体验", icon: Palette },
    { id: "models", label: "模型", description: "默认预设和渠道概览", icon: Sparkles },
    { id: "storage", label: "存储", description: "备份和本地数据位置", icon: HardDrive },
    { id: "library", label: "内容管理", description: "统计、清理和整理", icon: SwatchBook },
    { id: "about", label: "运行状态", description: "服务、版本和环境信息", icon: Settings }
  ];

  return (
    <div className="settings-workspace">
      <aside className="settings-sidebar">
        <div className="section-head compact">
          <div>
            <h2>设置中心</h2>
          </div>
        </div>

        <div className="settings-nav">
          {sections.map((section) => {
            const Icon = section.icon;
            return (
              <button
                key={section.id}
                className={`settings-nav-item ${activeSection === section.id ? "active" : ""}`}
                onClick={() => setActiveSection(section.id)}
              >
                <Icon size={18} />
                <div>
                  <strong>{section.label}</strong>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      <section className="settings-main">
        {activeSection === "appearance" && (
          <div className="settings-stack">
            <div className="settings-hero">
              <div>
                <h2>外观与体验</h2>
              </div>
            </div>

            <div className="settings-panel-grid">
              <section className="settings-panel">
                <div className="panel-head">
                  <Palette size={18} />
                  <div>
                    <h3>主题模式</h3>
                  </div>
                </div>
                <div className="segmented-row">
                  {[
                    { id: "light", label: "浅色" },
                    { id: "dark", label: "暗夜" },
                    { id: "system", label: "跟随系统" }
                  ].map((mode) => (
                    <button
                      key={mode.id}
                      className={themeMode === mode.id ? "active" : ""}
                      onClick={() => onThemeModeChange(mode.id as ThemeMode)}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </section>

              <section className="settings-panel">
                <div className="panel-head">
                  <Database size={18} />
                  <div>
                    <h3>界面密度</h3>
                  </div>
                </div>
                <div className="segmented-row">
                  {[
                    { id: "comfortable", label: "标准" },
                    { id: "compact", label: "紧凑" }
                  ].map((mode) => (
                    <button
                      key={mode.id}
                      className={densityMode === mode.id ? "active" : ""}
                      onClick={() => onDensityModeChange(mode.id as DensityMode)}
                    >
                      {mode.label}
                    </button>
                  ))}
                </div>
              </section>
            </div>

            <section className="settings-panel">
              <div className="panel-head">
                <SwatchBook size={18} />
                <div>
                  <h3>聊天外观</h3>
                </div>
              </div>
              <div className="settings-note-grid">
                <article>
                  <strong>头像与背景</strong>
                </article>
                <article>
                  <strong>图片复用</strong>
                </article>
              </div>
            </section>
          </div>
        )}

        {activeSection === "models" && (
          <div className="settings-stack">
            <div className="settings-hero">
              <div>
                <h2>模型与渠道</h2>
              </div>
              <Link className="ghost-button" to="/presets">
                前往预设页
              </Link>
            </div>

            <div className="settings-panel-grid">
              <section className="settings-panel">
                <div className="panel-head">
                  <Sparkles size={18} />
                  <div>
                    <h3>默认预设</h3>
                  </div>
                </div>
                <label className="stack-label settings-preset-field">
                  预设
                  <select value={selectedPresetId} onChange={(event) => setSelectedPresetId(event.target.value)}>
                    {presets.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.name} · {preset.model || "未指定模型"}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="button-row">
                  <button className="primary-button" onClick={saveDefaultPreset} disabled={workingAction === "preset"}>
                    {workingAction === "preset" ? "保存中..." : "保存默认预设"}
                  </button>
                </div>
                {modelNotice && <div className="inline-notice">{modelNotice}</div>}
              </section>

              <section className="settings-panel">
                <div className="panel-head">
                  <Settings size={18} />
                  <div>
                    <h3>当前生效链路</h3>
                  </div>
                </div>
                <div className="settings-stat-list">
                  <div>
                    <span>当前默认预设</span>
                    <strong>{activePreset?.name ?? "未配置"}</strong>
                    <small>{activePreset?.model ?? "未指定模型"}</small>
                  </div>
                  <div>
                    <span>默认渠道</span>
                    <strong>{activeProvider?.name ?? "未配置"}</strong>
                    <small>{activeProvider?.baseUrl ?? "未设置地址"}</small>
                  </div>
                  <div>
                    <span>已启用渠道</span>
                    <strong>{providers.filter((provider) => provider.enabled).length}</strong>
                    <small>共 {providers.length} 个渠道</small>
                  </div>
                </div>
              </section>
            </div>
          </div>
        )}

        {activeSection === "storage" && (
          <div className="settings-stack">
            <div className="settings-hero">
              <div>
                <h2>存储与备份</h2>
              </div>
            </div>

            <div className="settings-panel-grid">
              <section className="settings-panel">
                <div className="panel-head">
                  <HardDrive size={18} />
                  <div>
                    <h3>本地路径</h3>
                  </div>
                </div>
                <div className="settings-stat-list">
                  <div>
                    <span>数据目录</span>
                    <strong>{status?.dataRoot ?? "用户数据目录"}</strong>
                  </div>
                  <div>
                    <span>主数据文件</span>
                    <strong>{status?.dataPath ?? "用户数据目录/store.json"}</strong>
                  </div>
                  <div>
                    <span>密钥配置文件</span>
                    <strong>{status?.providerSecretsPath ?? "用户数据目录/provider-secrets.json"}</strong>
                  </div>
                  <div>
                    <span>上传图片目录</span>
                    <strong>{status?.uploadsPath ?? "用户数据目录/uploads"}</strong>
                  </div>
                  <div>
                    <span>部署模式</span>
                    <strong>{status?.mode === "local-dev" ? "前后端本地开发" : status?.mode ?? "本地运行"}</strong>
                  </div>
                </div>
              </section>

              <section className="settings-panel">
                <div className="panel-head">
                  <Download size={18} />
                  <div>
                    <h3>备份导出</h3>
                  </div>
                </div>
                <div className="button-row">
                  <input
                    ref={backupInputRef}
                    className="hidden-input"
                    type="file"
                    accept=".json,application/json"
                    onChange={importBackup}
                  />
                  <button
                    className="primary-button"
                    onClick={() => void downloadJson("/api/export", `lumentale-backup-${new Date().toISOString().slice(0, 10)}.json`)}
                  >
                    导出完整备份
                  </button>
                  <button
                    className="ghost-button"
                    onClick={() => backupInputRef.current?.click()}
                    disabled={workingAction === "backup-import"}
                  >
                    <Upload size={16} /> {workingAction === "backup-import" ? "导入中..." : "导入备份"}
                  </button>
                </div>
                <div className="muted-note">完整备份不包含渠道密钥，密钥独立保存在本机私有目录。</div>
                {maintenanceNotice && <div className="inline-notice">{maintenanceNotice}</div>}
              </section>
            </div>
          </div>
        )}

        {activeSection === "library" && (
          <div className="settings-stack">
            <div className="settings-hero">
              <div>
                <h2>内容管理</h2>
              </div>
            </div>

            <div className="settings-summary-grid">
              <article>
                <Sparkles size={18} />
                <strong>{characters.length}</strong>
                <span>角色卡</span>
              </article>
              <article>
                <SwatchBook size={18} />
                <strong>{worldbooks.length}</strong>
                <span>世界书</span>
              </article>
              <article>
                <Database size={18} />
                <strong>{worldPacks.length}</strong>
                <span>世界</span>
              </article>
              <article>
                <MessageSquare size={18} />
                <strong>{conversations.length}</strong>
                <span>聊天存档</span>
              </article>
              <article>
                <Image size={18} />
                <strong>{assets.length}</strong>
                <span>已上传图片</span>
              </article>
              <article>
                <Image size={18} />
                <strong>{imageMessagesCount}</strong>
                <span>带图消息</span>
              </article>
            </div>

            <div className="settings-panel-grid">
              <section className="settings-panel">
                <div className="panel-head">
                  <Trash2 size={18} />
                  <div>
                    <h3>空聊天清理</h3>
                  </div>
                </div>
                <div className="maintenance-row">
                  <div>
                    <strong>{emptyConversationCount}</strong>
                    <span>当前空聊天数</span>
                  </div>
                  <button
                    className="danger-button"
                    onClick={runCleanupEmptyConversations}
                    disabled={workingAction === "empty-conversations"}
                  >
                    {workingAction === "empty-conversations" ? "清理中..." : "清理空聊天"}
                  </button>
                </div>
              </section>

              <section className="settings-panel">
                <div className="panel-head">
                  <Image size={18} />
                  <div>
                    <h3>未引用图片清理</h3>
                  </div>
                </div>
                <div className="maintenance-row">
                  <div>
                    <strong>{unusedAssetCount}</strong>
                    <span>当前未引用图片数</span>
                  </div>
                  <button
                    className="danger-button"
                    onClick={runCleanupUnusedAssets}
                    disabled={workingAction === "unused-assets"}
                  >
                    {workingAction === "unused-assets" ? "清理中..." : "清理未引用图片"}
                  </button>
                </div>
              </section>
            </div>

            {maintenanceNotice && <div className="inline-notice">{maintenanceNotice}</div>}
          </div>
        )}

        {activeSection === "about" && (
          <div className="settings-stack">
            <div className="settings-hero">
              <div>
                <h2>运行状态</h2>
              </div>
              <button className="ghost-button" onClick={() => void refreshStatus()}>
                <RefreshCcw size={16} /> 刷新状态
              </button>
            </div>

            <div className="settings-panel-grid">
              <section className="settings-panel">
                <div className="panel-head">
                  <Database size={18} />
                  <div>
                    <h3>服务状态</h3>
                  </div>
                </div>
                <div className="settings-stat-list">
                  <div>
                    <span>应用名</span>
                    <strong>{status?.appName ?? "LumenTale"}</strong>
                  </div>
                  <div>
                    <span>最后心跳</span>
                    <strong>{status ? new Date(status.time).toLocaleString("zh-CN") : "读取中..."}</strong>
                  </div>
                  <div>
                    <span>当前主题</span>
                    <strong>{resolvedTheme === "dark" ? "暗夜模式" : "浅色模式"}</strong>
                  </div>
                </div>
                {statusNotice && <div className="inline-notice">{statusNotice}</div>}
              </section>

              <section className="settings-panel">
                <div className="panel-head">
                  <Sparkles size={18} />
                  <div>
                    <h3>当前默认链路</h3>
                  </div>
                </div>
                <div className="settings-stat-list">
                  <div>
                    <span>默认预设</span>
                    <strong>{status?.activePreset?.name ?? activePreset?.name ?? "未配置"}</strong>
                    <small>{status?.activePreset?.model ?? activePreset?.model ?? "未指定模型"}</small>
                  </div>
                  <div>
                    <span>默认渠道</span>
                    <strong>{status?.activeProvider?.name ?? activeProvider?.name ?? "未配置"}</strong>
                    <small>{status?.activeProvider?.baseUrl ?? activeProvider?.baseUrl ?? "未设置地址"}</small>
                  </div>
                </div>
              </section>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
