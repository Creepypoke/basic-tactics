import type { Battle } from './game/main';
import { createPlayer } from './player';
import { isForeignVersion, parseStream } from './protocol';

export function watch(token: string, battle: Battle, refresh: (seen?: number) => void) {
    const caption = document.querySelector<HTMLElement>('#live')!;
    const replay = location.hash === '#replay';
    const player = createPlayer(battle, refresh, 'Ошибка эфира', () => {
        location.hash = 'replay';
        location.reload();
    });
    function connect() {
        const url = new URL('/stream', location.href);
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        if (token) url.searchParams.set('live', token);
        const ws = new WebSocket(url);
        let first = true;
        ws.addEventListener('message', event => {
            if (player.stopped) return;
            let log: Battle['log'] | null = null;
            let foreign = false;
            try {
                const message: unknown = JSON.parse(String(event.data));
                foreign = isForeignVersion(message);
                log = parseStream(message);
            } catch {
                // Invalid JSON fails the broadcast, like an invalid event.
            }
            if (!log) return player.fail(foreign ? 'Обновите страницу' : 'Ошибка эфира');
            caption.textContent = replay ? 'Повтор' : '● Эфир';
            const joins = first && !replay && !player.paused;
            first = false;
            player.show(log, joins ? { from: log.length } : {});
        });
        ws.addEventListener('close', event => {
            if (player.stopped) return;
            if (event.code === 4004) caption.textContent = 'Эфир не найден';
            else {
                caption.textContent = 'Связь…';
                setTimeout(connect, 1500);
            }
        });
    }
    connect();
}
