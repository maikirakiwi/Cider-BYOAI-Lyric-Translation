import { languageTag, lyricText, type Translator } from "./translation.ts";

export interface LyricEntry {
  songId: string;
  info?: { provider?: string; language?: string };
  lyrics?: { text: string; empty?: boolean; isCredit?: boolean }[];
  ttml?: string | null;
}

export function originalLines(entry: LyricEntry): string[] {
  return (entry.lyrics ?? [])
    .filter((line) => !line.empty && !line.isCredit && typeof line.text === "string")
    .map((line) => lyricText(line.text))
    .filter(Boolean);
}

export function modelCredit(translator: Translator) {
  return {
    source: "byoai",
    attributed: true,
    creditText: `Translated with ${translator.model}`,
  };
}

export interface LyricSnapshot {
  lines: string[];
  useTtml: boolean;
}

interface PlaybackOptions {
  fetcher: typeof fetch;
  translator: () => Translator | undefined;
  lyricsFor: (trackId: string) => LyricSnapshot | undefined;
  targetFor: (requested: string) => string;
  translated: () => void;
  failed: (message: string) => void;
}

const riseOrigin = "https://exp-rise.cider.sh";
const lyricApi = "/api/v1/lyrics";
const ttmlRead = /^\/ttml\/(translations|translate)\/([^/]+)\/([^/]+)$/;

function bodyLines(ttml: string): string[] {
  const xml = new DOMParser().parseFromString(ttml, "application/xml");
  const body = xml.getElementsByTagNameNS("*", "body")[0];
  if (xml.documentElement.localName !== "tt" || !body) {
    throw new Error("Cider did not supply usable lyric XML.");
  }

  function originalText(node: Node, backgrounds: string[]): string {
    if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
      return node.nodeValue ?? "";
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const element = node as Element;
    const role = element.getAttributeNS("http://www.w3.org/ns/ttml#metadata", "role");
    if (element.localName === "br") return " ";
    if (["metadata", "translation", "transliteration"].includes(element.localName) ||
        role === "x-translation" || role === "x-romanization") return "";
    const content = Array.from(element.childNodes, (child) => originalText(child, backgrounds)).join("");
    if (element.localName !== "p" && role === "x-bg") {
      backgrounds.push(content);
      return "";
    }
    return content;
  }

  return Array.from(body.getElementsByTagNameNS("*", "p")).flatMap((line) => {
    const backgrounds: string[] = [];
    const text = originalText(line, backgrounds);
    return [text, ...backgrounds].map(lyricText).filter(Boolean);
  });
}

function requestPath(input: RequestInfo | URL): string | undefined {
  try {
    const url = new URL(typeof input === "object" && "url" in input ? input.url : input);
    if (url.origin === riseOrigin && url.pathname.startsWith(`${lyricApi}/`)) {
      return url.pathname.slice(lyricApi.length);
    }
  } catch {
    // Relative URLs belong to the renderer, not the supported Rise origin.
    return;
  }
}

/**
 * Compatibility adapter for Cider's player. The ordinary lyrics and community
 * layer requests take their normal route. This adapter handles the Rise requests
 * that Cider can use to trigger machine translation.
 */
export function translationFetch(options: PlaybackOptions): typeof fetch {
  let current: Translator | undefined;
  const ttmlResults = new Map<string, object>();
  const recentErrors = new Map<string, { until: number; error: Error }>();

  async function translate(
    translator: Translator,
    lines: string[],
    target: string,
  ): Promise<readonly string[]> {
    const key = JSON.stringify([target, lines]);
    const failed = recentErrors.get(key);
    if (failed && failed.until > Date.now()) throw failed.error;
    try {
      const result = await translator.translate(lines, target);
      if (options.translator() === translator) options.translated();
      return result;
    } catch (error) {
      const failure = error instanceof Error ? error : new Error("Could not translate the lyrics.");
      if (options.translator() === translator) {
        recentErrors.set(key, { until: Date.now() + 5_000, error: failure });
        if (recentErrors.size > 12) recentErrors.delete(recentErrors.keys().next().value!);
        options.failed(failure.message);
      }
      throw failure;
    }
  }

  const readKey = (id: string, target: string) => JSON.stringify([id, target]);

  return async (input, init) => {
    const translator = options.translator();
    if (!translator) return options.fetcher(input, init);
    const path = requestPath(input);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const read = method === "GET" && path ? ttmlRead.exec(path) : null;
    const write = method === "POST" &&
      (path === "/translations" || path === "/translate/ml" || path === "/ttml/translate");
    if (!read && !write) return options.fetcher(input, init);
    if (current !== translator) {
      current = translator;
      ttmlResults.clear();
      recentErrors.clear();
    }

    if (read) {
      const [, kind, id, language] = read;
      const result = kind === "translations"
        ? ttmlResults.get(readKey(decodeURIComponent(id), decodeURIComponent(language)))
        : undefined;
      return result
        ? Response.json(result)
        : Response.json({ error: "No local translation for this lyric version." }, { status: 404 });
    }

    const request = new Request(input instanceof Request ? input.clone() : input, init);
    const body = await request.json();
    const id = body?.id;
    const requested = body?.language ?? body?.targetLanguage;
    if (typeof id !== "string" || !id || typeof requested !== "string" || !languageTag(requested)) {
      throw new Error("Cider did not supply a track and target language for translation.");
    }
    request.signal.throwIfAborted();
    const target = options.targetFor(requested);
    const snapshot = options.lyricsFor(id);
    const credit = modelCredit(translator);

    if (path === "/ttml/translate") {
      if (typeof body.ttml !== "string") throw new Error("Cider did not supply the original lyric XML.");
      const lines = snapshot && !snapshot.useTtml ? snapshot.lines : bodyLines(body.ttml);
      const result = await translate(translator, lines, target);
      request.signal.throwIfAborted();
      if (options.translator() !== translator) throw new Error("Translation settings changed. Try again.");
      ttmlResults.set(readKey(id, requested), {
        translations: lines.map((originalText, index) => ({ originalText, translatedText: result[index] })),
        trackId: id,
        language: requested,
        count: lines.length,
        credit,
      });
      if (ttmlResults.size > 12) ttmlResults.delete(ttmlResults.keys().next().value!);
      // The player reads the completed rows through its next TTML lookup.
      return Response.json({ status: "pending" });
    }

    if (snapshot?.useTtml) throw new Error("Use the exact lyric version supplied by Cider.");
    if (!snapshot?.lines.length) throw new Error("Original lyrics are not loaded for this track.");
    const result = await translate(translator, snapshot.lines, target);
    request.signal.throwIfAborted();
    if (options.translator() !== translator) throw new Error("Translation settings changed. Try again.");
    return Response.json({
      translations: snapshot.lines.map((line, index) => ({
        matchedLine: line,
        translation: result[index],
        language: requested,
        source: credit.source,
      })),
      credit,
    });
  };
}
