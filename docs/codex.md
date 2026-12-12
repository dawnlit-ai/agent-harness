# Codex

What is particular to the Codex CLI: how the harness asks it about itself, and
what a headless run of it needs.

## Status, models and usage

Codex is asked through its app server (`codex app-server`, JSON-RPC a line at a
time on stdin and stdout), which the harness starts, asks and stops. Nothing it
is asked runs on a model:

- `account/read`: who is signed in, with ChatGPT and its plan, or with an API
  key, Amazon Bedrock or Google Cloud.
- `account/rateLimits/read`: each window of the plan's limits, as used and when
  it resets ("Codex · 5 hours", "Codex · week"). An API key has none.
- `model/list`: the models the account offers, those Codex hides left out, each
  with the reasoning efforts it takes. Each page after the first is asked with
  the cursor the one before ended in.

While the account's limit is used up, `heldUntil` holds every model, as the
limit belongs to the account. Whether it is used up, the rate limits' answer
decides as Codex's own client reads it:

- **Free** when `ordinaryUsageAllowed` is true, or the account has credits to
  go on with, whatever its windows show.
- **Held** when it is false with no credits, or a spend cap or limit is
  reached (`spendControlReached`, `rateLimitReachedType`): until the last
  window at 100% resets, or with none, for 15 minutes.
- **The windows decide** when it is null (Codex could not check the account)
  or left out (an older Codex): held until the last at 100% resets. They do
  not lift a hold Codex itself gave before its time, as a window back under
  100% does not prove the limit has come back.

## A run

`codex exec --json` reads the message on stdin when given `-`, and prints JSONL
that `codexStreamReader` reads (see [A run, as it goes](runs.md)). A follow-up
is `codex exec resume <thread> --json`, the thread being the reader's
`sessionId`; its options go before the thread id, and it takes no `--sandbox`,
so settings both take are given as `-c` settings. `codexConfig` writes them,
each value as TOML:

```ts
import { codexConfig, codexStreamReader, codexWindowsSandbox, runCommand } from '@dawnlit/agent-harness';

const args = [
    'exec', ...(thread ? ['resume'] : []), '--json', '--skip-git-repo-check',
    '--ignore-user-config', // none of the user's config.toml: their MCP servers, plugins, hooks
    ...codexConfig({
        approval_policy: 'never',             // headless: nothing can be approved
        sandbox_mode: 'workspace-write',      // commands write in the working folder and temp alone
        ...(process.platform === 'win32' ? {'windows.sandbox': codexWindowsSandbox() ?? 'unelevated'} : {}),
        'mcp_servers.app.url': mcpUrl,        // the app's own tools…
        'mcp_servers.app.default_tools_approval_mode': 'approve', // …which may run without asking
    }),
    ...(model ? ['-m', model] : []),
    ...(effort ? codexConfig({model_reasoning_effort: effort}) : []),
    ...(thread ? [thread] : []),
    '-',
];
const reader = codexStreamReader();
await runCommand(exe, args, {
    cwd: workspace,
    input: prompt,
    onLine: (line) => {
        for (const event of reader.read(line)) { /* … */ }
    },
});
```

- **Approvals:** with `approval_policy` `never`, a command the sandbox would
  not allow is refused rather than asked about, and so is a call to an MCP
  server's tool unless its server's `default_tools_approval_mode` is `approve`.
  Left at its default, `codex exec` refuses every approval it is asked for.
- **The Windows sandbox:** `codex exec` with no Windows sandbox set refuses
  every command it would run in one. The Codex app sets it in config.toml
  (`[windows] sandbox`), which `--ignore-user-config` leaves out, so
  `codexWindowsSandbox()` reads it to pass on; `unelevated` needs no setup.
- **Instructions:** Codex reads `AGENTS.md` in the working folder, up to 32 KiB
  (its `project_doc_max_bytes`), and skills from `.agents/skills` and
  `.codex/skills` there, as well as its own.
- **What went wrong:** a turn that fails ends in a result with its error. A run
  that ends before its turn does says why in an `error` event, kept as the
  reader's `error`, or, signed out, on stderr.

## Usage limit

`codexUsageLimit(error)` reads a run's error as Codex words its usage limit
("You've hit your usage limit … try again at 3:04 PM", "… try again in 2
hours", "… try again later") into when to try again, or `{until: null}` when it
does not say. Claude Code says "usage limit" too, so read an error by the rules
of the agent that gave it.
