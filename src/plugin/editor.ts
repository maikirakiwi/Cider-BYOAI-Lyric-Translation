import { languageTag, lyricText, type Translator } from "./translation.ts";

interface EditorOptions {
  translator: () => Translator | undefined;
  target: () => string;
}

interface Field {
  key: string;
  text: string;
  input: HTMLInputElement;
}

const panel = ".llv";
const controls = "data-byoai-controls";

function fieldsIn(root: Element): Field[] {
  const translationTab = root.querySelector(".c-tab-control > button:first-child");
  if (!translationTab?.classList.contains("active")) return [];

  const fields: Field[] = [];
  for (const row of root.querySelectorAll(".llv__line[data-key]")) {
    const key = row.getAttribute("data-key");
    if (!key) return [];

    const source = lyricText(row.querySelector(".llv__text")?.textContent ?? "");
    const input = row.querySelector<HTMLInputElement>(":scope > .llv__field--line");
    if (source) {
      if (!input || input.disabled) return [];
      fields.push({ key, text: source, input });
    }

    const background = row.querySelector(".llv__bg-source")?.textContent;
    if (background) {
      const separator = background.indexOf(" · ");
      const text = separator < 0 ? "" : lyricText(background.slice(separator + 3));
      const field = row.querySelector<HTMLInputElement>(".llv__bg > .llv__field--line");
      if (!text || !field || field.disabled) return [];
      fields.push({ key: `${key}:background`, text, input: field });
    }
  }
  return fields;
}

function editorLanguage(root: Element): string | undefined {
  const picker = root.querySelector(".llp__button");
  return languageTag((picker?.querySelector(".llp__tag") ?? picker?.querySelector(".llp__name"))?.textContent);
}

