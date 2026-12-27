import { afterAll, beforeAll, expect, test } from 'bun:test';
import { parseSnapshot, type Snapshot } from '../src/protocol';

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
