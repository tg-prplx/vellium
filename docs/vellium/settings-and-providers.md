# Settings and Providers

`Settings` in Vellium is not just a preferences page. It is the routing center for models, UI behavior, context policies, security policies, plugins, and MCP.

![Provider and routing settings](./assets/settings-providers.png)

## Settings categories

Vellium groups settings into large categories:

| Category | What is inside |
| --- | --- |
| `Connection` | Providers, active model, translation/compress/TTS routing |
| `Backends` | Managed local backends |
| `Interface` | UI language, themes, density, Simple Mode, general UX |
| `Generation` | Output behavior, sampler defaults, API parameter forwarding |
| `Context` | Context window, scene fields, chat behavior, RAG tuning |
| `Prompts` | Prompt templates, prompt stack, default system prompts |
| `Tools & MCP` | Tool calling, security, plugins, MCP servers, MCP functions, reset flows |
| `Legacy` | Deprecated Agents and the older non-Simple interface; both are disabled/isolated compatibility options |

## Search settings without navigating menus

Press `Ctrl+Shift+P` (`Cmd+Shift+P` on macOS), enter a setting name, and choose a
result. Vellium opens the owning category, scrolls to the control, and highlights
it. Search includes localized labels, so use the same language as the interface.

## Connection: providers and models

### Quick presets

From both `Settings` and `Welcome`, you can create a provider profile from a preset:

- `OpenAI`
- `LM Studio`
- `Ollama`
- `KoboldCpp`
- `OpenRouter`
- `Requesty`
- `Demon Route`
- `Cheaper Inference`
- `cheapaimodel`
- `A2Agent`
- `API Route`
- `UberLLM`
- `Synap`
- `Custom`

### Manual provider setup

If no preset fits, configure the provider manually. Typical fields include:

- provider ID
- display name
- base URL
- API key
- provider type
- local-only flag
- manual fallback models

### A2Agent setup

Choose `A2Agent` from the quick presets, enter your A2Agent API key, save the
profile, and use `Load models`. Vellium queries the authenticated
`https://api.a2agent.me/v1/models` endpoint at configuration time, so the model
IDs shown in the app are the current catalog rather than a hardcoded list.
Select one of the returned models as the active model. If the catalog is empty
or temporarily unavailable, add one or more model IDs to `manual fallback
models`; Vellium keeps those IDs available and uses them when discovery cannot
provide a catalog.

A2Agent uses the existing `OpenAI-compatible` provider path. Streaming chat,
tool calls, and provider authentication are handled by the same Chat
Completions integration as the other OpenAI-compatible presets. Keep the API
key in the provider profile and do not paste it into prompts or manual model
names.

### Requesty setup

Choose `Requesty` from the quick presets, enter your Requesty API key from
https://app.requesty.ai/api-keys, save the profile, and use `Load models`.
Vellium queries `https://router.requesty.ai/v1/models`, which returns the
models approved for your organization as `vendor/model` IDs such as
`openai/gpt-4o-mini`. To keep Requesty's processing and storage in the EU,
change the base URL to `https://router.eu.requesty.ai/v1`. To keep model
inference in the EU as well, choose an EU-hosted model; the EU endpoint alone
can still route to models outside the EU. See
https://docs.requesty.ai/features/eu-routing for details. Requesty uses the
existing `OpenAI-compatible` provider path.

### Demon Route setup

Choose `Demon Route` from the quick presets, enter your Demon Route API key from
https://demonroute.com/login, save the profile, and use `Load models`. Vellium
queries the authenticated `https://api.demonroute.com/v1/models` endpoint, which
returns `family/Name` model IDs such as
`dphn/Dolphin-Mistral-24B-Venice-Edition`. The catalog is open-weight and
focused on roleplay and uncensored fine-tunes; see https://demonroute.com/models.
If the model list cannot be loaded, add one or more model IDs to `manual
fallback models`. Demon Route uses the existing `OpenAI-compatible` provider
path.

### Cheaper Inference setup

