# Using the harness

```ts
import { createAgentHarness } from '@dawnlit/agent-harness';

const harness = createAgentHarness({
    // The path the app's settings name, if any. Otherwise it is looked for.
    executable: (id) => settings.agentPaths[id] || undefined,
});

harness.agents();                           // [{ id: 'claude', name: 'Claude Code' }, { id: 'agy', … }, { id: 'codex', … }]
harness.locate('agy');                      // 'C:\Users\…\AppData\Local\agy\bin\agy.exe', or null
harness.detect('agy');                      // where it is installed, whatever the settings name
await harness.models('claude');             // [{ id: 'opus', label: 'Opus', efforts: ['low', …] }, …]
await harness.models('agy', {refresh: true});
await harness.status('agy');                // { version, ready, detail, usage: [{ label, percentUsed, resetsAt }] }
await harness.usage('agy', {signal});       // the usage alone, which also updates heldUntil
await harness.test('claude', typedPath);    // the status a path not yet saved would have
harness.heldUntil('agy', modelId);          // when that model's quota is back, or 0
harness.reader('claude');                   // a reader for one run's output: see "A run, as it goes"
```

- `models` reuses a list for ten minutes; `refresh` asks again. It rejects,
  saying why, when the agent is not installed or not signed in. An agent that
  lists no models gives none.
- `status` never rejects: what went wrong is its `detail`. A check already
  under way is joined, and `lastStatus` gives the last one found.
- Make one harness for the app and keep it: the model lists and statuses it
  keeps are its own, not shared with another harness.
- Model ids are the agent's own. agy's come with levels, and its Orchestrators
  with two roles: see [agy](agy.md#model-ids-and-levels).
- Codex is asked through its app server: see [Codex](codex.md).

The reader is described in [A run, as it goes](runs.md), and teaching the
harness another agent CLI in [Add an agent](add-an-agent.md).

## In a renderer

`@dawnlit/agent-harness/models` holds the types and agy's model-id helpers, and
reaches no Node module.

## Where an agent is looked for

Where its own installer puts it first, then the folders most installers use —
an app opened from the Finder has no shell PATH to find it by — then the PATH.

|          | Windows                                                  | macOS, Linux                                          |
|----------|----------------------------------------------------------|-------------------------------------------------------|
| `claude` | `~\.local\bin\claude.exe`                                | `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin` |
| `agy`    | `%LOCALAPPDATA%\agy\bin\agy.exe`, `~\.local\bin\agy.exe` | the same three                                        |
| `codex`  | `%LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe`, `~\.codex\packages\standalone\current\bin\codex.exe`, `~\.local\bin\codex.exe` | `~/.codex/packages/standalone/current/bin`, then the same three |
| added    | its `installPaths`, `~\.local\bin\<command>.exe`         | its `installPaths`, then the same three               |

Codex's standalone installer keeps its current version in `~/.codex`, or in
`CODEX_HOME` when that is set, and on Windows links it into
`%LOCALAPPDATA%\Programs\OpenAI\Codex\bin`.

On the PATH, Windows' launcher scripts (`claude.cmd` or `codex.cmd`, as npm installs them) are
found too, after a folder's program. `spawnAgent` and `runCommand` start one
through cmd; the Agent SDK is handed the program or `cli.js` the script names.

## Claude

Claude's models, sign-in and plan usage are asked of the CLI through the
Claude Agent SDK, in a session that runs no turn. The SDK is an optional peer
dependency, of any version: the app installs the latest. Without it, Claude's
status and anything asked of Claude say to install it
(`CLAUDE_SDK_NOT_INSTALLED`).

An app's own runs are another matter: as of Agent SDK 0.3.336, the
`mcpServers` given to `query()` are sent to Claude Code over stdin, which needs
Claude Code 2.1.326 or newer. For an older one the user installed, update it, or
set `mcpServersDelivery: 'argv'`, which puts the servers' `env` and `headers` on
the command line. The harness's own questions pass no servers, so older ones
answer them.
