// Finding an agent's CLI: its installer's folders first, then the PATH.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import test from 'node:test';

import { locateAgent } from '../dist/index.js';
import { isWindows, tempDir } from './support.ts';

const touch = (...parts: string[]): string => {
    const path = join(...parts);
    mkdirSync(join(path, '..'), {recursive: true});
    writeFileSync(path, '');
    return path;
};

/** A system-wide install outside the test's folders, which would be found first on a developer's Mac. */
const systemWide = (id: string): boolean => !isWindows && [`/opt/homebrew/bin/${id}`, `/usr/local/bin/${id}`].some(existsSync);

test('locateAgent: where the installer puts it comes before the PATH', () => {
    const home = tempDir();
    const bin = tempDir();
    const installed = touch(home, '.local', 'bin', isWindows ? 'claude.exe' : 'claude');
    touch(bin, isWindows ? 'claude.exe' : 'claude');
    assert.equal(locateAgent('claude', {home, env: {PATH: bin}}), installed);
});

test('locateAgent: agy\'s own installer folder on Windows', {skip: !isWindows && 'Windows only'}, () => {
    const home = tempDir();
    const local = tempDir();
    const installed = touch(local, 'agy', 'bin', 'agy.exe');
    touch(home, '.local', 'bin', 'agy.exe');
    assert.equal(locateAgent('agy', {home, env: {LOCALAPPDATA: local, PATH: ''}}), installed);
});

test('locateAgent: Codex\'s standalone installer folders on Windows, the one it links first', {skip: !isWindows && 'Windows only'}, () => {
    const home = tempDir();
    const local = tempDir();
    const codexHome = tempDir();
    const kept = touch(codexHome, 'packages', 'standalone', 'current', 'bin', 'codex.exe');
    touch(home, '.local', 'bin', 'codex.exe');
    assert.equal(locateAgent('codex', {home, env: {LOCALAPPDATA: local, CODEX_HOME: codexHome, PATH: ''}}), kept);
    const linked = touch(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe');
    assert.equal(locateAgent('codex', {home, env: {LOCALAPPDATA: local, CODEX_HOME: codexHome, PATH: ''}}), linked);
});

test('locateAgent: the version Codex\'s standalone installer keeps, in ~/.codex or CODEX_HOME', {skip: isWindows && 'not on Windows'}, () => {
    const home = tempDir();
    const installed = touch(home, '.codex', 'packages', 'standalone', 'current', 'bin', 'codex');
    touch(home, '.local', 'bin', 'codex');
    assert.equal(locateAgent('codex', {home, env: {PATH: ''}}), installed);
    const codexHome = tempDir();
    const moved = touch(codexHome, 'packages', 'standalone', 'current', 'bin', 'codex');
    assert.equal(locateAgent('codex', {home, env: {CODEX_HOME: codexHome, PATH: ''}}), moved);
});

test('locateAgent: the first folder on the PATH that has it', {skip: systemWide('agy') && 'agy is installed system-wide here'}, () => {
    const home = tempDir();
    const first = tempDir();
    const second = tempDir();
    touch(second, isWindows ? 'agy.exe' : 'agy');
    const found = touch(first, isWindows ? 'agy.cmd' : 'agy');
    assert.equal(locateAgent('agy', {home, env: {PATH: [first, second].join(delimiter)}}), found);
});

test('locateAgent: a folder\'s program before its launcher script, and Windows\' Path spelling', {skip: !isWindows && 'Windows only'}, () => {
    const home = tempDir();
    const bin = tempDir();
    touch(bin, 'claude.cmd');
    const program = touch(bin, 'claude.exe');
    assert.equal(locateAgent('claude', {home, env: {Path: bin}}), program);
});

test('locateAgent: null when it is nowhere, and a folder by its name is not it', {skip: systemWide('claude') && 'claude is installed system-wide here'}, () => {
    const home = tempDir();
    const bin = tempDir();
    mkdirSync(join(bin, isWindows ? 'claude.exe' : 'claude'));
    assert.equal(locateAgent('claude', {home, env: {PATH: bin}}), null);
    assert.equal(locateAgent('claude', {home, env: {}}), null);
});

/** An agent an app adds, by a name no system-wide install has. */
const added = {id: 'my-agent', command: 'my-agent-cli'};
const binary = (dir: string, name = 'my-agent-cli'): string => touch(dir, isWindows ? `${name}.exe` : name);

test('locateAgent: an added agent, where its own installer puts it, then where most installers do, then the PATH', () => {
    const home = tempDir();
    const bin = tempDir();
    const onPath = binary(bin);
    assert.equal(locateAgent(added, {home, env: {PATH: bin}}), onPath);
    const common = binary(join(home, '.local', 'bin'));
    assert.equal(locateAgent(added, {home, env: {PATH: bin}}), common);
    const own = binary(tempDir());
    assert.equal(locateAgent({...added, installPaths: () => [own]}, {home, env: {PATH: bin}}), own);
});

test('locateAgent: an added agent is looked for by its id when it names no command', () => {
    const home = tempDir();
    const bin = tempDir();
    const found = binary(bin, 'my-agent');
    assert.equal(locateAgent({id: 'my-agent'}, {home, env: {PATH: bin}}), found);
});

test('locateAgent: a built-in agent it does not know is refused', () => {
    assert.throws(() => locateAgent('jev' as 'claude'), /no agent "jev"/);
});
