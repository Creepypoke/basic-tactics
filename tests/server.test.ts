import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyEvent } from '../src/game/events';
import { canReady, newBattle, play, selectable, targets, type Action, type Battle } from '../src/game/main';
import { parseSnapshot, parseStream, type CommandRequest, type Snapshot } from '../src/protocol';
import { openStats } from '../src/stats';

const key = '0123456789abcdef0123456789abcdef';
const guestKey = 'fedcba9876543210fedcba9876543210';

let port = 0;
let dataDir = '';
let stop: (() => Promise<void>) | undefined;

beforeAll(async () => {
    // Port 0 asks the OS for a free port so the test cannot clash with a running game.
    process.env.PORT = '0';
    // The server must not write test battles into the developer's own data directory.
    dataDir = await mkdtemp(join(tmpdir(), 'basic-tactics-'));
    process.env.DATA_DIR = dataDir;
    process.env.APP_VERSION = 'test-commit';
    const { server } = await import('../server');
    port = Number(server.url.port);
    stop = () => server.stop(true);
});

afterAll(async () => {
    await stop?.();
    await rm(dataDir, { recursive: true, force: true });
});

function connect(): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
        ws.addEventListener('open', () => resolve(ws), { once: true });
        ws.addEventListener('error', () => reject(ws), { once: true });
    });
}

function nextSnapshot(ws: WebSocket, commandId?: string): Promise<Snapshot | null> {
    return new Promise(resolve => {
        const receive = (event: MessageEvent) => {
            const snapshot = parseSnapshot(JSON.parse(String(event.data)));
            if (snapshot && commandId !== undefined && snapshot.commandResult?.commandId !== commandId) return;
            ws.removeEventListener('message', receive);
            resolve(snapshot);
        };
        ws.addEventListener('message', receive);
    });
}

async function openRoom() {
    const host = await connect();
    const room = await exchange(host, { code: '', key });
    if (!room) throw new Error('Сервер не прислал снимок комнаты');
    const joined = nextSnapshot(host);
    const guest = await connect();
    await exchange(guest, { code: room.code, key: guestKey });
    await joined;
    return { host, guest, code: room.code };
}

function exchange(ws: WebSocket, message: { code: string; key: string } | CommandRequest) {
    const reply = nextSnapshot(ws, 'commandId' in message ? message.commandId : undefined);
    ws.send(JSON.stringify(message));
    return reply;
}

test('NET-01: the player receives a confirmation for the submitted command', async () => {
    const { host, guest } = await openRoom();
    try {
        const reply = await exchange(host, {
            commandId: 'deploy-0',
            revision: 0,
            action: { kind: 'deploy', id: 0, cell: 36 }
        });
        expect(reply).toMatchObject({
            commandResult: { commandId: 'deploy-0', revision: 1, ok: true },
            battle: { log: [{ action: { kind: 'deploy', id: 0, cell: 36 } }] }
        });
    } finally {
        host.close();
        guest.close();
    }
}, 500);

test('NET-01: a stale command is rejected with the current state even if the action is now legal', async () => {
    const { host, guest } = await openRoom();
    try {
        const stale: CommandRequest = {
            commandId: 'stale-deploy',
            revision: 0,
            action: { kind: 'deploy', id: 4, cell: 44 }
        };
        // The guest receives the host's broadcast before the reply to its own command.
        const rejection = nextSnapshot(guest, stale.commandId);
        await exchange(host, { commandId: 'deploy-0', revision: 0, action: { kind: 'deploy', id: 0, cell: 36 } });
        guest.send(JSON.stringify(stale));
        const reply = await rejection;
        expect(reply?.commandResult).toEqual({
            commandId: 'stale-deploy',
            revision: 1,
            ok: false,
            errorCode: 'stale_revision'
        });
        expect(reply?.battle.log).toHaveLength(1);
        expect(reply?.battle.units[4].cell).toBe(-1);
    } finally {
        host.close();
        guest.close();
    }
});

test('NET-01: reconnecting and repeating a command returns its original result without another action', async () => {
    const { host, guest, code } = await openRoom();
    const command: CommandRequest = { commandId: 'original', revision: 0, action: { kind: 'deploy', id: 0, cell: 36 } };
    const accepted = await exchange(host, command);
    await exchange(guest, { commandId: 'original', revision: 1, action: { kind: 'deploy', id: 4, cell: 44 } });
    const resumed = await connect();
    try {
        await exchange(resumed, { code, key });
        const replay = await exchange(resumed, command);
        expect(accepted?.commandResult).toEqual({ commandId: 'original', revision: 1, ok: true });
        expect(replay?.commandResult).toEqual(accepted?.commandResult);
        expect(replay?.battle.log).toHaveLength(2);
        const conflict = await exchange(resumed, {
            ...command,
            revision: 2,
            action: { kind: 'deploy', id: 1, cell: 37 }
        });
        expect(conflict?.commandResult).toEqual({
            commandId: 'original',
            revision: 2,
            ok: false,
            errorCode: 'command_id_conflict'
        });
        expect(conflict?.battle.log).toHaveLength(2);
    } finally {
        host.close();
        guest.close();
        resumed.close();
    }
});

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

// Deploys everyone, then skips every activation: nobody holds the beacon, so the battle ends in a 0:0 draw.
function passive(battle: Battle): Action {
    if (canReady(battle)) return { kind: 'ready' };
    const unit = battle.units.find(u => selectable(battle, u));
    if (!unit) throw new Error('Некем ходить');
    if (battle.round) return { kind: 'end', id: unit.id };
    const cell = [...targets(battle, unit, 'deploy')][0];
    return { kind: 'deploy', id: unit.id, cell };
}

