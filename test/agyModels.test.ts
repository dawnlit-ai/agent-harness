// Reading `agy models`, and choosing a (model, effort) pair agy will take.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
    agyModelChoices,
    agyRoleName,
    agyRoleNames,
    isAgyOrchestrator,
    parseAgyModels,
    resolveAgyChoice,
    splitAgyModelId,
    splitAgyRoleName,
} from '../dist/agents/agy/models.js';
import type { AgentModel } from '../dist/index.js';
import { AGY_MODELS } from './support.ts';

const models = parseAgyModels(AGY_MODELS);
const byId = (id: string): AgentModel | undefined => models.find((m) => m.id === id);

test('parseAgyModels: one entry per model, its levels as efforts, lowest first, and its name at each', () => {
    assert.deepEqual(byId('gemini-4-neon'), {
        id: 'gemini-4-neon',
        label: 'Gemini 4 Neon',
        efforts: ['low', 'medium', 'high', 'xhigh'],
        effortRequired: true,
        levelNames: {
            high: 'Gemini 4 Neon (High)',
            xhigh: 'Gemini 4 Neon (XHigh)',
            medium: 'Gemini 4 Neon (Medium)',
            low: 'Gemini 4 Neon (Low)',
        },
    });
    assert.deepEqual(byId('claude-opus-5-5')?.efforts, ['low', 'medium', 'high']);
});

test('parseAgyModels: the order agy lists them in, with its chatter left out', () => {
    assert.deepEqual(models.map((m) => m.id), [
        'gemini-4-neon',
        'gemini-4-argon',
        'gemini-pro-orchestrator-neon',
        'gemini-pro-orchestrator',
        'gemini-3.8-flash',
        'claude-opus-5-5',
        'gpt-oss-120b',
    ]);
});

test('parseAgyModels: a model listed at one level still has to be run at it', () => {
    assert.deepEqual(byId('gpt-oss-120b'), {
        id: 'gpt-oss-120b',
        label: 'GPT-OSS 120B',
        efforts: ['medium'],
        effortRequired: true,
        levelNames: {medium: 'GPT-OSS 120B (Medium)'},
    });
});

test('parseAgyModels: a model listed without a level keeps its name and takes none', () => {
    assert.deepEqual(byId('gemini-pro-orchestrator-neon'), {
        id: 'gemini-pro-orchestrator-neon',
        label: 'Orchestrator (Neon)',
        efforts: [],
        effortRequired: false,
    });
});

test('parseAgyModels: Windows line endings and a blank output', () => {
    assert.deepEqual(parseAgyModels(AGY_MODELS.replaceAll('\n', '\r\n')), models);
    assert.deepEqual(parseAgyModels(''), []);
});

test('splitAgyModelId: the level an id ends with, and only a level', () => {
    assert.deepEqual(splitAgyModelId('gemini-4-argon-high'), {model: 'gemini-4-argon', effort: 'high'});
    assert.deepEqual(splitAgyModelId(' gemini-4-neon-XHigh '), {model: 'gemini-4-neon', effort: 'xhigh'});
    assert.deepEqual(splitAgyModelId('gemini-pro-orchestrator-neon'), {model: 'gemini-pro-orchestrator-neon'});
    assert.deepEqual(splitAgyModelId('high'), {model: 'high'});
});

test('resolveAgyChoice: a listed model keeps an effort it takes and drops one it does not', () => {
    assert.deepEqual(resolveAgyChoice('gemini-4-argon', 'high', models), {model: 'gemini-4-argon', effort: 'high'});
    assert.deepEqual(resolveAgyChoice('gemini-4-neon', 'XHIGH', models), {model: 'gemini-4-neon', effort: 'xhigh'});
    assert.deepEqual(resolveAgyChoice('gemini-pro-orchestrator', 'high', models), {
        model: 'gemini-pro-orchestrator',
        effort: ''
    });
});

test('resolveAgyChoice: a model that must be given a level runs at medium, or its only one, when none it takes is chosen', () => {
    assert.deepEqual(resolveAgyChoice('gemini-4-argon', '', models), {model: 'gemini-4-argon', effort: 'medium'});
    assert.deepEqual(resolveAgyChoice('gemini-4-argon', 'max', models), {model: 'gemini-4-argon', effort: 'medium'});
    assert.deepEqual(resolveAgyChoice('gpt-oss-120b', '', models), {model: 'gpt-oss-120b', effort: 'medium'});
});

