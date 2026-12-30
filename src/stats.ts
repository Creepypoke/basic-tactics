// Партии в SQLite: ходы и результат. Сетевые — включая недоигранные, локальные — только доигранные. Файл лежит вне сборки и переживает деплой.
// Запуск `bun src/stats.ts` печатает сводку по версиям, с флагом --json — все партии целиком.
import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { defaultArenaId, getArenaMap } from './game/arenas';
import type { Battle } from './game/main';
import { getSkill } from './game/skills';
import { SNAPSHOT_VERSION } from './protocol';
import type { Replay } from './replay';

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
    // NULL только у записей, карта которых не сохранилась: такую партию показать нельзя.
    map: string | null;
    skills: string | null;
};

type MetadataRow = Omit<Row, 'initial' | 'log' | 'map' | 'skills'>;
export type StatsRow = Omit<MetadataRow, 'score' | 'winner'> & Pick<Battle, 'score' | 'winner'>;

type Summary = {
    version: string;
    source: Game['source'];
    battles: number;
    storm: number;
    spark: number;
    draws: number;
    unfinished: number;
};

type Stored = Pick<Replay, 'score' | 'initial' | 'log'> & { [key in 'map' | 'skills']: Replay[key] | null };

function parseRow({ score, initial, log, map, skills, ...row }: Row) {
    const json = `{"score":${score},"initial":${initial},"log":${log},"map":${map},"skills":${skills}}`;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Эти столбцы пишет только save().
    return { ...row, ...(JSON.parse(json) as Stored) };
}

const parseWinner = (winner: string | null): Battle['winner'] =>
    winner === null || winner === 'draw' ? winner : Number(winner);

function parseMetadata({ score, winner, ...row }: MetadataRow): StatsRow {
    return {
        ...row,
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- save() хранит счёт как JSON-массив чисел.
        score: JSON.parse(score) as Battle['score'],
        winner: parseWinner(winner)
    };
}

// Карта и описания навыков со временем меняются, поэтому повтор берёт их из записи, а не из кода.
function describe({ arenaId, units }: Battle) {
    const skills: Replay['skills'] = {};
    for (const { skill } of units) {
        const { name, text, range } = getSkill(skill);
        skills[skill] = { name, text, range };
    }
    return { map: JSON.stringify(getArenaMap(arenaId)), skills: JSON.stringify(skills) };
}

// Первые базы хранили партии без карты и навыков. С тех пор `classic` и навыки не менялись, поэтому
// записи можно дополнить текущими. Если они изменятся, старым базам эта замена уже не подойдёт.
function addReplayColumns(db: Database) {
    if (db.query("SELECT 1 FROM pragma_table_info('battles') WHERE name = 'map'").get()) return;
    db.run('ALTER TABLE battles ADD COLUMN map TEXT');
    db.run('ALTER TABLE battles ADD COLUMN skills TEXT');
    const update = db.query('UPDATE battles SET map = $map, skills = $skills WHERE id = $id');
    for (const { id, initial } of db.query<Pick<Row, 'id' | 'initial'>, []>('SELECT id, initial FROM battles').all()) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Этот столбец пишет только save().
        const battle = JSON.parse(initial) as Battle;
        if (battle.arenaId === defaultArenaId) update.run({ id, ...describe(battle) });
    }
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
    // Базу могут одновременно открыть сервер и CLI: столбцы добавляет только один из них.
    db.transaction(() => addReplayColumns(db)).immediate();
    const upsert = db.query(`INSERT INTO battles
        (id, version, source, format, startedAt, updatedAt, round, score, winner, initial, log, map, skills)
        VALUES ($id, $version, $source, $format, $now, $now, $round, $score, $winner, $initial, $log, $map, $skills)
        ON CONFLICT (id) DO UPDATE SET
            updatedAt = excluded.updatedAt, round = excluded.round, score = excluded.score,
            winner = excluded.winner, log = excluded.log`);

    const metadata = db.query<MetadataRow, []>(
        'SELECT id, version, source, format, startedAt, updatedAt, round, score, winner FROM battles ORDER BY rowid'
    );

    return {
        save(game: Game, battle: Battle) {
            upsert.run({
                ...game,
                ...describe(battle),
                format: SNAPSHOT_VERSION,
                now: new Date().toISOString(),
                round: battle.round,
                score: JSON.stringify(battle.score),
                winner: battle.winner === null ? null : String(battle.winner),
                log: JSON.stringify(battle.log)
            });
        },
        battles() {
            return db.query<Row, []>('SELECT * FROM battles ORDER BY rowid').all().map(parseRow);
        },
        replay(id: string): Replay | null {
            const row = db.query<Row, [string]>('SELECT * FROM battles WHERE id = ?').get(id);
            if (!row) return null;
            const { format, map, skills, initial, log, score, winner } = parseRow(row);
            if (!map || !skills) return null;
            return { version: format, map, skills, initial, log, score, winner: parseWinner(winner) };
        },
        battleMetadata(): StatsRow[] {
            return metadata.all().map(parseMetadata);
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
