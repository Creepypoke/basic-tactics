import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { baseline, fingerprint, git, history, readReport, reportPath, runtimeChanged } from '../scripts/vitals-history';

const manifest = {
    scripts: { build: 'bun build', start: 'bun server.ts', lint: 'oxlint' },
    dependencies: { phaser: '4.3.0' },
    devDependencies: { oxfmt: '0.83.0' }
};
const packages = {
    phaser: ['phaser@4.3.0', '', { dependencies: { eventemitter3: '^5.0.4' } }, 'sha-phaser'],
    eventemitter3: ['eventemitter3@4.0.0', '', {}, 'sha-dev'],
    'phaser/eventemitter3': ['eventemitter3@5.0.4', '', {}, 'sha-events'],
    oxfmt: ['oxfmt@0.83.0', '', {}, 'sha-oxfmt']
};
let repo: string;

function commit(files: Record<string, unknown>): string {
    for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(repo, path)), { recursive: true });
        writeFileSync(join(repo, path), typeof content === 'string' ? content : JSON.stringify(content));
    }
    git(repo, ['add', '-A']);
    git(repo, ['-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'test', '--no-gpg-sign']);
    return git(repo, ['rev-parse', 'HEAD']);
}

let base: string;
beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'vitals-history-'));
    git(repo, ['init', '-q']);
    base = commit({ 'package.json': manifest, 'bun.lock': { packages }, 'src/main.ts': '1' });
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe('runtime fingerprint', () => {
    test.each([
        'README.md',
        'tests/a.test.ts',
        '.github/workflows/docker.yml',
        'Dockerfile',
        'scripts/vitals-gate.ts',
        'scripts/install-hooks.ts',
        `${history}/a.json`
    ])('ignores %s', path => {
        expect(fingerprint(repo, commit({ [path]: 'new' }))).toBe(fingerprint(repo, base));
    });

    test.each(['src/main.ts', 'src/new.css', 'public/a.png', 'index.html', 'server.ts', 'scripts/compress.ts'])(
        'detects %s',
        path => {
            expect(fingerprint(repo, commit({ [path]: 'new' }))).not.toBe(fingerprint(repo, base));
        }
    );

    test('ignores dev dependencies and unrelated scripts', () => {
        const head = commit({
            'package.json': {
                ...manifest,
                scripts: { ...manifest.scripts, lint: 'other' },
                devDependencies: { oxfmt: '1.0.0' }
            },
            'bun.lock': {
                packages: {
                    ...packages,
                    oxfmt: ['oxfmt@1.0.0', '', {}, 'new'],
                    eventemitter3: ['eventemitter3@4.0.1', '', {}, 'new']
                }
            }
        });
        expect(fingerprint(repo, head)).toBe(fingerprint(repo, base));
    });

    test('detects transitive production dependencies and the build command', () => {
        const nested = { ...packages, 'phaser/eventemitter3': ['eventemitter3@5.0.5', '', {}, 'new'] };
        const dependency = commit({ 'bun.lock': { packages: nested } });
        expect(fingerprint(repo, dependency)).not.toBe(fingerprint(repo, base));
        const build = commit({ 'package.json': { ...manifest, scripts: { ...manifest.scripts, build: 'other' } } });
        expect(fingerprint(repo, build)).not.toBe(fingerprint(repo, dependency));
    });
});

const publish = (commit: string) => git(repo, ['update-ref', 'refs/remotes/origin/main', commit]);

test('fingerprint of the staged tree names the report inside the same commit', () => {
    writeFileSync(join(repo, 'src/main.ts'), '2');
    git(repo, ['add', '-A']);
    const runtime = fingerprint(repo, git(repo, ['write-tree']));
    const head = commit({ [reportPath(runtime)]: 'new' });
    expect(readReport(repo, head, fingerprint(repo, head))).toBe('new');
});

test('a report is required only when outgoing commits change the runtime', () => {
    publish(base);
    expect(runtimeChanged(repo, base)).toBe(false);
    expect(runtimeChanged(repo, commit({ 'README.md': 'docs' }))).toBe(false);
    const change = commit({ 'src/main.ts': '2' });
    expect(runtimeChanged(repo, change)).toBe(true);
    publish(change);
    expect(runtimeChanged(repo, commit({ 'README.md': 'more' }))).toBe(false);
});

test('baseline ignores reports of commits that are not published yet', () => {
    publish(commit({ [reportPath(fingerprint(repo, base))]: 'old' }));
    const change = commit({ 'src/main.ts': '2' });
    const head = commit({ [reportPath(fingerprint(repo, change))]: 'new' });
    expect(baseline(repo, head)).toBe('old');
    publish(head);
    expect(baseline(repo, commit({ 'README.md': 'docs' }))).toBe('new');
});
