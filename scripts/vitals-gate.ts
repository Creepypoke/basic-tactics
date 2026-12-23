import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { regressions, type Report } from './vitals-compare';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const history = 'docs/lighthouse/reports';
const mode = process.argv[2];

function git(args: string[], cwd = root): string {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(' ')}: ошибка`);
    return result.stdout.trim();
}

function measure(commit: string, verify = false): string {
    const dir = mkdtempSync(join(tmpdir(), 'basic-tactics-vitals-'));
    const output = join(dir, 'report.json');
    try {
        const archive = spawnSync('git', ['archive', commit], { cwd: root, maxBuffer: 128 * 1024 * 1024 });
        if (archive.status !== 0) throw new Error(archive.stderr.toString());
        const extract = spawnSync('tar', ['-xf', '-', '-C', dir], { input: archive.stdout });
        if (extract.status !== 0) throw new Error(extract.stderr.toString());
        symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
        if (verify) {
            if (!readFileSync(join(dir, 'bun.lock')).equals(readFileSync(join(root, 'bun.lock')))) {
                throw new Error(
                    'bun.lock отправляемого коммита отличается от рабочего дерева; установите зависимости для проверяемого коммита'
                );
            }
            for (const command of [['run', 'fmt:check'], ['run', 'lint'], ['run', 'check'], ['test']]) {
                const check = spawnSync('bun', command, { cwd: dir, stdio: ['ignore', 'inherit', 'inherit'] });
                if (check.status !== 0) throw new Error(`Проверка bun ${command.join(' ')} не прошла для ${commit}`);
            }
        }
        const result = spawnSync('bun', [join(root, 'scripts/vitals.ts'), '--quiet'], {
            cwd: dir,
            env: { ...process.env, VITALS_JSON_OUTPUT: output },
            stdio: 'inherit'
        });
        if (result.status !== 0) throw new Error(`Lighthouse не выполнился для ${commit}`);
        return readFileSync(output, 'utf8');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

function baseline(commit: string): string | undefined {
    const files = new Set(git(['ls-tree', '-r', '--name-only', commit, '--', history]).split('\n'));
    const ancestors = git(['rev-list', commit]).split('\n').slice(1);
    for (const revision of ancestors) {
        const path = `${history}/${revision}.json`;
        if (files.has(path)) {
            const result = spawnSync('git', ['show', `${commit}:${path}`], {
                cwd: root,
                encoding: 'utf8',
                maxBuffer: 32 * 1024 * 1024
            });
            if (result.status !== 0) throw new Error(`Не удалось прочитать ${path}`);
            return result.stdout;
        }
    }
    return undefined;
}

try {
    if (mode === 'record') {
        const commit = git(['rev-parse', '--verify', `${process.argv[3] ?? 'HEAD'}^{commit}`]);
        const path = join(root, history, `${commit}.json`);
        if (existsSync(path)) throw new Error(`Отчёт уже существует: ${path}`);
        const report = measure(commit);
        mkdirSync(join(root, history), { recursive: true });
        writeFileSync(path, report);
        console.log(`Отчёт коммита ${commit}: ${path}`);
    } else if (mode === 'push') {
        const input = readFileSync(0, 'utf8');
        const commits = new Set(
            input
                .trim()
                .split('\n')
                .filter(Boolean)
                .map(line => line.split(' ')[1])
                .filter(sha => !/^0+$/.test(sha))
        );
        for (const sha of commits) {
            const commit = git(['rev-parse', '--verify', `${sha}^{commit}`]);
            const previous = baseline(commit);
            if (!previous)
                throw new Error(
                    `Нет отчёта предка ${commit}. Создайте базу: bun run vitals:record <коммит-предок> и добавьте её в отправляемую ветку.`
                );
            console.log(`Проверка production-сборки коммита ${commit}`);
            const directory = join(root, '.lighthouse-runs');
            mkdirSync(directory, { recursive: true });
            const occurrences = new Map<string, { count: number; message: string }>();
            for (let attempt = 1; attempt <= 3; attempt++) {
                console.log(`Lighthouse: запуск ${attempt} из 3`);
                const raw = measure(commit, attempt === 1);
                writeFileSync(join(directory, `${commit}-${attempt}.json`), raw);
                const failures = regressions(JSON.parse(previous) as Report, JSON.parse(raw) as Report);
                for (const message of failures) {
                    const key = message.startsWith('Новая серьёзная рекомендация:') ? message : message.split(':')[0];
                    const prior = occurrences.get(key);
                    occurrences.set(key, { count: (prior?.count ?? 0) + 1, message });
                }
            }
            const confirmed = [...occurrences.values()].filter(item => item.count >= 2).map(item => item.message);
            if (confirmed.length) throw new Error(`Web Vitals: обнаружены регрессии:\n${confirmed.join('\n')}`);
            console.log(`Web Vitals: проверка ${commit} пройдена`);
        }
    } else throw new Error('Используйте vitals:record [коммит] или Git hook pre-push');
} catch (error) {
    console.error(error);
    process.exitCode = 1;
}
