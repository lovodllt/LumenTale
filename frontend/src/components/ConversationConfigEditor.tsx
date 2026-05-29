import type { ConversationConfigTemplate, Preset, Provider } from "../lib/types";
import { modelParameterHelp } from "../lib/modelParameterHelp";
import { TooltipLabel } from "./TooltipLabel";

type ConversationConfigEditorProps = {
  config?: ConversationConfigTemplate;
  presets: Preset[];
  providers: Provider[];
  onChange: (next: ConversationConfigTemplate) => void;
};

const defaultConfig = (config?: ConversationConfigTemplate): ConversationConfigTemplate => ({
  customAvatarUrl: config?.customAvatarUrl ?? "",
  userAvatarUrl: config?.userAvatarUrl ?? "",
  showUserAvatar: config?.showUserAvatar === true,
  backgroundUrl: config?.backgroundUrl ?? "",
  presetId: config?.presetId ?? "",
  providerId: config?.providerId ?? "",
  model: config?.model ?? "",
  temperature: config?.temperature,
  topP: config?.topP,
  maxTokens: config?.maxTokens,
  frequencyPenalty: config?.frequencyPenalty,
  presencePenalty: config?.presencePenalty,
  promptPrefix: config?.promptPrefix ?? "",
  promptNotes: config?.promptNotes ?? "",
  promptSuffix: config?.promptSuffix ?? "",
  contextSettings: {
    enableSummary: config?.contextSettings?.enableSummary !== false,
    enableMemory: config?.contextSettings?.enableMemory !== false,
    summaryStyle: "balanced",
    memoryMode: "auto",
    maxMemoryItems: config?.contextSettings?.maxMemoryItems ?? 6,
    targetInputBudget: config?.contextSettings?.targetInputBudget
  }
});

