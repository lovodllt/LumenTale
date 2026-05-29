import { ChangeEvent, useEffect, useRef, useState } from "react";
import { Download, FolderTree, Palette, Shield, Sparkles, Upload } from "lucide-react";
import { api } from "../lib/api";
import type { Asset, BackupSelection, Character, Conversation, Preset, Provider, SystemStatus, WorldPack, Worldbook } from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";

type ThemeMode = "light" | "dark" | "system";
type DensityMode = "comfortable" | "compact";
type SettingsSection = "appearance" | "backup";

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
  onPresetsUpdate?: (providers: Provider[], presets: Preset[]) => void;
  onRefresh: () => Promise<void>;
};

const defaultBackupSelection: BackupSelection = {
  charactersAndWorlds: true,
  conversations: true,
  providersAndPresets: true,
  assets: true,
  importSources: true,
  secrets: false
};

const backupOptions: Array<{ key: "charactersAndWorlds" | "conversations" | "providersAndPresets" | "assets" | "secrets"; label: string }> = [
  { key: "charactersAndWorlds", label: "角色与世界" },
  { key: "conversations", label: "聊天记录" },
  { key: "providersAndPresets", label: "渠道与预设" },
  { key: "assets", label: "本地图片与附件" },
  { key: "secrets", label: "密钥" }
];

