import type { ServerWebSocket } from 'bun';
import home from './index.html';
import { newBattle, play, type Battle } from './src/game/main';
import { coordinate } from './src/game/map';

type Client = { code: string; side: number };
type Room = {
    battle: Battle;
    watch: string;
    keys: string[];
    players: (ServerWebSocket<Client> | null)[];
    updated: number;
};
const rooms = new Map<string, Room>();
const streams = new Map<string, Room>();
const production = process.argv.includes('--production');

function commands({ battle }: Room) {
    return JSON.stringify(
        battle.log
            .filter(e => e.kind !== 'flag')
            .map(e => {
                if (e.kind === 'ready') return { kind: e.kind };
                const cell = e.kind === 'end' ? undefined : coordinate('to' in e ? e.to : e.cell);
                return { kind: e.kind, id: e.id, cell };
            })
    );
}

function broadcast(room: Room) {
    room.updated = Date.now();
    room.players.forEach((ws, side) =>
        ws?.send(
            JSON.stringify({
                code: ws.data.code,
                side,
                battle: room.battle,
                connected: room.players.every(Boolean),
                watch: room.watch,
                telegram: process.env.TELEGRAM_APP
            })
        )
    );
    if (server.subscriberCount(room.watch)) server.publish(room.watch, commands(room));
}

const server = Bun.serve<Client>({
    port: Number(process.env.PORT ?? 8080),
    development: !production,
    routes: production ? {} : { '/': home },
    async fetch(req, listener) {
        const url = new URL(req.url),
            path = url.pathname;
        if (path === '/stream') {
            const watch = url.searchParams.get('live') ?? '';
            if (listener.upgrade(req, { data: { code: watch, side: -2 } })) return undefined;
        }
        if (path === '/ws' && listener.upgrade(req, { data: { code: '', side: -1 } })) return undefined;
        if (path === '/healthz') return new Response('ok');
        const name = path === '/' ? '/index.html' : path;
        if (/^\/([\w.-]+\/)*[\w.-]+\.(png|js|css|woff2?|html|tmj)$/.test(name)) {
            const file = Bun.file((production ? 'dist' : 'public') + name);
            return (await file.exists()) ? new Response(file) : new Response('Not found', { status: 404 });
        }
        return new Response('Not found', { status: 404 });
    },
    websocket: {
        maxPayloadLength: 1024,
        open(ws) {
            if (ws.data.side !== -2) return;
            const room = streams.get(ws.data.code);
            if (!room) return ws.close(4004);
            ws.subscribe(room.watch);
            ws.send(commands(room));
        },
        message(ws, raw) {
            if (ws.data.side === -2) return;
            let msg;
            try {
                msg = JSON.parse(String(raw));
            } catch {
                return ws.close(4000);
            }
            if (!ws.data.code) {
                if (typeof msg?.key !== 'string' || !/^[a-f0-9]{32}$/.test(msg.key)) return ws.close(4000);
                let code = msg.code;
                if (code === '') {
                    do {
                        code = crypto.randomUUID().slice(0, 8).toUpperCase();
                    } while (rooms.has(code));
                    const room: Room = {
                        battle: newBattle(),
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
                let side = room.keys.indexOf(msg.key);
                if (side === -1) {
                    if (room.keys.length === 2) return ws.close(4003);
                    side = room.keys.push(msg.key) - 1;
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
            if (
                room &&
                room.players[side] === ws &&
                room.players.every(Boolean) &&
                room.battle.turn === side &&
                play(room.battle, msg)
            )
                broadcast(room);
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

setInterval(() => {
    for (const [code, room] of rooms) {
        if (!room.players.some(Boolean) && Date.now() - room.updated > 3600_000) {
            rooms.delete(code);
            streams.delete(room.watch);
        }
    }
}, 60_000);
console.log(`Basic Tactics: ${server.url}`);