test('resolveAgyChoice: an id stored with its level is split, a level chosen beside it winning', () => {
    assert.deepEqual(resolveAgyChoice('gemini-4-argon-low', '', models), {model: 'gemini-4-argon', effort: 'low'});
    assert.deepEqual(resolveAgyChoice('gemini-4-argon-low', 'high', models), {model: 'gemini-4-argon', effort: 'high'});
    assert.deepEqual(resolveAgyChoice('gemini-4-argon-low', 'xhigh', models), {model: 'gemini-4-argon', effort: 'low'});
    assert.deepEqual(resolveAgyChoice('gpt-oss-120b-medium', '', models), {model: 'gpt-oss-120b', effort: 'medium'});
});

test('resolveAgyChoice: agy\'s default model keeps an effort only some model takes', () => {
    assert.deepEqual(resolveAgyChoice('', 'xhigh', models), {model: '', effort: 'xhigh'});
    assert.deepEqual(resolveAgyChoice('', 'max', models), {model: '', effort: ''});
    assert.deepEqual(resolveAgyChoice('  ', '', models), {model: '', effort: ''});
});

test('resolveAgyChoice: with no models to go by, the choice goes as it is, but for what agy never takes', () => {
    assert.deepEqual(resolveAgyChoice('gemini-9', 'high', []), {model: 'gemini-9', effort: 'high'});
    assert.deepEqual(resolveAgyChoice('', 'high', []), {model: '', effort: 'high'});
    assert.deepEqual(resolveAgyChoice('', 'max', []), {model: '', effort: ''});
    assert.deepEqual(resolveAgyChoice('gemini-9-high', 'low', []), {model: 'gemini-9-high', effort: ''});
    assert.deepEqual(resolveAgyChoice('some-coordinator', 'high', []), {model: 'some-coordinator', effort: ''});
});

test('isAgyOrchestrator: the Orchestrators, whatever their id ends with', () => {
    assert.equal(isAgyOrchestrator('gemini-pro-orchestrator'), true);
    assert.equal(isAgyOrchestrator('gemini-pro-orchestrator-neon'), true);
    assert.equal(isAgyOrchestrator('some-coordinator'), true);
    assert.equal(isAgyOrchestrator('gemini-4-neon'), false);
    assert.equal(isAgyOrchestrator(''), false);
});

test('agyModelChoices: the Orchestrators as one, where agy lists the first', () => {
    const choices = agyModelChoices(models);
    assert.deepEqual(choices.map((m) => m.id), [
        'gemini-4-neon',
        'gemini-4-argon',
        'gemini-pro-orchestrator-neon',
        'gemini-3.8-flash',
        'claude-opus-5-5',
        'gpt-oss-120b',
    ]);
    assert.deepEqual(choices[2], {
        id: 'gemini-pro-orchestrator-neon',
        label: 'Orchestrator',
        efforts: [],
        effortRequired: false,
    });
    assert.deepEqual(choices[0], byId('gemini-4-neon'));
});

test('agyModelChoices: the one entry stands for an Orchestrator chosen, if agy lists it', () => {
    assert.equal(agyModelChoices(models, 'gemini-pro-orchestrator')[2]?.id, 'gemini-pro-orchestrator');
    assert.equal(agyModelChoices(models, ' gemini-pro-orchestrator ')[2]?.id, 'gemini-pro-orchestrator');
    assert.equal(agyModelChoices(models, 'gemini-pro-orchestrator-argon')[2]?.id, 'gemini-pro-orchestrator-neon');
    assert.equal(agyModelChoices(models, 'gemini-4-neon')[2]?.id, 'gemini-pro-orchestrator-neon');
});

test('agyModelChoices: with no Orchestrator, the models as they are', () => {
    const plain = models.filter((m) => !isAgyOrchestrator(m.id));
    assert.deepEqual(agyModelChoices(plain), plain);
    assert.deepEqual(agyModelChoices([]), []);
});

