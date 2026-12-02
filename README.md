# @dawnlit/agent-harness

For any app that works through the agent CLIs a user has installed — Claude
Code (`claude`) and the Antigravity CLI (`agy`) — rather than calling a model's
API itself: a desktop app, a server on someone's own machine, a tool of their
own. The harness finds each CLI, asks it how it stands, starts it, and reads
what a run says as it goes.

What a run is for — its prompt, its tools, what it may touch — is the app's.
The harness is what every such app needs around a run, and where the CLIs
differ:

- **Finding and checking:** where each CLI is installed, its version and
  sign-in, the models it offers, and how much of its plan is used.
- **Starting:** a CLI started the same way on Windows, macOS and Linux, npm's
  launcher scripts included, without a parent Claude Code session's variables
  and with the tool folders an app opened from the Finder lacks.
- **Reading a run:** Claude's output and agy's, read into the same events.
- **Each agent's own rules:** Claude's usage limit, which holds every run alike,
  agy's quota groups, its model levels and its permission rules.

The calls and events are the same for every agent, and an app can teach the
harness another agent CLI the same way the built-in ones are written ([Add an
agent](#add-an-agent)), so code written against them works with each.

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
    executable: (id) => settings.agentPaths[id] || undefined,
});

harness.agents();                           // [{ id: 'claude', name: 'Claude Code' }, { id: 'agy', … }]
harness.locate('agy');                      // 'C:\Users\…\AppData\Local\agy\bin\agy.exe', or null
harness.detect('agy');                      // where it is installed, whatever the settings name
await harness.models('claude');             // [{ id: 'opus', label: 'Opus 5.5', efforts: ['low', …] }, …]
await harness.models('agy', {refresh: true});
await harness.status('agy');                // { version, ready, detail, usage: [{ label, percentUsed, resetsAt }] }
await harness.usage('agy', {signal});       // the usage alone, which also updates heldUntil
await harness.test('claude', typedPath);    // the status a path not yet saved would have
harness.heldUntil('agy', 'claude-opus-5-5'); // when that model's quota is back, or 0
harness.reader('claude');                   // a reader for one run's output: see "A run, as it goes"
```

- `models` reuses a list for ten minutes; `refresh` asks again. It rejects,
  saying why, when the agent is not installed or not signed in. An agent that
  lists no models gives none.
- `status` never rejects: what went wrong is its `detail`. A check already
  under way is joined, and `lastStatus` gives the last one found.
- Make one harness for the app and keep it: the model lists and statuses it
  keeps are its own, not shared with another harness.
- Model ids are the agent's own. agy lists each leveled model once per level
  (`gemini-4-argon-high`); the harness gives it once (`gemini-4-argon`) with
  its levels as `efforts` and `effortRequired: true`. `resolveAgyChoice` turns
  a stored `(model, effort)` pair — an old `<id>-<level>` one too — into what
  `agy --model` and `--effort` take.
- agy's Orchestrators (`isAgyOrchestrator`: `Orchestrator (Carbon)` and the
  like) take no level: one model plans and another carries the plan out.
  Which of them runs does not matter, as the planner set decides, so
  `agyModelChoices` lists them as one, "Orchestrator", as agy's `/model` does.
  agy names those two models by its name for a model at a level, which `levelNames`
  keeps (`{xhigh: 'Gemini 4 Neon (XHigh)'}`), and `agyRoleNames` lists every
  name a role can take. To choose a role's model and level apart, as agy's
  `/model` does, `agyRoleName(models, 'gemini-4-carbon', 'high')` gives the
  name (a level the model does not take gives `/model`'s: high, or its
  highest) and `splitAgyRoleName` turns one back into the two. See
  `agyOrchestrator` under [agy's settings](#agys-settings).

### In a renderer

`@dawnlit/agent-harness/models` holds the types and agy's model-id helpers, and
reaches no Node module.

### Where an agent is looked for

Where its own installer puts it first, then the folders most installers use —
an app opened from the Finder has no shell PATH to find it by — then the PATH.

|          | Windows                                                  | macOS, Linux                                          |
|----------|----------------------------------------------------------|-------------------------------------------------------|
| `claude` | `~\.local\bin\claude.exe`                                | `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin` |
| `agy`    | `%LOCALAPPDATA%\agy\bin\agy.exe`, `~\.local\bin\agy.exe` | the same three                                        |
| added    | its `installPaths`, `~\.local\bin\<command>.exe`         | its `installPaths`, then the same three               |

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

agy has no flag for an Orchestrator's planner and executor. `agyOrchestrator`
writes the setting its `/model` saves, to spread into a run's `--settings`:

```ts
const settings = {
    ...agyOrchestrator({planner: 'Gemini 4 Carbon (High)', executor: 'Gemini 4 Hydrogen (High)'}),
    permissions: {allow: [agyRule.command()], deny: agyRule.web()},
};
// {orchestrator: {planner: 'Gemini 4 Carbon (High)', executor: …}, permissions: {…}}
```

A role left empty is left out, and with neither the setting is too, so the
pair saved in agy's `/model` applies. agy matches a role by the model's name at
a level, as `agyRoleNames` lists them, not by its id (`gemini-4-carbon-high`
is not matched), and quietly uses its own choice for a name it cannot match or
a model it does not offer in that role. agy says which those are only in its
`/model`, not in `agy models` or `agy acp`: in agy 1.5.21 on a Google AI Pro
plan, Gemini 4 Neon and Carbon and Claude Opus 5.5 were taken as planners,
Gemini 4 Hydrogen and Claude Sonnet 5.5 were not, and its default planner was
Gemini 4 Neon (High), whichever Orchestrator ran. The same model and level for
both runs it as a single agent.

### Claude

Claude's models, sign-in and plan usage are asked of the CLI through the
Claude Agent SDK, in a session that runs no turn. The SDK is an optional peer
dependency, of any version: the app installs the latest. Without it, Claude's
status and anything asked of Claude say to install it
(`CLAUDE_SDK_NOT_INSTALLED`).

## Add an agent

An agent CLI is taught to the harness as an `AgentDefinition`, which is how
`claudeAgent` and `agyAgent` are written too. Only `id`, `name` and `check` are
needed:

```ts
import { type AgentDefinition, createAgentHarness, runCommand } from '@dawnlit/agent-harness';