Choose `Cheaper Inference` from the quick presets, enter your Cheaper Inference
API key from https://cheaperinference.com (keys start with `ci_live_`), save the
profile, and use `Load models`. Vellium queries the authenticated
`https://api.cheaperinference.com/v1/models` endpoint, which returns bare model
IDs such as `gpt-5.4-mini`, `claude-sonnet-5`, and `deepseek-v4-flash`. If the
model list cannot be loaded, add one or more model IDs to `manual fallback
models`. Cheaper Inference uses the existing `OpenAI-compatible` provider path.

### API Route setup

Choose `API Route` from the quick presets, enter an API key from
https://www.api-route.com, save the profile, and use `Load models`. Vellium
queries the authenticated `https://global.api-route.com/v1/models` endpoint,
so the available model IDs reflect your key's permissions. Select a returned
model as the active model. If discovery is unavailable, add an accessible
model ID to `manual fallback models`.

API Route uses the existing `OpenAI-compatible` provider path for chat,
streaming, and tool calls. API usage is billed separately by API Route.

### UberLLM setup

Choose `UberLLM` from the quick presets, enter an API key from
https://uberllm.dev/signup (keys start with `ull_`), save the profile, and use
`Load models`. Vellium queries `https://api.uberllm.dev/v1/models`, which
returns `vendor/model` IDs such as `deepseek/deepseek-v4.1-flash`,
`anthropic/claude-sonnet-4.6`, and `z-ai/glm-5.2`. If the model list cannot be
loaded, add one or more model IDs to `manual fallback models`. UberLLM uses the
existing `OpenAI-compatible` provider path. Usage is billed from a prepaid
UberLLM balance; per-model prices are listed at https://uberllm.dev/models.

### Synap setup

Choose `Synap` from the quick presets, enter an API key from
https://synap402.com (keys start with `sk-pool-`), save the profile, and use
`Load models`. Vellium queries the authenticated
`https://synap402.com/v1/models` endpoint for the current catalog of open
models. If the model list cannot be loaded, add one or more model IDs to
`manual fallback models`. Synap uses the existing `OpenAI-compatible` provider
path. Usage is billed from a prepaid Synap balance; per-model prices are
listed at https://synap402.com/pricing.html.

Disclosure: Synap is operated by Linkrra, an independent inference provider.
This preset is a third-party OpenAI-compatible endpoint, not affiliated with
the Vellium project.

### Hopscotch setup

Choose `Hopscotch` from the quick presets, enter an API key from
https://platform.hopscotchlabs.ai/keys (keys start with `ub_live_`), save the profile,
and use `Load models`. Vellium queries the authenticated
`https://api.hopscotchlabs.ai/v1/models` endpoint, which returns pinned
`provider/model` IDs such as `z-ai/glm-5.3` and
`google-aistudio/gemini-4-neon`; bare IDs are rejected. If the model list
cannot be loaded, add one or more model IDs to `manual fallback models`.
Hopscotch uses the existing `OpenAI-compatible` provider path. It also
serves embeddings at `/v1/embeddings`, so knowledge collections can use it:
under `RAG Embedding Model`, select the Hopscotch provider and an embedding
model ID such as `cohere/embed-english-v3.0`.
Docs: https://docs.hopscotchlabs.ai/integrations/overview.

Disclosure: Hopscotch is operated by Hopscotch Labs. This preset is a
third-party OpenAI-compatible endpoint, not affiliated with the Vellium
project.

### Provider types

Vellium distinguishes between:

- `OpenAI-compatible`
- `KoboldCpp`
- `Custom adapter`

That matters because not every feature behaves the same across all provider types.

### Native llama.cpp API management

An OpenAI-compatible profile can point to either a local or remote
`llama-server`. In `Manual setup`, use `Detect and refresh` to probe the native
llama.cpp endpoints in addition to `/v1/models`, then save the profile with
`Use native llama.cpp management` enabled.

When enabled, Vellium can:

- distinguish ready, loading, sleeping, unauthorized, and unreachable servers;
- show the loaded model, context size, modalities, slot activity, server sampler
  defaults, and router model launch arguments exposed by the server;
- load or unload models when the endpoint runs llama.cpp's model-router mode;
- send Vellium's temperature, Top-P, Top-K, Min-P, repetition penalty, and maximum
  output-token values using llama.cpp request fields.

