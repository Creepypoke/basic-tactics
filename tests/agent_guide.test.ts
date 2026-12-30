import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const script = resolve(import.meta.dir, '../scripts/check-agent-guide.ts');
// A git hook exports GIT_DIR and similar variables; they would point these commands at the real repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
let repo = '';

function run(...command: string[]) {
    const { exitCode, stderr } = Bun.spawnSync(command, { cwd: repo, env, stdout: 'ignore', stderr: 'pipe' });
    return { exitCode, stderr: stderr.toString() };
}

function git(...args: string[]) {
    const { exitCode, stderr } = run('git', '-c', 'user.name=test', '-c', 'user.email=test@localhost', ...args);
    if (exitCode !== 0) throw new Error(stderr);
}

async function change(...files: string[]) {
    for (const file of files) await Bun.write(join(repo, file), `changed ${file}`);
}

function commit() {
    git('add', '.');
    git('-c', 'commit.gpgsign=false', 'commit', '--no-verify', '-m', 'change');
}

const check = (base = 'main') => run(process.execPath, script, base);

beforeEach(async () => {
    repo = await mkdtemp(join(tmpdir(), 'basic-tactics-guide-'));
    git('init', '-b', 'main');
    for (const file of ['GDD.md', 'README.md', 'public/agent.txt']) await Bun.write(join(repo, file), file);
    commit();
    git('checkout', '-b', 'feature');
});

afterEach(() => rm(repo, { recursive: true, force: true }));

test('the agent guide check fails if only the GDD changed, committed or not', async () => {
    await change('GDD.md');
    expect(check().exitCode).toBe(1);
    commit();
    const result = check();
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('public/agent.txt');
});

test('the agent guide check passes if the guide changed with the GDD or the GDD did not change', async () => {
    await change('README.md');
    commit();
    expect(check().exitCode).toBe(0);
    await change('GDD.md', 'public/agent.txt');
    commit();
    expect(check().exitCode).toBe(0);
});

test('the agent guide check fails if the guide was deleted', async () => {
    await change('GDD.md');
    await rm(join(repo, 'public/agent.txt'));
    commit();
    expect(check().exitCode).toBe(1);
});

test('the agent guide check ignores GDD changes made in the base branch', async () => {
    git('checkout', 'main');
    await change('GDD.md');
    commit();
    git('checkout', 'feature');
    await change('README.md');
    commit();
    expect(check().exitCode).toBe(0);
});

test('the agent guide check fails if the base is unknown', () => {
    expect(check('missing').exitCode).not.toBe(0);
});