const myAgent: AgentDefinition = {
    id: 'my-agent',
    name: 'My Agent',
    command: 'my-agent',                                  // its name on the PATH; absent, its id
    installPaths: ({home}) => [`${home}/.my-agent/bin/my-agent`], // its installer's own folder, looked at first
    async check(exe, {signal}) {                          // how the binary at exe stands
        const said: string[] = [];
        const {code} = await runCommand(exe, ['--version'], {signal, onLine: (line) => said.push(line)});
        return {version: said[0] ?? null, ready: code === 0, detail: code === 0 ? 'Ready' : 'It did not start'};
    },
    // Each of these is optional:
    // models(exe)            the models it offers, which the harness keeps for ten minutes
    // usage(exe, {signal})   how much of its plan is used
    // heldUntil(model)       when the limit the model draws on lifts
    // reader()               a reader for one run's output, giving the same events as Claude's and agy's
    // notInstalled           what to say when it is found nowhere
};

const harness = createAgentHarness({agents: [myAgent]});
await harness.status('my-agent');                         // as for Claude and agy
```

The harness does what every agent shares, so a definition says only what is
its own:
- It looks where the app's settings say, else where the agent is installed.
- It gives the status of an agent found nowhere, and turns a check that throws into its `detail`.
- It joins a check already under way, and gives up on one not settled within a minute: its status says
  so, and the `signal` the check is given is aborted, so it can stop the process it started.
- It keeps the model list for ten minutes. A check that lists the models on its way can return them,
  and they are kept as if `models` had been asked, by an agent without `models` too.

An agent the app adds is listed after the built-in ones. One with a built-in
agent's id takes its place, so a built-in one can be changed by spreading it:
`{...claudeAgent, installPaths: () => [companyPath]}`. `claudeAgent` and
`agyAgent` themselves are frozen, as every harness shares them, so a change
to one in place throws rather than reaching every harness.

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