export function ConversationConfigEditor({
  config,
  presets,
  providers,
  onChange
}: ConversationConfigEditorProps) {
  const value = defaultConfig(config);

  const patch = (patchValue: Partial<ConversationConfigTemplate>) => {
    onChange({ ...value, ...patchValue });
  };

  const patchContext = (patchValue: Partial<NonNullable<ConversationConfigTemplate["contextSettings"]>>) => {
    patch({
      contextSettings: {
        ...value.contextSettings,
        ...patchValue,
        enableSummary: patchValue.enableSummary ?? value.contextSettings?.enableSummary ?? true,
        enableMemory: patchValue.enableMemory ?? value.contextSettings?.enableMemory ?? true,
        summaryStyle: "balanced",
        memoryMode: "auto",
        maxMemoryItems: patchValue.maxMemoryItems ?? value.contextSettings?.maxMemoryItems ?? 6
      }
    });
  };

  return (
    <div className="runtime-config-grid">
      <section className="runtime-config-section">
        <div className="character-panel-head">
          <strong>模型与采样</strong>
        </div>
        <div className="form-grid two runtime-config-fields">
          <label>
            预设
            <select value={value.presetId ?? ""} onChange={(event) => patch({ presetId: event.target.value })}>
              <option value="">使用系统默认预设</option>
              {presets.map((preset) => (
                <option key={preset.id} value={preset.id}>{preset.name}</option>
              ))}
            </select>
          </label>
          <label>
            渠道
            <select value={value.providerId ?? ""} onChange={(event) => patch({ providerId: event.target.value })}>
              <option value="">跟随预设</option>
              {providers.map((provider) => (
                <option key={provider.id} value={provider.id}>{provider.name}</option>
              ))}
            </select>
          </label>
          <label className="wide">
            模型标识
            <input value={value.model ?? ""} onChange={(event) => patch({ model: event.target.value })} placeholder="留空则跟随预设" />
          </label>
          <label>
            <TooltipLabel label="温度" tooltip={modelParameterHelp.temperature} />
            <input
              type="number"
              min="0"
              max="1"
              step="0.01"
              value={value.temperature ?? ""}
              onChange={(event) => patch({ temperature: event.target.value === "" ? undefined : Number(event.target.value) })}
              placeholder="0.7"
            />
          </label>
          <label>
            <TooltipLabel label="Top P" tooltip={modelParameterHelp.topP} />
            <input
              type="number"
              min="0"
              max="1"
              step="0.01"
              value={value.topP ?? ""}
              onChange={(event) => patch({ topP: event.target.value === "" ? undefined : Number(event.target.value) })}
              placeholder="0.9"
            />
          </label>
          <label>
            <TooltipLabel label="最大输出长度" tooltip={modelParameterHelp.maxTokens} />
            <input
              type="number"
              min="64"
              max="8192"
              step="64"
              value={value.maxTokens ?? ""}
              onChange={(event) => patch({ maxTokens: event.target.value === "" ? undefined : Number(event.target.value) })}
              placeholder="1024"
            />
          </label>
          <label>
            <TooltipLabel label="频率惩罚" tooltip={modelParameterHelp.frequencyPenalty} />
            <input
              type="number"
              min="-2"
              max="2"
              step="0.01"
              value={value.frequencyPenalty ?? ""}
              onChange={(event) => patch({ frequencyPenalty: event.target.value === "" ? undefined : Number(event.target.value) })}
              placeholder="0"
            />
          </label>
          <label>
            <TooltipLabel label="存在惩罚" tooltip={modelParameterHelp.presencePenalty} />
            <input
              type="number"
              min="-2"
              max="2"
              step="0.01"
              value={value.presencePenalty ?? ""}
              onChange={(event) => patch({ presencePenalty: event.target.value === "" ? undefined : Number(event.target.value) })}
              placeholder="0"
            />
          </label>
        </div>
      </section>

      <section className="runtime-config-section">
        <div className="character-panel-head">
          <strong>聊天提示词</strong>
        </div>
        <div className="form-grid one runtime-config-fields">
          <label>
            前置词
            <textarea className="prompt-textarea" value={value.promptPrefix ?? ""} onChange={(event) => patch({ promptPrefix: event.target.value })} />
          </label>
          <label>
            提示词
            <textarea className="prompt-textarea prompt-textarea-main" value={value.promptNotes ?? ""} onChange={(event) => patch({ promptNotes: event.target.value })} />
          </label>
          <label>
            后置词
            <textarea className="prompt-textarea" value={value.promptSuffix ?? ""} onChange={(event) => patch({ promptSuffix: event.target.value })} />
          </label>
        </div>
      </section>

      <section className="runtime-config-section">
        <div className="character-panel-head">
          <strong>上下文与外观默认值</strong>
        </div>
        <div className="runtime-config-toggle-grid">
          <label className="linked-row runtime-config-toggle">
            <input
              type="checkbox"
              checked={value.contextSettings?.enableSummary !== false}
              onChange={(event) => patchContext({ enableSummary: event.target.checked })}
            />
            <span>启用摘要压缩</span>
          </label>
          <label className="linked-row runtime-config-toggle">
            <input
              type="checkbox"
              checked={value.contextSettings?.enableMemory !== false}
              onChange={(event) => patchContext({ enableMemory: event.target.checked })}
            />
            <span>启用长期记忆</span>
          </label>
          <label className="linked-row runtime-config-toggle">
            <input
              type="checkbox"
              checked={value.showUserAvatar === true}
              onChange={(event) => patch({ showUserAvatar: event.target.checked })}
            />
            <span>默认显示用户头像</span>
          </label>
        </div>
        <div className="form-grid two runtime-config-fields">
          <label>
            最大记忆条数
            <input
              type="number"
              min="1"
              max="12"
              value={value.contextSettings?.maxMemoryItems ?? 6}
              onChange={(event) => patchContext({ maxMemoryItems: Number(event.target.value) || 6 })}
            />
          </label>
          <label>
            目标输入预算
            <input
              type="number"
              min="512"
              max="12000"
              step="128"
              value={value.contextSettings?.targetInputBudget ?? ""}
              onChange={(event) =>
                patchContext({
                  targetInputBudget: event.target.value === "" ? undefined : Number(event.target.value)
                })
              }
              placeholder="留空自动估算"
            />
          </label>
          <label>
            角色头像覆盖
            <input value={value.customAvatarUrl ?? ""} onChange={(event) => patch({ customAvatarUrl: event.target.value })} placeholder="留空则回退卡片头像/封面" />
          </label>
          <label>
            用户头像
            <input value={value.userAvatarUrl ?? ""} onChange={(event) => patch({ userAvatarUrl: event.target.value })} placeholder="默认留空" />
          </label>
          <label className="wide">
            背景图
            <input value={value.backgroundUrl ?? ""} onChange={(event) => patch({ backgroundUrl: event.target.value })} placeholder="默认留空" />
          </label>
        </div>
      </section>
    </div>
  );
}
