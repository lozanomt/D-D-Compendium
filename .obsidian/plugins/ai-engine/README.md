# D&D Compendium — AI Engine

Open **Settings → D&D Compendium — AI Engine** for model selection, server lifecycle, credentials, sharing consent and generation limits. First load copies provider settings from D&D Compendium — Vault Research into the device-local key `ai-engine`. Credentials remain session-only. Disabling passage sharing blocks client requests and cancels active inference.

For Azure OpenAI, use an HTTPS resource URL or its /openai/v1 base, deployment name and session API key.

## Client-owned profiles

AI Engine owns provider connections, credentials, consent, shared defaults and server lifecycle. Each client stores its own profile list and one active ID. Change profiles in that client's settings. Duplicate creates and activates a copy. Deleting the active profile requires confirmation and selects a remaining profile.

Vault Research uses one profile across research and discussion. It starts with the previous research selection. Beyond Importer keeps its local profile and requires loopback Colibri. The old central list is archived once for migration. Clients copy compatible settings and save subsequent edits independently.

An override can select a model or deployment served by a configured provider. A single managed Colibri process runs one model at a time. A mismatched override fails without switching the loaded model.

## Windows local server

1. In D&D Compendium — AI Engine settings choose Colibri, then **Local (managed by Obsidian)** under Server control. Previously configured endpoints remain in External server mode until you switch.
2. Check the Colibri folder. D&D Compendium — Vault Research reads the launcher and model location from Colibri's setup.json when available. Use a trusted runtime containing coli and its engine binaries. Microsoft Store Python can redirect this configuration into its package cache. D&D Compendium — Vault Research checks that location and resolves the installed engine there. For a compiled source build, the parent of c is also accepted.
3. Set Models folder to one installed checkpoint or the folder containing your checkpoints. Click Refresh and select an Installed model. The scan checks config.json and tokenizer.json, including tokenizer-compat. It does not download weights or confirm model compatibility.
4. Keep Python executable blank for automatic detection or supply an absolute python.exe path (Python 3.10 or newer). Select an unused local port, normally 8000.
5. Click Start. The plugin runs coli serve on 127.0.0.1 with a private session key. The server runs in the background without opening a console or browser. Startup errors appear in the server status and as Obsidian notices. Once the selected ID is advertised, click Test connection for a JSON generation check. Review excluded folders in D&D Compendium — Vault Research before chatting. Set Context budget no higher than the engine supports.
6. Click Stop before changing models. Disabling D&D Compendium — AI Engine and closing Obsidian also stop the managed process. Closing the settings tab leaves the server running.

The Windows supervisor puts its gateway and engines in a job before launch. A private temporary folder isolates the gateway's stop request. The supervisor watches its input pipe for shutdown or parent exit, allows five seconds for graceful cleanup, and releases the job to terminate remaining descendants. It never runs a global stop command. If Windows denies job containment, launch fails.

## External server

Choose **External server** to use a separately started Colibri instance. Enter the API base URL (normally http://127.0.0.1:8000/v1) and optional session key. Use Discover to select its advertised model and Test connection to verify inference. The plugin cannot stop an external server. Remote URLs require HTTPS.

## Plugin API v2

Look up AI Engine for each new task. The registry is internal to Obsidian. Pass the active profile by value. Do not send the full library or credentials.

```js
async function generate(plugin, state, messages, signal) {
  const registry = plugin.app.plugins;
  const api = (registry?.getPlugin?.('ai-engine') ?? registry?.plugins?.['ai-engine'])?.api;
  if (api?.version !== 2) throw Error('Enable AI Engine v2.');
  const profile = state.profiles.find(p => p.id === state.activeId);
  if (!profile) throw Error('Choose an active profile.');
  const connection = api.connect({ clientId: plugin.manifest.id, profile: {...profile}, localOnly: true });
  return connection.complete(messages, { signal });
}
```

Profiles have an id, name, provider (default, colibri or azure), optional model, temperature, context and output token budgets, timeout in seconds and reasoning (default, on or off). Omitted overrides inherit provider defaults. Local-only connections require loopback Colibri. Each connection snapshots the settings for its task.

The optional stateless helper `api.renderProfileEditor(container, {state, save, localOnly})` edits the client's state and calls its save callback. The client owns persistence and cancellation. Pass an AbortSignal per request. Use the connection's redact function before exporting transcripts. Stopping the engine cancels active requests.

Run `node test-engine.cjs` for standalone checks.

## Per-request controls in 2.0.1

Clients may pass reasoning set to "off" to complete() to disable thinking for one Colibri call. maxTokens can reduce the profile limit. Neither option modifies a saved profile. onResult reports elapsedMs, firstTokenMs for streamed content, endToEndTokensPerSecond when completion usage is available, and numeric server timings when provided. End-to-end throughput includes prompt processing and queue time.

## Streaming in 2.0.2

An unstructured Colibri request can pass onContent to receive provisional text deltas. Set reasoning to off to stream without thinking. Clients should mark interrupted text as incomplete and only commit successful replies to history.

## Find a local Colibri server

On Windows choose **Colibri → Scan ports** in AI Engine or use the shared controls in Vault Research. Discovery checks the configured local ports, 8000, and Python and Colibri IPv4 listeners on this PC. It sends unauthenticated requests to the loopback health and model endpoints. No note content or stored keys are sent.

**Use external** selects a running server and switches to external mode. Changing the endpoint clears the previous session key. For a protected server, enter its key in AI Engine and click **Discover**. **Use free port** sets the port for the next managed start. Availability is rechecked at startup.

## Download a Colibri model in AI Engine

1. In **Settings → AI Engine**, set **Model provider** to **Colibri** and **Server control** to **Local (managed by Obsidian)**.
2. Check that **Models folder** points to the parent directory for all checkpoints.
3. Under **Model catalog**, click **Load catalog**, choose a **Catalog model**, review the repository and disk size, and click **Download**. Confirm the destination. Cancel and select the same download again to resume.
4. The installed list refreshes automatically. To switch, stop the current server, choose the new **Installed model**, then click **Start** and **Test connection**.

For an existing checkpoint or a single compatible GGUF from Hugging Face, expand **Add a model to the catalog**. Both settings panels share the same downloads, server, and catalog.

Vault Research 0.11.0-alpha.6 embeds the shared server and model catalog controls. See [Colibri in Vault Research](../vault-research/COLIBRI.md). The manager uses the installed runtime’s setup_catalog, setup_flow and setup_download modules. The optional integration tests in test-manager.cjs use CATALOG_TEST_RUNTIME and CATALOG_TEST_PYTHON with a temporary loopback repository.
