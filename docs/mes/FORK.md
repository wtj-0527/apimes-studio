# Mes fork layers

Mes (shipped as **APIMes Studio**) is a fork of [Orca](https://github.com/stablyai/orca) (MIT; see `LICENSE`, which stays as upstream wrote it). Mes changes stay in thin, named layers so `upstream/main` can be merged with few conflicts.

## Brand (`src/shared/branding/mes-brand.ts`)

- An i18next post-processor, registered in `src/shared/i18n/orca-i18n-instance.ts`, renames "Orca" to "APIMes Studio" (`MES_PRODUCT_NAME`) in every translated string, in main and renderer. Locale catalogs stay identical to upstream.
- Only the capitalised word is replaced; machine names are handled in `mes-machine-names.ts` (below).
- Icons and the logo are replaced in place: `resources/icon*.png`, `resources/build/icon.*`, `resources/app-icons/*`, `resources/logo.svg` and the two preview `.webp` files. HTML page titles are changed too.
- Bot mascots are APIMes Studio's own cats, replaced in place under the same ids (`src/shared/bot-mascots/<id>.svg`, `.webp`, `-rim.webp`, `mobile/assets/bot-mascots/<id>.webp`). Each SVG keeps the upstream contract (`--avatar-bg` tile, `--avatar-rim`, the `face` group last) and its original face geometry, so upstream outfits still sit on it; the reviewer outfit's face override is recoloured to match. The macOS menu-bar template (`resources/tray/orca-menu-barTemplate*.png`) is a cat head.

## Release packaging (`config/apimes-builder.config.cjs`, `.github/workflows/apimes-release.yml`)

Release builds wrap upstream's electron-builder config instead of editing it, so PR CI keeps packaging and smoke-testing upstream's "Orca" layout and upstream merges stay conflict-free.

|                                                         | Upstream                               | APIMes Studio release                                                                                                                                |
| ------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| App name, Dock, Start menu, `.app`, `.exe`              | Orca                                   | APIMes Studio                                                                                                                                        |
| appId / bundle id                                       | `com.stablyai.orca`                    | `com.apimes.studio`                                                                                                                                  |
| Linux package / install folder                          | `orca-ide`, `/opt/Orca`                | `apimes-studio`, `/opt/APIMes Studio`                                                                                                                |
| Linux binary, `.desktop`, icons, WM_CLASS               | `orca-ide`, `orca-ide.desktop`, `orca` | `apimes-studio`                                                                                                                                      |
| Data folder (settings, databases, single-instance lock) | `orca`                                 | `apimes-studio` (`~/.config`, `~/Library/Application Support`, `%APPDATA%`)                                                                          |
| Installers                                              | `orca-*`                               | `apimes-studio-windows-x64-setup.exe`, `apimes-studio-macos-{arm64,x64}.dmg`, `apimes-studio-linux-x86_64.AppImage`, `apimes-studio-linux-amd64.deb` |

APIMes Studio installs and runs next to an installed Orca. The renamed binary keeps the deb clear of Orca's `/usr/share` files. The data folder is pinned at startup (`configurePackagedUserDataFolder` in `src/main/startup/configure-process.ts`, unless `--user-data-dir` is given), so the two apps share no settings, databases or instance lock. The CLI (`src/cli/runtime/profile/metadata.ts`) and offline hooks (`codex-home-paths.ts`) resolve the same folder through `mes-package-identity.ts`. The deb's after-install script, run as `apimes-studio`, manages only `/opt/APIMes Studio` and never takes over a `/usr/bin/orca-ide` that points at Orca.

Machine folders and links have their own names too (`src/shared/branding/mes-machine-names.ts`): `~/apimes-studio/workspaces` and `~/apimes-studio/projects` (the default folders for new workspaces, clones and projects; a profile still holding Orca's untouched `~/orca/workspaces` default moves to it on load and keeps the old root in its history, `src/main/mes/mes-default-workspace-dir.ts`), `~/.apimes-studio` (agent hooks, credentials, bots), `~/.apimes-studio-remote` on SSH hosts, `~/.local/share/apimes-studio` in WSL, `~/.cache/apimes-studio` (extracted AppImage, WSL runtimes), and the `apimes-studio://` scheme for deep links, plugin links and pairing codes (only this scheme is accepted). Hook commands and the patterns that recognise managed hook entries use the APIMes folder, so Orca's entries in an agent's settings are never taken for APIMes Studio's. The brand post-processor rewrites these folder names and links in copy.

Persisted `orca:` prefixes (events, storage keys, mail senders, reflog messages) use `apimes:` (`orcaIdPrefix`). Bundle ids, AUMID, launchd labels and TCC identifiers derive from `com.apimes.studio`; the systemd serve unit is `apimes-studio-serve.service` and temp folders use the `apimes-studio-` prefix (`orcaNamePrefix`). The CLI installer puts `apimes-studio` on PATH (`cliInstallCommandName`) and serve mode does not claim a bare `~/.local/bin/orca`.

Files and markers APIMes Studio writes into folders it shares with the user and their agents carry its name (`orcaFileName`, `orcaMarkerTexts`): the Claude Code theme `custom:apimes-studio` (`themes/apimes-studio.json`), Copilot's `hooks/apimes-studio.json`, Kimi's and DSH's `apimes-studio-managed-…` blocks, Pi's `apimes-studio-*.ts` extensions and `@apimes-studio-managed-pi-extension` marker, Cline's `.cline/rules/apimes-studio.md`, Copilot's `apimes-studio.instructions.md`, Cursor's `apimes-studio-standing-instructions-*.mdc`, DSH's instructions patch and Kiro's steering name, and the header and `<!-- apimes-studio:begin/end -->` markers in folder context files (`AGENTS.local.md`, `QWEN.md`, …). What builds before the rename wrote under Orca's names is still recognised (`orcaFileNames`) and replaced or removed, so nothing runs twice: Orca's theme selection moves over, Copilot entries pointing under `~/.apimes-studio/agent-hooks/` leave `hooks/orca.json` (an installed Orca's stay), and Pi files carrying Orca's marker go.

The repo config file is `apimes-studio.yaml`; a repo that kept `orca.yaml` is still read (the CLI, the setup hooks, the doctor and a create's source ref look for the new name first), and copy names `apimes-studio.yaml` and `.apimes-studio/`. The repo's local folder (issue command, folder setup runners) and the `.orca` folder inside the app's own data (a bot's tools file and sign-ins, the MCP host list's ledger) are `.apimes-studio`; at start an earlier build's `.orca` folder there is renamed once (`mes-legacy-orca-dirs.ts`). Git markers are `packed-refs.apimes-studio-owner`, `remote.<name>.apimes-studio-created` (cleanup still honours `orca-created`) and `.apimes-studio-trash-*` siblings (sweeps still take `.orca-trash-*`). The Claude agent view is the `apimes-studio-agent-view` command, plugin and `~/.claude/apimes-studio-agent-view.json` marker; an earlier build's marker and its `command:orca-agent-view` shortcut move over once (`agent-view-legacy-names.ts`). The OpenCode status plugins are `apimes-studio-opencode(2)-status.js`; an `orca-…` copy in the app's own overlays is removed. Temporary and staging names in the app's data use `.apimes-studio-`.

Environment variables and build constants use `APIMES_STUDIO_` (formerly `ORCA_`), the managed server's `APIMES_DAEMON_` / `APIMES_STUDIO_DAEMON_` (formerly `ORCAD_` / `ORCA_ORCAD_`). Files the app keeps on disk drop the Orca name without migration (nothing was released under the old names): `apimes-studio-data.json` and the other `apimes-studio-*.json` app files, `~/.apimes-studio-remote` on SSH hosts, and the `.apimes-studio-*` stage, backup, trash, copy and marker names. The browser's Electron partitions (`Partitions/apimes-studio-browser`, `apimes-studio-profile-…`, `apimes-studio-plugin-…`, `orcaPartitionName`), a strict-snap browser's `~/snap/<name>/common/apimes-studio-browser-…` profile and the Linux terminal's `linux-apimes-studio-cli-shim` folder are named the same way. Kept: GitHub `secrets.ORCA_*` / `vars.ORCA_*` (repository settings), the plugin formats (`orca-plugin.json`, `orca-catalog.json`, `orca-marketplace.json`, `orca-recipe.json`), marketplace plugin ids (`stablyai.orca-*`), `--orca-*` CSS variables and `.orca-*` CSS classes, `orca-server-sha256sums.txt`, and the short `/tmp/.orca-relay-` / `/tmp/.orca-daemon-` socket prefixes (Unix socket path limit).

The macOS helper apps are renamed at release time: `config/scripts/release/apimes-helper-rebrand.mjs` runs in the macOS release job before `build:release` and rewrites whole tokens (`Orca Computer Use`, `Orca Menu Bar`, their executables, `orca-notification-status`, `com.stablyai.orca`) across build scripts, packaging config, Swift sources and runtime lookups, plus "Orca" in the computer-use helper's own copy. Files named with a token (the menu-bar template icons in `resources/tray`) are renamed with them. It fails if a token disappears upstream; its test checks the same.

Not yet renamed: the phone app's `orca` URL scheme (`mobile/app.json`; its tests run shared code in upstream mode, `mobile/vitest.setup.ts`), `APIMES_STUDIO_*` environment variables, the in-app `orca` command that agents run inside APIMes Studio terminals (bundled skills name it and are pinned by released digests), the Windows CLI file names (`resources/bin/orca.exe`/`orca.cmd`, which are also the Windows command), and the Rust daemons `orca-terminal-host` / `orca-sidecar`.

PR CI's cross-version wire job upgrades from `apimes-nightly` (`APIMES_STUDIO_CROSS_VERSION_BASELINE_REF` in `pr.yml`): the fork has no upstream `vX.Y.Z` tags, and the nightly is what installed copies run.

Runtime code that looks for an installed copy (uninstall, Windows update folder, orcad browser, CLI launcher, deb scripts) reads `src/shared/branding/mes-package-identity.ts`.

The workflow builds on every push to main (rolling `apimes-nightly` prerelease), on `apimes-v*` tags and on manual dispatch with a version. Builds are unsigned until APIMes Studio has Apple and Windows certificates.

## Hosted services (`src/shared/branding/mes-cloud.ts`)

Upstream packaged builds fall back to Orca's hosted services. In Mes every fallback reads from `MES_CLOUD`, and `null` means the feature is off. This is the same state as an upstream build where the service is not configured.

| Service                                                      | Upstream default                       | Mes with `null`                                                                                                               |
| ------------------------------------------------------------ | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Account sign-in (also gates connectors and the mobile relay) | `login.onorca.dev`, `relay.onorca.dev` | "not configured"; sign-in, connectors and the relay stay off; Settings hides the account section (`mesCloudAccountAvailable`) |
| Phone push                                                   | `push.onorca.dev`                      | push service is not started                                                                                                   |
| Bot, skill and artifact sharing                              | `share.onorca.dev`                     | sharing reports "not available in this Mes build"                                                                             |
| Feedback and crash reports                                   | `orca.dev/v1/feedback`                 | submit returns "not available"; nothing is sent; Help hides Send Feedback                                                     |
| Auto-update                                                  | `github.com/stablyai/orca/releases`    | behaves like an unpackaged build: no checks, "not available"                                                                  |
| What's new and update nudges                                 | `orca.dev/whats-new`                   | not fetched                                                                                                                   |

Release publishing targets `wtj-0527/apimes-studio`.

Telemetry (PostHog) only runs when official CI injects `APIMES_STUDIO_POSTHOG_WRITE_KEY`, which Mes release builds never get, so Settings hides Privacy & Telemetry (`mesTelemetryAvailable`).

Development env overrides (`APIMES_STUDIO_CLOUD_API_URL`, `APIMES_STUDIO_PUSH_GATEWAY_URL`, `APIMES_STUDIO_ARTIFACTS_API_URL`, ...) still work for self-hosted testing.

Left for later:

- The plugin catalog, kill list and stats on `orca.dev/plugins`.
- Bundled skill guides that mention Orca's hosting.
- The inherited `.github/workflows`.

## Links to Orca's sites (`src/shared/branding/mes-links.ts`)

Mes does not open Orca's own destinations: orca.dev, onorca.dev, `github.com/stablyai/orca`, its Discord and X accounts, and `help@stably.ai`. The guard sits in the renderer link opener, `shell:openUrl` and the main window's external-link policy. Entry points that only lead there are hidden: the Help menu's Docs, Changelog, GitHub, Discord and X items, plus the GitHub star prompt, the star buttons in Settings and onboarding, and the star entry in Settings search. Starring Orca's repository with the user's `gh` is also off.

The bots introduction's two peeking mascots (`src/renderer/src/assets/bot-mascot-cutouts/`) are cut from the APIMes cats E1 and A1; `BotsTipMascots.tsx` and `bots-tip.css` place their eyelids and paws.

## APIMes agents and models (`src/shared/mes/apimes/apimes-agent-wiring.ts`, `src/main/mes/apimes/apimes-model-catalog.ts`)

Every agent Orca supports stays enabled; only the user disables one. Every routed agent offers every model of the plan and sends it over its own client protocol (Claude Code over Messages, Codex over Responses); APIMes's endpoints serve any model in each protocol. Pi picks the API per model: `owned_by: anthropic` over Anthropic Messages, `openai` over OpenAI Responses, everything else over Chat Completions. `apimes-agent-wiring.ts` lists the agents signing in routes to APIMes:

| Agent                                 | Routed by                                                                                                                                                                                                 | Protocol                                 | Picker ids                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | --------------------------------- |
| Claude Code, Claude Agent Teams       | Environment `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`                                                                                                                                                  | Messages (every model)                   | model id                          |
| Codex                                 | Arguments `-c model_provider=mes_apimes …`, environment `MES_APIMES_KEY`                                                                                                                                  | Responses (every model)                  | model id                          |
| Pi                                    | `apimes` provider in `<PI_CODING_AGENT_DIR or ~/.pi/agent>/models.json` with the API set per model, environment `MES_APIMES_KEY`                                                                          | per model                                | `apimes/<id>`                     |
| OMP                                   | `apimes` provider in `~/.omp/agent/models.yml` (Pi's schema; `apiKey: MES_APIMES_KEY`), environment `MES_APIMES_KEY`                                                                                      | per model                                | `apimes/<id>`                     |
| OpenCode, OpenCode 2, Kilo, MiMo Code | `apimes` provider (`@ai-sdk/openai`) in environment `OPENCODE_CONFIG_CONTENT` (Kilo `KILO_CONFIG_CONTENT`, MiMo `MIMOCODE_CONFIG_CONTENT`), environment `MES_APIMES_KEY`                                  | Responses (every model)                  | `apimes/<id>`                     |
| CodeBuddy                             | `models[]` entries (vendor `APIMes`) in `~/.codebuddy/models.json`, environment `MES_APIMES_KEY`                                                                                                          | Chat (every model)                       | `apimes/<id>`                     |
| Grok                                  | `[model."apimes-<id>"]` tables in a managed block of `<GROK_HOME or ~/.grok>/config.toml`, environment `MES_APIMES_KEY`                                                                                   | Responses (every model)                  | `apimes-<id>`                     |
| Kimi Code                             | `[providers.apimes]` and `[models."apimes/<id>"]` aliases in a managed block of `<KIMI_CODE_HOME or ~/.kimi-code>/config.toml` (`api_key_env`), environment `MES_APIMES_KEY`                              | per model                                | `apimes/<id>`                     |
| Qwen Code                             | `modelProviders.openai[]` / `.anthropic[]` entries with `envKey: MES_APIMES_KEY` in `<QWEN_HOME or ~/.qwen>/settings.json`, environment `MES_APIMES_KEY`                                                  | per model                                | `<id>(openai)`, `<id>(anthropic)` |
| OpenClaude (terminal)                 | Environment `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_MODEL` (the plan's first Claude model unless the user set one; recorded in `MES_APIMES_MODEL`)                                       | Messages                                 | —                                 |
| Command Code (terminal)               | `provider.apimes` in `~/.commandcode/providers.json` (`apiKey: {env:MES_APIMES_KEY}`, `api` per model), environment `MES_APIMES_KEY`                                                                      | per model                                | —                                 |
| GitHub Copilot                        | `apimes`, `apimes-responses`, `apimes-messages` providers in `<COPILOT_HOME or ~/.copilot>/providers.json` with `apiKeyCommand` printing `MES_APIMES_KEY`, environment `MES_APIMES_KEY`                   | per model                                | `apimes-messages/<id>` …          |
| Cline                                 | `openai-compatible` at APIMes `/v1` in `<CLINE_DIR or ~/.cline>/data/settings/apimes-providers.json` (no key), environment `CLINE_PROVIDER_SETTINGS_PATH`, `CLINE_PROVIDER`, `CLINE_API_KEY`              | Chat Completions (every model)           | `<id>`                            |
| Goose                                 | `custom_apimes` (OpenAI engine at APIMes `/v1`, `api_key_env: MES_APIMES_KEY`) in `<Goose config dir>/custom_providers/custom_apimes.json`, environment `GOOSE_PROVIDER`, `GOOSE_MODEL`, `MES_APIMES_KEY` | Responses for GPT, else Chat Completions | `<id>`                            |
| Hermes Agent                          | `providers.apimes` (`key_env: MES_APIMES_KEY`, `transport: chat_completions`) in the active profile's `config.yaml`, environment `MES_APIMES_KEY`                                                         | Chat Completions (every model)           | `custom:apimes:<id>`              |

Signing in with APIMes uses its device flow (`apimes-service.ts`): Studio reports its computer name, operating system (`apimes-device-os.ts`) and a machine id (`apimes-machine-id.ts`, a salted SHA-256 of the OS machine id, so the raw id never leaves the machine). APIMes replaces an earlier device of the same user and machine, so a reinstall does not add another card to 我的设备. Once the user approves in the browser, Studio brings its window to the front.

The key never lands in an agent's config file: every entry reads it from `MES_APIMES_KEY` in the agent's launch environment. Signing in writes the config files (`apimes-agent-providers.ts`: Pi's always; OMP's, Grok's, CodeBuddy's, Kimi's, Qwen Code's, Command Code's, Copilot's and Hermes's when the agent's home directory exists) and OpenCode's inline config, refreshes them with the usage poll (at most every 10 minutes) and removes every entry at sign-out; the rest of each file stays as the user wrote it (Grok's and Kimi's entries live between `# >>> APIMes Studio` markers; Qwen Code's settings keep their comments). MiMo Code's rows carry no reasoning levels: its ACP takes a variant as a model of its own, as upstream's MiMo listing has none. Copilot's `providers.json` never expands `$VAR`, so each APIMes provider's `apiKeyCommand` prints the key from the launch environment (`printenv`; `cmd /c echo` on Windows); custom providers need no GitHub sign-in, and its ACP lists them as `<provider>/<id>`. Cline has no key reference, but reads its provider, key and settings file from the environment, so APIMes writes its own settings file (Cline's `openai-compatible` would otherwise default to api.openai.com) before setting the variables, and removes it only after them; the user's providers.json is never touched. Neither Copilot's custom models nor Cline offer a reasoning level. Goose starts only on GOOSE_PROVIDER and GOOSE_MODEL, so they are set once `custom_apimes.json` lists the plan's models (GOOSE_MODEL keeps a model the plan still offers) and removed at sign-out before the file. Hermes opens no session without a model, so a `config.yaml` with no `model` starts on APIMes's first model, removed at sign-out while it still names APIMes; Hermes's Anthropic transport needs a Python package some installs lack, so every model goes over Chat Completions. `apimes-routing-settings.ts` holds the launch-settings side. Agents not in the table keep their own provider login.

While Mes is signed in to APIMes, a routed agent's model picker lists every model of the key (`GET /v1/models`) and nothing else: neither the agent's built-in names (Fable, Opus, …) nor its own listing. Claude models offer Low, Medium, High, Extra high and Max; GPT models offer the same levels with Codex's descriptions, plus Ultra in Codex (Claude Code's `--effort` and Pi's `--thinking` stop at `max`); any other model takes the levels the agent's own listing (routed to APIMes) or its built-in catalog gives that id, and a model neither knows offers none. Signed out of APIMes, and for agents APIMes does not route, a picker lists the agent's own models only while its own login lists them (a listing with no `unavailable` verdict); otherwise it is empty. The model catalog service is wrapped in `structured-agent-model-catalog-wiring.ts`; the agent's own listing and the stored catalog are unchanged. The list is cached per key for 10 minutes; no row is marked default, and verified-only reads still see no listing.

APIMes rows declare no default level (`declaredDefaultEffort: null`, as upstream does for a CLI that names none), so an unpicked effort shows "Default", the agent's own, rather than the first level. Picking a model moves an effort it does not offer to the nearest one it does (Ultra → Max on a Claude model), or drops it when the model has no levels (`src/main/mes/apimes/apimes-effort-on-model-pick.ts`).

The status bar shows each Token Plan of the key the way upstream shows each provider (`src/renderer/src/components/status-bar/mes/ApimesStatusBarPlans.tsx`, using upstream's `UsageBar`, percentage label and reset countdown): the plan's logo, a mini bar for its tightest window, then the used (or left) percentage and time to reset of its 5-hour and weekly windows. The Fable quota and today's totals stay in the tooltip and Settings; signed out or with an inactive key it shows that instead.

The composer's model popover (`MesModelPicker.tsx`) is one searchable list for the chat's agent, with no agent tabs; the reasoning row shows only with a model. An empty list says "No models available" and offers the agent's own sign-in (`agentSignIn` in the chat's host setup, its CLI login) and, for routed agents while signed out, Sign in to APIMes.

The launch forms (New bot, Create workspace) pick their agent from one Agent dropdown (`MesAgentPickerRail.tsx`, in place of Orca's icon rail) over the same model list, and an empty list there shows the composer's "No models available" with its sign-ins (`AgentPickerCatalogStatus.tsx`).

## Tests

Upstream's own unit tests assert upstream copy and Orca-hosted endpoints. `config/scripts/test-runtime/environment/vitest-mes-upstream-mode.ts` puts the Mes layers in "upstream mode" for them (`src/shared/branding/mes-fork-mode.ts`, honored only while Vitest runs), so upstream tests need no edits. Mes tests (`src/shared/branding/*.test.ts`) switch it off and assert Mes behavior.

The persistence workflow fetches an older commit; on this private repo that fetch sends the job token (`.github/workflows/node-server-tests.yml`).

## Syncing upstream

The fork renames Orca's environment variables (`ORCA_*` → `APIMES_STUDIO_*`, `ORCAD_*` → `APIMES_DAEMON_*`) and some on-disk names everywhere, so a plain merge conflicts wherever upstream touched a renamed line. `docs/mes/upstream-sync/` replays that rename (R) instead of resolving by hand:

```bash
git fetch upstream
git merge --no-commit --no-ff upstream/main
python3 docs/mes/upstream-sync/remerge.py    # merge-file(ours, R(base), R(upstream)) per conflict
python3 docs/mes/upstream-sync/autohunk.py   # take the changed side where the other only reformatted
# resolve what is left by hand, then rename what upstream added:
git diff --name-only --diff-filter=AMR "$(git merge-base HEAD MERGE_HEAD)" MERGE_HEAD \
  | grep -v -e '^cloud/' -e '^src/cli/skills/bundled-skill-guides.ts$' \
  | xargs -d '\n' python3 docs/mes/upstream-sync/mes_rename.py
```

R leaves alone what the fork keeps on purpose: `cloud/` (Orca's hosted services), `secrets.ORCA_*` / `vars.ORCA_*`, and tests that pin Orca's names (check with `git diff` after the last step). Regenerate generated files (`pnpm run generate:*`) rather than merging them.

R is mechanical. Names that go through `src/shared/branding/mes-machine-names.ts` (home folder, files in shared folders, event and storage prefixes, the URL scheme) need a look at the new upstream code: grep the merge diff for `.orca`, `'orca:` and `orca://`.
