import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { medianRun, regressions, type Report } from './vitals-compare';
import { baseline, fingerprint, git, history, readReport, reportPath, runtimeChanged } from './vitals-history';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2];

function snapshot<T>(commit: string, use: (dir: string) => T): T {
    const dir = mkdtempSync(join(tmpdir(), 'basic-tactics-vitals-'));
    try {
        const archive = spawnSync('git', ['archive', commit], { cwd: root, maxBuffer: 128 * 1024 * 1024 });
        if (archive.status !== 0) throw new Error(archive.stderr.toString());
        const extract = spawnSync('tar', ['-xf', '-', '-C', dir], { input: archive.stdout });
        if (extract.status !== 0) throw new Error(extract.stderr.toString());
        symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
        return use(dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

function checkLock(dir: string) {
    if (!readFileSync(join(dir, 'bun.lock')).equals(readFileSync(join(root, 'bun.lock')))) {
        throw new Error('bun.lock проверяемого кода отличается от рабочего дерева; установите зависимости для него');
    }
}

function measure(tree: string, staged: boolean): string {
    return snapshot(tree, dir => {
        if (staged) checkLock(dir);
        const output = join(dir, 'report.json');
        const result = spawnSync('bun', [join(root, 'scripts/vitals.ts'), '--quiet'], {
            cwd: dir,
            env: { ...process.env, VITALS_JSON_OUTPUT: output },
            stdio: 'inherit'
        });
        if (result.status !== 0) throw new Error('Lighthouse не выполнился');
        return readFileSync(output, 'utf8');
    });
}

/** Измеряет дерево Git и добавляет отчёт в индекс, чтобы он вошёл в тот же коммит, что и код. */
function record(tree: string, staged: boolean, index?: string) {
    const path = reportPath(fingerprint(root, tree));
    if (existsSync(join(root, path))) {
        console.log(`Отчёт для этого рантайма уже есть: ${path}`);
    } else {
        const reports: string[] = [];
        for (let attempt = 1; attempt <= 3; attempt++) {
            console.log(`Lighthouse: запуск ${attempt} из 3`);
            reports.push(measure(tree, staged));
        }
        mkdirSync(join(root, history), { recursive: true });
        writeFileSync(join(root, path), reports[medianRun(reports.map(raw => JSON.parse(raw) as Report))]);
        console.log(`Отчёт Lighthouse: ${path}`);
    }
    git(root, ['add', '--', path], index);
}

function commitHook() {
    const index = process.env.GIT_INDEX_FILE;
    const tree = git(root, ['write-tree'], index);
    const runtime = fingerprint(root, tree);
    const head = spawnSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: root, encoding: 'utf8' });
    if (head.status === 0 && fingerprint(root, head.stdout.trim()) === runtime) return;
    if (readReport(root, tree, runtime)) return;
    // При `git commit <путь>` Git берёт временный индекс, и отчёт не попал бы в основной.
    if (index && basename(index).startsWith('next-index'))
        throw new Error('Изменён рантайм: добавьте файлы через git add и выполните git commit без путей');
    record(tree, true, index);
}

function pushHook(commit: string) {
    if (runtimeChanged(root, commit)) {
        const report = readReport(root, commit, fingerprint(root, commit));
        if (!report)
            throw new Error(
                `Рантайм изменён, но в ${commit} нет отчёта Lighthouse. Выполните bun run vitals:record и git commit --amend.`
            );
        const previous = baseline(root, commit);
        if (!previous)
            throw new Error(
                'Нет отчёта опубликованного предка. Выполните bun run vitals:record <опубликованный коммит> и включите отчёт в отправляемый коммит.'
            );
        const failures = regressions(JSON.parse(previous) as Report, JSON.parse(report) as Report);
        if (failures.length) throw new Error(`Web Vitals: обнаружены регрессии:\n${failures.join('\n')}`);
        console.log('Web Vitals: регрессий нет');
    } else console.log('Web Vitals: рантайм не менялся, отчёт не нужен');

    console.log(`Проверка коммита ${commit}`);
    snapshot(commit, dir => {
        checkLock(dir);
        for (const command of [['run', 'fmt:check'], ['run', 'lint'], ['run', 'check'], ['test'], ['run', 'build']]) {
            const check = spawnSync('bun', command, { cwd: dir, stdio: ['ignore', 'inherit', 'inherit'] });
            if (check.status !== 0) throw new Error(`Проверка bun ${command.join(' ')} не прошла для ${commit}`);
        }
    });
}

try {
    if (mode === 'record') {
        const revision = process.argv[3];
        if (revision) record(git(root, ['rev-parse', '--verify', `${revision}^{commit}`]), false);
        else record(git(root, ['write-tree']), true);
    } else if (mode === 'commit') {
        commitHook();
    } else if (mode === 'push') {
        const commits = new Set(
            readFileSync(0, 'utf8')
                .trim()
                .split('\n')
                .filter(Boolean)
                .map(line => line.split(' ')[1])
                .filter(sha => !/^0+$/.test(sha))
        );
        for (const sha of commits) pushHook(git(root, ['rev-parse', '--verify', `${sha}^{commit}`]));
    } else throw new Error('Используйте vitals:record [коммит] или Git hooks pre-commit и pre-push');
} catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
}
