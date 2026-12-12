import { expect, test } from 'bun:test';
import { newBattle, play, selectable, targets, type Battle } from '../src/game/main';
import { board } from '../src/game/map';
import { journalContent } from '../src/journal';

function skip(state: Battle) {
    const unit = state.units.find(u => selectable(state, u))!;
    expect(play(state, { kind: 'end', id: unit.id })).toBe(true);
}

test('a move commits only that unit; a blocked cell or second move consumes nothing', () => {
    const state = newBattle();
    expect(play(state, { kind: 'move', id: 0, cell: 29 })).toBe(false); // rock
    expect(play(state, { kind: 'move', id: 0, cell: 46 })).toBe(false); // ally
    expect(play(state, { kind: 'move', id: 0, cell: 41 })).toBe(true);
    expect(play(state, { kind: 'move', id: 0, cell: 40 })).toBe(false);
    expect(play(state, { kind: 'end', id: 1 })).toBe(false);
    expect(play(state, { kind: 'attack', id: 0, cell: 42 })).toBe(true);
    expect(state.units[4].hp).toBe(4);
    expect(state.turn).toBe(1);
    expect(state.log.map(e => e.kind)).toEqual(['move', 'attack']);
    expect(journalContent(state)).toContain('3:5 → 6:5');
    expect(journalContent(state)).toContain('Атака → Клык');
});

test('a straight attack cannot cross a row boundary or a friendly unit', () => {
    const state = newBattle();
    const gunner = state.units[1];
    gunner.cell = 40;
    state.units[4].cell = 45;
    expect(targets(state, gunner, 'attack').has(45)).toBe(false);
    state.units[4].cell = 37;
    expect(targets(state, gunner, 'attack').has(37)).toBe(false);
});

test('the beacon scores only at round end, with alternating initiative and a five-round cutoff', () => {
    const state = newBattle();
    expect(play(state, { kind: 'move', id: 0, cell: board.beacon })).toBe(true);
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
    const state = newBattle();
    for (let i = 0; i < 40; i++) skip(state);
    expect(state.winner).toBe('draw');
});

test('a ram removes an enemy from the beacon and spends the next round on cooldown', () => {
    const state = newBattle();
    state.units[4].cell = board.beacon;
    play(state, { kind: 'move', id: 0, cell: 39 });
    expect(play(state, { kind: 'skill', id: 0, cell: 40 })).toBe(true);
    expect(state.units[4].cell).toBe(41);
    expect(journalContent(state)).toContain('5:5 (маяк) → 6:5');
    for (let i = 0; i < 8; i++) skip(state);
    expect(state.score).toEqual([0, 0]);
    state.units[4].cell = board.beacon;
    expect(play(state, { kind: 'skill', id: 0, cell: 40 })).toBe(false);
});

test('mark and finish combine, awarding a single kill and skipping a destroyed unit', () => {
    const state = newBattle();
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
    const state = newBattle();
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
    const state = newBattle();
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
