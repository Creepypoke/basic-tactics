import { at } from './game/at';
import { applyEvent } from './game/events';
import type { Battle } from './game/main';

type Entry = Battle['log'][number];

// Показ записей журнала по одной: общий для эфира и повтора. Ходы не пересчитываются (ADR 0002).
export function createPlayer(battle: Battle, refresh: (seen?: number) => void, failure: string, repeat: () => void) {
    const pause = document.querySelector<HTMLButtonElement>('#pause')!;
    const caption = document.querySelector<HTMLElement>('#live')!;
    let entries: Entry[] = [],
        index = 0,
        skip = 0,
        paused = false,
        running = false,
        complete = false,
        stopped = false;

    function fail(text: string) {
        stopped = true;
        caption.textContent = text;
    }
    function finish(text: string) {
        stopped = true;
        caption.textContent = text;
        pause.textContent = 'Повтор';
        // Сброс обязателен: finish() возможен и на паузе, иконка не должна остаться.
        pause.className = '';
        pause.removeEventListener('click', togglePause);
        pause.addEventListener('click', repeat);
    }
    async function advance() {
        if (running || stopped) return;
        running = true;
        try {
            // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- The click listener can change paused while advance awaits the timer.
            while (!paused && index < entries.length) {
                // Join at the live position; only a replay shows earlier moves one by one.
                const seen = index < skip ? undefined : battle.log.length;
                try {
                    const entry = at(entries, index);
                    battle.log.push(entry);
                    for (const event of entry.events) applyEvent(battle, event);
                } catch {
                    return fail(failure);
                }
                index++;
                if (index < skip) continue;
                refresh(seen);
                if (battle.winner !== null) return finish('Бой завершён');
                await new Promise(resolve => setTimeout(resolve, battle.moved !== null ? 900 : 1300));
            }
            if (complete && index === entries.length) finish('Не доиграна');
        } finally {
            running = false;
        }
    }
    function togglePause() {
        paused = !paused;
        pause.textContent = paused ? 'Продолжить' : 'Пауза';
        pause.className = paused ? 'paused' : '';
        if (!paused) void advance();
    }
    pause.addEventListener('click', togglePause);

    return {
        get stopped() {
            return stopped;
        },
        get paused() {
            return paused;
        },
        fail,
        // `from` — с какой записи показывать ходы по одному; `complete` — новых записей не будет.
        show(log: Entry[], options: { from?: number; complete?: boolean } = {}) {
            entries = log;
            skip = options.from ?? skip;
            complete = options.complete ?? false;
            void advance();
        }
    };
}