test('the server stores an unfinished battle after each command and its result at the end', async () => {
    const stats = openStats(dataDir);
    const known = new Set(stats.battles().map(({ id }) => id));
    const added = () => stats.battles().filter(({ id }) => !known.has(id));

    const host = await connect();
    host.send(JSON.stringify({ code: '', key }));
    const room = await nextSnapshot(host);
    if (!room) throw new Error('Сервер не прислал распознанный снимок');
    const joined = nextSnapshot(host);
    const guest = await connect();
    guest.send(JSON.stringify({ code: room.code, key: guestKey }));
    await joined;
    // A room without commands is not a battle yet.
    expect(added()).toEqual([]);

    let { battle } = room;
    const step = async () => {
        const update = nextSnapshot(host);
        (battle.turn === 0 ? host : guest).send(JSON.stringify(passive(battle)));
        const next = await update;
        if (!next) throw new Error('Сервер не прислал распознанный снимок');
        battle = next.battle;
    };

    await step();
    expect(added()).toMatchObject([
        { version: 'test-commit', source: 'online', round: 0, score: [0, 0], winner: null }
    ]);
    expect(added()[0].log).toEqual(battle.log);

    while (battle.winner === null) await step();
    const stored = added();
    expect(stored).toMatchObject([{ round: 5, score: [0, 0], winner: 'draw' }]);
    expect(JSON.stringify(stored)).not.toContain(key);
    expect(JSON.stringify(stored)).not.toContain(room.code);

    // ADR 0002: the stored events alone restore the battle, whatever the current rules and squads are.
    const { initial, log } = stored[0];
    for (const entry of log) for (const event of entry.events) applyEvent(initial, event);
    expect({ ...initial, log }).toEqual(battle);

    // VIEW-01: the same record is served as a replay without anything that gives access to the room.
    const response = await fetch(`http://127.0.0.1:${port}/battles/${stored[0].id}`);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ version: 1, log, score: [0, 0], winner: 'draw' });
    for (const secret of [key, guestKey, room.code, room.watch]) expect(text).not.toContain(secret);
    expect((await fetch(`http://127.0.0.1:${port}/battles/unknown`)).status).toBe(404);

    stats.close();
    host.close();
    guest.close();
});

function post(body: unknown) {
    return fetch(`http://127.0.0.1:${port}/battles`, { method: 'POST', body: JSON.stringify(body) });
}

test('the server stores a finished local battle only if replaying its commands gives the same journal', async () => {
    const stats = openStats(dataDir);
    const before = stats.battles().length;
    const battle = newBattle();
    while (battle.winner === null) play(battle, passive(battle));
    const { log } = battle;

    const forged = structuredClone(log);
    forged[forged.length - 1].events.pop();
    forged[forged.length - 1].events.push({ kind: 'BattleEnded', winner: 0 });
    const rejected = [
        null,
        { version: 2, log },
        { version: 1, log: [] },
        { version: 1, log: log.slice(0, -1) },
        { version: 1, log: [...log, log[0]] },
        { version: 1, log: forged }
    ];
    for (const body of rejected) expect((await post(body)).status).toBe(400);
    expect((await fetch(`http://127.0.0.1:${port}/battles`, { method: 'POST', body: '{' })).status).toBe(400);
    expect(stats.battles()).toHaveLength(before);

    expect((await post({ version: 1, log })).status).toBe(204);
    const stored = stats.battles().slice(before);
    expect(stored).toMatchObject([
        { version: 'test-commit', source: 'local', round: 5, score: [0, 0], winner: 'draw' }
    ]);
    expect(stored[0].log).toEqual(log);
    stats.close();
});

test('VIEW-01: the server publishes the agent guide as UTF-8 text', async () => {
    const response = await fetch(`http://127.0.0.1:${port}/agent.txt`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain;charset=utf-8');
    const body = await response.text();
    expect(body).toContain('Как начать');
    expect(body).toContain('tactics_state');
});

function sendUpdate(body: string) {
    return fetch(`http://127.0.0.1:${port}/telegram`, { method: 'POST', body });
}

function sendMessage(text: string) {
    return sendUpdate(JSON.stringify({ update_id: 1, message: { chat: { id: 42 }, text } }));
}

test('VIEW-01: the bot answers /start with a button that opens the Mini App', async () => {
    const previous = process.env.TELEGRAM_APP;
    try {
        process.env.TELEGRAM_APP = 'my_bot';
        for (const text of ['/start', '/start payload', '/start@my_bot']) {
            const response = await sendMessage(text);
            expect(response.status).toBe(200);
            // Telegram runs the method from a webhook response only if the body is declared as JSON.
            expect(response.headers.get('content-type')).toContain('application/json');
            expect(await response.json()).toMatchObject({
                method: 'sendMessage',
                chat_id: 42,
                reply_markup: { inline_keyboard: [[{ url: 'https://t.me/my_bot?startapp' }]] }
            });
        }

        // Telegram redelivers an update until it gets a 2xx status, so ignored updates still succeed.
        const ignored = [
            sendMessage('привет'),
            sendMessage('/started'),
            sendUpdate('{"update_id":1}'),
            sendUpdate('null'),
            sendUpdate('{')
        ];
        for (const response of await Promise.all(ignored)) {
            expect(response.status).toBe(204);
            expect(await response.text()).toBe('');
        }

        delete process.env.TELEGRAM_APP;
        expect((await sendMessage('/start')).status).toBe(204);
    } finally {
        if (previous === undefined) delete process.env.TELEGRAM_APP;
        else process.env.TELEGRAM_APP = previous;
    }
});