Leave the switch disabled for ordinary OpenAI-compatible APIs. Detection alone
does not permanently change the provider; saving the enabled switch is what opts
that profile into llama.cpp-specific requests and model actions. The profile's
API key and local-only policy also apply to native status and model-control
requests.

Launch-time settings such as GPU layers, server context allocation, threads, and
parallel slots are reported when llama.cpp exposes them, but the standard server
API cannot mutate them in place. Change those in the process that starts
`llama-server`, then restart the server. Request-time sampler values remain
editable in Vellium without a restart.

### Active model routing

`Settings` does not only store provider profiles. It also stores the active model used by `Chat` right now.

If the active model is not assigned, the main flows are incomplete.

## Separate models for separate jobs

Vellium can keep separate models or providers for:

- translation
- context compression
- TTS
- embeddings / RAG
- reranking

Speech is configured independently:

- TTS uses an OpenAI-compatible or custom speech endpoint, model, voice, and an
  optional realtime streaming mode;
- STT uses the system recognizer or a Whisper-compatible endpoint and can route
  to a managed local installation.

The desktop app puts the bundled installer directly inside the TTS and STT
settings sections. Each panel shows whether its package is installed and active,
the exact model and runtime download sizes, update progress, and direct actions
to install, select, reinstall, or remove it. The manual fields below each panel
remain available for external endpoints.