export function SettingsPage({
  characters,
  worldbooks: _worldbooks,
  worldPacks: _worldPacks,
  conversations,
  assets,
  providers,
  presets,
  themeMode,
  resolvedTheme,
  densityMode: _densityMode,
  onThemeModeChange,
  onDensityModeChange: _onDensityModeChange,
  onPresetsUpdate: _onPresetsUpdate,
  onRefresh
}: SettingsPageProps) {
  const backupInputRef = useRef<HTMLInputElement>(null);
  const [activeSection, setActiveSection] = useState<SettingsSection>("appearance");
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [statusError, setStatusError] = useAutoDismissMessage();
  const [notice, setNotice] = useAutoDismissMessage();
  const [workingAction, setWorkingAction] = useState("");
  const [showExportModal, setShowExportModal] = useState(false);
  const [backupSelection, setBackupSelection] = useState<BackupSelection>(defaultBackupSelection);
  const [lastExportPath, setLastExportPath] = useState("");

  useEffect(() => {
    void refreshStatus();
  }, []);

  async function refreshStatus() {
    try {
      const nextStatus = await api.fetchSystemStatus();
      setStatus(nextStatus);
      setStatusError("");
    } catch (error) {
      setStatusError(error instanceof Error ? error.message : "状态读取失败");
    }
  }

  function updateBackupSelection(key: keyof BackupSelection, checked: boolean) {
    setBackupSelection((current) => ({
      ...current,
      [key]: checked
    }));
  }

  async function exportBackup() {
    setWorkingAction("backup-export");
    setNotice("");
    try {
      const result = await api.exportBackup({
        ...backupSelection,
        importSources: backupSelection.charactersAndWorlds
      });
      setLastExportPath(result.filePath);
      setNotice(`备份已导出到 ${result.filePath}`);
      setShowExportModal(false);
      await refreshStatus();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "备份导出失败");
    } finally {
      setWorkingAction("");
    }
  }

  async function revealBackupPath() {
    const targetPath = lastExportPath || backupDirectoryPath;
    if (!targetPath) return;
    try {
      await api.revealSourceFileInDesktop(targetPath);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "打开目录失败");
    }
  }

  async function importBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const confirmed = window.confirm("导入备份会替换当前本地数据，继续吗？");
    if (!confirmed) {
      event.target.value = "";
      return;
    }
    setWorkingAction("backup-import");
    setNotice("");
    try {
      const result = await api.importBackup(file);
      await onRefresh();
      await refreshStatus();
      setNotice(
        result.rehydration?.charactersUpdated || result.rehydration?.worldbooksUpdated
          ? `备份已导入，已恢复缺失源文件。导入前备份：${result.backupPath}`
          : `备份已导入。导入前备份：${result.backupPath}`
      );
      event.target.value = "";
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "备份导入失败");
    } finally {
      setWorkingAction("");
    }
  }

  const sections: Array<{ id: SettingsSection; label: string; icon: typeof Palette }> = [
    { id: "appearance", label: "外观", icon: Palette },
    { id: "backup", label: "备份迁移", icon: FolderTree }
  ];
  const activeSectionMeta = sections.find((section) => section.id === activeSection) ?? sections[0];
  const backupDirectoryPath = status?.dataRoot ? `${status.dataRoot.replace(/[\\/]$/, "")}/backups` : "";

  return (
    <>
      <div className="settings-workspace">
        <aside className="settings-sidebar">
          <div className="settings-nav settings-nav-side">
            {sections.map((section) => {
              const Icon = section.icon;
              return (
                <button
                  key={section.id}
                  className={`settings-nav-item ${activeSection === section.id ? "active" : ""}`}
                  onClick={() => setActiveSection(section.id)}
                >
                  <Icon size={16} />
                  <div>
                    <strong>{section.label}</strong>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        <section className="settings-main">
          <div className="settings-main-shell">
            <div className={`settings-stack ${activeSection === "backup" ? "settings-stack-backup" : ""}`}>
              <div className="settings-hero">
                <div className="settings-hero-copy">
                  <h2>{activeSectionMeta.label}</h2>
                </div>
              </div>

              {(notice || statusError) && <div className={`inline-notice ${statusError ? "danger" : ""}`}>{statusError || notice}</div>}

              {activeSection === "appearance" && (
                <>
                  <div className="settings-action-grid">
                    <section className="settings-panel settings-action-card">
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

                    <section className="settings-panel settings-action-card">
                      <div className="panel-head">
                        <Sparkles size={18} />
                        <div>
                          <h3>更多外观</h3>
                        </div>
                      </div>
                      <div className="settings-reserved-slot" />
                    </section>
                  </div>

                  <section className="settings-panel">
                    <div className="panel-head">
                      <Palette size={18} />
                      <div>
                        <h3>当前界面</h3>
                      </div>
                    </div>
                    <div className="settings-stat-list settings-stat-list-dual">
                      <div>
                        <span>当前主题</span>
                        <strong>{resolvedTheme === "dark" ? "暗夜模式" : "浅色模式"}</strong>
                      </div>
                      <div>
                        <span>跟随系统</span>
                        <strong>{themeMode === "system" ? `已启用 · 当前${resolvedTheme === "dark" ? "暗夜" : "浅色"}` : "未启用"}</strong>
                      </div>
                    </div>
                  </section>
                </>
              )}

              {activeSection === "backup" && (
                <>
                  <div className="settings-action-grid settings-backup-grid">
                    <section className="settings-panel settings-action-card settings-backup-card">
                      <div className="panel-head">
                        <FolderTree size={18} />
                        <div>
                          <h3>备份导出</h3>
                        </div>
                      </div>
                      <div className="settings-info-list">
                        <article>
                          <span>用户目录</span>
                          <strong className="settings-path-value">{status?.dataRoot ?? "读取中..."}</strong>
                        </article>
                        <article>
                          <span>备份位置</span>
                          <strong className="settings-path-value">{lastExportPath || backupDirectoryPath || "用户目录/backups"}</strong>
                        </article>
                      </div>
                      <div className="button-row settings-action-buttons">
                        <button className="primary-button" onClick={() => setShowExportModal(true)}>
                          <Download size={16} /> 导出备份
                        </button>
                        <button className="ghost-button" onClick={() => void revealBackupPath()}>
                          <FolderTree size={16} /> 打开目录
                        </button>
                      </div>
                    </section>

                    <section className="settings-panel settings-action-card settings-backup-card settings-import-card">
                      <div className="panel-head">
                        <Upload size={18} />
                        <div>
                          <h3>导入备份</h3>
                        </div>
                      </div>
                      <div className="button-row settings-import-actions">
                        <input
                          ref={backupInputRef}
                          className="hidden-input"
                          type="file"
                          accept=".zip,.json,application/zip,application/json"
                          onChange={importBackup}
                        />
                        <button
                          className="primary-button"
                          onClick={() => backupInputRef.current?.click()}
                          disabled={workingAction === "backup-import"}
                        >
                          <Upload size={16} /> {workingAction === "backup-import" ? "导入中..." : "导入备份"}
                        </button>
                      </div>
                    </section>
                  </div>

                  <section className="settings-panel settings-backup-metrics">
                    <div className="panel-head">
                      <Shield size={18} />
                      <div>
                        <h3>当前数据</h3>
                      </div>
                    </div>
                    <div className="settings-metric-list">
                      <article>
                        <span>角色卡</span>
                        <strong>{characters.length}</strong>
                      </article>
                      <article>
                        <span>聊天记录</span>
                        <strong>{conversations.length}</strong>
                      </article>
                      <article>
                        <span>渠道</span>
                        <strong>{providers.length}</strong>
                      </article>
                      <article>
                        <span>预设</span>
                        <strong>{presets.length}</strong>
                      </article>
                      <article>
                        <span>本地附件</span>
                        <strong>{assets.length}</strong>
                      </article>
                    </div>
                  </section>
                </>
              )}

            </div>
          </div>
        </section>
      </div>

      {showExportModal && (
        <div className="modal-backdrop" onClick={() => (workingAction ? null : setShowExportModal(false))}>
          <div className="floating-detail settings-export-modal" onClick={(event) => event.stopPropagation()}>
            <div className="detail-title">
              <div className="detail-title-copy">
                <h3>导出备份</h3>
                <span className="settings-export-path">保存到 {status?.dataRoot ? `${status.dataRoot}/backups` : "用户目录/backups"}</span>
              </div>
            </div>

            <div className="settings-export-body">
              <div className="settings-export-options">
                {backupOptions.map((option) => (
                  <label key={option.key} className="settings-check-row">
                    <div>
                      <strong>{option.label}</strong>
                    </div>
                    <input
                      type="checkbox"
                      checked={backupSelection[option.key]}
                      onChange={(event) => updateBackupSelection(option.key, event.target.checked)}
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="button-row">
              <button className="ghost-button" onClick={() => setShowExportModal(false)} disabled={workingAction === "backup-export"}>
                取消
              </button>
              <button className="primary-button" onClick={() => void exportBackup()} disabled={workingAction === "backup-export"}>
                {workingAction === "backup-export" ? "导出中..." : "确认导出"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
