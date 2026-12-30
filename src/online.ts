import { at } from './game/at';
import type { BattleEvent } from './game/events';
import type { Battle } from './game/main';
import {
    isForeignVersion,
    parseSnapshot,
    SNAPSHOT_VERSION,
    type CommandError,
    type CommandRequest,
    type CommandResult,
    type Snapshot
} from './protocol';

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

export type TransportError = 'disconnected' | 'pending' | 'timeout';
type SendResult =
    | (CommandResult & { ok: true; events: readonly BattleEvent[] })
    | (CommandResult & { ok: false })
    | { ok: false; errorCode: TransportError };
export type CommandOptions = { revision: number; commandId?: string };
export type ActionError = CommandError | TransportError | 'not_ready';
export type ActionResult = ({ ok: true; events: readonly BattleEvent[] } | { ok: false; errorCode: ActionError }) & {
    commandId?: string;
    requestRevision?: number;
    resultRevision?: number;
};

export function randomId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
}

// Доигранная локальная партия уходит в статистику сервера. Без связи она просто не учитывается.
export function report({ log }: Battle) {
    const body = JSON.stringify({ version: SNAPSHOT_VERSION, log });
    // keepalive: запрос дойдёт, даже если сразу после боя закрыть страницу.
    fetch('/battles', { method: 'POST', body, keepalive: true }).catch(() => {});
}

export function connect(code: string, update: (data: Snapshot | null, error?: string) => void) {
    let ws: WebSocket;
    let retry: ReturnType<typeof setTimeout>;
    let stopped = false;
    let pending: { commandId: string; finish: (result: SendResult) => void } | undefined;
    let key = localStorage.getItem('player');
    if (!key) {
        key = randomId();
        localStorage.setItem('player', key);
    }
    function fatal(message = error[4000]) {
        stopped = true;
        pending?.finish({ ok: false, errorCode: 'disconnected' });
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
            const result = data.commandResult;
            if (pending && result?.commandId === pending.commandId) {
                pending.finish(
                    result.ok ? { ...result, events: at(data.battle.log, result.revision - 1).events } : result
                );
            }
            update(data);
        });
        ws.addEventListener('close', event => {
            pending?.finish({ ok: false, errorCode: 'disconnected' });
            if (stopped) return;
            update(null, error[event.code]);
            if (!error[event.code]) retry = setTimeout(open, 1500);
        });
    }
    open();
    return {
        get pending() {
            return !!pending;
        },
        async send(request: CommandRequest): Promise<SendResult> {
            if (pending) return { ok: false, errorCode: 'pending' };
            if (ws.readyState !== WebSocket.OPEN) return { ok: false, errorCode: 'disconnected' };
            return new Promise<SendResult>(resolve => {
                const finish = (result: SendResult) => {
                    clearTimeout(timeout);
                    pending = undefined;
                    resolve(result);
                };
                const timeout = setTimeout(() => {
                    finish({ ok: false, errorCode: 'timeout' });
                    // Reconnect so a delayed reply on this socket cannot settle a later attempt.
                    ws.close();
                }, 5000);
                pending = { commandId: request.commandId, finish };
                try {
                    ws.send(JSON.stringify(request));
                } catch {
                    finish({ ok: false, errorCode: 'disconnected' });
                }
            });
        },
        close() {
            stopped = true;
            pending?.finish({ ok: false, errorCode: 'disconnected' });
            clearTimeout(retry);
            ws.close();
        }
    };
}
