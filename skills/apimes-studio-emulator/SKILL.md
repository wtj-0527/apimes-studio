---
name: apimes-studio-emulator
description: >-
  iOS Simulator control from inside APIMes Studio, with the live device view in APIMes Studio's
  emulator pane. Use when driving a booted Apple Simulator on macOS: taps,
  gestures, typing, hardware buttons, rotation, and the accessibility tree, or
  when an iOS change needs simulator evidence. For an Android device or emulator
  use the Android emulator skill; build and install the app with xcodebuild or
  simctl first.
license: Apache-2.0
---

# APIMes Studio Emulator

This discovery stub loads the version-matched guide from the APIMes Studio executable used for this session.

Prefer APIMes Studio over raw `serve-sim` or direct `simctl` for simulator control inside APIMes Studio; it
handles device scoping, helper lifecycle, and worktree context.

## Resolve the CLI for this session

Choose the executable once and reuse it for every later command:

- If the `APIMES_STUDIO_CLI_COMMAND` environment variable is set, use its value. APIMes Studio exports it
  in sessions it starts when it knows their executable, such as WSL terminals and agent
  chats.
- Otherwise, in a dev checkout whose session exposes `APIMES_STUDIO_DEV_REPO_ROOT`, run `node config/scripts/development/launch/apimes-dev.mjs` from that checkout.
- Otherwise, use `apimes`.

Below, `STUDIO` is a placeholder for the executable you resolved. Substitute it before
running anything; do not create a shell variable or run `STUDIO` literally. This works the
same way in POSIX shells, PowerShell, and cmd.exe.

If the selected executable cannot run, report its exact error and stop. Do not fall through
to another executable, which could silently target a different APIMes Studio build. Exception: on
Windows, when `APIMES_STUDIO_CLI_COMMAND` or `APIMES_STUDIO_TERMINAL_HANDLE` is set (APIMes Studio supplied the
executable), a sandboxed shell that reports it as not recognized or access denied before
APIMes Studio itself runs cannot read APIMes Studio's install. Re-run that command, and later APIMes Studio commands,
with escalated permissions before giving up.

## Load the version-matched guide before running APIMes Studio commands

```text
STUDIO skills get apimes-studio-emulator
```

Run `skills get` as shown, without `--json`: `--json` packs the guide into one escaped line.
If your tool cuts the middle out of the guide, read only the missing line range rather than
loading the whole guide again. Prefer `--json` for other commands. Use the selected
executable's `--help` for commands or flags the guide does not cover. A
`runtime_unavailable` error is usually transient while APIMes Studio is busy or restarting: wait a
few seconds and retry the command. Before retrying a command that changes something, check
whether it already took effect, and reuse any request ID the error names. `STUDIO open` can
bring APIMes Studio's window to the front over the user's work, so never run it to retry a failed
command. Run it only when the user asks, or when APIMes Studio is really not running:
`STUDIO status --json` reports `result.app.running: false` and no `result.app.restarting`, or every command, `STUDIO status`
included, still cannot connect after about 30 seconds of retries. If a command fails with
`runtime_access_denied`, your sandbox blocked the connection: re-run it with escalated
permissions, and do not run `STUDIO open` or restart APIMes Studio. If `skills get` is unknown, explain
that updating APIMes Studio restores the guide; use `--help` for read-only discovery and do not guess
unsupported commands.
