import { ChangeEvent, CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronRight,
  Eye,
  EyeOff,
  Minus,
  Pencil,
  Plus,
  RefreshCcw,
  Server,
  TestTube2,
  X
} from "lucide-react";
import { api } from "../lib/api";
import { TooltipLabel } from "../components/TooltipLabel";
import { modelParameterHelp } from "../lib/modelParameterHelp";
import type { Preset, Provider, ProviderModel } from "../lib/types";
import { EmptyState } from "../components/Shell";
import { useAutoDismissMessage } from "../lib/useAutoDismissMessage";

type PresetsPageProps = {
  providers: Provider[];
  presets: Preset[];
  onPresetsUpdate: (providers: Provider[], presets: Preset[]) => void;
};

type ProviderDraft = Provider;
type ProviderStatus = NonNullable<Provider["status"]>;
type ProviderStatusState = ProviderStatus["state"];

type ProviderEditorState = {
  mode: "create" | "edit";
  providerId: string;
  draft: ProviderDraft;
};

const defaultProviderStatus = (enabled = false): ProviderStatus => ({
  state: enabled ? "ok" : "disabled",
  message: enabled ? "运行正常" : "渠道未启用",
  checkedAt: ""
});

const buildDefaultProvider = (): ProviderDraft => ({
  id: crypto.randomUUID(),
  name: "新渠道",
  type: "openai-compatible",
  baseUrl: "http://localhost:11434/v1",
  apiKey: "",
  group: "",
  enabled: false,
  importedModels: [],
  status: defaultProviderStatus(false)
});

const buildDefaultPreset = (provider?: Provider): Preset => ({
  id: crypto.randomUUID(),
  name: provider?.name ? `${provider.name} 预设` : "新预设",
  providerId: provider?.id ?? "",
  providerName: provider?.name ?? "",
  model: provider?.importedModels?.[0]?.id ?? "",
  temperature: 0.7,
  topP: 0.9,
  maxTokens: 1024,
  frequencyPenalty: 0,
  presencePenalty: 0,
  active: false
});

const normalizeNumericInput = (value: string, fallback: number) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
};

const buildRangeStyle = (value: number, min: number, max: number) => {
  const span = max - min;
  const progress = span <= 0 ? 0 : ((value - min) / span) * 100;
  return {
    "--range-progress": `${Math.min(100, Math.max(0, progress))}%`
  } as CSSProperties;
};

const compareSnapshot = (providers: Provider[], presets: Preset[]) =>
  JSON.stringify({
    providers: providers.map(({ status, ...provider }) => provider),
    presets
  });

const getStatusTone = (provider?: Provider): ProviderStatusState => {
  if (!provider) return "disabled";
  if (provider.enabled === false) return "disabled";
  if (provider.status?.state === "error") return "error";
  return "ok";
};

const getStatusMessage = (provider?: Provider) => {
  if (!provider) return "";
  if (provider.enabled === false) return "渠道未启用";
  if (provider.status?.state === "error") return provider.status.message || "渠道异常";
  return provider.status?.message || "运行正常";
};

const sortModelsForPicker = (allModels: ProviderModel[], imported: ProviderModel[]) => {
  const importedIds = new Set(imported.map((model) => model.id));
  return [...allModels].sort((a, b) => {
    const aImported = importedIds.has(a.id) ? 0 : 1;
    const bImported = importedIds.has(b.id) ? 0 : 1;
    if (aImported !== bImported) return aImported - bImported;
    return a.id.localeCompare(b.id, "zh-Hans-CN");
  });
};

const formatModelMeta = (model: ProviderModel) => {
  if (model.label && model.label !== model.id) return model.label;
  return model.id;
};

const buildStatus = (provider: Provider, state: ProviderStatusState, message: string): ProviderStatus => ({
  state: provider.enabled === false ? "disabled" : state,
  message: provider.enabled === false ? "渠道未启用" : message,
  checkedAt: new Date().toISOString()
});

const defaultProviderTemplate = buildDefaultProvider();

const shouldPersistDraftProvider = (provider: ProviderDraft) =>
  provider.name.trim() !== defaultProviderTemplate.name ||
  provider.baseUrl.trim() !== defaultProviderTemplate.baseUrl ||
  provider.apiKey.trim().length > 0 ||
  provider.enabled ||
  (provider.importedModels?.length ?? 0) > 0;

