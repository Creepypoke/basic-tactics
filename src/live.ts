import { play, type Battle } from './game/main';
import { parseAction } from './webmcp';

export function watch(token: string, battle: Battle, refresh: (before?: Battle) => void) {
    const pause = document.querySelector<HTMLButtonElement>('#pause')!;
    const caption = document.querySelector<HTMLElement>('#live')!;
    let commands: unknown[] = [], index = 0, initial = 0, paused = false, running = false;
    const replay = location.hash === '#replay';
    async function advance() {
        if (running) return;
        running = true;
        try {
            while (!paused && index < commands.length) {
                // Join at the live position; only a replay shows earlier moves one by one.
                const before = index < initial ? undefined : structuredClone(battle);
                const action = parseAction(commands[index]);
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
                    pause.onclick = () => {
                        location.hash = 'replay';
                        location.reload();
                    };
                    return;
                }
                await new Promise(resolve => setTimeout(resolve, battle.moved !== null ? 900 : 1300));
            }
        } finally {
            running = false;
        }
    }
    pause.onclick = () => {
        paused = !paused;
        pause.textContent = paused ? 'Продолжить' : 'Пауза';
        if (!paused) void advance();
    };
    function connect() {
        const url = new URL('/stream', location.href);
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
        if (token) url.searchParams.set('live', token);
        const ws = new WebSocket(url);
        let first = true;
        ws.onmessage = event => {
            if (battle.winner !== null) return;
            caption.textContent = replay ? 'Повтор' : '● Эфир';
            commands = JSON.parse(event.data);
            if (first && !replay && !paused) initial = commands.length;
            first = false;
            void advance();
        };
        ws.onclose = event => {
            if (battle.winner !== null) return;
            if (event.code === 4004) caption.textContent = 'Эфир не найден';
            else {
                caption.textContent = 'Связь…';
                setTimeout(connect, 1500);
            }
        };
    }
    connect();
}
