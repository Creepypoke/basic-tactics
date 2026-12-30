import { afterEach, beforeEach, expect, test } from 'bun:test';
import { getArena, getArenaMap } from '../src/game/arenas';
import { play, type Battle } from '../src/game/main';
import { getSkill, skills } from '../src/game/skills';
import { journalContent } from '../src/journal';
import { createPlayer } from '../src/player';
import { readReplay } from '../src/replay';
import { cellAt, dummy, position, waterArenaId } from './setup';

const originalSkills = { ...skills };
const originalQuery = Object.getOwnPropertyDescriptor(globalThis, 'document');
const caption = { textContent: '' };
let pause = Object.assign(new EventTarget(), { textContent: '', className: '' });

beforeEach(() => {
    caption.textContent = '';
    pause = Object.assign(new EventTarget(), { textContent: '', className: '' });
    Object.defineProperty(globalThis, 'document', {
        configurable: true,
        value: { querySelector: (selector: string) => (selector === '#pause' ? pause : caption) }
    });
});

afterEach(() => {
    for (const key of Object.keys(skills)) delete skills[key];
    Object.assign(skills, originalSkills);
    if (originalQuery) Object.defineProperty(globalThis, 'document', originalQuery);
    else Reflect.deleteProperty(globalThis, 'document');
});

// Storm rams the only enemy into the water: 3 damage destroys it.
function ramming() {
    const battle = position(waterArenaId, { '1:2': dummy({ readyAt: 1 }) }, { '2:2': dummy({ hp: 3 }) });
    const initial = structuredClone(battle);
    if (!play(battle, { kind: 'skill', id: 0, cell: cellAt(battle, '2:2') })) throw new Error('Таран отклонён');
    return { battle, initial };
}

function record({ battle, initial }: { battle: Battle; initial: Battle }) {
    return {
        version: 1,
        map: getArenaMap(waterArenaId),
        skills: { ram: { name: 'Старый таран', text: 'Старое описание', range: 1 } },
        initial,
        log: battle.log,
        score: battle.score,
        winner: battle.winner
    };
}

test('VIEW-01: a replay shows the recorded map and skill texts, not the current ones', () => {
    const { battle, initial } = ramming();
    // The arena under this id belongs to today's build: a replay must not fall back to it.
    const opened = readReplay('texts', record({ battle, initial: { ...initial, arenaId: 'classic' } }));
    if (typeof opened === 'string') throw new Error(opened);
    expect(getArena(opened.battle.arenaId)).toEqual(getArena(waterArenaId));
    expect(getArena('classic').width).toBe(9);
    expect(getSkill('ram')).toMatchObject({ name: 'Старый таран', text: 'Старое описание', range: 1 });
    expect(journalContent({ ...opened.battle, log: opened.log })).toContain('Старый таран');
});

test('VIEW-01: a replay of a skill that no longer exists still opens', () => {
    const { battle, initial } = ramming();
    for (const unit of initial.units) unit.skill = 'removed';
    const gone = {
        ...record({ battle, initial }),
        skills: { removed: { name: 'Удалённый', text: 'Текст', range: 2 } }
    };
    expect(readReplay('removed', gone)).toBeObject();
    expect(getSkill('removed').name).toBe('Удалённый');
});

test('VIEW-01: a replay of another format or a damaged one is explained instead of shown', () => {
    const valid = record(ramming());
    expect(readReplay('v2', { ...valid, version: 2 })).toBe('Повтор другой версии игры не поддерживается');
    const damaged = [
        null,
        { ...valid, map: null },
        { ...valid, map: { ...valid.map, width: 3 } },
        { ...valid, skills: { ram: { name: 'Таран' } } },
        { ...valid, skills: {} },
        { ...valid, initial: {} },
        { ...valid, log: [{}] }
    ];
    for (const [i, input] of damaged.entries()) expect(readReplay(`damaged-${i}`, input)).toBe('Повтор повреждён');
});

test('VIEW-01: a finished replay plays to the recorded result and offers to repeat', async () => {
    const { battle, initial } = ramming();
    const seen: (number | undefined)[] = [];
    let repeats = 0;
    const player = createPlayer(
        initial,
        from => seen.push(from),
        'Ошибка повтора',
        () => repeats++
    );
    player.show(battle.log, { complete: true });
    await Bun.sleep(0);
    expect(initial).toEqual(battle);
    expect(seen).toEqual([0]);
    expect(caption.textContent).toBe('Бой завершён');
    expect(pause.textContent).toBe('Повтор');
    pause.dispatchEvent(new Event('click'));
    expect(repeats).toBe(1);
});

test('VIEW-01: a paused replay waits; an unfinished battle stops at its last command', async () => {
    const battle = position(waterArenaId, { '1:1': dummy() }, { '5:5': dummy() });
    const initial = structuredClone(battle);
    play(battle, { kind: 'move', id: 0, cell: cellAt(battle, '2:1') });
    const player = createPlayer(
        initial,
        () => {},
        'Ошибка повтора',
        () => {}
    );
    pause.dispatchEvent(new Event('click'));
    player.show(battle.log, { complete: true });
    await Bun.sleep(0);
    expect(initial.log).toEqual([]);
    expect(pause.textContent).toBe('Продолжить');
    pause.dispatchEvent(new Event('click'));
    await Bun.sleep(950);
    expect(initial).toEqual(battle);
    expect(caption.textContent).toBe('Не доиграна');
    expect(pause.textContent).toBe('Повтор');
});

test('VIEW-01: pausing after the last move ends with the repeat label, not the play icon', async () => {
    const battle = position(waterArenaId, { '1:1': dummy() }, { '5:5': dummy() });
    const initial = structuredClone(battle);
    play(battle, { kind: 'move', id: 0, cell: cellAt(battle, '2:1') });
    const player = createPlayer(
        initial,
        () => {},
        'Ошибка повтора',
        () => {}
    );
    player.show(battle.log, { complete: true });
    await Bun.sleep(0);
    // Пауза, пока таймер последней записи ещё ждёт: finish() сработает на паузе.
    pause.dispatchEvent(new Event('click'));
    expect(pause.className).toBe('paused');
    await Bun.sleep(950);
    expect(caption.textContent).toBe('Не доиграна');
    expect(pause.textContent).toBe('Повтор');
    expect(pause.className).toBe('');
});

test('VIEW-01: an event that cannot be applied stops the replay with an error', async () => {
    const { battle, initial } = ramming();
    const broken = structuredClone(battle.log);
    broken[0].events.unshift({ kind: 'Destroyed', id: 0 }, { kind: 'Moved', id: 9, from: 0, to: 1 });
    createPlayer(
        initial,
        () => {},
        'Ошибка повтора',
        () => {}
    ).show(broken, { complete: true });
    await Bun.sleep(0);
    expect(caption.textContent).toBe('Ошибка повтора');
});
