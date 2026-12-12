import type { ServerWebSocket } from 'bun';
import home from './index.html';
import { newBattle, play, type Battle } from './src/game/main';

type Client = { code: string; side: number };
type Room = {
    battle: Battle;
    keys: string[];
    players: (ServerWebSocket<Client> | null)[];
    updated: number;
};
const rooms = new Map<string, Room>();
const production = process.argv.includes('--production');

function broadcast(room: Room) {
    room.updated = Date.now();
    room.players.forEach((ws, side) => ws?.send(JSON.stringify({
        code: ws.data.code, side, battle: room.battle, connected: room.players.every(Boolean),
        telegram: process.env.TELEGRAM_APP
    })));
}

const server = Bun.serve<Client>({
    port: Number(process.env.PORT ?? 8080),
    development: !production,
    routes: production ? {} : { '/': home },
    async fetch(req, server) {
        const path = new URL(req.url).pathname;
        if (path === '/ws' && server.upgrade(req, { data: { code: '', side: -1 } })) return;
        if (path === '/healthz') return new Response('ok');
        const name = path === '/' ? '/index.html' : path;
        if (/^\/[\w.-]+\.(png|js|css|woff2?|html)$/.test(name)) {
            const file = Bun.file((production ? 'dist' : 'public') + name);
            return (await file.exists()) ? new Response(file) : new Response('Not found', { status: 404 });
        }
        return new Response('Not found', { status: 404 });
    },
    websocket: {
        maxPayloadLength: 1024,
        message(ws, raw) {
            let msg;
            try { msg = JSON.parse(String(raw)); } catch { return ws.close(4000); }
            if (!ws.data.code) {
                if (typeof msg?.key !== 'string' || !/^[a-f0-9]{32}$/.test(msg.key)) return ws.close(4000);
                let code = msg.code;
                if (code === '') {
                    do { code = crypto.randomUUID().slice(0, 8).toUpperCase(); } while (rooms.has(code));
                    rooms.set(code, { battle: newBattle(), keys: [], players: [null, null], updated: Date.now() });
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
            if (room && room.players[side] === ws && room.players.every(Boolean) &&
                room.battle.turn === side && play(room.battle, msg)) broadcast(room);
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
        if (!room.players.some(Boolean) && Date.now() - room.updated > 3600_000) rooms.delete(code);
    }
}, 60_000);
console.log(`Basic Tactics: ${server.url}`);
