import { expect, test } from 'bun:test';
import { canReady, newBattle, occupant, play, selectable, targets, type Battle } from '../src/game/main';
import { getArena, getArenaMap, registerArena } from '../src/game/arenas';
import { journalContent } from '../src/journal';
import { deployedBattle } from './setup';

function skip(state: Battle) {
    const unit = state.units.find(u => selectable(state, u))!;
    expect(play(state, { kind: 'end', id: unit.id })).toBe(true);
}

test('a battle with an unknown arena fails explicitly when playing a deployment', () => {
    const state = { ...newBattle(), arenaId: 'missing-arena' };
    expect(() => play(state, { kind: 'deploy', id: 0, cell: 2 })).toThrow('Unknown arena: missing-arena');
});

test('attempts to edit a registered arena do not change deployment in an ongoing battle', () => {
    const arenaId = 'deployment-regression';
    registerArena(arenaId, getArenaMap('classic'));
    const state = newBattle(arenaId);
    const unit = state.units[0];
    const arena = getArena(arenaId);

    Reflect.set(arena.zones[0], 'length', 0);
    Reflect.set(arena.zones, 0, []);
    Reflect.set(arena, 'zones', [[], []]);

    expect(targets(state, unit, 'deploy').size).toBe(20);
    expect(play(state, { kind: 'deploy', id: unit.id, cell: 38 })).toBe(true);
});

test('deployment alternates, accepts only free paired cells and waits for both squads', () => {
    const state = newBattle();
    const arena = getArena(state.arenaId);
    expect(state.units.every(u => u.cell === -1)).toBe(true);
    expect(occupant(state, -1)).toBeUndefined();
    const [blue, red] = arena.zones;
    expect(new Set(blue.map(cell => arena.tiles.length - 1 - cell))).toEqual(new Set(red));
    for (const cell of [...blue, ...red]) expect(arena.tiles[cell]).toBe('grass');
    expect(blue.some(cell => red.includes(cell))).toBe(false);
    expect(blue.length).toBeGreaterThan(4);
    expect(play(state, { kind: 'ready' })).toBe(false);
    expect(play(state, { kind: 'end', id: 0 })).toBe(false);
    expect(play(state, { kind: 'deploy', id: 0, cell: red[0] })).toBe(false);
    expect(play(state, { kind: 'deploy', id: 0, cell: arena.beacon })).toBe(false);
    expect(state.log).toHaveLength(0);
    expect(play(state, { kind: 'deploy', id: 2, cell: blue[0] })).toBe(true);
    expect(play(state, { kind: 'deploy', id: 0, cell: blue[1] })).toBe(false);
    expect(play(state, { kind: 'deploy', id: 4, cell: red[0] })).toBe(true);
    expect(play(state, { kind: 'deploy', id: 2, cell: blue[1] })).toBe(false);
    expect(play(state, { kind: 'deploy', id: 1, cell: blue[0] })).toBe(false);
    expect(play(state, { kind: 'move', id: 2, cell: blue[1] })).toBe(false);
    for (const [id, cell] of [
        [0, blue[1]],
        [6, red[1]],
        [1, blue[2]],
        [5, red[2]],
        [3, blue[3]]
    ]) {
        expect(play(state, { kind: 'deploy', id, cell })).toBe(true);
    }
    expect(canReady(state)).toBe(true);
    expect(play(state, { kind: 'ready' })).toBe(true);
    expect(state.ready).toEqual([true, false]);
    expect(state.turn).toBe(1);
    expect(play(state, { kind: 'ready' })).toBe(false);
    expect(play(state, { kind: 'deploy', id: 7, cell: red[3] })).toBe(true);
    expect(state.round).toBe(0);
    expect(play(state, { kind: 'end', id: 7 })).toBe(false);
    expect(play(state, { kind: 'ready' })).toBe(true);
    expect(state.round).toBe(1);
    expect(state.turn).toBe(0);
    expect(state.score).toEqual([0, 0]);
    expect(occupant(state, blue[0])?.id).toBe(2);
    expect(state.units.filter(u => selectable(state, u))).toHaveLength(4);
    expect(play(state, { kind: 'ready' })).toBe(false);
    expect(play(state, { kind: 'deploy', id: 0, cell: blue[4] })).toBe(false);
    expect(journalContent(state)).toContain('Высадка');
});

test('a move commits only that unit; a blocked cell or second move consumes nothing', () => {
    const state = deployedBattle();
    expect(play(state, { kind: 'move', id: 0, cell: 29 })).toBe(false); // rock
    expect(play(state, { kind: 'move', id: 0, cell: 46 })).toBe(false); // ally
    expect(play(state, { kind: 'move', id: 0, cell: 41 })).toBe(true);
    expect(play(state, { kind: 'move', id: 0, cell: 40 })).toBe(false);
    expect(play(state, { kind: 'end', id: 1 })).toBe(false);
    expect(play(state, { kind: 'attack', id: 0, cell: 42 })).toBe(true);
    expect(state.units[4].hp).toBe(4);
    expect(state.turn).toBe(1);
    expect(state.log.filter(e => e.round).map(e => e.kind)).toEqual(['move', 'attack']);
    expect(journalContent(state)).toContain('3:5 → 6:5');
    expect(journalContent(state)).toContain('Атака → Клык');
});

