// Партии в SQLite: ходы и результат. Сетевые — включая недоигранные, локальные — только доигранные. Файл лежит вне сборки и переживает деплой.
// Запуск `bun src/stats.ts` печатает сводку по версиям, с флагом --json — все партии целиком.
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Battle } from './game/main';
import { SNAPSHOT_VERSION } from './protocol';

// `initial` — партия до первой команды: события журнала применяются к ней, а не к нынешним отрядам (ADR 0002).
export type Game = { id: string; version: string; source: 'online' | 'local'; initial: string };

type Row = {
    id: string;
    version: string;
    source: Game['source'];
    format: number;
    startedAt: string;
    updatedAt: string;
    round: number;
    score: string;
    winner: string | null;
    initial: string;
    log: string;
};

// Строка battles после разбора: score — массив, winner — number | 'draw' | null.
export type ParsedRow = {
    id: string;
    version: string;
    source: Game['source'];
    format: number;
    startedAt: string;
    updatedAt: string;
    round: number;
    score: Battle['score'];
    winner: Battle['winner'];
    initial: Battle;
    log: Battle['log'];
};

type Summary = {
    version: string;
    source: Game['source'];
    battles: number;
    storm: number;
    spark: number;
    draws: number;
    unfinished: number;
};

type Stored = { score: Battle['score']; initial: Battle; log: Battle['log'] };

function parseRow(row: Row): ParsedRow {
    const json = `{"score":${row.score},"initial":${row.initial},"log":${row.log}}`;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- score пишет только save() как JSON массив.
    const { score, initial, log } = JSON.parse(json) as Stored;
    // winner в БД — TEXT ('0'/'1'/'draw'/NULL); в Battle это number | 'draw' | null.
    const winner = row.winner === null ? null : row.winner === 'draw' ? 'draw' : Number(row.winner);
    const { score: _score, initial: _initial, log: _log } = row;
    return { ...row, score, initial, log, winner };
}

export const dataDir = () => process.env.DATA_DIR || 'data';

// В образе нет Git, поэтому коммит туда передаёт сборка; при запуске из репозитория его сообщает сам Git.
export function gameVersion(): string {
    if (process.env.APP_VERSION) return process.env.APP_VERSION;
    try {
        const git = Bun.spawnSync(['git', 'describe', '--always', '--dirty', '--exclude=*', '--abbrev=40'], {
            cwd: import.meta.dir
        });
        return git.stdout.toString().trim() || 'unknown';
    } catch {
        return 'unknown';
    }
}

export function openStats(dir: string) {
    mkdirSync(dir, { recursive: true });
    const db = new Database(join(dir, 'stats.sqlite'), { create: true, strict: true });
    // Сводку читают из другого процесса, пока сервер пишет.
    db.run('PRAGMA busy_timeout = 1000');
    db.run(`CREATE TABLE IF NOT EXISTS battles (
        id TEXT PRIMARY KEY,
        version TEXT NOT NULL,
        source TEXT NOT NULL,
        format INTEGER NOT NULL,
        startedAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        round INTEGER NOT NULL,
        score TEXT NOT NULL,
        winner TEXT,
        initial TEXT NOT NULL,
        log TEXT NOT NULL
    )`);
    const upsert = db.query(`INSERT INTO battles
        VALUES ($id, $version, $source, $format, $now, $now, $round, $score, $winner, $initial, $log)
        ON CONFLICT (id) DO UPDATE SET
            updatedAt = excluded.updatedAt, round = excluded.round, score = excluded.score,
            winner = excluded.winner, log = excluded.log`);

    return {
        save(game: Game, battle: Battle) {
            upsert.run({
                ...game,
                format: SNAPSHOT_VERSION,
                now: new Date().toISOString(),
                round: battle.round,
                score: JSON.stringify(battle.score),
                winner: battle.winner === null ? null : String(battle.winner),
                log: JSON.stringify(battle.log)
            });
        },
        battles(): ParsedRow[] {
            return db.query<Row, []>('SELECT * FROM battles ORDER BY rowid').all().map(parseRow);
        },
        summary() {
            return db
                .query<Summary, []>(
                    `SELECT version, source, count(*) AS battles,
                        count(*) FILTER (WHERE winner = '0') AS storm,
                        count(*) FILTER (WHERE winner = '1') AS spark,
                        count(*) FILTER (WHERE winner = 'draw') AS draws,
                        count(*) FILTER (WHERE winner IS NULL) AS unfinished
                    FROM battles GROUP BY version, source ORDER BY max(max(rowid)) OVER (PARTITION BY version) DESC, source`
                )
                .all();
        },
        close: () => db.close()
    };
}

if (import.meta.main) {
    const stats = openStats(dataDir());
    if (process.argv.includes('--json')) console.log(JSON.stringify(stats.battles()));
    else
        console.table(
            stats.summary().map(row => ({
                Версия: row.version,
                Игра: row.source === 'local' ? 'на одном экране' : 'по сети',
                Партии: row.battles,
                'Победы «Шторма»': row.storm,
                'Победы «Искры»': row.spark,
                Ничьи: row.draws,
                Недоиграны: row.unfinished
            }))
        );
    stats.close();
}
