import type { Settings } from "./translation.ts";

interface SettingsActions {
  read: () => Settings;
  save: (settings: Settings) => Promise<void>;
  error: () => string;
}

export function registerSettingsElement(tag: string, actions: SettingsActions) {
  if (customElements.get(tag)) return;
  customElements.define(tag, class extends HTMLElement {
    connectedCallback() {
      const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
      root.innerHTML = `
        <style>
          :host { display: block; }
          form { display: grid; gap: 1rem; max-width: 40rem; }
          fieldset { display: grid; gap: 1rem; margin: 0; padding: 0; border: 0; min-width: 0; }
          label { display: grid; gap: .35rem; }
          .toggle { display: flex; gap: .5rem; align-items: center; }
          input:not([type=checkbox]), button {
            color: inherit; background: transparent; border: 1px solid currentColor;
            padding: .55rem .7rem; border-radius: .5rem; font: inherit;
          }
          button { justify-self: start; cursor: pointer; font-weight: 600; }
          p { margin: 0; }
          fieldset[hidden], [role=status]:empty { display: none; }
        </style>
        <form>
          <label class="toggle"><input name="enabled" type="checkbox"> Use a custom translation endpoint</label>
          <fieldset hidden disabled>
            <label>API host
              <input name="endpoint" type="url" placeholder="https://api.example.com/v1" spellcheck="false">
            </label>
            <label>Model
              <input name="model" placeholder="Model ID from your provider" spellcheck="false">
            </label>
            <label>API key (optional)
              <input name="apiKey" type="password" autocomplete="off" spellcheck="false">
            </label>
            <p>The plugin uses Cider’s lyric translation language and sends the whole song to this endpoint.</p>
          </fieldset>
          <button type="submit">Save settings</button>
          <p role="status"></p>
        </form>
      `;
      const form = root.querySelector("form")!;
      const enabled = form.querySelector<HTMLInputElement>('[name="enabled"]')!;
      const provider = form.querySelector("fieldset")!;
      const endpoint = form.querySelector<HTMLInputElement>('[name="endpoint"]')!;
      const model = form.querySelector<HTMLInputElement>('[name="model"]')!;
      const apiKey = form.querySelector<HTMLInputElement>('[name="apiKey"]')!;
      const submit = form.querySelector("button")!;
      const status = form.querySelector<HTMLElement>("[role=status]")!;
      const saved = actions.read();
      enabled.checked = saved.enabled;
      endpoint.value = saved.endpoint;
      model.value = saved.model;
      apiKey.value = saved.apiKey;
      status.textContent = actions.error() || (saved.enabled ? "Custom endpoint is active." : "");

      function updateFields() {
        provider.hidden = provider.disabled = !enabled.checked;
      }

      updateFields();

      function formSettings(): Settings {
        return {
          enabled: enabled.checked,
          endpoint: endpoint.value.trim(),
          model: model.value.trim(),
          apiKey: apiKey.value.trim(),
        };
      }

      async function save(settings: Settings) {
        if (submit.disabled) return;
        enabled.disabled = submit.disabled = true;
        try {
          await actions.save(settings);
          status.textContent = enabled.checked ? "Custom endpoint is active." : "Settings saved.";
        } catch (error) {
          status.textContent = error instanceof Error ? error.message : "Could not save the settings.";
        } finally {
          enabled.disabled = submit.disabled = false;
        }
      }

      enabled.addEventListener("change", () => {
        updateFields();
        const saved = actions.read();
        const draft = formSettings();
        if (draft.enabled && (!draft.endpoint || !draft.model || draft.endpoint !== saved.endpoint ||
            draft.model !== saved.model || draft.apiKey !== saved.apiKey)) {
          status.textContent = "Complete the provider settings, then select Save settings.";
          return;
        }
        void save({ ...saved, enabled: draft.enabled });
      });
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        void save(enabled.checked ? formSettings() : { ...actions.read(), enabled: false });
      });
    }
  });
}
