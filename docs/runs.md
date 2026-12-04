# A run, as it goes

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
