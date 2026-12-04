# agy

What is particular to the Antigravity CLI: how its models are named, and the
settings a run of it reads.

## Model ids and levels

agy lists each leveled model once per level (`gemini-4-argon-high`); the
harness gives it once (`gemini-4-argon`) with its levels as `efforts` and
`effortRequired: true`. `resolveAgyChoice` turns a stored `(model, effort)`
pair — an old `<id>-<level>` one too — into what `agy --model` and `--effort`
take.

## Orchestrators

agy's Orchestrators (`isAgyOrchestrator`: `Orchestrator (Carbon)` and the
like) take no level: one model plans and another carries the plan out. Which of
them runs does not matter, as the planner set decides, so `agyModelChoices`
lists them as one, "Orchestrator", as agy's `/model` does.

agy names those two models by its name for a model at a level, which
`levelNames` keeps (`{xhigh: 'Gemini 4 Neon (XHigh)'}`), and `agyRoleNames`
lists every name a role can take. To choose a role's model and level apart, as
agy's `/model` does, `agyRoleName(models, 'gemini-4-carbon', 'high')` gives the
name (a level the model does not take gives `/model`'s: high, or its highest)
and `splitAgyRoleName` turns one back into the two. To set the two for a run,
see [An Orchestrator's planner and executor](#an-orchestrators-planner-and-executor).

## Settings and permission rules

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

## An Orchestrator's planner and executor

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
