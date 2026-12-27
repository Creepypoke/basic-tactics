import { afterAll, beforeAll, expect, test } from 'bun:test';
import { targets } from '../src/game/main';
import { parseSnapshot, parseStream, type Snapshot } from '../src/protocol';

const key = '0123456789abcdef0123456789abcdef';
const guestKey = 'fedcba9876543210fedcba9876543210';

let port = 0;
let stop: (() => Promise<void>) | undefined;

beforeAll(async () => {
    // Port 0 asks the OS for a free port so the test cannot clash with a running game.
    process.env.PORT = '0';
    const { server } = await import('../server');
    port = Number(server.url.port);
    stop = () => server.stop(true);
});

afterAll(async () => {
    await stop?.();
});

function connect(): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
        ws.addEventListener('open', () => resolve(ws), { once: true });
        ws.addEventListener('error', () => reject(ws), { once: true });
    });
}

function nextSnapshot(ws: WebSocket): Promise<Snapshot | null> {
    return new Promise(resolve =>
        ws.addEventListener('message', event => resolve(parseSnapshot(JSON.parse(String(event.data)))), { once: true })
    );
}

test('the server sends players a snapshot of the current format version', async () => {
    const host = await connect();
    host.send(JSON.stringify({ code: '', key }));
    const first = await nextSnapshot(host);
    expect(first?.version).toBe(1);
    expect(first?.side).toBe(0);
    if (!first) throw new Error('Сервер не прислал распознанный снимок');
    expect(first.code).toHaveLength(8);

    // The host listener goes up before the guest joins: the join broadcast arrives first.
    const update = nextSnapshot(host);
    const guest = await connect();
    guest.send(JSON.stringify({ code: first.code, key: guestKey }));
    const joined = await nextSnapshot(guest);
    expect(joined?.version).toBe(1);
    expect(joined?.side).toBe(1);

    // The host gets the broadcast about the joined guest: both players are present.
    const hostUpdate = await update;
    expect(hostUpdate?.version).toBe(1);
    expect(hostUpdate?.connected).toBe(true);

    host.close();
    guest.close();
});

test('VIEW-01: the server sends viewers a versioned journal on join and after a command', async () => {
    const host = await connect();
    host.send(JSON.stringify({ code: '', key }));
    const room = await nextSnapshot(host);
    if (!room) throw new Error('Сервер не прислал распознанный снимок');

    const messages: unknown[] = [];
    let arrived: (() => void) | undefined;
    // The first message can come together with the open event, so the listener goes up before it.
    const viewer = new WebSocket(`ws://127.0.0.1:${port}/stream?live=${room.watch}`);
    viewer.addEventListener('message', event => {
        messages.push(JSON.parse(String(event.data)));
        arrived?.();
    });
    const received = (count: number) =>
        new Promise<void>(resolve => {
            arrived = () => {
                if (messages.length >= count) resolve();
            };
            arrived();
        });
    await received(1);
    expect(messages[0]).toEqual({ version: 1, log: [] });

    const guest = await connect();
    guest.send(JSON.stringify({ code: room.code, key: guestKey }));
    await received(2);
    const unit = room.battle.units.find(({ side }) => side === room.battle.turn);
    const cell = unit && [...targets(room.battle, unit, 'deploy')][0];
    if (!unit || cell === undefined) throw new Error('Нет доступной высадки');
    const active = room.battle.turn === 0 ? host : guest;
    active.send(JSON.stringify({ kind: 'deploy', id: unit.id, cell }));
    await received(3);
    expect(messages[2]).toMatchObject({ version: 1 });
    expect(parseStream(messages[2])).toHaveLength(1);

    viewer.close();
    host.close();
    guest.close();
});
