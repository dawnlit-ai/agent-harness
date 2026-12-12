# @dawnlit/agent-harness

For any app that works through the agent CLIs a user has installed — Claude
Code (`claude`), the Antigravity CLI (`agy`) and the Codex CLI (`codex`) —
rather than calling a model's API itself: a desktop app, a server on someone's own machine, a tool of their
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
- **Reading a run:** Claude's output, agy's and Codex's, read into the same events.
- **Each agent's own rules:** Claude's usage limit, which holds every run alike,
  agy's quota groups, its model levels and its permission rules, and the
  settings and sandbox a headless Codex run needs.

The calls and events are the same for every agent, and an app can teach the
harness another agent CLI the same way the built-in ones are written ([Add an
agent](docs/add-an-agent.md)), so code written against them works with each.

## Install

```sh
npm install @dawnlit/agent-harness
npm install @anthropic-ai/claude-agent-sdk@latest # only to ask Claude Code; agy and Codex need nothing
```

Requires Node 24 or later. Use the latest Agent SDK: the harness is not tied to
a version of it. The agents are not included: the harness finds the ones
installed on the computer.

## Use

```ts
import { createAgentHarness } from '@dawnlit/agent-harness';

const harness = createAgentHarness();

harness.agents();               // [{ id: 'claude', name: 'Claude Code' }, { id: 'agy', … }, { id: 'codex', … }]
await harness.status('agy');    // { version, ready, detail, usage: [{ label, percentUsed, resetsAt }] }
await harness.models('claude'); // [{ id: 'opus', label: 'Opus', efforts: ['low', …] }, …]
```

## Documentation

- [Using the harness](docs/usage.md) — the calls, where each agent is looked for, and what Claude needs
- [A run, as it goes](docs/runs.md) — Claude's output, agy's and Codex's, read into the same events
- [agy](docs/agy.md) — its model ids and levels, its Orchestrators, and its permission rules
- [Codex](docs/codex.md) — its app server, and the settings and sandbox a headless run needs
- [Add an agent](docs/add-an-agent.md) — teaching the harness another agent CLI

## Develop

```sh
npm install
npm test          # build, typecheck the tests, then node --test
npm run typecheck # the sources, the tests and the smoke script
npm run smoke     # ask the agents installed here; nothing runs on a model
npm run codex-types # the installed Codex's app-server types, which the tests' Codex answers are checked against
```

The tests and the smoke script are TypeScript too, run as they are by Node's
own type stripping against the built `dist`, so they check the published types
as well. They are typechecked with `tsconfig.test.json`.

The package is ESM, built by `tsc` into `dist`.

## License

Apache-2.0. See [LICENSE](LICENSE).
