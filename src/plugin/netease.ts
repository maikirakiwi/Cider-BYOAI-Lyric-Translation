import { modelCredit, originalLines, type LyricEntry } from "./playback.ts";
import { languageTag, type Translator } from "./translation.ts";

interface PlayerTranslation {
  songId: string;
  language: string;
  translations: { matched_line: string; translation: string; language: string; source: string }[];
  credit: { source: string; attributed?: boolean; creditText?: string } | null;
}

export interface NetEaseStore {
  getLyrics?(trackId: string): LyricEntry | undefined;
  addLyrics?(entry: LyricEntry, ...args: unknown[]): LyricEntry | undefined;
  getDecidedLyrics?(trackId: string, ...args: unknown[]): LyricEntry | undefined;
  getTranslations?(trackId: string, language: string, variant?: string): PlayerTranslation | undefined;
  refreshTrackId?: string | null;
  refreshNonce?: number;
}

interface NetEaseOptions {
  translator: () => Translator | undefined;
  target: () => string;
  playbackEnabled: () => boolean;
  translated: () => void;
  failed: (message: string) => void;
}

function isNetEase(entry?: LyricEntry): entry is LyricEntry {
  return entry?.info?.provider === "NetEase";
}

export function supportNetEase(store: NetEaseStore, options: NetEaseOptions) {
  if (!store.addLyrics || !store.getDecidedLyrics || !store.getTranslations) return;
  const addLyrics = store.addLyrics.bind(store);
  const decided = store.getDecidedLyrics.bind(store);
  const read = store.getTranslations.bind(store);
  const pending = new WeakMap<Translator, Set<string>>();

  function forPlayback(entry?: LyricEntry): LyricEntry | undefined {
    if (!options.translator() || !isNetEase(entry)) return entry;
    const text = originalLines(entry).join("\n");
    if (!text) return entry;

    // NetEase supplies text without a language tag. Cider's broad CJK guess
    // can make it skip Japanese and Korean lyrics when the target is Chinese.
    const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);
    const korean = /\p{Script=Hangul}/u.test(text);
    const han = /\p{Script=Han}/u.test(text);
    const latin = /\p{Script=Latin}{2}/u.test(text);
    const mixed = (japanese && korean) || ((japanese || korean || han) && latin);
    const language = mixed ? "mul" : japanese ? "ja" : korean ? "ko" : han ? "zh" : "und";
    return { ...entry, info: { ...entry.info, language } };
  }

  store.addLyrics = (entry, ...args) => forPlayback(addLyrics(entry, ...args));
  store.getDecidedLyrics = (trackId, ...args) => forPlayback(decided(trackId, ...args));

  store.getTranslations = (trackId, language, variant) => {
    const native = read(trackId, language, variant);
    const translator = options.translator();
    if (variant || !translator || !options.playbackEnabled()) return native;
    const entry = store.getLyrics?.(trackId);
    const tag = languageTag(language);
    if (!isNetEase(entry) || !tag) return native;

    const target = options.target();
    if (tag !== target && tag !== target.split("-")[0]) return native;
    const lines = originalLines(entry);
    if (!lines.length) return native;
    const cached = translator.lookup(lines, target);
    if (cached) {
      const credit = modelCredit(translator);
      return {
        songId: trackId,
        language,
        translations: lines.map((matched_line, index) => ({
          matched_line, translation: cached[index], language, source: credit.source,
        })),
        credit,
      };
    }

    // Cider can find a translation before it calls Rise, including NetEase's
    // Chinese layer. Keep it available while BYOAI translates the selected original.
    if (!native) return;
    const key = JSON.stringify([trackId, target, lines]);
    let jobs = pending.get(translator);
    if (!jobs) pending.set(translator, jobs = new Set());
    if (jobs.has(key)) return native;
    jobs.add(key);

    const current = () => options.translator() === translator && options.playbackEnabled() && options.target() === target;
    void translator.translate(lines, target).then((result) => {
      jobs.delete(key);
      if (!current()) return;
      options.translated();
      const shown = store.getLyrics?.(trackId);
      if (isNetEase(shown) && translator.lookup(originalLines(shown), target) === result &&
          typeof store.refreshNonce === "number") {
        // Let Cider reapply the now available translation to its existing lyrics.
        store.refreshTrackId = trackId;
        store.refreshNonce++;
      }
    }, (error: unknown) => {
      if (current()) options.failed(error instanceof Error ? error.message : "Could not translate the NetEase lyrics.");
      setTimeout(() => jobs.delete(key), 5000);
    });
    return native;
  };
}
