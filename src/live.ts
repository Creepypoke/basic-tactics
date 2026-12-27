import { at } from './game/at';
import { applyEvent } from './game/events';
import type { Battle } from './game/main';
import { isForeignVersion, parseStream } from './protocol';

type Entry = Battle['log'][number];

export function watch(token: string, battle: Battle, refresh: (seen?: number) => void) {
    const pause = document.querySelector<HTMLButtonElement>('#pause')!;
    const caption = document.querySelector<HTMLElement>('#live')!;
    let entries: Entry[] = [],
        index = 0,
        initial = 0,
        paused = false,
        running = false,
        failed = false;
    const replay = location.hash === '#replay';
    async function advance() {
        if (running || failed) return;
        running = true;
        try {
            // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- The click listener can change paused while advance awaits the timer.
            while (!paused && index < entries.length) {
                // Join at the live position; only a replay shows earlier moves one by one.
                const seen = index < initial ? undefined : battle.log.length;
                try {
                    const entry = at(entries, index);
                    battle.log.push(entry);
                    for (const event of entry.events) applyEvent(battle, event);
                } catch {
                    failed = true;
                    caption.textContent = 'Ошибка эфира';
                    return;
                }
                index++;
                if (index < initial) continue;
                refresh(seen);
                if (battle.winner !== null) {
                    caption.textContent = 'Бой завершён';
                    pause.textContent = 'Повтор';
                    pause.removeEventListener('click', togglePause);
                    pause.addEventListener('click', () => {
                        location.hash = 'replay';
                        location.reload();
                    });
                    return;
                }
                await new Promise(resolve => setTimeout(resolve, battle.moved !== null ? 900 : 1300));
            }
        } finally {
            running = false;
        }
    }
    function togglePause() {
        paused = !paused;
        pause.textContent = paused ? 'Продолжить' : 'Пауза';
        if (!paused) void advance();
    }
    pause.addEventListener('click', togglePause);
    function connect() {
        const url = new URL('/stream', location.href);
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        if (token) url.searchParams.set('live', token);
        const ws = new WebSocket(url);
        let first = true;
        ws.addEventListener('message', event => {
            if (failed || battle.winner !== null) return;
            let log: Battle['log'] | null = null;
            let foreign = false;
            try {
                const message: unknown = JSON.parse(String(event.data));
                foreign = isForeignVersion(message);
                log = parseStream(message);
            } catch {
                // Invalid JSON fails the broadcast, like an invalid event.
            }
            if (!log) {
                failed = true;
                caption.textContent = foreign ? 'Обновите страницу' : 'Ошибка эфира';
                return;
            }
            caption.textContent = replay ? 'Повтор' : '● Эфир';
            entries = log;
            if (first && !replay && !paused) initial = entries.length;
            first = false;
            void advance();
        });
        ws.addEventListener('close', event => {
            if (failed || battle.winner !== null) return;
            if (event.code === 4004) caption.textContent = 'Эфир не найден';
            else {
                caption.textContent = 'Связь…';
                setTimeout(connect, 1500);
            }
        });
    }
    connect();
}