test('agyRoleNames: each model but the Orchestrators, at each level, lowest first, as agy names it', () => {
    assert.deepEqual(agyRoleNames(models), [
        'Gemini 4 Neon (Low)',
        'Gemini 4 Neon (Medium)',
        'Gemini 4 Neon (High)',
        'Gemini 4 Neon (XHigh)',
        'Gemini 4 Argon (Low)',
        'Gemini 4 Argon (Medium)',
        'Gemini 4 Argon (High)',
        'Gemini 3.8 Flash (Low)',
        'Gemini 3.8 Flash (Medium)',
        'Gemini 3.8 Flash (High)',
        'Claude Opus 5.5 (Low)',
        'Claude Opus 5.5 (Medium)',
        'Claude Opus 5.5 (High)',
        'GPT-OSS 120B (Medium)',
    ]);
});

test('agyRoleNames: a model with no level goes by its label; a level with no name agy gave is left out', () => {
    assert.deepEqual(
        agyRoleNames([
            {id: 'gemini-9', label: 'Gemini 9', efforts: []},
            {id: 'gemini-8', label: 'Gemini 8', efforts: ['low', 'high'], levelNames: {high: 'Gemini 8 (High)'}},
            {id: 'gemini-7', label: 'Gemini 7', efforts: ['low']},
        ]),
        ['Gemini 9', 'Gemini 8 (High)'],
    );
    assert.deepEqual(agyRoleNames([]), []);
});

test("agyRoleName: agy's name for a model at a level; another level gives /model's, high or the highest", () => {
    assert.equal(agyRoleName(models, 'gemini-4-neon', 'xhigh'), 'Gemini 4 Neon (XHigh)');
    assert.equal(agyRoleName(models, 'gemini-4-neon', ' LOW '), 'Gemini 4 Neon (Low)');
    assert.equal(agyRoleName(models, 'gemini-4-neon'), 'Gemini 4 Neon (High)');
    assert.equal(agyRoleName(models, 'gemini-4-neon', 'max'), 'Gemini 4 Neon (High)');
    assert.equal(agyRoleName(models, 'gpt-oss-120b', ''), 'GPT-OSS 120B (Medium)');
    assert.equal(agyRoleName([{id: 'gemini-9', label: 'Gemini 9', efforts: []}], 'gemini-9', 'high'), 'Gemini 9');
});

test('agyRoleName: nothing for a model agy does not list, or an Orchestrator', () => {
    assert.equal(agyRoleName(models, 'gemini-9', 'high'), '');
    assert.equal(agyRoleName(models, 'gemini-pro-orchestrator', ''), '');
    assert.equal(agyRoleName(models, '', 'high'), '');
});

test('splitAgyRoleName: each role name back into its model and level', () => {
    for (const name of agyRoleNames(models)) {
        const choice = splitAgyRoleName(models, name);
        assert.ok(choice, name);
        assert.equal(agyRoleName(models, choice.model, choice.effort), name);
    }
    assert.deepEqual(splitAgyRoleName(models, ' Gemini 4 Neon (XHigh) '), {model: 'gemini-4-neon', effort: 'xhigh'});
    assert.deepEqual(splitAgyRoleName([{id: 'gemini-9', label: 'Gemini 9', efforts: []}], 'Gemini 9'), {
        model: 'gemini-9',
        effort: '',
    });
});

test('splitAgyRoleName: nothing for a name no model goes by, an id, or an Orchestrator', () => {
    assert.equal(splitAgyRoleName(models, 'Gemini 9 (High)'), undefined);
    assert.equal(splitAgyRoleName(models, 'gemini-4-neon-high'), undefined);
    assert.equal(splitAgyRoleName(models, 'Orchestrator (Neon)'), undefined);
    assert.equal(splitAgyRoleName(models, ''), undefined);
    assert.equal(splitAgyRoleName([], 'Gemini 4 Neon (High)'), undefined);
});

test('the models entry reaches no Node module, so a renderer can import it', () => {
    // Each module it imports, and each of theirs in turn: every one of the package's own.
    const seen = new Set<string>();
    const visit = (url: URL): void => {
        if (seen.has(url.href)) return;
        seen.add(url.href);
        const source = readFileSync(url, 'utf8');
        const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
        const file = url.pathname.split('/dist/').at(-1);
        assert.ok(imports.every((i) => i.startsWith('.')), `${file} imports ${imports.join(', ')}`);
        for (const i of imports) visit(new URL(i, url));
    };
    visit(new URL('../dist/models.js', import.meta.url));
    assert.ok(seen.size > 1, 'models.js imports nothing');
});
