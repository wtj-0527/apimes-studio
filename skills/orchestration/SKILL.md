---
name: orchestration
description: >-
  Run work in separate APIMes Studio worker agents and get their results back. Use when
  the user invokes /orchestration, asks for APIMes Studio workers or supervision
  (monitor, task DAGs, ask/reply, decision gates), or asks to split,
  parallelize or fan out code changes across agents, worktrees or branches;
  use APIMes Studio workers for those. Also use when the work needs a different agent
  (such as Codex from Claude) or its own APIMes Studio workspace: "Have Codex (or
  Claude) review this and report back" means an APIMes Studio worker of that agent.
  Also use when you are a dispatched worker (a prompt with Task and Dispatch
  IDs: ask, worker_done). Unless the user asks for APIMes Studio workers or a named
  agent, searches, reads and research in your workspace stay with your own
  subagents, even in parallel. Use `apimes-studio-cli` to hand work off
  with nothing expected back ("hand off", "handover", "give this to another
  agent", "another worktree"), and for terminal control, shell commands,
  worktree management, and reading or waiting on terminals.
---

# APIMes Studio Orchestration

This discovery stub loads the version-matched guide from the APIMes Studio executable used for this session.

Never substitute a non-APIMes Studio subagent tool when the user asked for APIMes Studio orchestration.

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
STUDIO skills get orchestration
```

That prints the compact, version-matched guide for the exact binary that will handle your
next commands. It covers the normal local coordinator loop and dispatched-worker
obligations. For a conditional action gate such as remote placement, uncertain release
recovery, or expanded DAG work, load only the reference that gate names with
`STUDIO skills get orchestration --reference references/<file>.md`
(`--references` lists the names). If that binary rejects `--reference`, run
`STUDIO skills get orchestration --full` and read the named bundled reference before acting.

Use the selected executable's `--help` for commands or flags the guide does not cover. A
`runtime_unavailable` error is usually transient while APIMes Studio is busy or restarting: wait a few
seconds and retry the command. Before retrying a command that changes something, check whether
it already took effect, and reuse any request ID the error names. `STUDIO open` can bring APIMes Studio's
window to the front over the user's work, so never run it to retry a failed command. Run it only
when the user asks, or when APIMes Studio is really not running: `STUDIO status --json` reports
`result.app.running: false` and no `result.app.restarting`, or every command, `STUDIO status` included, still cannot connect
after about 30 seconds of retries. If a command fails with `runtime_access_denied`, your
sandbox blocked the connection: re-run it with escalated permissions, and do not run
`STUDIO open` or restart APIMes Studio. If `skills get` is unknown,
explain that updating APIMes Studio restores the guide; use `--help` for read-only discovery and do not
guess unsupported commands.
