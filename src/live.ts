import { getArena } from './game/arenas';
import { play, type Battle } from './game/main';
import { parseAction } from './webmcp';

export function watch(token: string, battle: Battle, refresh: (before?: Battle) => void) {
    const pause = document.querySelector<HTMLButtonElement>('#pause')!;
    const caption = document.querySelector<HTMLElement>('#live')!;
    let commands: unknown[] = [],
        index = 0,
        initial = 0,
        paused = false,
        running = false;
    const arena = getArena(battle.arenaId);
    const replay = location.hash === '#replay';
    async function advance() {
        if (running) return;
        running = true;
        try {
            // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- The click listener can change paused while advance awaits the timer.
            while (!paused && index < commands.length) {
                // Join at the live position; only a replay shows earlier moves one by one.
                const before = index < initial ? undefined : structuredClone(battle);
                const action = parseAction(arena, commands[index]);
                if (!action || !play(battle, action)) {
                    caption.textContent = 'Ошибка эфира';
                    return;
                }
                index++;
                if (index < initial) continue;
                refresh(before);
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
            if (battle.winner !== null) return;
            caption.textContent = replay ? 'Повтор' : '● Эфир';
            commands = JSON.parse(event.data);
            if (first && !replay && !paused) initial = commands.length;
            first = false;
            void advance();
        });
        ws.addEventListener('close', event => {
            if (battle.winner !== null) return;
            if (event.code === 4004) caption.textContent = 'Эфир не найден';
            else {
                caption.textContent = 'Связь…';
                setTimeout(connect, 1500);
            }
        });
    }
    connect();
}
