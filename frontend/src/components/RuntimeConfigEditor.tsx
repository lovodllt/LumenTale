import { Plus, Trash2 } from "lucide-react";
import type { RuntimePresentationConfig } from "../lib/types";

type RuntimeConfigEditorProps = {
  runtime?: RuntimePresentationConfig;
  onPatch: (patch: Partial<RuntimePresentationConfig>) => void;
};

const tones: Array<NonNullable<RuntimePresentationConfig["runtimeTheme"]>["tone"]> = ["neutral", "calm", "mystic", "vivid"];
const backgroundStyles: Array<NonNullable<RuntimePresentationConfig["runtimeTheme"]>["backgroundStyle"]> = ["image", "gradient", "plain"];

export function RuntimeConfigEditor({ runtime, onPatch }: RuntimeConfigEditorProps) {
  const runtimeTheme = runtime?.runtimeTheme;
  const runtimeLayout = runtime?.runtimeLayout;
  const runtimeAssets = runtime?.runtimeAssets;
  const runtimeContent = runtime?.runtimeContent;
  const runtimeIntro = runtime?.runtimeIntro;
  const runtimeChatRender = runtime?.runtimeChatRender;
  const statusItems = runtimeContent?.statusItems ?? [];
  const quickActions = runtimeContent?.quickActions ?? [];

  const patchTheme = (patch: Partial<NonNullable<RuntimePresentationConfig["runtimeTheme"]>>) =>
    onPatch({ runtimeTheme: { ...runtimeTheme, ...patch } });

  const patchLayout = (patch: Partial<NonNullable<RuntimePresentationConfig["runtimeLayout"]>>) =>
    onPatch({ runtimeLayout: { ...runtimeLayout, ...patch } });

  const patchAssets = (patch: Partial<NonNullable<RuntimePresentationConfig["runtimeAssets"]>>) =>
    onPatch({ runtimeAssets: { ...runtimeAssets, ...patch } });

  const patchContent = (patch: Partial<NonNullable<RuntimePresentationConfig["runtimeContent"]>>) =>
    onPatch({ runtimeContent: { ...runtimeContent, ...patch } });

  const patchIntro = (patch: Partial<NonNullable<RuntimePresentationConfig["runtimeIntro"]>>) =>
    onPatch({ runtimeIntro: { ...runtimeIntro, ...patch } });

  const patchChatRender = (patch: Partial<NonNullable<RuntimePresentationConfig["runtimeChatRender"]>>) =>
    onPatch({ runtimeChatRender: { ...runtimeChatRender, ...patch } });

  return (
    <div className="runtime-config-grid">
      <section className="runtime-config-section">
        <div className="character-panel-head">
          <strong>前端入口</strong>
        </div>
        <div className="runtime-config-toggle-grid">
          <label className="linked-row runtime-config-toggle">
            <input
              type="checkbox"
              checked={runtimeIntro?.enabled === true}
              onChange={(event) => patchIntro({ enabled: event.target.checked })}
            />
            <span>启用介绍页前端</span>
          </label>
          <label className="linked-row runtime-config-toggle">
            <input
              type="checkbox"
              checked={runtimeChatRender?.enabled === true}
              onChange={(event) => patchChatRender({ enabled: event.target.checked })}
            />
            <span>启用聊天渲染壳</span>
          </label>
        </div>
        <div className="form-grid two runtime-config-fields">
          <label>
            运行模式
            <select
              value={runtime?.runtimeMode ?? "template"}
              onChange={(event) => onPatch({ runtimeMode: event.target.value as RuntimePresentationConfig["runtimeMode"] })}
            >
              <option value="template">template</option>
              <option value="frontend">frontend</option>
            </select>
          </label>
          <label>
            介绍页标题
            <input
              value={runtimeIntro?.title ?? ""}
              onChange={(event) => patchIntro({ title: event.target.value })}
              placeholder="世界介绍"
            />
          </label>
          <label className="wide">
            介绍页入口 HTML
            <input
              value={runtimeIntro?.entryHtml ?? ""}
              onChange={(event) => patchIntro({ entryHtml: event.target.value })}
              placeholder="/uploads/.../index.html"
            />
          </label>
          <label>
            结果模式
            <input
              value={runtimeIntro?.resultMode ?? "copy-only"}
              onChange={(event) => patchIntro({ resultMode: event.target.value as "copy-only" })}
              placeholder="copy-only"
            />
          </label>
          <label className="wide">
            聊天渲染壳入口 HTML
            <input
              value={runtimeChatRender?.shellEntryHtml ?? ""}
              onChange={(event) => patchChatRender({ shellEntryHtml: event.target.value })}
              placeholder="/uploads/.../index.html"
            />
          </label>
        </div>
      </section>

      <section className="runtime-config-section">
        <div className="character-panel-head">
          <strong>主题与文案</strong>
        </div>
        <div className="form-grid two runtime-config-fields">
          <label>
            舞台标题
            <input
              value={runtimeContent?.stageTitle ?? ""}
              onChange={(event) => patchContent({ stageTitle: event.target.value })}
            />
          </label>
          <label>
            顶部标签
            <input
              value={runtimeContent?.introLabel ?? ""}
              onChange={(event) => patchContent({ introLabel: event.target.value })}
              placeholder="当前舞台"
            />
          </label>
          <label className="wide">
            运行页摘要
            <textarea
              className="prompt-textarea"
              value={runtimeContent?.summary ?? ""}
              onChange={(event) => patchContent({ summary: event.target.value })}
            />
          </label>
          <label>
            主题气质
            <select
              value={runtimeTheme?.tone ?? "neutral"}
              onChange={(event) => patchTheme({ tone: event.target.value as NonNullable<RuntimePresentationConfig["runtimeTheme"]>["tone"] })}
            >
              {tones.map((tone) => (
                <option key={tone} value={tone}>{tone}</option>
              ))}
            </select>
          </label>
          <label>
            背景样式
            <select
              value={runtimeTheme?.backgroundStyle ?? "image"}
              onChange={(event) => patchTheme({ backgroundStyle: event.target.value as NonNullable<RuntimePresentationConfig["runtimeTheme"]>["backgroundStyle"] })}
            >
              {backgroundStyles.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
          </label>
          <label>
            主题色
            <input
              value={runtimeTheme?.accentColor ?? ""}
              onChange={(event) => patchTheme({ accentColor: event.target.value })}
              placeholder="#7de2b0"
            />
          </label>
          <label>
            面板底色
            <input
              value={runtimeTheme?.surfaceColor ?? ""}
              onChange={(event) => patchTheme({ surfaceColor: event.target.value })}
              placeholder="rgb(12 16 15 / 0.9)"
            />
          </label>
          <label>
            文本色
            <input
              value={runtimeTheme?.textColor ?? ""}
              onChange={(event) => patchTheme({ textColor: event.target.value })}
              placeholder="#eef6f2"
            />
          </label>
        </div>
      </section>

      <section className="runtime-config-section">
        <div className="character-panel-head">
          <strong>布局与开关</strong>
        </div>
        <div className="runtime-config-toggle-grid">
          <label className="linked-row runtime-config-toggle">
            <input
              type="checkbox"
              checked={runtimeLayout?.showStageMedia !== false}
              onChange={(event) => patchLayout({ showStageMedia: event.target.checked })}
            />
            <span>显示主视觉</span>
          </label>
          <label className="linked-row runtime-config-toggle">
            <input
              type="checkbox"
              checked={runtimeLayout?.showStatusPanel !== false}
              onChange={(event) => patchLayout({ showStatusPanel: event.target.checked })}
            />
            <span>显示侧栏信息</span>
          </label>
          <label className="linked-row runtime-config-toggle">
            <input
              type="checkbox"
              checked={runtimeLayout?.showQuickActions !== false}
              onChange={(event) => patchLayout({ showQuickActions: event.target.checked })}
            />
            <span>显示快捷动作</span>
          </label>
          <label className="linked-row runtime-config-toggle">
            <input
              type="checkbox"
              checked={runtimeLayout?.showAmbientPlayer === true}
              onChange={(event) => patchLayout({ showAmbientPlayer: event.target.checked })}
            />
            <span>默认显示音频区</span>
          </label>
          <label>
            舞台排布
            <select
              value={runtimeLayout?.stageAlignment ?? "center"}
              onChange={(event) => patchLayout({ stageAlignment: event.target.value as "center" | "split" })}
            >
              <option value="center">居中</option>
              <option value="split">分栏</option>
            </select>
          </label>
        </div>
      </section>

      <section className="runtime-config-section">
        <div className="character-panel-head">
          <strong>资源</strong>
        </div>
        <div className="form-grid two runtime-config-fields">
          <label>
            背景图
            <input
              value={runtimeAssets?.backgroundUrl ?? ""}
              onChange={(event) => patchAssets({ backgroundUrl: event.target.value })}
              placeholder="/uploads/..."
            />
          </label>
          <label>
            舞台图
            <input
              value={runtimeAssets?.stageImageUrl ?? ""}
              onChange={(event) => patchAssets({ stageImageUrl: event.target.value })}
              placeholder="/uploads/..."
            />
          </label>
          <label>
            立绘图
            <input
              value={runtimeAssets?.portraitUrl ?? ""}
              onChange={(event) => patchAssets({ portraitUrl: event.target.value })}
              placeholder="/uploads/..."
            />
          </label>
          <label>
            地图图
            <input
              value={runtimeAssets?.mapImageUrl ?? ""}
              onChange={(event) => patchAssets({ mapImageUrl: event.target.value })}
              placeholder="/uploads/..."
            />
          </label>
          <label>
            背景音乐
            <input
              value={runtimeAssets?.bgmUrl ?? ""}
              onChange={(event) => patchAssets({ bgmUrl: event.target.value })}
              placeholder="/uploads/..."
            />
          </label>
          <label>
            环境音
            <input
              value={runtimeAssets?.ambientUrl ?? ""}
              onChange={(event) => patchAssets({ ambientUrl: event.target.value })}
              placeholder="/uploads/..."
            />
          </label>
        </div>
      </section>

      <section className="runtime-config-section">
        <div className="character-panel-head">
          <strong>状态卡</strong>
          <button
            type="button"
            className="ghost-button"
            onClick={() =>
              patchContent({
                statusItems: [...statusItems, { label: "新状态", value: "内容" }]
              })
            }
          >
            <Plus size={14} /> 新增
          </button>
        </div>
        <div className="runtime-config-list">
          {statusItems.length > 0 ? statusItems.map((item, index) => (
            <div className="runtime-config-row" key={`${item.label}-${index}`}>
              <input
                value={item.label}
                onChange={(event) =>
                  patchContent({
                    statusItems: statusItems.map((current, currentIndex) =>
                      currentIndex === index ? { ...current, label: event.target.value } : current
                    )
                  })
                }
                placeholder="标签"
              />
              <input
                value={item.value}
                onChange={(event) =>
                  patchContent({
                    statusItems: statusItems.map((current, currentIndex) =>
                      currentIndex === index ? { ...current, value: event.target.value } : current
                    )
                  })
                }
                placeholder="值"
              />
              <button
                type="button"
                className="icon-button"
                onClick={() =>
                  patchContent({
                    statusItems: statusItems.filter((_, currentIndex) => currentIndex !== index)
                  })
                }
                title="删除状态卡"
              >
                <Trash2 size={14} />
              </button>
            </div>
          )) : (
            <div className="empty-inline">未配置状态卡时，会自动回退到默认信息。</div>
          )}
        </div>
      </section>

      <section className="runtime-config-section">
        <div className="character-panel-head">
          <strong>快捷动作</strong>
          <button
            type="button"
            className="ghost-button"
            onClick={() =>
              patchContent({
                quickActions: [...quickActions, { id: `action-${Date.now()}`, label: "快捷动作", prompt: "" }]
              })
            }
          >
            <Plus size={14} /> 新增
          </button>
        </div>
        <div className="runtime-config-list">
          {quickActions.length > 0 ? quickActions.map((item, index) => (
            <div className="runtime-config-action-card" key={item.id || `action-${index}`}>
              <div className="runtime-config-row">
                <input
                  value={item.label}
                  onChange={(event) =>
                    patchContent({
                      quickActions: quickActions.map((current, currentIndex) =>
                        currentIndex === index ? { ...current, label: event.target.value } : current
                      )
                    })
                  }
                  placeholder="按钮文案"
                />
                <button
                  type="button"
                  className="icon-button"
                  onClick={() =>
                    patchContent({
                      quickActions: quickActions.filter((_, currentIndex) => currentIndex !== index)
                    })
                  }
                  title="删除快捷动作"
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <textarea
                className="prompt-textarea"
                value={item.prompt ?? ""}
                onChange={(event) =>
                  patchContent({
                    quickActions: quickActions.map((current, currentIndex) =>
                      currentIndex === index ? { ...current, prompt: event.target.value } : current
                    )
                  })
                }
                placeholder="点击后发送的提示词，可留空。"
              />
            </div>
          )) : (
            <div className="empty-inline">未配置快捷动作时，运行页底部不会额外显示动作按钮。</div>
          )}
        </div>
      </section>
    </div>
  );
}