export function PresetsPage({ providers, presets, onPresetsUpdate }: PresetsPageProps) {
  const [draftProviders, setDraftProviders] = useState<Provider[]>(providers);
  const [draftPresets, setDraftPresets] = useState<Preset[]>(presets);
  const [selectedProviderId, setSelectedProviderId] = useState(providers[0]?.id ?? "");
  const [selectedPresetId, setSelectedPresetId] = useState(
    presets.find((preset) => preset.active)?.id ?? presets[0]?.id ?? ""
  );
  const [showApiKey, setShowApiKey] = useState(false);
  const [providerEditor, setProviderEditor] = useState<ProviderEditorState | null>(null);
  const [providerEditorNotice, setProviderEditorNotice] = useAutoDismissMessage();
  const [modelsNotice, setModelsNotice] = useAutoDismissMessage();
  const [modelsModalOpen, setModelsModalOpen] = useState(false);
  const [providerModels, setProviderModels] = useState<ProviderModel[]>([]);
  const [loadingProviderModels, setLoadingProviderModels] = useState(false);
  const [testingProviderId, setTestingProviderId] = useState("");
  const [testingModelId, setTestingModelId] = useState("");
  const providerApiKeyInputRef = useRef<HTMLInputElement | null>(null);
  const persistTokenRef = useRef(0);
  const skipNextPersistRef = useRef(true);
  const lastSavedSnapshotRef = useRef(compareSnapshot(providers, presets));
  const autoStatusProviderRef = useRef<string>("");

  useEffect(() => {
    const snapshot = compareSnapshot(providers, presets);
    lastSavedSnapshotRef.current = snapshot;
    setDraftProviders(providers);
    setDraftPresets(presets);
  }, [providers, presets]);

  useEffect(() => {
    if (!draftProviders.some((provider) => provider.id === selectedProviderId)) {
      setSelectedProviderId(draftProviders[0]?.id ?? "");
    }
  }, [draftProviders, selectedProviderId]);

  const selectedProvider =
    draftProviders.find((provider) => provider.id === selectedProviderId) ?? draftProviders[0];

  const providerPresets = useMemo(
    () => draftPresets.filter((preset) => selectedProvider && preset.providerId === selectedProvider.id),
    [draftPresets, selectedProvider]
  );

  useEffect(() => {
    if (!providerPresets.some((preset) => preset.id === selectedPresetId)) {
      setSelectedPresetId(
        providerPresets.find((preset) => preset.active)?.id ?? providerPresets[0]?.id ?? ""
      );
    }
  }, [providerPresets, selectedPresetId]);

  const selectedPreset = providerPresets.find((preset) => preset.id === selectedPresetId) ?? providerPresets[0];
  const currentSnapshot = useMemo(
    () => compareSnapshot(draftProviders, draftPresets),
    [draftProviders, draftPresets]
  );
  const hasPendingChanges = currentSnapshot !== lastSavedSnapshotRef.current;
  const modelTargetProvider = providerEditor?.draft ?? selectedProvider;
  const modelTargetImportedModels = modelTargetProvider?.importedModels ?? [];
  const sortedProviderModels = useMemo(
    () => sortModelsForPicker(providerModels, modelTargetImportedModels),
    [providerModels, modelTargetImportedModels]
  );
  const applySavedDrafts = (updatedProviders: Provider[], updatedPresets: Preset[]) => {
    const snapshot = compareSnapshot(updatedProviders, updatedPresets);
    lastSavedSnapshotRef.current = snapshot;
    skipNextPersistRef.current = true;
    setDraftProviders(updatedProviders);
    setDraftPresets(updatedPresets);
    onPresetsUpdate(updatedProviders, updatedPresets);
  };

  useEffect(() => {
    if (skipNextPersistRef.current) {
      skipNextPersistRef.current = false;
      return;
    }
    if (!hasPendingChanges) return;

    const currentToken = persistTokenRef.current + 1;
    persistTokenRef.current = currentToken;
    const timer = window.setTimeout(async () => {
      try {
        const updated = await api.savePresets(draftProviders, draftPresets);
        if (persistTokenRef.current !== currentToken) return;
        applySavedDrafts(updated.providers, updated.presets);
        const providerIdToCheck = autoStatusProviderRef.current;
        if (providerIdToCheck) {
          autoStatusProviderRef.current = "";
          void runProviderConnectionTest(providerIdToCheck, true);
        }
      } catch (error) {
        if (persistTokenRef.current !== currentToken) return;
        setProviderEditorNotice(error instanceof Error ? error.message : "自动保存失败");
      }
    }, 420);

    return () => window.clearTimeout(timer);
  }, [draftProviders, draftPresets, hasPendingChanges, setProviderEditorNotice]);

  const updateProviderById = (providerId: string, updater: (provider: Provider) => Provider) => {
    setDraftProviders((current) =>
      current.map((provider) => (provider.id === providerId ? updater(provider) : provider))
    );
  };

  const upsertProvider = (providerId: string, nextProvider: Provider) => {
    setDraftProviders((current) => {
      const index = current.findIndex((provider) => provider.id === providerId);
      if (index === -1) return [...current, nextProvider];
      return current.map((provider) => (provider.id === providerId ? nextProvider : provider));
    });
  };

  const updatePresetById = (presetId: string, updater: (preset: Preset) => Preset) => {
    setDraftPresets((current) => current.map((preset) => (preset.id === presetId ? updater(preset) : preset)));
  };

  const setPresetAsActive = (presetId: string) => {
    setDraftPresets((current) =>
      current.map((preset) => ({ ...preset, active: preset.id === presetId }))
    );
  };

  const moveActivePresetAwayFromProvider = (providerId: string) => {
    setDraftPresets((current) => {
      const activePreset = current.find((preset) => preset.active);
      if (!activePreset || activePreset.providerId !== providerId) return current;
      const fallbackPreset = current.find(
        (preset) =>
          preset.providerId !== providerId &&
          draftProviders.some((provider) => provider.id === preset.providerId && provider.enabled !== false)
      );
      if (!fallbackPreset) {
        return current.map((preset) => ({ ...preset, active: false }));
      }
      return current.map((preset) => ({ ...preset, active: preset.id === fallbackPreset.id }));
    });
  };

  const applyStatusToTarget = (
    providerId: string,
    status: ProviderStatus,
    providerOverride?: Provider,
    options?: { updateSavedProvider?: boolean }
  ) => {
    const shouldUpdateEditor =
      providerEditor &&
      (providerOverride?.id === providerEditor.draft.id || providerEditor.draft.id === providerId);

    if (shouldUpdateEditor) {
      setProviderEditor((current) =>
        current ? { ...current, draft: { ...current.draft, status } } : current
      );
    }

    if (providerOverride) {
      upsertProvider(providerId, { ...providerOverride, status });
      return;
    }

    if (!providerEditor || options?.updateSavedProvider) {
      updateProviderById(providerId, (provider) => ({ ...provider, status }));
    }
  };

  const openCreateProvider = () => {
    const provider = buildDefaultProvider();
    setShowApiKey(false);
    setProviderEditorNotice("");
    setModelsNotice("");
    setProviderModels([]);
    setProviderEditor({
      mode: "create",
      providerId: provider.id,
      draft: provider
    });
  };

  const openEditProvider = (provider: Provider) => {
    setShowApiKey(false);
    setProviderEditorNotice("");
    setModelsNotice("");
    setProviderModels([]);
    setProviderEditor({
      mode: "edit",
      providerId: provider.id,
      draft: {
        ...provider,
        importedModels: [...(provider.importedModels ?? [])],
        status: provider.status ?? defaultProviderStatus(provider.enabled)
      }
    });
  };

  const closeProviderEditor = () => {
    if (providerEditor?.mode === "create" && !shouldPersistDraftProvider(providerEditor.draft)) {
      setDraftProviders((current) => current.filter((provider) => provider.id !== providerEditor.providerId));
      if (selectedProviderId === providerEditor.providerId) {
        setSelectedProviderId(draftProviders[0]?.id ?? "");
      }
    }
    setProviderEditor(null);
    setProviderEditorNotice("");
    setModelsNotice("");
    setProviderModels([]);
    setModelsModalOpen(false);
    setShowApiKey(false);
  };

  const updateProviderEditorField =
    (field: keyof Provider) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      if (!providerEditor) return;
      const value =
        field === "enabled" && event.target instanceof HTMLInputElement
          ? event.target.checked
          : event.target.value;

      const nextDraft = {
        ...providerEditor.draft,
        [field]: value,
        status:
          field === "enabled"
            ? defaultProviderStatus(Boolean(value))
            : providerEditor.draft.status ?? defaultProviderStatus(providerEditor.draft.enabled)
      } satisfies Provider;

      setProviderEditor((current) => (current ? { ...current, draft: nextDraft } : current));
      upsertProvider(providerEditor.providerId, nextDraft);
      setSelectedProviderId(providerEditor.providerId);
      if (field === "name") {
        setDraftPresets((current) =>
          current.map((preset) =>
            preset.providerId === providerEditor.providerId
              ? { ...preset, providerName: String(value ?? "").trim() }
              : preset
          )
        );
      }
      if (field === "enabled" && value === false) {
        moveActivePresetAwayFromProvider(providerEditor.providerId);
      }
    };

  const toggleProviderEditorEnabled = () => {
    if (!providerEditor) return;
    const nextEnabled = !providerEditor.draft.enabled;
    const nextDraft = {
      ...providerEditor.draft,
      enabled: nextEnabled,
      status: defaultProviderStatus(nextEnabled)
    } satisfies Provider;

    setProviderEditor((current) => (current ? { ...current, draft: nextDraft } : current));
    upsertProvider(providerEditor.providerId, nextDraft);
    setSelectedProviderId(providerEditor.providerId);
    if (!nextEnabled) {
      moveActivePresetAwayFromProvider(providerEditor.providerId);
    }
  };

  const toggleApiKeyVisibility = () => {
    setShowApiKey((current) => !current);
    window.setTimeout(() => {
      providerApiKeyInputRef.current?.focus();
      const length = providerApiKeyInputRef.current?.value.length ?? 0;
      providerApiKeyInputRef.current?.setSelectionRange(length, length);
    }, 0);
  };

  const removeProvider = (provider: Provider) => {
    const confirmed = window.confirm(`删除渠道「${provider.name}」？会同时删除它的所有关联预设。`);
    if (!confirmed) return;

    setDraftProviders((current) => current.filter((item) => item.id !== provider.id));
    setDraftPresets((current) => {
      const remaining = current.filter((preset) => preset.providerId !== provider.id);
      if (remaining.length > 0 && !remaining.some((preset) => preset.active)) {
        return remaining.map((preset, index) => (index === 0 ? { ...preset, active: true } : preset));
      }
      return remaining;
    });

    if (selectedProviderId === provider.id) {
      const remainingProvider = draftProviders.find((item) => item.id !== provider.id);
      setSelectedProviderId(remainingProvider?.id ?? "");
    }
  };

  const addPreset = () => {
    if (!selectedProvider) return;
    const created = {
      ...buildDefaultPreset(selectedProvider),
      active: draftPresets.length === 0
    };
    setDraftPresets((current) => [...current, created]);
    setSelectedPresetId(created.id);
  };

  const removePreset = () => {
    if (!selectedPreset) return;
    const confirmed = window.confirm(`删除预设「${selectedPreset.name}」？`);
    if (!confirmed) return;

    setDraftPresets((current) => {
      const remaining = current.filter((preset) => preset.id !== selectedPreset.id);
      if (remaining.length > 0 && !remaining.some((preset) => preset.active)) {
        return remaining.map((preset, index) => (index === 0 ? { ...preset, active: true } : preset));
      }
      return remaining;
    });

    const nextPreset = providerPresets.find((preset) => preset.id !== selectedPreset.id);
    setSelectedPresetId(nextPreset?.id ?? "");
  };

  const updatePresetField =
    (field: keyof Preset) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      if (!selectedPreset) return;
      updatePresetById(selectedPreset.id, (preset) => ({
        ...preset,
        [field]:
          field === "temperature" ||
          field === "topP" ||
          field === "maxTokens" ||
          field === "frequencyPenalty" ||
          field === "presencePenalty"
            ? Number(event.target.value)
            : event.target.value
      }));
    };

  const updatePresetNumericInput = (field: keyof Preset, value: string, fallback: number) => {
    if (!selectedPreset) return;
    const numeric = normalizeNumericInput(value, fallback);
    updatePresetById(selectedPreset.id, (preset) => ({ ...preset, [field]: numeric }));
  };

  const resetPreset = () => {
    if (!selectedPreset || !selectedProvider) return;
    const fallbackModel = selectedProvider.importedModels?.[0]?.id || "";
    updatePresetById(selectedPreset.id, (preset) => ({
      ...preset,
      model: fallbackModel,
      temperature: 0.7,
      topP: 0.9,
      maxTokens: 1024,
      frequencyPenalty: 0,
      presencePenalty: 0
    }));
  };

  const runProviderConnectionTest = async (
    providerId: string,
    silent = false,
    modelId?: string,
    providerOverride?: Provider
  ) => {
    const provider = providerOverride ?? draftProviders.find((item) => item.id === providerId);
    if (!provider) return;

    setTestingProviderId(providerId);
    setTestingModelId(modelId ?? "");
    if (!silent) {
      if (providerEditor && providerEditor.draft.id === providerId) {
        setProviderEditorNotice("");
      } else {
        setModelsNotice("");
      }
    }

    try {
      const result = await api.testProviderChat(provider, modelId || undefined);
      const status = buildStatus(provider, "ok", "运行正常");
      applyStatusToTarget(providerId, status, providerOverride, {
        updateSavedProvider: !providerEditor && !providerOverride
      });

      if (!silent) {
        const modelText = String(result.model ?? "").trim();
        const message = modelText ? `连接成功：${modelText}` : "连接成功";
        if (providerEditor && providerEditor.draft.id === providerId) {
          setProviderEditorNotice(message);
        } else {
          setModelsNotice(message);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "测试连接失败";
      const status = buildStatus(provider, "error", message);
      applyStatusToTarget(providerId, status, providerOverride, {
        updateSavedProvider: !providerEditor && !providerOverride
      });

      if (!silent) {
        if (providerEditor && providerEditor.draft.id === providerId) {
          setProviderEditorNotice(message);
        } else {
          setModelsNotice(message);
        }
      }
    } finally {
      setTestingProviderId("");
      setTestingModelId("");
    }
  };

  const openModelReader = async () => {
    const provider = modelTargetProvider;
    if (!provider) return;

    setModelsModalOpen(true);
    setLoadingProviderModels(true);
    setModelsNotice("");

    try {
      const result = await api.fetchProviderModels(provider);
      setProviderModels(result.models);
      const status = buildStatus(provider, "ok", "运行正常");
      applyStatusToTarget(provider.id, status, providerEditor ? provider : undefined, {
        updateSavedProvider: !providerEditor
      });
      setModelsNotice(
        result.models.length > 0 ? `已读取 ${result.models.length} 个模型` : "这个渠道暂时没有返回模型"
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "读取模型失败";
      const status = buildStatus(provider, "error", message);
      applyStatusToTarget(provider.id, status, providerEditor ? provider : undefined, {
        updateSavedProvider: !providerEditor
      });
      setModelsNotice(message);
    } finally {
      setLoadingProviderModels(false);
    }
  };

  const importModelToProvider = (model: ProviderModel) => {
    const targetProvider = providerEditor?.draft ?? selectedProvider;
    if (!targetProvider) return;
    const alreadyImported = targetProvider.importedModels?.some((item) => item.id === model.id);
    if (alreadyImported) return;

    const nextModels = [...(targetProvider.importedModels ?? []), model].sort((a, b) =>
      a.id.localeCompare(b.id, "zh-Hans-CN")
    );

    if (providerEditor) {
      setProviderEditor((current) =>
        current ? { ...current, draft: { ...current.draft, importedModels: nextModels } } : current
      );
      upsertProvider(targetProvider.id, { ...targetProvider, importedModels: nextModels });
      setSelectedProviderId(targetProvider.id);
      return;
    }

    updateProviderById(targetProvider.id, (provider) => ({ ...provider, importedModels: nextModels }));
  };

  const removeImportedModel = (modelId: string) => {
    const targetProvider = providerEditor?.draft ?? selectedProvider;
    if (!targetProvider) return;

    const nextModels = (targetProvider.importedModels ?? []).filter((model) => model.id !== modelId);

    if (providerEditor) {
      setProviderEditor((current) =>
        current ? { ...current, draft: { ...current.draft, importedModels: nextModels } } : current
      );
      upsertProvider(targetProvider.id, { ...targetProvider, importedModels: nextModels });
      setSelectedProviderId(targetProvider.id);
      return;
    }

    updateProviderById(targetProvider.id, (provider) => ({
      ...provider,
      importedModels: nextModels
    }));
    setDraftPresets((current) =>
      current.map((preset) =>
        preset.providerId === targetProvider.id && preset.model === modelId
          ? { ...preset, model: "" }
          : preset
      )
    );
  };

  const selectedPresetModelMissing = Boolean(
    selectedPreset?.model &&
      !(selectedProvider?.importedModels ?? []).some((model) => model.id === selectedPreset.model)
  );

  return (
    <div className="presets-v2-page">
      <div className="presets-v2-shell">
        <section className="presets-v2-column presets-v2-column-providers">
          <div className="presets-v2-column-head">
            <h2>渠道</h2>
            <div className="button-row">
              <button
                className="icon-button presets-v2-head-add"
                type="button"
                title="新建渠道"
                aria-label="新建渠道"
                onClick={openCreateProvider}
              >
                <Plus size={16} />
              </button>
              {selectedProvider && (
                <button
                  className="icon-button danger-ghost presets-v2-head-delete"
                  type="button"
                  title="删除当前渠道"
                  aria-label="删除当前渠道"
                  onClick={() => removeProvider(selectedProvider)}
                >
                  <Minus size={16} />
                </button>
              )}
            </div>
          </div>

          <div className="presets-v2-provider-list">
            {draftProviders.map((provider) => (
              <div
                key={provider.id}
                className={`presets-v2-provider-card ${provider.id === selectedProvider?.id ? "active" : ""}`}
              >
                <button
                  type="button"
                  className="presets-v2-provider-bubble"
                  title={getStatusMessage(provider)}
                  aria-label={`${provider.name}，${getStatusMessage(provider)}`}
                  onClick={() => setSelectedProviderId(provider.id)}
                >
                  <span
                    className={`presets-v2-status-dot tone-${getStatusTone(provider)}`}
                    title={getStatusMessage(provider)}
                    aria-label={getStatusMessage(provider)}
                  />
                  <strong>{provider.name}</strong>
                  <span>{provider.importedModels?.length ?? 0} 个模型</span>
                </button>
                <button
                  type="button"
                  className="icon-button presets-v2-inline-edit"
                  title="编辑渠道"
                  aria-label="编辑渠道"
                  onClick={() => openEditProvider(provider)}
                >
                  <Pencil size={15} />
                </button>
              </div>
            ))}
            {draftProviders.length === 0 && <EmptyState icon={Server} title="先新建一个渠道。" />}
          </div>
        </section>

        <section className="presets-v2-column presets-v2-column-presets">
          <div className="presets-v2-column-head presets-v2-head-split">
            <h2>预设</h2>
            <div className="button-row">
              <button
                className="icon-button presets-v2-head-add"
                type="button"
                title="新建预设"
                aria-label="新建预设"
                onClick={addPreset}
                disabled={!selectedProvider}
              >
                <Plus size={16} />
              </button>
              <button
                className="icon-button danger-ghost presets-v2-head-delete"
                type="button"
                title="删除当前预设"
                aria-label="删除当前预设"
                onClick={removePreset}
                disabled={!selectedPreset}
              >
                <Minus size={16} />
              </button>
            </div>
          </div>

          <div className="presets-v2-preset-list">
            {providerPresets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`presets-v2-preset-bubble ${preset.id === selectedPreset?.id ? "active" : ""}`}
                onClick={() => setSelectedPresetId(preset.id)}
              >
                <div className="presets-v2-preset-copy">
                  <strong>{preset.name}</strong>
                  <span>{preset.model || "未选择模型"}</span>
                </div>
                {preset.active && (
                  <span
                    className="presets-v2-active-mark"
                    title="当前全局预设"
                    aria-label="当前全局预设"
                  >
                    <Check size={16} />
                  </span>
                )}
              </button>
            ))}
            {selectedProvider && providerPresets.length === 0 && (
              <EmptyState icon={ChevronRight} title="这个渠道下还没有预设。" />
            )}
            {!selectedProvider && <EmptyState icon={ChevronRight} title="先选择一个渠道。" />}
          </div>
        </section>

        <section className="presets-v2-column presets-v2-column-detail">
          {selectedProvider ? (
            selectedPreset ? (
              <div className="presets-v2-detail-stack">
                <div className="presets-v2-detail-head">
                  <h2>预设参数</h2>
                  <div className="button-row">
                    <button
                      className="ghost-button"
                      type="button"
                      disabled={!selectedPreset || selectedPreset.active || selectedProvider.enabled === false}
                      onClick={() => selectedPreset && setPresetAsActive(selectedPreset.id)}
                    >
                      <Check size={16} /> 设为当前
                    </button>
                    <button className="ghost-button" type="button" onClick={resetPreset}>
                      <RefreshCcw size={16} /> 重置
                    </button>
                  </div>
                </div>

                <section className="presets-v2-param-panel">
                  <label className="presets-v2-input-block">
                    <span>预设名称</span>
                    <input value={selectedPreset.name} onChange={updatePresetField("name")} />
                  </label>

                  <label className="presets-v2-input-block">
                    <span>使用模型</span>
                    <select value={selectedPreset.model} onChange={updatePresetField("model")}>
                      <option value="">未选择模型</option>
                      {(selectedProvider.importedModels ?? []).map((model) => (
                        <option key={model.id} value={model.id}>
                          {formatModelMeta(model)}
                        </option>
                      ))}
                      {selectedPresetModelMissing && (
                        <option value={selectedPreset.model}>{selectedPreset.model}</option>
                      )}
                    </select>
                  </label>

                  <div className="presets-v2-range-block">
                    <TooltipLabel label="温度" tooltip={modelParameterHelp.temperature} />
                    <div className="presets-v2-range-line">
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.01"
                        value={selectedPreset.temperature}
                        style={buildRangeStyle(selectedPreset.temperature, 0, 1)}
                        onChange={updatePresetField("temperature")}
                      />
                      <input
                        type="number"
                        min="0"
                        max="1"
                        step="0.01"
                        value={selectedPreset.temperature}
                        onChange={(event) =>
                          updatePresetNumericInput("temperature", event.target.value, selectedPreset.temperature)
                        }
                      />
                    </div>
                  </div>

                  <div className="presets-v2-range-block">
                    <TooltipLabel label="Top P 采样" tooltip={modelParameterHelp.topP} />
                    <div className="presets-v2-range-line">
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.01"
                        value={selectedPreset.topP}
                        style={buildRangeStyle(selectedPreset.topP, 0, 1)}
                        onChange={updatePresetField("topP")}
                      />
                      <input
                        type="number"
                        min="0"
                        max="1"
                        step="0.01"
                        value={selectedPreset.topP}
                        onChange={(event) =>
                          updatePresetNumericInput("topP", event.target.value, selectedPreset.topP)
                        }
                      />
                    </div>
                  </div>

                  <div className="presets-v2-range-block">
                    <TooltipLabel label="最大输出长度" tooltip={modelParameterHelp.maxTokens} />
                    <div className="presets-v2-range-line">
                      <input
                        type="range"
                        min="128"
                        max="8192"
                        step="64"
                        value={selectedPreset.maxTokens}
                        style={buildRangeStyle(selectedPreset.maxTokens, 128, 8192)}
                        onChange={updatePresetField("maxTokens")}
                      />
                      <input
                        type="number"
                        min="128"
                        max="8192"
                        step="64"
                        value={selectedPreset.maxTokens}
                        onChange={(event) =>
                          updatePresetNumericInput("maxTokens", event.target.value, selectedPreset.maxTokens)
                        }
                      />
                    </div>
                  </div>

                  <div className="presets-v2-range-block">
                    <TooltipLabel label="频率惩罚" tooltip={modelParameterHelp.frequencyPenalty} />
                    <div className="presets-v2-range-line">
                      <input
                        type="range"
                        min="-2"
                        max="2"
                        step="0.01"
                        value={selectedPreset.frequencyPenalty}
                        style={buildRangeStyle(selectedPreset.frequencyPenalty, -2, 2)}
                        onChange={updatePresetField("frequencyPenalty")}
                      />
                      <input
                        type="number"
                        min="-2"
                        max="2"
                        step="0.01"
                        value={selectedPreset.frequencyPenalty}
                        onChange={(event) =>
                          updatePresetNumericInput(
                            "frequencyPenalty",
                            event.target.value,
                            selectedPreset.frequencyPenalty
                          )
                        }
                      />
                    </div>
                  </div>

                  <div className="presets-v2-range-block">
                    <TooltipLabel label="存在惩罚" tooltip={modelParameterHelp.presencePenalty} />
                    <div className="presets-v2-range-line">
                      <input
                        type="range"
                        min="-2"
                        max="2"
                        step="0.01"
                        value={selectedPreset.presencePenalty}
                        style={buildRangeStyle(selectedPreset.presencePenalty, -2, 2)}
                        onChange={updatePresetField("presencePenalty")}
                      />
                      <input
                        type="number"
                        min="-2"
                        max="2"
                        step="0.01"
                        value={selectedPreset.presencePenalty}
                        onChange={(event) =>
                          updatePresetNumericInput(
                            "presencePenalty",
                            event.target.value,
                            selectedPreset.presencePenalty
                          )
                        }
                      />
                    </div>
                  </div>
                </section>
              </div>
            ) : (
              <EmptyState icon={Check} title="先新建或选择一个预设。" />
            )
          ) : (
            <EmptyState icon={Server} title="先创建或选择一个渠道。" />
          )}
        </section>
      </div>

      {providerEditor && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={closeProviderEditor}>
          <section className="floating-detail presets-v2-modal" onClick={(event) => event.stopPropagation()}>
            <div className="detail-title">
              <h2>{providerEditor.mode === "create" ? "新建渠道" : "编辑渠道"}</h2>
              <div className="button-row">
                <button
                  className={`ghost-button presets-v2-enable-button ${providerEditor.draft.enabled ? "active" : ""}`}
                  type="button"
                  onClick={toggleProviderEditorEnabled}
                >
                  {providerEditor.draft.enabled ? "已启用" : "未启用"}
                </button>
                {providerEditor.mode === "edit" && (
                  <button
                    className="icon-button danger-ghost presets-v2-delete-icon"
                    type="button"
                    title="删除渠道"
                    aria-label="删除渠道"
                    onClick={() => {
                      const provider = draftProviders.find((item) => item.id === providerEditor.providerId);
                      closeProviderEditor();
                      if (provider) removeProvider(provider);
                    }}
                  >
                    <Minus size={16} />
                  </button>
                )}
                <button className="icon-button" type="button" title="关闭" onClick={closeProviderEditor}>
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="presets-v2-modal-body">
              {providerEditorNotice && <div className="inline-notice">{providerEditorNotice}</div>}

              <div className="presets-v2-form-grid">
                <label className="presets-v2-input-block">
                  <span>名称</span>
                  <input value={providerEditor.draft.name} onChange={updateProviderEditorField("name")} />
                </label>
                <label className="presets-v2-input-block">
                  <span>接口地址</span>
                  <input value={providerEditor.draft.baseUrl} onChange={updateProviderEditorField("baseUrl")} />
                </label>

                <label className="presets-v2-input-block presets-v2-input-block-wide">
                  <span>API 密钥</span>
                  <div className="presets-v2-secret-line">
                    <div className="presets-v2-secret-field">
                      <input
                        key={showApiKey ? "provider-api-key-visible" : "provider-api-key-hidden"}
                        ref={providerApiKeyInputRef}
                        className={showApiKey ? "" : "presets-v2-secret-masked"}
                        type="text"
                        value={providerEditor.draft.apiKey}
                        onChange={updateProviderEditorField("apiKey")}
                        autoComplete="off"
                        spellCheck={false}
                      />
                      <button
                        className="icon-button presets-v2-secret-toggle"
                        type="button"
                        title={showApiKey ? "隐藏密钥" : "显示密钥"}
                        aria-label={showApiKey ? "隐藏密钥" : "显示密钥"}
                        aria-pressed={showApiKey}
                        onClick={toggleApiKeyVisibility}
                      >
                        {showApiKey ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    <button
                      className="ghost-button presets-v2-test-button"
                      type="button"
                      onClick={() =>
                        runProviderConnectionTest(
                          providerEditor.draft.id,
                          false,
                          undefined,
                          providerEditor.draft
                        )
                      }
                      disabled={testingProviderId === providerEditor.draft.id && !testingModelId}
                    >
                      <TestTube2 size={16} />{" "}
                      {testingProviderId === providerEditor.draft.id && !testingModelId ? "测试中" : "测试连接"}
                    </button>
                  </div>
                </label>

              </div>

              <section className="presets-v2-model-section">
                <div className="presets-v2-model-section-head">
                  <h3>已导入模型</h3>
                  <div className="button-row">
                    <button
                      className="ghost-button"
                      type="button"
                      onClick={openModelReader}
                      disabled={loadingProviderModels}
                    >
                      <Plus size={16} /> {loadingProviderModels ? "读取中" : "读取模型"}
                    </button>
                  </div>
                </div>

                {modelsNotice && <div className="inline-notice">{modelsNotice}</div>}

                <div className="presets-v2-model-library compact flat">
                  {(providerEditor.draft.importedModels ?? []).map((model) => (
                    <div key={model.id} className="presets-v2-model-row">
                      <div>
                        <strong>{formatModelMeta(model)}</strong>
                        <span>{model.id}</span>
                      </div>
                      <div className="button-row">
                        <button
                          className="ghost-button"
                          type="button"
                          onClick={() =>
                            runProviderConnectionTest(
                              providerEditor.draft.id,
                              false,
                              model.id,
                              providerEditor.draft
                            )
                          }
                          disabled={
                            testingProviderId === providerEditor.draft.id && testingModelId === model.id
                          }
                        >
                          <TestTube2 size={15} />{" "}
                          {testingProviderId === providerEditor.draft.id && testingModelId === model.id
                            ? "测试中"
                            : "测试模型"}
                        </button>
                        <button
                          className="icon-button danger-ghost presets-v2-model-action presets-v2-model-remove"
                          type="button"
                          title="移除模型"
                          aria-label="移除模型"
                          onClick={() => removeImportedModel(model.id)}
                        >
                          <Minus size={16} />
                        </button>
                      </div>
                    </div>
                  ))}
                  {(providerEditor.draft.importedModels ?? []).length === 0 && (
                    <EmptyState icon={Server} title="当前还没有导入模型。" />
                  )}
                </div>
              </section>

            </div>
          </section>
        </div>
      )}

      {modelsModalOpen && modelTargetProvider && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setModelsModalOpen(false)}>
          <section
            className="floating-detail presets-v2-modal presets-v2-model-reader"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="detail-title">
              <h2>读取模型</h2>
              <div className="button-row">
                <button
                  className="icon-button"
                  type="button"
                  title={loadingProviderModels ? "读取中" : "重新读取"}
                  aria-label={loadingProviderModels ? "读取中" : "重新读取"}
                  onClick={openModelReader}
                  disabled={loadingProviderModels}
                >
                  <RefreshCcw size={16} />
                </button>
                <button className="icon-button" type="button" title="关闭" onClick={() => setModelsModalOpen(false)}>
                  <X size={16} />
                </button>
              </div>
            </div>

            {modelsNotice && <div className="inline-notice">{modelsNotice}</div>}

            <div className="presets-v2-model-reader-list">
              {sortedProviderModels.map((model) => {
                const imported = modelTargetImportedModels.some((item) => item.id === model.id);
                return (
                  <div key={model.id} className={`presets-v2-model-reader-row ${imported ? "imported" : ""}`}>
                    <div>
                      <strong>{formatModelMeta(model)}</strong>
                      <span>{model.id}</span>
                      {model.ownedBy && <small>{model.ownedBy}</small>}
                    </div>
                    {imported ? (
                      <button
                        className="icon-button danger-ghost presets-v2-model-action presets-v2-model-remove"
                        type="button"
                        title="移除模型"
                        aria-label="移除模型"
                        onClick={() => removeImportedModel(model.id)}
                      >
                        <Minus size={16} />
                      </button>
                    ) : (
                      <button
                        className="icon-button presets-v2-model-action presets-v2-model-add"
                        type="button"
                        title="导入模型"
                        aria-label="导入模型"
                        onClick={() => importModelToProvider(model)}
                      >
                        <Plus size={16} />
                      </button>
                    )}
                  </div>
                );
              })}
              {!loadingProviderModels && sortedProviderModels.length === 0 && (
                <EmptyState icon={Server} title="还没有读取到模型列表。" />
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
