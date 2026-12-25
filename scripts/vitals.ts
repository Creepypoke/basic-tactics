import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { at } from '../src/game/at';

const args = process.argv.slice(2);
const url = args[0] && !args[0].startsWith('-') ? args.shift() : undefined;
let server: ChildProcess | undefined;
let command: ChildProcess | undefined;

function stop() {
    command?.kill();
    server?.kill();
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
        stop();
        process.exit(signal === 'SIGINT' ? 130 : 143);
    });
}

async function run(argv: string[]) {
    command = spawn(at(argv, 0), argv.slice(1), { stdio: 'inherit' });
    const code = await new Promise<number | null>((resolve, reject) => {
        command!.once('error', reject);
        command!.once('exit', resolve);
    });
    command = undefined;
    if (code !== 0) throw new Error(`Команда завершилась с кодом ${code}: ${argv.join(' ')}`);
}

try {
    let target = url;
    if (!target) {
        await run(['bun', 'run', 'build']);
        server = spawn('bun', ['server.ts', '--production'], {
            env: { ...process.env, PORT: '0' },
            stdio: ['ignore', 'pipe', 'inherit']
        });
        if (!server.stdout) throw new Error('Не удалось прочитать вывод production-сервера');
        const lines = createInterface({ input: server.stdout });
        const startup = (async () => {
            for await (const line of lines) {
                console.log(line);
                const match = /Basic Tactics: http:\/\/[^:]+:(\d+)\//.exec(line);
                if (match) return `http://localhost:${match[1]}/`;
            }
            throw new Error('Production-сервер завершился до запуска');
        })();
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            target = await Promise.race([
                startup,
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(new Error('Production-сервер не запустился за 15 секунд')), 15_000);
                })
            ]);
        } finally {
            clearTimeout(timer);
            lines.close();
        }
    }
    await run([
        'bunx',
        '--no-install',
        'lighthouse',
        target,
        '--only-categories=performance',
        `--output=${process.env.VITALS_JSON_OUTPUT ? 'json' : 'html'}`,
        `--output-path=${process.env.VITALS_JSON_OUTPUT ?? './lighthouse-report.html'}`,
        '--chrome-flags=--headless',
        ...args
    ]);
} catch (error) {
    console.error(error);
    process.exitCode = 1;
} finally {
    stop();
}
