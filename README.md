# BYOAI Lyric Translation for Cider

Use an OpenAI Chat Completions compatible endpoint for Cider’s lyric translation. The plugin follows the translation language selected in Cider and sends the whole song in one request. Each lyric line has its own numbered separator, so the model can use the surrounding lines while the plugin can match the result to the right fields, including repeated lines. The prompt asks the model to interpret mixed-language lines as complete lyrics and adapt phrases like English hooks into the target language while preserving their tone and meaning.

Open **Lyrics Editor → Layers → Translation** to review and publish a translation. If the editor has the same lyrics as a recent playback translation, the plugin fills the empty fields automatically. Use **Translate with BYOAI** in that panel to translate the editor’s current lyrics directly. Existing draft text stays in place. Cider publishes the translation when you choose **Save layer** for published lyrics or submit the lyric draft with its translation.

## Install

This plugin targets Cider desktop builds with the **Layers** tab in Lyrics Editor.

1. Build with Node.js 22.16 or newer and pnpm.

   ```sh
   pnpm install
   pnpm build
   ```

2. Open **Settings → Extensions → Plugins** in Cider. Choose **More → Open AppData folder**.
3. Create `plugins/cider-byoai-lyric-translation/` in that folder. Copy `dist/plugin.js` and `dist/plugin.yml` directly into it.
4. Choose **Refresh plugins list** or restart Cider. Open **BYOAI Lyric Translation** and select **Enable**.

If you host the plugin for URL installation, zip `plugin.js` and `plugin.yml` at the archive root.

## Configure

Open **Settings** on the plugin’s entry and turn on **Use a custom translation endpoint** to reveal the provider fields. Enter your provider details and select **Save settings**. After setup, the switch applies immediately using the saved details. The fields are hidden when the switch is off.

| Setting | Value |
| --- | --- |
| API host | A base URL such as `https://api.openai.com/v1`, or a full URL such as `https://gateway.example.com/v1/chat/completions`. A bare origin uses `/v1/chat/completions`. |
| Model | The exact model ID from your provider. Choose a model that can read and return the entire song in one response. |
| API key | Optional. Enter a key if the endpoint requires bearer authentication. Leave it empty for a server without authentication. |

In Cider’s lyrics settings, turn on **Enable translations** for playback. Select **Manual** under **Translation mode** to choose a specific **Translation language**. The editor action also reads this language when playback translations are off. Cider’s **Chinese** setting uses the **Simplified Chinese** layer in the editor.

The plugin sends the original text to the configured endpoint and stores the key in Cider’s plugin settings. If your Cider build enforces CORS, allow requests from Cider’s renderer origin with `Content-Type` and, when you use a key, `Authorization`. Use a URL that responds directly to Chat Completions requests.

Each song uses a single request with no conversation ID. The plugin sends `store: false` to ask the endpoint to discard each completion. Server settings govern model residency and any other cache the endpoint maintains.

## Playback and editor behavior

Cider can display a translation supplied by the lyric source. When Cider reaches its Rise translation fallback, the plugin handles the request with your endpoint and labels a successful result **Translated with {model ID}**. Changing the provider settings clears stale machine translations from Cider’s local cache and refreshes the current track when playback translations are enabled. Disable **Use a custom translation endpoint** in the plugin settings to restore the default fallback.

To translate NetEase lyrics, select **NetEase** as the lyric source in Cider and turn on playback translations. The plugin uses the original NetEase lines and can replace the supplied Chinese translation with output from your endpoint. Cider can display an available translation while the model works.

For community contributions, sign in to Cider and open Lyrics Editor from the lyric panel. In **Layers → Translation**, review the generated text and publish through Cider. If the editor imported a different lyric version, **Translate with BYOAI** sends that version as a single request. Reopen a popout editor that was already open before the plugin loaded.

## Development

Run `pnpm test` for types and request handling tests, and `pnpm build` to produce the installable files. The settings panel uses the public PluginKit configuration helpers and a custom element. Playback and draft filling use compatibility adapters for the current desktop lyric requests and editor controls, so those parts may need an update when Cider changes them.

- [PluginKit API documentation](docs/API%20Documentation.md)
- [Custom Elements reference](docs/Custom%20Elements.md)

Published under the [MIT license](LICENSE).