function updateInput(input: HTMLInputElement, value: string) {
  const Event = input.ownerDocument.defaultView?.Event;
  if (!Event) return;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function selectLanguage(root: Element, target: string): Promise<boolean> {
  const button = root.querySelector<HTMLButtonElement>(".llp__button");
  if (!button || button.disabled || button.getAttribute("aria-expanded") === "true") return false;
  if (editorLanguage(root) === target) return true;

  button.click();
  await Promise.resolve();
  const search = root.querySelector<HTMLInputElement>(".llp__search");
  if (search) {
    updateInput(search, target);
    await Promise.resolve();
    const option = Array.from(root.querySelectorAll<HTMLButtonElement>(".llp__option")).find(
      (item) => languageTag(item.querySelector(".llp__tag")?.textContent) === target,
    );
    option?.click();
    await Promise.resolve();
  }
  if (button.getAttribute("aria-expanded") === "true") button.click();
  return editorLanguage(root) === target;
}

function sameDraft(before: Field[], after: Field[]): boolean {
  return before.length === after.length && before.every((field, index) =>
    field.key === after[index].key && field.text === after[index].text,
  );
}

function attachPanel(root: Element, band: HTMLElement, options: EditorOptions) {
  const doc = root.ownerDocument;
  const group = doc.createElement("div");
  group.setAttribute(controls, "");
  group.style.cssText = "align-self:center; padding:4px 8px; font-size:0.85em;";
  const button = doc.createElement("button");
  button.type = "button";
  button.textContent = "Translate with BYOAI";
  button.style.cssText = "border:1px solid currentColor; border-radius:6px; padding:4px 8px; color:inherit; background:transparent; cursor:pointer;";
  const status = doc.createElement("div");
  status.setAttribute("role", "status");
  status.style.maxWidth = "30ch";
  group.append(button, status);
  band.append(group);

  let busy = false;
  let lastFill: { translator: Translator; signature: string } | undefined;

  async function fill(manual = false) {
    const translator = options.translator();
    const target = options.target();
    const fields = fieldsIn(root);
    group.hidden = !translator || !fields.length;
    if (!translator || !fields.length || busy) return;

    const lines = fields.map((field) => field.text);
    const signature = JSON.stringify([target, fields.map(({ key, text }) => [key, text])]);
    const cached = translator.lookup(lines, target);
    if (!manual && (!cached || (lastFill?.translator === translator && lastFill.signature === signature))) return;
    if (root.querySelector('.llp__button[aria-expanded="true"]')) {
      if (manual) status.textContent = "Close the language picker and try again.";
      return;
    }

    busy = button.disabled = true;
    const previousLanguage = editorLanguage(root);
    status.textContent = cached ? "Filling the translation draft…" : "Translating the whole song…";
    try {
      const result = cached ?? await translator.translate(lines, target);
      const stillCurrent = () => root.isConnected && options.translator() === translator && options.target() === target;
      if (!stillCurrent() || !sameDraft(fields, fieldsIn(root)) || previousLanguage !== editorLanguage(root)) {
        throw new Error("The draft or target language changed. Run translation again for this draft.");
      }
      if (!await selectLanguage(root, target)) {
        throw new Error(`Choose ${target} in the layer language picker and try again.`);
      }

      const current = fieldsIn(root);
      if (!stillCurrent() || !sameDraft(fields, current)) {
        throw new Error("The draft changed. Run translation again for this draft.");
      }
      lastFill = { translator, signature };
      let count = 0;
      for (const [index, field] of current.entries()) {
        if (field.input.value.trim()) continue;
        updateInput(field.input, result[index]);
        count++;
      }
      status.textContent = count
        ? `Filled ${count} lines. Review the draft before publishing.`
        : "This draft already has translations in every field.";
    } catch (error) {
      // Leave the translations in memory if Cider is still loading its editor.
      status.textContent = error instanceof Error ? error.message : "Could not fill the translation draft.";
      if (root.isConnected && options.translator() === translator && sameDraft(fields, fieldsIn(root))) {
        lastFill = { translator, signature };
      }
    } finally {
      busy = button.disabled = false;
    }
  }

  button.addEventListener("click", () => void fill(true));
  return { group, refresh: () => void fill() };
}

/**
 * Cider shows the same editor in its main document and in a same-origin popout.
 * Inspect the translation panel only, and use the same input events as typing.
 */
export function watchEditors(host: Window, options: EditorOptions): () => void {
  const refreshers = new Set<() => void>();
  const seen = new WeakSet<Document>();

  function watch(doc: Document) {
    if (seen.has(doc)) return;
    seen.add(doc);
    const ui = new WeakMap<Element, ReturnType<typeof attachPanel>>();
    const refresh = () => {
      for (const root of doc.querySelectorAll(panel)) {
        const band = root.querySelector<HTMLElement>(":scope > .lae-band");
        if (!band) continue;
        let entry = ui.get(root);
        if (!entry?.group.isConnected) {
          if (!options.translator()) continue;
          entry = attachPanel(root, band, options);
          ui.set(root, entry);
        }
        entry.refresh();
      }
    };

    const observer = new MutationObserver((records) => {
      const relevant = records.some(({ target, addedNodes }) => {
        const element = target.nodeType === 1 ? target as Element : target.parentElement;
        if (element?.closest(`[${controls}]`)) return false;
        if (element?.closest(panel)) return true;
        return Array.from(addedNodes).some((node) => node.nodeType === 1 &&
          ((node as Element).matches(panel) || (node as Element).querySelector(panel)));
      });
      if (relevant) refresh();
    });
    observer.observe(doc, { subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: ["class", "disabled", "aria-expanded"] });
    refreshers.add(refresh);
    doc.defaultView?.addEventListener("pagehide", () => {
      observer.disconnect();
      refreshers.delete(refresh);
    }, { once: true });
    refresh();
  }

  watch(host.document);
  const open = host.open;
  host.open = (url, ...args) => {
    const opened = open.call(host, url, ...args);
    const popout = "about:blank#/?";
    if (opened && typeof url === "string" && url.startsWith(popout) &&
        new URLSearchParams(url.slice(popout.length)).get("title") === "Lyrics Editor") {
      host.setTimeout(() => {
        if (!opened.closed) watch(opened.document);
      }, 0);
    }
    return opened;
  };

  return () => {
    for (const refresh of refreshers) refresh();
  };
}