test('a straight attack cannot cross a row boundary or a friendly unit', () => {
    const state = deployedBattle();
    const gunner = state.units[1];
    gunner.cell = 40;
    state.units[4].cell = 45;
    expect(targets(state, gunner, 'attack').has(45)).toBe(false);
    state.units[4].cell = 37;
    expect(targets(state, gunner, 'attack').has(37)).toBe(false);
});

test('the beacon scores only at round end, with alternating initiative and a five-round cutoff', () => {
    const state = deployedBattle();
    const arena = getArena(state.arenaId);
    expect(play(state, { kind: 'move', id: 0, cell: arena.beacon })).toBe(true);
    for (let i = 0; i < 7; i++) skip(state);
    expect(state.score).toEqual([0, 0]);
    skip(state);
    expect(state.turn).toBe(1);
    expect(state.score).toEqual([2, 0]);
    for (let i = 0; i < 32; i++) skip(state);
    expect(state.round).toBe(5);
    expect(state.score).toEqual([10, 0]);
    expect(state.winner).toBe(0);
    expect(play(state, { kind: 'end', id: 0 })).toBe(false);
    expect(state.log.filter(e => e.kind === 'flag').map(e => e.round)).toEqual([1, 2, 3, 4, 5]);
    expect(journalContent(state)).toContain('Победа: Шторм · 10 : 0');
});

test('a tie is possible when nobody scores', () => {
    const state = deployedBattle();
    for (let i = 0; i < 40; i++) skip(state);
    expect(state.winner).toBe('draw');
});

test('a ram removes an enemy from the beacon and spends the next round on cooldown', () => {
    const state = deployedBattle();
    const arena = getArena(state.arenaId);
    state.units[4].cell = arena.beacon;
    play(state, { kind: 'move', id: 0, cell: 39 });
    expect(play(state, { kind: 'skill', id: 0, cell: 40 })).toBe(true);
    expect(state.units[4].cell).toBe(41);
    expect(journalContent(state)).toContain('5:5 (маяк) → 6:5');
    for (let i = 0; i < 8; i++) skip(state);
    expect(state.score).toEqual([0, 0]);
    state.units[4].cell = arena.beacon;
    expect(play(state, { kind: 'skill', id: 0, cell: 40 })).toBe(false);
});

test('mark and finish combine, awarding a single kill and skipping a destroyed unit', () => {
    const state = deployedBattle();
    state.turn = 1;
    state.units[2].cell = 40;
    state.units[5].cell = 49;
    state.units[6].cell = 41;
    expect(play(state, { kind: 'skill', id: 5, cell: 40 })).toBe(true);
    skip(state);
    expect(play(state, { kind: 'skill', id: 6, cell: 40 })).toBe(true);
    expect(state.units[2].hp).toBe(0);
    for (let i = 0; i < 4; i++) skip(state);
    expect(state.round).toBe(2);
    expect(state.score).toEqual([0, 2]);
});

test('eliminating the last enemies immediately wins even when behind on points', () => {
    const state = deployedBattle();
    state.score[1] = 8;
    state.units[1].cell = 39;
    state.units[4].cell = 40;
    state.units[5].cell = 41;
    state.units[4].hp = state.units[5].hp = 2;
    state.units[6].hp = state.units[7].hp = 0;
    expect(play(state, { kind: 'skill', id: 1, cell: 40 })).toBe(true);
    expect(state.winner).toBe(0);
    expect(state.score).toEqual([4, 8]);
    const journal = journalContent(state);
    expect(journal).toContain('Импульс → Клык');
    expect(journal.match(/уничтожен</g)).toHaveLength(2);
    expect(journal).toContain('+4 за уничтожение');
    expect(journal).toContain('Победа: Шторм · 4 : 8');
});

test('journal preserves the mark and actual health changes after repair', () => {
    const state = deployedBattle();
    state.turn = 1;
    state.units[5].cell = 40;
    state.units[3].cell = 56;
    expect(play(state, { kind: 'skill', id: 5, cell: 38 })).toBe(true);
    expect(play(state, { kind: 'skill', id: 3, cell: 38 })).toBe(true);
    const journal = journalContent(state);
    expect(journal).toContain('Метка → Титан');
    expect(journal).toContain('-1 ОЗ');
    expect(journal).toContain('метка наложена');
    expect(journal).toContain('Ремонт → Титан');
    expect(journal).toContain('+1 ОЗ');
    expect(journal).toContain('метка снята');
    expect(newBattle().log).toHaveLength(0);
});