Bundled STT uses the multilingual `Whisper Large v3 Turbo Q5_0` artifact from
[whisper.cpp](https://github.com/ggml-org/whisper.cpp/tree/master/models), pinned
to Hugging Face revision `5359861c739e955e79d9a303bcbc70fb988958b1`. The model
download is exactly 574,041,195 bytes, plus the platform runtime shown in the UI.
An older bundled Whisper installation is reported as an available update and
remains intact until the replacement has downloaded and verified successfully.

Bundled TTS uses
[TeraTTSv2](https://huggingface.co/TeraSpace/TeraTTSv2) as its default package.
Vellium downloads the reviewed distilled snapshot pinned to commit
`f05ea799094571a3553904a555df3834fb0b963b`: exactly 915,321,336 bytes of model
data, plus the platform runtime shown in the installer. It supports Russian and
English, exposes all ten bundled voices, supplies the model's required language
tags automatically, applies the bundled Russian stress model, and streams
44.1 kHz PCM chunks. When the bundled runtime is active, Settings groups the
voices by language, marks the recommended Russian pair, and provides a custom
text preview with explicit Play and Stop controls. The selected preview voice is
sent with that request, so testing a voice does not depend on a delayed settings
refresh. The heavier unused teacher sampler is not downloaded.
The runtime stays alive between utterances so the ONNX sessions are not reloaded
for every sentence. Existing Piper installations remain readable only as a
compatibility path until the user replaces or removes them.

This is one of the biggest advantages of Vellium as a workbench: one endpoint does not have to do everything.

## Runtime mode and local-only policy

Through runtime mode and local-only restrictions you can control whether the app allows:

- localhost-only endpoints
- private LAN endpoints
- external remote endpoints

This matters most in private, local, or self-hosted deployments.

## Backends

The `Backends` section exists for users who want Vellium to help manage locally launched backend processes.

From the code and UI structure, this section is built around:

- managed backends
- imported CLI commands
- runtime state
- logs
- a per-backend startup timeout, because large local models can need much longer
  to become healthy than lightweight servers

Use it when your self-hosted stack is complex enough that you want launch control close to the app.

Managed KoboldCpp profiles also expose `SmartCache slots`. A value above zero
adds `--smartcache <slots>` to the launch command, allowing recent KV-cache
snapshots to survive chat or task switches. This can reduce full RP prompt
reprocessing when several Vellium features share one KoboldCpp process, at the
cost of additional RAM. Leave it at `0` when the installed KoboldCpp version does
not support SmartCache or memory use matters more than context switching speed.

## Interface

The `Interface` section usually contains:

- interface language
- response language
- theme
- plugin theme
- Simple Mode status; compatibility toggles live under `Settings → Legacy`

If several people use Vellium on the same machine, it is worth defining these early.

## Generation

This section holds the settings that affect output style and form:

- output behavior
- endpoint discovery timeout for model/voice lists and compatible endpoint probes
- speech transcription timeout for local or remote Whisper-compatible STT
- translation timeout and generation limits
- automatic multi-character turn count and pacing
- sampler defaults
- API parameter forwarding

These operational limits are server-owned. Normal renderer API calls do not share
a hidden global timeout, and generation continues until the provider responds or
the user/request explicitly cancels it.

The `API param forwarding` block is especially important, because it controls which generation parameters are actually sent to the backend.

## Context

The `Context` section affects long chats and RP more than almost anything else:

- context window size
- conversation behavior
- scene field visibility
- RAG routing
- reranker routing
- retrieval tuning

If long conversations become unstable, this is one of the first places to inspect.

## Prompts

This section controls the system layer of generation:

- prompt templates
- prompt stack
- default system prompts

The Vellium prompt stack uses blocks such as:

- `system`
- `jailbreak`
- `character`
- `author_note`
- `lore`
- `scene`
- `history`

This is the key section for users who tune RP deeply or want strict prompt structure control.

## Tools and MCP

### Tool calling

Inside `Tools & MCP` you can:

- enable `Tool Calling`
- choose the policy: `Conservative`, `Balanced`, or `Aggressive`
- set the per-turn call limit
- enable `Auto-attach MCP tools`

Important:

- tool calling is disabled for `KoboldCpp`
- it can be enabled for OpenAI-compatible providers
- image-producing MCP tools can return structured media; see [tool-calls-and-media.md](./tool-calls-and-media.md) for the payload contract and UI behavior

### Security

The security block controls at least:

- Markdown HTML sanitization
- external link policy
- remote image policy
- unsafe upload policy

This directly affects how Vellium renders model-generated Markdown and handles external resources.

### Plugins

From `Settings -> Plugins` you can:

- install a plugin from `Pluginfile`
- export a plugin back into `Pluginfile`
- reload the catalog
- copy the plugins directory path
- open plugin settings
- manage permissions
- enable or disable plugins

### MCP Functions

This block is where Vellium:

- loads function definitions from configured MCP servers
- groups them by server
- lets you disable individual callable functions

### MCP Servers

For each MCP server you can configure:

- `Server ID`
- `Display Name`
- `Command`
- `Arguments`
- `Environment`
- `Enabled`
- `Timeout`

You can also:

- import server definitions from URL or JSON
- test a server
- save it
- delete it

## Danger Zone

`Danger Zone` contains the full settings reset.

Use it only when:

- the configuration is clearly stuck
- you want to restart setup from a clean baseline
- you need to discard experimental state quickly

## Legacy

Agents is deprecated and disabled by default. To inspect an existing thread, open
`Settings → Legacy`, enable Agents explicitly, and choose `Open Agents`. The old
non-Simple interface has its own toggle and does not enable Agents.

Stored Agents threads and server routes remain available for compatibility. New
workflows should use Chat, Live, Writing, MCP tools, or plugins. See
[Legacy and Agents](./legacy-and-agents.md) for the full policy.

## Recommended setup profiles

### Local RP stack

- provider: `LM Studio`, `Ollama`, or `KoboldCpp`
- local-only: enabled
- Simple Mode: supported default; the old interface is available under `Settings → Legacy`
- RAG: only if you actually use collections
- tool calling: only if you need it and the provider supports it

### General remote stack

- provider: `OpenAI` or `OpenRouter`
- local-only: disabled
- translation / compression / TTS can be split across separate models
- enable tool calling only after MCP is configured

### Writing stack

- one writer-friendly generation model
- a separate compression model
- a separate embedding model
- Book Bible + knowledge collections + summary lenses

## Practical Advice

- Do not try to configure every section at once. Start with `Connection`, then `Context`, then `Prompts`.
- If you change backend infrastructure, always re-check the active model.
- If prompt behavior breaks after experiments, restore prompt defaults before switching providers.
- Plugins and MCP are safer to enable only after the base chat flow is already stable.
