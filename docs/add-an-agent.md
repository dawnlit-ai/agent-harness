# Add an agent

An agent CLI is taught to the harness as an `AgentDefinition`, which is how
`claudeAgent`, `agyAgent` and `codexAgent` are written too. Only `id`, `name` and `check` are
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
`{...claudeAgent, installPaths: () => [companyPath]}`. `claudeAgent`,
`agyAgent` and `codexAgent` themselves are frozen, as every harness shares them, so a change
to one in place throws rather than reaching every harness.
