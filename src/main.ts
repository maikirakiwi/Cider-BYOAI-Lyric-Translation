import { saveConfig } from "./api/Config.ts";
import type { PluginAPI } from "./api/PluginAPI.ts";
import { useCider } from "./api/Std.ts";
import { watchEditors } from "./plugin/editor.ts";
import { supportNetEase, type NetEaseStore } from "./plugin/netease.ts";
import { originalLines, translationFetch, type LyricSnapshot } from "./plugin/playback.ts";
import { registerSettingsElement } from "./plugin/settings.ts";
import { completionUrl, defaultSettings, languageTag, translationTarget, Translator, type Settings } from "./plugin/translation.ts";

const identifier = "cider-byoai-lyric-translation";
const name = "BYOAI Lyric Translation";
const settingsElement = `${identifier}-settings`;

interface HostConfig {
  getRef(): { plugins?: Record<string, Partial<Settings>> };
  getValue(path: string): unknown;
}

interface HostLyricStore extends NetEaseStore {
  translationsStore?: {
    credit?: { source?: string } | null;
    translations?: { source?: string }[];
  }[];
  requestRefresh?(trackId: string): void;
}

interface HostPlaybackStore {
  player?: { nowPlayingItem?: { id?: string }; nowPlayingId?: string };
}

interface SetupContext {
  Notifications?: {
    notify(options: { type: "error"; title: string; subtitle: string }): void;
  };
}

function setup(context?: SetupContext) {
  if (customElements.get(settingsElement)) return;
  const cider = useCider() as {
    config: HostConfig;
    store?: {
      _s?: Map<string, unknown>;
      use?(plugin: (context: { store: { $id: string } }) => void): void;
    };
  };
  const config = cider.config;
  const readSettings = (): Settings => {
    const saved = config.getRef().plugins?.[identifier];
    return {
      ...defaultSettings,
      enabled: saved?.enabled === true,
      endpoint: typeof saved?.endpoint === "string" ? saved.endpoint : "",
      model: typeof saved?.model === "string" ? saved.model : "",
      apiKey: typeof saved?.apiKey === "string" ? saved.apiKey : "",
    };
  };
  const target = () => translationTarget(languageTag(config.getValue("lyrics.translationLanguage")) ?? "en");
  const playerTarget = (requested: string) => {
    const tag = languageTag(requested)!;
    const configured = target();
    return tag === configured.split("-")[0] ? configured : translationTarget(tag);
  };
  const lyricStore = () => cider.store?._s?.get("lyric-store") as HostLyricStore | undefined;
  const getLyrics = (trackId: string): LyricSnapshot | undefined => {
    const entry = lyricStore()?.getLyrics?.(trackId);
    if (entry?.songId !== trackId || !Array.isArray(entry.lyrics)) return;
    return {
      lines: originalLines(entry),
      // The player can select a different community variation from the cached one.
      // Its TTML request carries the exact original used by that view.
      useTtml: entry.info?.provider === "User" && !!entry.ttml,
    };
  };

  // Cider consults its cache before it asks a provider. Cached machine output
  // must not be reused after a change of provider, model, or endpoint.
  const clearMachineCache = (useCustomEndpoint: boolean) => {
    const store = lyricStore();
    if (!Array.isArray(store?.translationsStore)) return;
    const stale = (source?: string) => source === "byoai" || (useCustomEndpoint && source === "rise_ml");
    store.translationsStore = store.translationsStore.filter((entry) =>
      !stale(entry.credit?.source) && !entry.translations?.some((line) => stale(line.source)),
    );
  };

  const refreshCurrentTrack = () => {
    if (!config.getValue("lyrics.translationEnabled")) return;
    const playback = cider.store?._s?.get("playback-facade") as HostPlaybackStore | undefined;
    const trackId = playback?.player?.nowPlayingItem?.id ?? playback?.player?.nowPlayingId;
    if (trackId) lyricStore()?.requestRefresh?.(trackId);
  };

  const fetcher = window.fetch.bind(window);
  let translator: Translator | undefined;
  let lastError = "";
  let notified = 0;
  const start = (settings: Settings) => {
    translator?.dispose();
    translator = settings.enabled ? new Translator(fetcher, settings) : undefined;
    lastError = "";
    notified = 0;
  };
  const initialSettings = readSettings();
  start(initialSettings);

  const refreshEditors = watchEditors(window, { translator: () => translator, target });
  const translated = () => {
    lastError = "";
    refreshEditors();
  };
  const failed = (message: string) => {
    lastError = message;
    if (Date.now() - notified < 15_000) return;
    notified = Date.now();
    context?.Notifications?.notify({ type: "error", title: name, subtitle: message });
  };
  window.fetch = translationFetch({
    fetcher,
    translator: () => translator,
    lyricsFor: getLyrics,
    targetFor: playerTarget,
    translated,
    failed,
  });

  const setupNetEase = (store: NetEaseStore) => supportNetEase(store, {
    translator: () => translator,
    target,
    playbackEnabled: () => !!config.getValue("lyrics.translationEnabled"),
    translated,
    failed,
  });
  const store = lyricStore();
  if (store) setupNetEase(store);
  cider.store?.use?.(({ store }) => {
    if (store.$id === "lyric-store") setupNetEase(store as HostLyricStore);
  });
  if (initialSettings.enabled) {
    clearMachineCache(true);
    // A plugin enabled midway through playback needs a new lyric decision.
    if (store) refreshCurrentTrack();
  }

  registerSettingsElement(settingsElement, {
    read: readSettings,
    error: () => lastError,
    save: async (settings) => {
      if (settings.enabled) {
        completionUrl(settings.endpoint);
        if (!settings.model) throw new Error("Enter the model ID from your provider.");
      }
      const previous = readSettings();
      const changed = settings.enabled !== previous.enabled || settings.endpoint !== previous.endpoint ||
        settings.model !== previous.model || settings.apiKey !== previous.apiKey;
      const configRef = config.getRef();
      const plugins = configRef.plugins ??= {};
      plugins[identifier] = settings;
      if (changed) {
        start(settings);
        if (settings.enabled || previous.enabled) {
          clearMachineCache(settings.enabled);
          refreshCurrentTrack();
        }
        refreshEditors();
      }
      const result = await saveConfig();
      if (result?.localSaved === false && result.remoteSaved === false) {
        throw new Error("The settings are active for this session. Cider could not save them.");
      }
    },
  });
}

export default {
  setup,
  identifier,
  name,
  description: "Translate Cider lyrics with your own Chat Completions endpoint.",
  version: "0.1.4",
  author: "maikirakiwi",
  repo: "https://github.com/maikirakiwi/Cider-BYOAI-Lyric-Translation",
  SettingsElement: settingsElement,
  pluginKitVersion: 4,
} satisfies Omit<PluginAPI, "pluginKitVersion"> & { pluginKitVersion: number };
