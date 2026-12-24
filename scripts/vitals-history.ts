/// <reference types="bun" />
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export const history = 'docs/lighthouse/reports';

// Всё, что попадает в dist/ или обслуживает его. Новый файл в scripts/ по умолчанию считается частью сборки.
// package.json и bun.lock сравнивает runtimeManifest(): в них есть и то, что на сборку не влияет.
const runtimePaths = ['index.html', 'server.ts', 'src', 'public', 'tsconfig.json', 'bunfig.toml', 'scripts'];
const notRuntime = /^scripts\/(vitals[^/]*|install-hooks)\.ts$/;

type Manifest = { dependencies?: Record<string, string>; scripts?: Record<string, string> };
type Lock = { packages: Record<string, [string, ...unknown[]]> };

// Git передаёт hook переменные GIT_DIR и другие; без очистки они перекрывают cwd.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));

/** `index` — индекс, с которым Git запустил pre-commit: при `git commit -a` он отличается от обычного. */
export function git(cwd: string, args: string[], index?: string): string {
    const result = spawnSync('git', args, {
        cwd,
        env: index ? { ...env, GIT_INDEX_FILE: index } : env,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024
    });
    if (result.status !== 0) throw new Error(result.stderr || `git ${args.join(' ')}: ошибка`);
    return result.stdout.trim();
}

/** Команды сборки и запуска и установленные production-зависимости вместе с транзитивными. */
export function runtimeManifest(packageJson: string, bunLock: string): string {
    const { dependencies = {}, scripts = {} } = JSON.parse(packageJson) as Manifest;
    const { packages } = Bun.JSONC.parse(bunLock) as Lock;
    const resolved = new Map<string, unknown>();
    // Ключ вложенной зависимости в bun.lock — путь вида «родитель/пакет»; ищем от самого глубокого.
    const visit = (name: string, parents: string[]) => {
        for (let depth = parents.length; depth >= 0; depth--) {
            const path = [...parents.slice(0, depth), name];
            const key = path.join('/');
            const entry = packages[key];
            if (!entry) continue;
            if (resolved.has(key)) return;
            resolved.set(key, entry);
            const meta = entry.find(part => typeof part === 'object' && part !== null) as
                | Record<string, Record<string, string> | undefined>
                | undefined;
            for (const kind of ['dependencies', 'optionalDependencies', 'peerDependencies'])
                for (const child of Object.keys(meta?.[kind] ?? {})) visit(child, path);
            return;
        }
    };
    for (const name of Object.keys(dependencies)) visit(name, []);
    return JSON.stringify([
        scripts.build,
        scripts.start,
        [...resolved].sort(([left], [right]) => (left < right ? -1 : 1))
    ]);
}

/** Отпечаток рантайма в коммите или дереве Git. Не зависит от SHA коммита, поэтому известен до его создания. */
export function fingerprint(cwd: string, tree: string): string {
    const files = git(cwd, ['ls-tree', '-r', tree, '--', ...runtimePaths])
        .split('\n')
        .filter(line => !notRuntime.test(line.split('\t')[1] ?? ''));
    const manifest = runtimeManifest(
        git(cwd, ['show', `${tree}:package.json`]),
        git(cwd, ['show', `${tree}:bun.lock`])
    );
    return createHash('sha1')
        .update([...files, manifest].join('\n'))
        .digest('hex');
}

export function reportPath(runtime: string): string {
    return `${history}/${runtime}.json`;
}

export function readReport(cwd: string, tree: string, runtime: string): string | undefined {
    const path = reportPath(runtime);
    return git(cwd, ['ls-tree', '--name-only', tree, '--', path]) ? git(cwd, ['show', `${tree}:${path}`]) : undefined;
}

/** Есть ли в отправляемых коммитах рантайм, которого нет в опубликованной истории, от которой они отходят. */
export function runtimeChanged(cwd: string, commit: string): boolean {
    const lines = git(cwd, ['rev-list', '--boundary', commit, '--not', '--remotes']).split('\n').filter(Boolean);
    if (!lines.length) return false;
    const runtime = fingerprint(cwd, commit);
    return !lines.some(line => line.startsWith('-') && fingerprint(cwd, line.slice(1)) === runtime);
}

/** Отчёт ближайшего опубликованного предка. Неотправленные коммиты базой не служат. */
export function baseline(cwd: string, commit: string): string | undefined {
    const outgoing = new Set(git(cwd, ['rev-list', commit, '--not', '--remotes']).split('\n'));
    for (const revision of git(cwd, ['rev-list', commit]).split('\n')) {
        if (outgoing.has(revision)) continue;
        const report = readReport(cwd, commit, fingerprint(cwd, revision));
        if (report) return report;
    }
    return undefined;
}
