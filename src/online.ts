import type { Battle, Action } from './game/main';

type Snapshot = { side: number; battle: Battle; code: string; connected: boolean; telegram?: string };
export type Session = { battle: Battle; side: number | null; connected: boolean; pending: boolean };

export function turnStatus({ battle, side, connected, pending }: Session) {
    if (pending) return 'pending';
    if (side === -1) return 'connecting';
    if (battle.winner !== null) return 'finished';
    if (side !== null && !connected) return 'waiting_for_opponent';
    if (side !== null && side !== battle.turn) return 'opponent_turn';
    return 'ready';
}

const error: Record<number, string> = {
    4000: 'Ошибка подключения', 4001: 'Бой открыт в другой вкладке',
    4003: 'В комнате уже два игрока', 4004: 'Комната не найдена'
};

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
    function open() {
        ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
        ws.onopen = () => ws.send(JSON.stringify({ code, key }));
        ws.onmessage = event => {
            if (stopped) return;
            const data: Snapshot = JSON.parse(event.data);
            code = data.code;
            pending?.(data);
            update(data);
        };
        ws.onclose = event => {
            pending?.(null);
            if (stopped) return;
            update(null, error[event.code]);
            if (!error[event.code]) retry = window.setTimeout(open, 1500);
        };
    }
    open();
    return {
        get pending() { return !!pending; },
        async send(action: Action, round: number) {
            if (pending || ws.readyState !== WebSocket.OPEN) return false;
            ws.send(JSON.stringify(action));
            return new Promise<boolean>(resolve => {
                const timeout = window.setTimeout(() => pending?.(null), 5000);
                pending = data => {
                    // Presence updates can arrive before the server applies our action.
                    const next = data?.battle;
                    const applied = next && (next.round !== round || next.units[action.id].spent ||
                        (action.kind === 'move' && next.moved === action.id));
                    if (data?.connected && !applied) return;
                    clearTimeout(timeout);
                    pending = undefined;
                    resolve(!!applied);
                };
            });
        },
        close() { stopped = true; pending?.(null); clearTimeout(retry); ws.close(); }
    };
}

export function telegram() {
    const hash = new URLSearchParams(location.hash.slice(1));
    const query = new URLSearchParams(location.search);
    if (hash.has('tgWebAppVersion') || query.has('tgWebAppStartParam')) {
        const sdk = document.createElement('script');
        sdk.src = 'https://telegram.org/js/telegram-web-app.js';
        sdk.onload = () => {
            const app = (window as Window & { Telegram?: { WebApp: {
                ready(): void; expand(): void; disableVerticalSwipes?(): void;
            } } }).Telegram?.WebApp;
            app?.ready();
            app?.expand();
            app?.disableVerticalSwipes?.();
        };
        document.head.append(sdk);
    }
    return query.get('room') || query.get('tgWebAppStartParam') ||
        new URLSearchParams(hash.get('tgWebAppData') || '').get('start_param');
}
