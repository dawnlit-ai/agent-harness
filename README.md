# @dawnlit/agent-harness

The agent CLIs installed on this computer — Claude Code (`claude`) and the
Antigravity CLI (`agy`) — found, and asked for their version, sign-in, models
and usage. Shared by Patchbay and Robot Log Analyzer.

Running an agent stays with each app for now; what the harness offers for that
is the plumbing both need: starting a CLI on Windows as well, the environment
to start it in, Claude's usage-limit hold, reading what a run of either agent
says as it goes into the same events, and the rules agy's permission settings
take.

## Install

```sh
npm install @dawnlit/agent-harness
npm install @anthropic-ai/claude-agent-sdk@latest # only to ask Claude Code; agy needs nothing
```

Requires Node 24 or later. Use the latest Agent SDK: the harness is not tied to
a version of it. The agents are not included: the harness finds the ones
installed on the computer.

## Use

```ts
import { createAgentHarness } from '@dawnlit/agent-harness';

const harness = createAgentHarness({
    // The path the app's settings name, if any. Otherwise it is looked for.
    executable: (id) => (id === 'claude' ? settings.claudePath : settings.agyPath) || undefined,
});

harness.locate('agy');                      // 'C:\Users\…\AppData\Local\agy\bin\agy.exe', or null
await harness.models('claude');             // [{ id: 'opus', label: 'Opus 5.5', efforts: ['low', …] }, …]
await harness.models('agy', {refresh: true});
await harness.status('agy');                // { version, ready, detail, usage: [{ label, percentUsed, resetsAt }] }
await harness.usage('agy', {signal});       // the usage alone, which also updates heldUntil
await harness.test('claude', typedPath);    // the status a path not yet saved would have
harness.heldUntil('agy', 'claude-opus-5-5'); // when that model's quota is back, or 0
```

- `models` reuses a list for ten minutes; `refresh` asks again. It rejects,
  saying why, when the agent is not installed or not signed in.
- `status` never rejects: what went wrong is its `detail`. A check already
  under way is joined, and `lastStatus` gives the last one found.
- Model ids are the agent's own. agy lists each leveled model once per level
  (`gemini-4-argon-high`); the harness gives it once (`gemini-4-argon`) with
  its levels as `efforts` and `effortRequired: true`. `resolveAgyChoice` turns
  a stored `(model, effort)` pair — an old `<id>-<level>` one too — into what
  `agy --model` and `--effort` take.

### In a renderer

`@dawnlit/agent-harness/models` holds the types and agy's model-id helpers, and
reaches no Node module.

### Where an agent is looked for

The folders its installer puts it in first — an app opened from the Finder has
no shell PATH to find it by — then the PATH.

|          | Windows                                                  | macOS, Linux                                          |
|----------|----------------------------------------------------------|-------------------------------------------------------|
| `claude` | `~\.local\bin\claude.exe`                                | `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin` |
| `agy`    | `%LOCALAPPDATA%\agy\bin\agy.exe`, `~\.local\bin\agy.exe` | the same three                                        |

On the PATH, Windows' launcher scripts (`claude.cmd`, as npm installs it) are
found too, after a folder's program. `spawnAgent` and `runCommand` start one
through cmd; the Agent SDK is handed the program or `cli.js` the script names.

### A run, as it goes

`claudeStreamReader` and `agyStreamReader` read what a run says into the same
events, so an app maps one set of events, whichever agent ran:

```ts
import { agyStreamReader, claudeStreamReader, runCommand } from '@dawnlit/agent-harness';

const reader = id === 'claude' ? claudeStreamReader() : agyStreamReader(); // one for each run
await runCommand(exe, ['--output-format', 'stream-json', /* … */], {
    input: prompt,
    onLine: (line) => {
        for (const event of reader.read(line)) {
            // init · delta (a block so far: text, thinking or a tool's input) ·
            // text · thinking (a block, whole) · tool-call · tool-result ·
            // result (ok, error, structured, usage, denied)
        }
    },
});
reader.sessionId; // to resume it by: Claude's --resume, agy's --conversation
```

- **Claude:** the lines `--output-format stream-json --verbose` prints, with
  `--include-partial-messages` for deltas, or the messages the Agent SDK's
  `query()` yields, which are the same objects. A subagent's deltas are left
  out, as they would interleave with the run's own.
- **agy:** it has no SDK, so a run is read from what it prints. A step ends in
  DONE or ERROR, and a reply that ends in ERROR keeps its text. A tool call's
  `input` leaves out the `toolAction` and `toolSummary` agy adds for its own
  UI, and `call_mcp_tool` names its server, tool and arguments as `mcp`.

What went wrong is always text: an error agy gives as an object, Claude's
`errors`, or the API error a Claude run that "succeeded" reports as its result.

### agy's settings

`agyHome()` is where agy keeps its files, and `agySettingsFile()` the settings
it reads on every run, where each MCP tool a headless run calls needs a rule.
`agyRule` writes the rules its permission settings take:

```ts
agyRule.command();                    // 'command(*)'
agyRule.mcp('app_email', 'draft');    // 'mcp(app_email/draft)'
agyRule.web();                        // ['read_url(*)', 'execute_url(*)', 'download_url(*)']
agyRule.writeIn(folder);              // a write_file(<folder>/) rule for each spelling of it
```

agy matches a rule against the path as the disk spells it, so `writeIn` rules
each spelling `pathSpellings` gives: as written, with a link followed, and with
a Windows short name (`PROGRA~1`) in full.

### Claude

Claude's models, sign-in and plan usage are asked of the CLI through the
Claude Agent SDK, in a session that runs no turn. The SDK is an optional peer
dependency, of any version: the app installs the latest. Without it, Claude's
status and anything asked of Claude say to install it
(`CLAUDE_SDK_NOT_INSTALLED`).

## Develop

```sh
npm install
npm test          # build, typecheck the tests, then node --test
npm run typecheck # the sources, the tests and the smoke script
npm run smoke     # ask the agents installed here; nothing runs on a model
```

The tests and the smoke script are TypeScript too, run as they are by Node's
own type stripping against the built `dist`, so they check the published types
as well. They are typechecked with `tsconfig.test.json`.

The package is ESM, built by `tsc` into `dist`.

## License

Apache-2.0. See [LICENSE](LICENSE).
