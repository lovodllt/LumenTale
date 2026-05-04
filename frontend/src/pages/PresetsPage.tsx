import { ChangeEvent, useEffect, useMemo, useState } from "react";
import { Check, CheckCircle2, DownloadCloud, Eye, EyeOff, Plus, Save, SlidersHorizontal, Sparkles, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import type { Preset, Provider, ProviderModel } from "../lib/types";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";

type PresetsPageProps = {
  providers: Provider[];
  presets: Preset[];
  onPresetsUpdate: (providers: Provider[], presets: Preset[]) => void;
};

export function PresetsPage({ providers, presets, onPresetsUpdate }: PresetsPageProps) {
  const [draftProviders, setDraftProviders] = useState(providers);
  const [draftPresets, setDraftPresets] = useState(presets);
  const [selectedProviderId, setSelectedProviderId] = useState(providers[0]?.id ?? "");
  const [selectedPresetId, setSelectedPresetId] = useState(presets[0]?.id ?? "");
  const [providerModels, setProviderModels] = useState<ProviderModel[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testingChat, setTestingChat] = useState(false);
  const [modelsNotice, setModelsNotice] = useAutoDismissMessage();
  const [saveNotice, setSaveNotice] = useAutoDismissMessage();
  const [showApiKey, setShowApiKey] = useState(false);
  const [providerSelectionMode, setProviderSelectionMode] = useState(false);
  const [presetSelectionMode, setPresetSelectionMode] = useState(false);
  const [selectedProviderIds, setSelectedProviderIds] = useState<string[]>([]);
  const [selectedPresetIds, setSelectedPresetIds] = useState<string[]>([]);

  useEffect(() => {
    setDraftProviders(providers);
    setDraftPresets(presets);
  }, [providers, presets]);

  useEffect(() => {
    if (!draftProviders.some((provider) => provider.id === selectedProviderId)) {
      setSelectedProviderId(draftProviders[0]?.id ?? "");
    }
    if (!draftPresets.some((preset) => preset.id === selectedPresetId)) {
      setSelectedPresetId(draftPresets[0]?.id ?? "");
    }
  }, [draftProviders, draftPresets, selectedProviderId, selectedPresetId]);

  const selectedProvider = draftProviders.find((provider) => provider.id === selectedProviderId) ?? draftProviders[0];
  const selectedPreset = draftPresets.find((preset) => preset.id === selectedPresetId) ?? draftPresets[0];

  const buildDefaultPreset = (provider?: Provider) => ({
    id: crypto.randomUUID(),
    name: "默认预设",
    providerId: provider?.id ?? "",
    providerName: provider?.name ?? "",
    model: "",
    temperature: 0.7,
    topP: 0.9,
    maxTokens: 1024,
    frequencyPenalty: 0,
    presencePenalty: 0,
    active: true
  });

  const providerPresets = useMemo(
    () => draftPresets.filter((preset) =>
      preset.providerId === selectedProvider?.id || preset.providerName === selectedProvider?.name
    ),
    [draftPresets, selectedProvider?.id, selectedProvider?.name]
  );

  const updateProvider = (field: keyof Provider) =>
    (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      if (!selectedProvider) return;
      const previousName = selectedProvider.name;
      const nextValue =
        field === "enabled" && event.target instanceof HTMLInputElement ? event.target.checked : event.target.value;

      setDraftProviders((current) =>
        current.map((provider) =>
          provider.id === selectedProvider.id ? { ...provider, [field]: nextValue } : provider
        )
      );

      if (field === "name") {
        setDraftPresets((current) =>
          current.map((preset) =>
            preset.providerId === selectedProvider.id || preset.providerName === previousName
              ? { ...preset, providerId: selectedProvider.id, providerName: String(nextValue) }
              : preset
          )
        );
      }
    };

  const updatePreset = (field: keyof Preset) =>
    (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      if (!selectedPreset) return;
      setDraftPresets((current) =>
        current.map((preset) =>
          preset.id === selectedPreset.id
            ? {
                ...preset,
                [field]:
                  field === "temperature" ||
                  field === "topP" ||
                  field === "maxTokens" ||
                  field === "frequencyPenalty" ||
                  field === "presencePenalty"
                    ? Number(event.target.value)
                    : event.target.value
              }
            : preset
        )
      );
    };

  const setActivePreset = (presetId: string) => {
    setDraftPresets((current) =>
      current.map((preset) => ({ ...preset, active: preset.id === presetId }))
    );
  };

  const applySavedDrafts = (updatedProviders: Provider[], updatedPresets: Preset[]) => {
    setDraftProviders(updatedProviders);
    setDraftPresets(updatedPresets);
    onPresetsUpdate(updatedProviders, updatedPresets);
  };

  const save = async () => {
    try {
      const updated = await api.savePresets(draftProviders, draftPresets);
      applySavedDrafts(updated.providers, updated.presets);
      setSaveNotice("已保存渠道与预设");
    } catch (error) {
      setSaveNotice(error instanceof Error ? error.message : "保存失败");
    }
  };

  const addProvider = () => {
    const created = {
      id: crypto.randomUUID(),
      name: "新提供商",
      type: "openai-compatible",
      baseUrl: "http://localhost:11434/v1",
      apiKey: "",
      group: "",
      enabled: false
    };
    setDraftProviders((current) => [...current, created]);
    setSelectedProviderId(created.id);
    setProviderModels([]);
    setModelsNotice("");
  };

  const addPreset = () => {
    const created = {
      id: crypto.randomUUID(),
      name: "新预设",
      providerId: selectedProvider?.id ?? draftProviders[0]?.id ?? "",
      providerName: selectedProvider?.name ?? draftProviders[0]?.name ?? "",
      model: "",
      temperature: 0.7,
      topP: 0.9,
      maxTokens: 1024,
      frequencyPenalty: 0,
      presencePenalty: 0,
      active: draftPresets.length === 0
    };
    setDraftPresets((current) => [...current, created]);
    setSelectedPresetId(created.id);
  };

  const removePreset = async () => {
    if (!selectedPreset) return;
    const confirmed = window.confirm(`删除预设「${selectedPreset.name}」？`);
    if (!confirmed) return;

    let nextPresets = draftPresets.filter((preset) => preset.id !== selectedPreset.id);
    if (nextPresets.length === 0 && selectedProvider) {
      nextPresets = [buildDefaultPreset(selectedProvider)];
    } else if (selectedPreset.active && nextPresets[0]) {
      nextPresets[0] = { ...nextPresets[0], active: true };
    }

    try {
      const updated = await api.savePresets(draftProviders, nextPresets);
      applySavedDrafts(updated.providers, updated.presets);
      setSelectedPresetId(updated.presets[0]?.id ?? "");
      setSaveNotice(`已删除预设「${selectedPreset.name}」`);
    } catch (error) {
      setSaveNotice(error instanceof Error ? error.message : "删除预设失败");
    }
  };

  const toggleSelectedProvider = (providerId: string) => {
    setSelectedProviderIds((current) =>
      current.includes(providerId) ? current.filter((item) => item !== providerId) : [...current, providerId]
    );
  };

  const toggleSelectedPreset = (presetId: string) => {
    setSelectedPresetIds((current) =>
      current.includes(presetId) ? current.filter((item) => item !== presetId) : [...current, presetId]
    );
  };

  const removeSelectedProviders = async () => {
    if (selectedProviderIds.length === 0) return;
    const confirmed = window.confirm(`删除已选中的 ${selectedProviderIds.length} 个渠道？其关联预设也会一起删除。`);
    if (!confirmed) return;

    const nextProviders = draftProviders.filter((provider) => !selectedProviderIds.includes(provider.id));
    const removingNames = new Set(
      draftProviders.filter((provider) => selectedProviderIds.includes(provider.id)).map((provider) => provider.name)
    );
    let nextPresets = draftPresets.filter((preset) =>
      !selectedProviderIds.includes(preset.providerId ?? "") && !removingNames.has(preset.providerName)
    );
    if (nextPresets.length === 0 && nextProviders[0]) {
      nextPresets = [buildDefaultPreset(nextProviders[0])];
    } else if (!nextPresets.some((preset) => preset.active) && nextPresets[0]) {
      nextPresets[0] = { ...nextPresets[0], active: true };
    }

    try {
      const updated = await api.savePresets(nextProviders, nextPresets);
      applySavedDrafts(updated.providers, updated.presets);

      if (selectedProviderIds.includes(selectedProviderId)) {
        const fallback = updated.providers[0];
        setSelectedProviderId(fallback?.id ?? "");
        setProviderModels([]);
        setModelsNotice("");
      }

      if (!updated.presets.some((preset) => preset.id === selectedPresetId)) {
        setSelectedPresetId(updated.presets[0]?.id ?? "");
      }

      setProviderSelectionMode(false);
      setSelectedProviderIds([]);
      setSaveNotice(`已删除 ${selectedProviderIds.length} 个渠道`);
    } catch (error) {
      setSaveNotice(error instanceof Error ? error.message : "删除渠道失败");
    }
  };

  const removeSelectedPresets = async () => {
    if (selectedPresetIds.length === 0) return;
    const confirmed = window.confirm(`删除已选中的 ${selectedPresetIds.length} 个预设？`);
    if (!confirmed) return;

    let nextPresets = draftPresets.filter((preset) => !selectedPresetIds.includes(preset.id));
    if (nextPresets.length === 0 && (selectedProvider ?? draftProviders[0])) {
      nextPresets = [buildDefaultPreset(selectedProvider ?? draftProviders[0])];
    } else if (!nextPresets.some((preset) => preset.active) && nextPresets[0]) {
      nextPresets[0] = { ...nextPresets[0], active: true };
    }

    try {
      const updated = await api.savePresets(draftProviders, nextPresets);
      applySavedDrafts(updated.providers, updated.presets);
      setSelectedPresetIds([]);
      setPresetSelectionMode(false);
      if (!updated.presets.some((preset) => preset.id === selectedPresetId)) {
        setSelectedPresetId(updated.presets[0]?.id ?? "");
      }
      setSaveNotice(`已删除 ${selectedPresetIds.length} 个预设`);
    } catch (error) {
      setSaveNotice(error instanceof Error ? error.message : "删除预设失败");
    }
  };

  const fetchModels = async () => {
    if (!selectedProvider) return;
    setLoadingModels(true);
    setModelsNotice("");
    try {
      const result = await api.fetchProviderModels(selectedProvider);
      setProviderModels(result.models);
      setModelsNotice(result.models.length > 0 ? `已读取 ${result.models.length} 个模型` : "这个渠道暂时没有返回模型");
    } catch (error) {
      setModelsNotice(error instanceof Error ? error.message : "读取模型失败");
    } finally {
      setLoadingModels(false);
    }
  };

  const testChat = async () => {
    if (!selectedProvider) return;
    setTestingChat(true);
    setModelsNotice("");
    try {
      const result = await api.testProviderChat(selectedProvider, selectedPreset?.model);
      setModelsNotice(`聊天测试成功：${result.model} -> ${result.text}`);
    } catch (error) {
      setModelsNotice(error instanceof Error ? error.message : "聊天测试失败");
    } finally {
      setTestingChat(false);
    }
  };

  const importModel = (model: ProviderModel) => {
    if (!selectedProvider) return;
    const exists = draftPresets.some(
      (preset) =>
        (preset.providerId === selectedProvider.id || preset.providerName === selectedProvider.name) &&
        preset.model === model.id
    );
    if (exists) {
      setModelsNotice(`模型 ${model.id} 已经在预设里了`);
      return;
    }

    const created = {
      id: crypto.randomUUID(),
      name: model.label || model.id,
      providerId: selectedProvider.id,
      providerName: selectedProvider.name,
        model: model.id,
        temperature: 0.7,
        topP: 0.9,
        maxTokens: 1024,
        frequencyPenalty: 0,
        presencePenalty: 0,
        active: draftPresets.length === 0
      };
    setDraftPresets((current) => [created, ...current]);
    setSelectedPresetId(created.id);
    setModelsNotice(`已导入 ${model.id}`);
  };

  const importAllModels = () => {
    if (!selectedProvider || providerModels.length === 0) return;
    const existingKeys = new Set(draftPresets.map((preset) => `${preset.providerId || preset.providerName}::${preset.model}`));
    const imported = providerModels
      .filter((model) => !existingKeys.has(`${selectedProvider.id}::${model.id}`))
      .map((model) => ({
        id: crypto.randomUUID(),
        name: model.label || model.id,
        providerId: selectedProvider.id,
        providerName: selectedProvider.name,
        model: model.id,
        temperature: 0.7,
        topP: 0.9,
        maxTokens: 1024,
        frequencyPenalty: 0,
        presencePenalty: 0,
        active: false
      }));

    if (imported.length === 0) {
      setModelsNotice("没有新的模型需要导入");
      return;
    }

    setDraftPresets((current) => [...imported, ...current]);
    setSelectedPresetId(imported[0].id);
    setModelsNotice(`已导入 ${imported.length} 个模型`);
  };

  return (
    <div className="presets-layout">
      <aside className="provider-list">
        <div className="section-head compact">
          <div>
            <h2>渠道</h2>
          </div>
          <div className="button-row">
            {providerSelectionMode ? (
              <>
                <button className="danger-button" onClick={removeSelectedProviders} disabled={selectedProviderIds.length === 0}>
                  <Trash2 size={16} /> 删除选中
                </button>
                <button className="ghost-button" onClick={() => { setProviderSelectionMode(false); setSelectedProviderIds([]); }}>
                  取消
                </button>
              </>
            ) : (
              <button className="icon-button" onClick={() => setProviderSelectionMode(true)} title="选择删除">
                <SlidersHorizontal size={16} />
              </button>
            )}
          </div>
        </div>
        {draftProviders.map((provider) => (
          <button
            className={`${provider.id === selectedProvider?.id ? "active" : ""} ${selectedProviderIds.includes(provider.id) ? "item-selected" : ""}`}
            key={provider.id}
            onClick={() => {
              if (providerSelectionMode) {
                toggleSelectedProvider(provider.id);
                return;
              }
              setSelectedProviderId(provider.id);
              setProviderModels([]);
              setModelsNotice("");
            }}
          >
            {providerSelectionMode && (
              <span className={`selection-indicator ${selectedProviderIds.includes(provider.id) ? "active" : ""}`}>
                {selectedProviderIds.includes(provider.id) && <Check size={14} />}
              </span>
            )}
            <span>{provider.name}</span>
            <small>{provider.baseUrl}</small>
          </button>
        ))}
        <button onClick={addProvider}>
          <Plus size={16} /> 添加渠道
        </button>
      </aside>

      <section className="preset-list">
        <div className="section-head">
          <div>
            <h2>模型预设</h2>
            <p>每个预设都可以独立设置模型和采样参数。</p>
          </div>
          <div className="button-row">
            {presetSelectionMode ? (
              <>
                <button className="danger-button" onClick={removeSelectedPresets} disabled={selectedPresetIds.length === 0}>
                  <Trash2 size={16} /> 删除选中
                </button>
                <button className="ghost-button" onClick={() => { setPresetSelectionMode(false); setSelectedPresetIds([]); }}>
                  取消
                </button>
              </>
            ) : (
              <>
                <button className="ghost-button" onClick={addPreset}>
                  <Plus size={16} /> 新预设
                </button>
                <button className="icon-button" onClick={() => setPresetSelectionMode(true)} title="选择删除">
                  <SlidersHorizontal size={16} />
                </button>
              </>
            )}
          </div>
        </div>
        {draftPresets.map((preset) => (
          <article
            className={`preset-card ${preset.id === selectedPreset?.id ? "active" : ""} ${selectedPresetIds.includes(preset.id) ? "item-selected" : ""}`}
            key={preset.id}
            onClick={() => (presetSelectionMode ? toggleSelectedPreset(preset.id) : setSelectedPresetId(preset.id))}
            role="button"
            tabIndex={0}
          >
            {presetSelectionMode && (
              <span className={`selection-indicator ${selectedPresetIds.includes(preset.id) ? "active" : ""}`}>
                {selectedPresetIds.includes(preset.id) && <Check size={14} />}
              </span>
            )}
            <div className="preset-card-main">
              <strong>{preset.name}</strong>
              <span>{preset.model || "未指定模型"}</span>
            </div>
            <div className="preset-card-meta">
              <small>{preset.providerName}</small>
              {preset.active && (
                <small>
                  <CheckCircle2 size={14} /> 当前使用
                </small>
              )}
            </div>
          </article>
        ))}
      </section>

      <aside className="detail-panel narrow">
        <div className="detail-title">
          <h2>渠道与预设</h2>
          <button className="primary-button" onClick={save}>
            <Save size={16} /> 保存
          </button>
        </div>

        {saveNotice && <div className="inline-notice">{saveNotice}</div>}

        {selectedProvider ? (
          <div className="entry-stack">
            <article>
              <strong>渠道信息</strong>
              <div className="form-grid one">
                <label>
                  名称
                  <input value={selectedProvider.name} onChange={updateProvider("name")} />
                </label>
                <label>
                  类型
                  <input value={selectedProvider.type} onChange={updateProvider("type")} />
                </label>
                <label>
                  API Host
                  <input value={selectedProvider.baseUrl} onChange={updateProvider("baseUrl")} />
                </label>
                <label className="password-field">
                  API 密钥
                  <span>
                    <input
                      type={showApiKey ? "text" : "password"}
                      value={selectedProvider.apiKey}
                      onChange={updateProvider("apiKey")}
                      placeholder="保留掩码则不修改已有密钥"
                    />
                    <button
                      type="button"
                      className="password-toggle"
                      onClick={() => setShowApiKey((current) => !current)}
                      title={showApiKey ? "隐藏密钥" : "显示密钥"}
                    >
                      {showApiKey ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </span>
                </label>
                <label>
                  Group
                  <input value={selectedProvider.group ?? ""} onChange={updateProvider("group")} placeholder="例如 codex-pro" />
                </label>
                <label className="provider-toggle-row">
                  <input
                    type="checkbox"
                    checked={selectedProvider.enabled}
                    onChange={updateProvider("enabled")}
                  />
                  <span>启用这个渠道</span>
                  <small>{providerPresets.length} 个预设</small>
                </label>
              </div>
            </article>

            <article>
              <div className="provider-model-head">
                <div>
                  <strong>渠道模型</strong>
                  <p>{modelsNotice || "从当前渠道读取可用模型，然后导入成预设。"}</p>
                </div>
                <div className="provider-model-actions">
                  <button className="ghost-button" onClick={fetchModels} disabled={loadingModels}>
                    <DownloadCloud size={16} /> {loadingModels ? "读取中" : "读取模型"}
                  </button>
                  <button className="ghost-button" onClick={testChat} disabled={testingChat}>
                    <CheckCircle2 size={16} /> {testingChat ? "测试中" : "测试聊天"}
                  </button>
                  <button className="ghost-button" onClick={importAllModels} disabled={providerModels.length === 0}>
                    <Sparkles size={16} /> 全部导入
                  </button>
                </div>
              </div>

              <div className="entry-stack">
                {providerModels.map((model) => (
                  <article className="import-model-card" key={model.id}>
                    <div>
                      <strong>{model.label || model.id}</strong>
                      <span>{model.id}</span>
                    </div>
                    <div className="button-row">
                      {model.ownedBy && <small>{model.ownedBy}</small>}
                      <button className="primary-button" onClick={() => importModel(model)}>
                        导入
                      </button>
                    </div>
                  </article>
                ))}
                {providerModels.length === 0 && <div className="empty-inline">还没有读取到模型列表。</div>}
              </div>
            </article>
          </div>
        ) : (
          <EmptyPresetMessage text="先创建一个渠道，然后再读取模型。" />
        )}

        {selectedPreset ? (
          <div className="entry-stack preset-edit-stack">
            <article>
              <div className="section-head compact">
                <div>
                  <strong>预设信息</strong>
                </div>
                <div className="button-row">
                  <button className="ghost-button" onClick={() => setActivePreset(selectedPreset.id)}>
                    <CheckCircle2 size={16} /> 设为当前
                  </button>
                </div>
              </div>
              <div className="form-grid one">
                <label>
                  预设名称
                  <input value={selectedPreset.name} onChange={updatePreset("name")} />
                </label>
                <label>
                  所属渠道
                  <select
                    value={selectedPreset.providerId || draftProviders.find((provider) => provider.name === selectedPreset.providerName)?.id || ""}
                    onChange={(event) => {
                      const provider = draftProviders.find((item) => item.id === event.target.value);
                      if (!selectedPreset || !provider) return;
                      setDraftPresets((current) =>
                        current.map((preset) =>
                          preset.id === selectedPreset.id
                            ? { ...preset, providerId: provider.id, providerName: provider.name }
                            : preset
                        )
                      );
                    }}
                  >
                    {draftProviders.map((provider) => (
                      <option key={provider.id} value={provider.id}>{provider.name}</option>
                    ))}
                  </select>
                </label>
                <label>
                  模型标识
                  <input value={selectedPreset.model} onChange={updatePreset("model")} />
                </label>
                <label className="range-line">
                  <span className="range-head"><span>温度</span><strong>{selectedPreset.temperature.toFixed(2)}</strong></span>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    value={selectedPreset.temperature}
                    onChange={updatePreset("temperature")}
                  />
                </label>
                <label className="range-line">
                  <span className="range-head"><span>Top P</span><strong>{selectedPreset.topP.toFixed(2)}</strong></span>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    value={selectedPreset.topP}
                    onChange={updatePreset("topP")}
                  />
                </label>
                <label className="range-line">
                  <span className="range-head"><span>最大回复长度</span><strong>{selectedPreset.maxTokens}</strong></span>
                  <input
                    type="range"
                    min="128"
                    max="8192"
                    step="64"
                    value={selectedPreset.maxTokens}
                    onChange={updatePreset("maxTokens")}
                  />
                </label>
                <label className="range-line">
                  <span className="range-head"><span>Frequency Penalty</span><strong>{selectedPreset.frequencyPenalty.toFixed(2)}</strong></span>
                  <input
                    type="range"
                    min="-2"
                    max="2"
                    step="0.01"
                    value={selectedPreset.frequencyPenalty}
                    onChange={updatePreset("frequencyPenalty")}
                  />
                </label>
                <label className="range-line">
                  <span className="range-head"><span>Presence Penalty</span><strong>{selectedPreset.presencePenalty.toFixed(2)}</strong></span>
                  <input
                    type="range"
                    min="-2"
                    max="2"
                    step="0.01"
                    value={selectedPreset.presencePenalty}
                    onChange={updatePreset("presencePenalty")}
                  />
                </label>
              </div>
            </article>
          </div>
        ) : (
          <EmptyPresetMessage text="还没有预设。可以手动新建，也可以从渠道读取模型后导入。" />
        )}
      </aside>
    </div>
  );
}

function EmptyPresetMessage({ text }: { text: string }) {
  return <div className="empty-inline">{text}</div>;
}
