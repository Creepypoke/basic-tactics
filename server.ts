import type { ServerWebSocket } from 'bun';
import home from './index.html';
import statsHtml from './stats.html';
import { newBattle, play, type Battle } from './src/game/main';
import { parseCommand, parseJoin, parseStream, SNAPSHOT_VERSION } from './src/protocol';
import { staticResponse } from './src/static';
import { dataDir, gameVersion, openStats, type Game } from './src/stats';
import { statsResponse } from './src/stats-page';

type Client = { code: string; side: number };
type Room = {
    battle: Battle;
    game: Game;
    watch: string;
    keys: string[];
    players: (ServerWebSocket<Client> | null)[];
    updated: number;
};
const rooms = new Map<string, Room>();
const streams = new Map<string, Room>();
const production = process.argv.includes('--production');
// Недоступный каталог данных останавливает запуск: иначе партии терялись бы незаметно.
const stats = openStats(dataDir());
const version = gameVersion();

// Вызывать до первой команды: здесь запоминается начальное состояние партии.
const newGame = (source: Game['source'], battle: Battle): Game => ({
    id: crypto.randomUUID(),
    version,
    source,
    initial: JSON.stringify(battle)
});

// Сетевая партия попадает в базу с первой командой. Сбой записи не должен прерывать игру.
function save(game: Game, battle: Battle) {
    try {
        stats.save(game, battle);
    } catch (error) {
        console.error('Не удалось сохранить партию:', error);
    }
}

// Локальную партию сервер не видел, поэтому переигрывает её команды и сверяет результат с присланным журналом.
// Так отсеиваются и подделки, и партии, сыгранные на другой версии правил.
async function saveLocal(req: Request) {
    const log = parseStream(await req.json().catch(() => null));
    const battle = newBattle();
    const game = newGame('local', battle);
    const legal = log?.every(entry => {
        const action = parseCommand(entry.action);
        return action !== null && play(battle, action);
    });
    if (!legal || battle.winner === null || !Bun.deepEquals(battle.log, log))
        return new Response('Bad battle', { status: 400 });
    save(game, battle);
    return new Response(null, { status: 204 });
}

function journal(room: Room) {
    return JSON.stringify({ version: SNAPSHOT_VERSION, log: room.battle.log });
}

function broadcast(room: Room) {
    room.updated = Date.now();
    room.players.forEach((ws, side) =>
        ws?.send(
            JSON.stringify({
                version: SNAPSHOT_VERSION,
                code: ws.data.code,
                side,
                battle: room.battle,
                connected: room.players.every(Boolean),
                watch: room.watch,
                telegram: process.env.TELEGRAM_APP
            })
        )
    );
    if (server.subscriberCount(room.watch)) server.publish(room.watch, journal(room));
}

export const server = Bun.serve<Client>({
    port: Number(process.env.PORT ?? 8080),
    development: !production,
    // Самый большой запрос — журнал локальной партии, десятки килобайт.
    maxRequestBodySize: 256 * 1024,
    routes: production ? {} : { '/': home, '/stats': statsHtml },
    async fetch(req, listener) {
        const url = new URL(req.url),
            path = url.pathname;
        if (path === '/stream') {
            const watch = url.searchParams.get('live') ?? '';
            if (listener.upgrade(req, { data: { code: watch, side: -2 } })) return undefined;
        }
        if (path === '/ws' && listener.upgrade(req, { data: { code: '', side: -1 } })) return undefined;
        if (path === '/battles' && req.method === 'POST') return saveLocal(req);
        if (path.startsWith('/battles/') && req.method === 'GET') {
            const replay = stats.replay(path.slice('/battles/'.length));
            // Недоигранная партия может продолжиться, поэтому ответ не кэшируется.
            const headers = { 'Cache-Control': 'no-cache' };
            return replay ? Response.json(replay, { headers }) : new Response('Not found', { status: 404 });
        }
        if (path === '/stats' && production) return staticResponse('/stats.html', req);
        if (path === '/stats/api') return statsResponse(stats.battleMetadata(), url.searchParams, version);
        if (path === '/healthz') return new Response('ok');
        return staticResponse(path, req, production ? 'dist' : 'public');
    },
    websocket: {
        maxPayloadLength: 1024,
        open(ws) {
            if (ws.data.side !== -2) return;
            const room = streams.get(ws.data.code);
            if (!room) return ws.close(4004);
            ws.subscribe(room.watch);
            ws.send(journal(room));
        },
        message(ws, raw) {
            if (ws.data.side === -2) return;
            let msg: unknown;
            try {
                msg = JSON.parse(String(raw));
            } catch {
                return ws.close(4000);
            }
            if (!ws.data.code) {
                const join = parseJoin(msg);
                if (!join) return ws.close(4000);
                let code = join.code;
                if (code === '') {
                    do {
                        code = crypto.randomUUID().slice(0, 8).toUpperCase();
                    } while (rooms.has(code));
                    const battle = newBattle();
                    const room: Room = {
                        battle,
                        // Свой id: код комнаты и ссылка для зрителей дают доступ к партии, в базе их нет.
                        game: newGame('online', battle),
                        watch: crypto.randomUUID(),
                        keys: [],
                        players: [null, null],
                        updated: Date.now()
                    };
                    rooms.set(code, room);
                    streams.set(room.watch, room);
                }
                const room = rooms.get(code);
                if (!room) return ws.close(4004);
                let side = room.keys.indexOf(join.key);
                if (side === -1) {
                    if (room.keys.length === 2) return ws.close(4003);
                    side = room.keys.push(join.key) - 1;
                }
                ws.data = { code, side };
                const old = room.players[side];
                room.players[side] = ws;
                old?.close(4001);
                broadcast(room);
                return;
            }
            const { code, side } = ws.data;
            const room = rooms.get(code);
            const action = parseCommand(msg);
            if (
                action &&
                room &&
                room.players[side] === ws &&
                room.players.every(Boolean) &&
                room.battle.turn === side &&
                play(room.battle, action)
            ) {
                save(room.game, room.battle);
                broadcast(room);
            }
        },
        close(ws) {
            const { code, side } = ws.data;
            const room = rooms.get(code);
            if (room && room.players[side] === ws) {
                room.players[side] = null;
                broadcast(room);
            }
        }
    }
});

// При импорте из тестов сервер стартует, но без интервала очистки и лога.
if (import.meta.main) {
    setInterval(() => {
        for (const [code, room] of rooms) {
            if (!room.players.some(Boolean) && Date.now() - room.updated > 3600_000) {
                rooms.delete(code);
                streams.delete(room.watch);
            }
        }
    }, 60_000);
    console.log(`Basic Tactics: ${server.url}`);
}
