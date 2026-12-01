// agy's own files, the rules its permission settings take, an Orchestrator's two models, and a path's spellings.
import assert from 'node:assert/strict';
import { mkdirSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';

import { agyHome, agyOrchestrator, agyRule, agySettingsFile, pathSpellings } from '../dist/index.js';
import { tempDir } from './support.ts';

test('agyHome: agy keeps its files under .gemini in the home folder', () => {
    const home = resolve('/home/someone');
    assert.equal(agyHome(home), join(home, '.gemini', 'antigravity-cli'));
    assert.equal(agySettingsFile(home), join(home, '.gemini', 'antigravity-cli', 'settings.json'));
});

test('agyRule: each kind of action as agy writes it', () => {
    assert.equal(agyRule.command(), 'command(*)');
    assert.equal(agyRule.command('git *'), 'command(git *)');
    assert.equal(agyRule.writeFile(), 'write_file(*)');
    assert.equal(agyRule.mcp('app_email', 'draft_reply'), 'mcp(app_email/draft_reply)');
    assert.deepEqual(agyRule.web(), ['read_url(*)', 'execute_url(*)', 'download_url(*)']);
});

test('agyOrchestrator: the roles set, trimmed, under orchestrator; nothing when neither is', () => {
    assert.deepEqual(agyOrchestrator({planner: ' Gemini 4 Carbon (High) ', executor: 'Gemini 4 Hydrogen (Low)'}), {
        orchestrator: {planner: 'Gemini 4 Carbon (High)', executor: 'Gemini 4 Hydrogen (Low)'},
    });
    assert.deepEqual(agyOrchestrator({planner: '', executor: 'Gemini 4 Hydrogen (Low)'}), {
        orchestrator: {executor: 'Gemini 4 Hydrogen (Low)'},
    });
    assert.deepEqual(agyOrchestrator({planner: 'Gemini 4 Carbon (High)'}), {
        orchestrator: {planner: 'Gemini 4 Carbon (High)'},
    });
    assert.deepEqual(agyOrchestrator({planner: '  ', executor: ''}), {});
    assert.deepEqual(agyOrchestrator({}), {});
});

test('agyRule.writeIn: a rule for each spelling of the folder, ending in a separator', () => {
    const folder = join(tempDir(), 'dump');
    mkdirSync(folder);
    const rules = agyRule.writeIn(folder + sep);
    // The temp folder is a link on macOS and often a short name on Windows: its real spelling is ruled too.
    assert.ok(rules.includes(`write_file(${realpathSync.native(folder)}${sep})`));
    assert.ok(rules.includes(`write_file(${resolve(folder)}${sep})`));
    assert.equal(new Set(rules).size, rules.length);
});

test('pathSpellings: as given, and as the disk spells it', () => {
    const folder = tempDir();
    const spellings = pathSpellings(folder);
    assert.equal(spellings[0], resolve(folder));
    assert.ok(spellings.includes(realpathSync.native(folder)));
    assert.ok(spellings.includes(realpathSync(folder)));
});

test('pathSpellings: a path that is not there has one spelling', () => {
    const missing = join(tempDir(), 'not-there');
    assert.deepEqual(pathSpellings(missing), [resolve(missing)]);
});
