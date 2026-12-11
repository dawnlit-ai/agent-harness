# A run, as it goes

`claudeStreamReader`, `agyStreamReader` and `codexStreamReader` read what a run
says into the same events, so an app maps one set of events, whichever agent ran:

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
reader.sessionId; // to resume it by: Claude's --resume, agy's --conversation, codex exec resume
```

- **Claude:** the lines `--output-format stream-json --verbose` prints, with
  `--include-partial-messages` for deltas, or the messages the Agent SDK's
  `query()` yields, which are the same objects. A subagent's deltas are left
  out, as they would interleave with the run's own.
- **agy:** it has no SDK, so a run is read from what it prints. A step ends in
  DONE or ERROR, and a reply that ends in ERROR keeps its text. A tool call's
  `input` leaves out the `toolAction` and `toolSummary` agy adds for its own
  UI, and `call_mcp_tool` names its server, tool and arguments as `mcp`.

- **Codex:** the lines `codex exec --json` prints. A reply comes whole, without
  deltas. A shell command is the tool `shell`, a file change `apply_patch`, and
  an MCP tool call is named by its tool, with its server, tool and arguments as
  `mcp`. A command or tool call the sandbox or the approval policy refused is
  an error, with what Codex said. Item ids start again in each run, so an app
  that keeps several runs' events makes them its own. A run that ends before
  its turn does gives no result: `reader.error` holds why, when Codex said it
  on stdout. See [Codex](codex.md#a-run) for the command line.

What went wrong is always text: an error agy gives as an object, Claude's
`errors`, or the API error a Claude run that "succeeded" reports as its result.
