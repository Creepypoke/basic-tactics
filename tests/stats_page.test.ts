import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { position, waterArenaId, dummy } from './setup';
import { openStats } from '../src/stats';

// Сервер кэширует DATA_DIR на процесс, поэтому каждый тест импортирует server
// с уникальным query-суффиксом и получает свой экземпляр со своим каталогом.
let dir = '';

type ServerMod = { server: { url: URL; stop: (close: boolean) => Promise<void> } };

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'bt-page-'));
    process.env.DATA_DIR = join(dir, 'data');
    process.env.PORT = '0';
    process.env.APP_VERSION = 'test-commit';
});
afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
});

async function startServer() {
    const mod: unknown = await import(`../server?test=${Math.random()}`);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Динамический импорт bun: типизировать нечем.
    const server = (mod as ServerMod).server;
    return { port: Number(server.url.port), stop: () => server.stop(true) };
}

type ApiQuery = { sort: string; dir: string };
type ApiRow = { id: string; version: string; source: 'online' | 'local'; winner: number | 'draw' | null };
type ApiResponse = { query: ApiQuery; rows: ApiRow[] };

async function api(port: number, qs: string): Promise<ApiResponse> {
    const res = await fetch(`http://127.0.0.1:${port}/stats/api?${qs}`);
    expect(res.status).toBe(200);
    const data: unknown = await res.json();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Ответ fetch.json типизировать нечем.
    return data as ApiResponse;
}

test('GET /stats returns HTML page', async () => {
    const db = openStats(join(dir, 'data'));
    const b = position(waterArenaId, { '1:1': dummy() }, { '2:2': dummy() });
    db.save({ id: crypto.randomUUID(), version: 'abc123', source: 'online', initial: JSON.stringify(b) }, b);
    db.close();

    const { port, stop } = await startServer();
    const res = await fetch(`http://127.0.0.1:${port}/stats`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    const html = await res.text();
    expect(html).toContain('Статистика');
    // APP_VERSION подставляется в заголовок страницы.
    expect(html).toContain('test-commit');
    await stop();
});

test('GET /stats/api returns battles with query metadata', async () => {
    const db = openStats(join(dir, 'data'));
    const b = position(waterArenaId, { '1:1': dummy() }, { '2:2': dummy() });
    db.save({ id: crypto.randomUUID(), version: 'v9', source: 'local', initial: JSON.stringify(b) }, b);
    db.close();

    const { port, stop } = await startServer();
    const data = await api(port, '');
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0].version).toBe('v9');
    expect(data.query.sort).toBe('startedAt');
    expect(data.query.dir).toBe('desc');
    await stop();
});

test('GET /stats/api filters by source and sorts by requested column', async () => {
    const db = openStats(join(dir, 'data'));
    const save = (source: 'online' | 'local', version: string) => {
        const b = position(waterArenaId, { '1:1': dummy() }, { '2:2': dummy() });
        db.save({ id: crypto.randomUUID(), version, source, initial: JSON.stringify(b) }, b);
    };
    save('online', 'aaa111');
    save('local', 'bbb222');
    db.close();

    const { port, stop } = await startServer();

    const onlyLocal = await api(port, 'source=local');
    expect(onlyLocal.rows).toHaveLength(1);
    expect(onlyLocal.rows[0].version).toBe('bbb222');

    const sortedAsc = await api(port, 'sort=version&dir=asc');
    expect(sortedAsc.rows.map(r => r.version)).toEqual(['aaa111', 'bbb222']);

    const sortedDesc = await api(port, 'sort=version&dir=desc');
    expect(sortedDesc.rows.map(r => r.version)).toEqual(['bbb222', 'aaa111']);

    // Неизвестный столбец/направление отбрасываются молча.
    const bogus = await api(port, 'sort=;DROP&dir=sideways');
    expect(bogus.query.sort).toBe('startedAt');
    expect(bogus.query.dir).toBe('desc');
    await stop();
});

test('GET /stats/api sorts all outcomes and keeps equal score differences in storage order', async () => {
    const db = openStats(join(dir, 'data'));
    function save(id: string, winner: ApiRow['winner'], score: number[]) {
        const battle = position(waterArenaId, { '1:1': dummy() }, { '2:2': dummy() });
        battle.winner = winner;
        battle.score = score;
        db.save({ id, version: 'v1', source: 'online', initial: JSON.stringify(battle) }, battle);
    }
    save('spark', 1, [1, 4]);
    save('draw', 'draw', [2, 2]);
    save('storm-first', 0, [3, 0]);
    save('unfinished', null, [0, 0]);
    save('storm-second', 0, [5, 2]);
    db.close();

    const { port, stop } = await startServer();
    try {
        expect((await api(port, 'sort=winner')).rows.map(row => row.winner)).toEqual([0, 0, 1, 'draw', null]);
        expect((await api(port, 'sort=winner&dir=desc')).rows.map(row => row.winner)).toEqual(['draw', 1, 0, 0, null]);
        expect((await api(port, 'sort=score')).rows.map(row => row.id)).toEqual([
            'storm-first',
            'storm-second',
            'draw',
            'unfinished',
            'spark'
        ]);
        expect((await api(port, 'sort=score&dir=asc')).rows.map(row => row.id)).toEqual([
            'spark',
            'draw',
            'unfinished',
            'storm-first',
            'storm-second'
        ]);
        expect((await api(port, 'winner=0')).rows.map(row => row.winner)).toEqual([0, 0]);
        expect((await api(port, 'winner=1')).rows.map(row => row.winner)).toEqual([1]);
        expect((await api(port, 'winner=draw')).rows.map(row => row.winner)).toEqual(['draw']);
        expect((await api(port, 'winner=none')).rows.map(row => row.winner)).toEqual([null]);
    } finally {
        await stop();
    }
});
