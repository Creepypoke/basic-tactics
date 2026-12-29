import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { position, waterArenaId, dummy } from './setup';
import { openStats } from '../src/stats';

// Сервер кэширует DATA_DIR на процесс, поэтому каждый тест импортирует server
// с уникальным query-суффиксом и получает свой экземпляр со своим каталогом.
let dir = '';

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
    const mod = await import(`../server?test=${Math.random()}`);
    const port = Number((mod.server as { url: URL }).url.port);
    return { port, stop: () => (mod.server as { stop: (c: boolean) => Promise<void> }).stop(true) };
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
    const res = await fetch(`http://127.0.0.1:${port}/stats/api`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data.rows)).toBe(true);
    expect(data.rows).toHaveLength(1);
    expect(data.rows[0].version).toBe('v9');
    expect(data.query.sort).toBe('startedAt');
    expect(data.query.dir).toBe('desc');
    await stop();
});

test('GET /stats/api filters by source and winner, sorts by requested column', async () => {
    const db = openStats(join(dir, 'data'));
    const save = (source: 'online' | 'local', version: string) => {
        const b = position(waterArenaId, { '1:1': dummy() }, { '2:2': dummy() });
        db.save({ id: crypto.randomUUID(), version, source, initial: JSON.stringify(b) }, b);
    };
    save('online', 'aaa111');
    save('local', 'bbb222');
    db.close();

    const { port, stop } = await startServer();
    const get = async (qs: string) => (await fetch(`http://127.0.0.1:${port}/stats/api?${qs}`)).json();

    const onlyLocal = await get('source=local');
    expect(onlyLocal.rows).toHaveLength(1);
    expect(onlyLocal.rows[0].version).toBe('bbb222');

    const sortedAsc = await get('sort=version&dir=asc');
    expect(sortedAsc.rows.map((r: { version: string }) => r.version)).toEqual(['aaa111', 'bbb222']);

    const sortedDesc = await get('sort=version&dir=desc');
    expect(sortedDesc.rows.map((r: { version: string }) => r.version)).toEqual(['bbb222', 'aaa111']);

    // Неизвестный столбец/направление отбрасываются молча.
    const bogus = await get('sort=;DROP&dir=sideways');
    expect(bogus.query.sort).toBe('startedAt');
    expect(bogus.query.dir).toBe('desc');
    await stop();
});
