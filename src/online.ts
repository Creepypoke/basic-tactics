import type { Battle, Action } from './game/main';
import { isForeignVersion, parseSnapshot, SNAPSHOT_VERSION, type Snapshot } from './protocol';

export type Session = {
    battle: Battle;
    side: number | null;
    connected: boolean;
    pending: boolean;
    spectator?: boolean;
};

export function turnStatus({ battle, side, connected, pending, spectator }: Session) {
    if (pending) return 'pending';
    if (side === -1) return 'connecting';
    if (battle.winner !== null) return 'finished';
    if (spectator) return 'spectating';
    if (side !== null && !connected) return 'waiting_for_opponent';
    if (side !== null && side !== battle.turn) return 'opponent_turn';
    return 'ready';
}

export const OUTDATED = 'Версия игры изменилась. Обновите страницу';

const error: Record<number, string> = {
    4000: 'Ошибка подключения',
    4001: 'Бой открыт в другой вкладке',
    4003: 'В комнате уже два игрока',
    4004: 'Комната не найдена'
};

// Доигранная локальная партия уходит в статистику сервера. Без связи она просто не учитывается.
export function report({ log }: Battle) {
    const body = JSON.stringify({ version: SNAPSHOT_VERSION, log });
    // keepalive: запрос дойдёт, даже если сразу после боя закрыть страницу.
    fetch('/battles', { method: 'POST', body, keepalive: true }).catch(() => {});
}

export function connect(code: string, update: (data: Snapshot | null, error?: string) => void) {
    let ws: WebSocket;
    let retry: number;
    let stopped = false;
    let pending: ((data: Snapshot | null) => void) | undefined;
    let key = localStorage.getItem('player');
    if (!key) {
        key = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
        localStorage.setItem('player', key);
    }
    function fatal(message = error[4000]) {
        stopped = true;
        pending?.(null);
        update(null, message);
        ws.close();
    }
    function open() {
        ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
        ws.addEventListener('open', () => ws.send(JSON.stringify({ code, key })));
        ws.addEventListener('message', event => {
            if (stopped) return;
            let data: Snapshot | null = null;
            let foreign = false;
            try {
                const message: unknown = JSON.parse(String(event.data));
                foreign = isForeignVersion(message);
                data = parseSnapshot(message);
            } catch {
                // Invalid JSON makes the game incompatible for this client, like a null snapshot.
            }
            if (!data) return fatal(foreign ? OUTDATED : undefined);
            code = data.code;
            pending?.(data);
            update(data);
        });
        ws.addEventListener('close', event => {
            pending?.(null);
            if (stopped) return;
            update(null, error[event.code]);
            if (!error[event.code]) retry = window.setTimeout(open, 1500);
        });
    }
    open();
    return {
        get pending() {
            return !!pending;
        },
        async send(action: Action, logLength: number) {
            if (pending || ws.readyState !== WebSocket.OPEN) return false;
            ws.send(JSON.stringify(action));
            return new Promise<boolean>(resolve => {
                const timeout = window.setTimeout(() => pending?.(null), 5000);
                pending = data => {
                    // Presence updates can arrive before the server applies our action.
                    const entry = data?.battle.log[logLength];
                    const applied =
                        entry &&
                        entry.action.kind === action.kind &&
                        (entry.action.kind === 'ready' || (action.kind !== 'ready' && entry.action.id === action.id));
                    if (data?.connected && !applied) return;
                    clearTimeout(timeout);
                    pending = undefined;
                    resolve(!!applied);
                };
            });
        },
        close() {
            stopped = true;
            pending?.(null);
            clearTimeout(retry);
            ws.close();
        }
    };
}
