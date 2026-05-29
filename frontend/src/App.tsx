import { useEffect, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { api } from "./lib/api";
import type {
  Asset,
  BootstrapData,
  Character,
  Conversation,
  Preset,
  Provider,
  WorldPack,
  Worldbook
} from "./lib/types";
import { Shell } from "./components/Shell";
import { MyPage } from "./pages/MyPage";
import { ChatPage } from "./pages/ChatPage";
import { CharactersPage } from "./pages/CharactersPage";
import { WorldbooksPage } from "./pages/WorldbooksPage";
import { WorldPacksPage } from "./pages/WorldPacksPage";
import { PresetsPage } from "./pages/PresetsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AssetsPage } from "./pages/AssetsPage";
import { ExplorePage } from "./pages/ExplorePage";
import { LaunchPage } from "./pages/LaunchPage";
import { RuntimeRedirectPage } from "./pages/RuntimeRedirectPage";

const emptyData: BootstrapData = {
  characters: [],
  worldbooks: [],
  worldPacks: [],
  conversations: [],
  tagLibrary: [],
  providers: [],
  presets: [],
  assets: []
};

type ThemeMode = "light" | "dark" | "system";
type DensityMode = "comfortable" | "compact";

const getSystemTheme = () =>
  window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

const resolveConversationUpdate = (current: Conversation, incoming: Conversation) => {
  const currentUpdatedAt = Date.parse(current.updatedAt || "");
  const incomingUpdatedAt = Date.parse(incoming.updatedAt || "");
  if (Number.isFinite(currentUpdatedAt) && Number.isFinite(incomingUpdatedAt)) {
    if (incomingUpdatedAt < currentUpdatedAt) {
      return current;
    }
    if (incomingUpdatedAt === currentUpdatedAt && incoming.messages.length < current.messages.length) {
      return current;
    }
  }
  return incoming;
};

export default function App() {
  const [data, setData] = useState<BootstrapData>(emptyData);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem("lumentale-theme-mode");
    return saved === "light" || saved === "dark" || saved === "system" ? saved : "dark";
  });
  const [resolvedTheme, setResolvedTheme] = useState<"light" | "dark">(() =>
    (typeof window !== "undefined" ? (themeMode === "system" ? getSystemTheme() : themeMode) : "dark") as "light" | "dark"
  );
  const [densityMode, setDensityMode] = useState<DensityMode>(() => {
    const saved = localStorage.getItem("lumentale-density-mode");
    return saved === "compact" ? "compact" : "comfortable";
  });
  useEffect(() => {
    api
      .reconcileImportState()
      .catch(() => null)
      .then(() => api.bootstrap())
      .then(setData)
      .catch((err: Error) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setResolvedTheme((themeMode === "system" ? getSystemTheme() : themeMode) as "light" | "dark");
    sync();
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", sync);
      return () => media.removeEventListener("change", sync);
    }
    if (typeof media.addListener === "function") {
      media.addListener(sync);
      return () => media.removeListener(sync);
    }
    return undefined;
  }, [themeMode]);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.dataset.density = densityMode;
    localStorage.setItem("lumentale-theme-mode", themeMode);
    localStorage.setItem("lumentale-density-mode", densityMode);
  }, [resolvedTheme, themeMode, densityMode]);

  useEffect(() => {
    const timers = new WeakMap<Element, number>();
    const activeTimers = new Set<number>();
    const markScrolling = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return;
      target.classList.add("is-scrolling");
      const currentTimer = timers.get(target);
      if (currentTimer) {
        window.clearTimeout(currentTimer);
        activeTimers.delete(currentTimer);
      }
      const nextTimer = window.setTimeout(() => {
        target.classList.remove("is-scrolling");
        timers.delete(target);
        activeTimers.delete(nextTimer);
      }, 320);
      timers.set(target, nextTimer);
      activeTimers.add(nextTimer);
    };

    const handleScroll = (event: Event) => {
      markScrolling(event.target);
    };

    document.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("scroll", handleScroll, true);
      activeTimers.forEach((timerId) => window.clearTimeout(timerId));
      activeTimers.clear();
    };
  }, []);

  const refresh = async () => {
    await api.reconcileImportState().catch(() => null);
    setData(await api.bootstrap());
  };

  const updateConversation = (conversation: Conversation) => {
    setData((previous) => ({
      ...previous,
      conversations: previous.conversations.map((item) =>
        item.id === conversation.id ? resolveConversationUpdate(item, conversation) : item
      )
    }));
  };

  const updateCharacter = (character: Character) => {
    setData((previous) => ({
      ...previous,
      characters: previous.characters.some((item) => item.id === character.id)
        ? previous.characters.map((item) => (item.id === character.id ? character : item))
        : [character, ...previous.characters]
    }));
  };

  const updateWorldbook = (worldbook: Worldbook) => {
    setData((previous) => ({
      ...previous,
      worldbooks: previous.worldbooks.some((item) => item.id === worldbook.id)
        ? previous.worldbooks.map((item) => (item.id === worldbook.id ? worldbook : item))
        : [worldbook, ...previous.worldbooks]
    }));
  };

  const updateWorldPack = (worldPack: WorldPack) => {
    setData((previous) => ({
      ...previous,
      worldPacks: previous.worldPacks.some((item) => item.id === worldPack.id)
        ? previous.worldPacks.map((item) => (item.id === worldPack.id ? worldPack : item))
        : [worldPack, ...previous.worldPacks]
    }));
  };

  const updatePresets = (providers: Provider[], presets: Preset[]) => {
    setData((previous) => ({ ...previous, providers, presets }));
  };

  const updateAsset = (asset: Asset) => {
    setData((previous) => ({ ...previous, assets: [asset, ...previous.assets] }));
  };

  return (
    <Shell
      error={error}
      theme={resolvedTheme}
      onThemeToggle={() => setThemeMode((current) => {
        if (current === "system") {
          return resolvedTheme === "dark" ? "light" : "dark";
        }
        return resolvedTheme === "dark" ? "light" : "dark";
      })}
    >
      {loading ? (
        <div className="loading-panel">正在启动 LumenTale 本地工作台...</div>
      ) : (
        <Routes>
          <Route path="/" element={<Navigate to="/explore" replace />} />
          <Route
            path="/me"
            element={
              <MyPage
                characters={data.characters}
                worldbooks={data.worldbooks}
                worldPacks={data.worldPacks}
                conversations={data.conversations}
                providers={data.providers}
                presets={data.presets}
              />
            }
          />
          <Route
            path="/explore"
            element={
              <ExplorePage
                onCharacterUpdate={updateCharacter}
                onWorldbookUpdate={updateWorldbook}
                onRefresh={refresh}
                tagLibrary={data.tagLibrary}
              />
            }
          />
          <Route
            path="/chat"
            element={
              <ChatPage
                assets={data.assets}
                characters={data.characters}
                conversations={data.conversations}
                providers={data.providers}
                worldbooks={data.worldbooks}
                worldPacks={data.worldPacks}
                presets={data.presets}
                onRefresh={refresh}
                onConversationUpdate={updateConversation}
              />
            }
          />
          <Route
            path="/chat/:conversationId"
            element={
              <ChatPage
                assets={data.assets}
                characters={data.characters}
                conversations={data.conversations}
                providers={data.providers}
                worldbooks={data.worldbooks}
                worldPacks={data.worldPacks}
                presets={data.presets}
                onRefresh={refresh}
                onConversationUpdate={updateConversation}
              />
            }
          />
          <Route
            path="/launch/:conversationId"
            element={
              <LaunchPage
                assets={data.assets}
                characters={data.characters}
                conversations={data.conversations}
                providers={data.providers}
                worldbooks={data.worldbooks}
                worldPacks={data.worldPacks}
                presets={data.presets}
                onConversationUpdate={updateConversation}
              />
            }
          />
          <Route
            path="/play/:conversationId"
            element={
              <RuntimeRedirectPage
                characters={data.characters}
                conversations={data.conversations}
                worldPacks={data.worldPacks}
              />
            }
          />
          <Route
            path="/characters"
            element={
              <CharactersPage
                characters={data.characters}
                conversations={data.conversations}
                assets={data.assets}
                knownTags={data.tagLibrary}
                providers={data.providers}
                presets={data.presets}
                onCharacterUpdate={updateCharacter}
                onRefresh={refresh}
              />
            }
          />
          <Route
            path="/characters/:characterId"
            element={
              <CharactersPage
                characters={data.characters}
                conversations={data.conversations}
                assets={data.assets}
                knownTags={data.tagLibrary}
                providers={data.providers}
                presets={data.presets}
                onCharacterUpdate={updateCharacter}
                onRefresh={refresh}
              />
            }
          />
          <Route
            path="/worldbooks"
            element={
              <WorldbooksPage
                worldbooks={data.worldbooks}
                onWorldbookUpdate={updateWorldbook}
                onRefresh={refresh}
              />
            }
          />
          <Route
            path="/worldpacks"
            element={
              <WorldPacksPage
                worldPacks={data.worldPacks}
                worldbooks={data.worldbooks}
                assets={data.assets}
                presets={data.presets}
                conversations={data.conversations}
                onWorldPackUpdate={updateWorldPack}
                onRefresh={refresh}
              />
            }
          />
          <Route
            path="/worldpacks/:worldPackId"
            element={
              <WorldPacksPage
                worldPacks={data.worldPacks}
                worldbooks={data.worldbooks}
                assets={data.assets}
                presets={data.presets}
                conversations={data.conversations}
                onWorldPackUpdate={updateWorldPack}
                onRefresh={refresh}
              />
            }
          />
          <Route
            path="/worldbooks/:worldbookId"
            element={
              <WorldbooksPage
                worldbooks={data.worldbooks}
                onWorldbookUpdate={updateWorldbook}
                onRefresh={refresh}
              />
            }
          />
          <Route
            path="/presets"
            element={
              <PresetsPage
                providers={data.providers}
                presets={data.presets}
                onPresetsUpdate={updatePresets}
              />
            }
          />
          <Route
            path="/assets"
            element={
              <AssetsPage
                assets={data.assets}
                characters={data.characters}
                worldPacks={data.worldPacks}
                conversations={data.conversations}
                onAssetUpload={updateAsset}
                onRefresh={refresh}
              />
            }
          />
          <Route
            path="/settings"
            element={
              <SettingsPage
                characters={data.characters}
                worldbooks={data.worldbooks}
                worldPacks={data.worldPacks}
                conversations={data.conversations}
                assets={data.assets}
                providers={data.providers}
                presets={data.presets}
                themeMode={themeMode}
                resolvedTheme={resolvedTheme}
                densityMode={densityMode}
                onThemeModeChange={setThemeMode}
                onDensityModeChange={setDensityMode}
                onPresetsUpdate={updatePresets}
                onRefresh={refresh}
              />
            }
          />
        </Routes>
      )}
    </Shell>
  );
}
