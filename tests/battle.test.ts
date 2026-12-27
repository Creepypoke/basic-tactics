import { expect, test } from 'bun:test';
import {
    canReady,
    defaultRules,
    newBattle,
    occupant,
    play,
    selectable,
    squads,
    targets,
    type Action,
    type Battle
} from '../src/game/main';
import { applyEvent, type BattleEvent } from '../src/game/events';
import { getArena } from '../src/game/arenas';
import { journalContent } from '../src/journal';
import { cellAt, deployment, dummy, position, rockArenaId, tightArenaId, waterArenaId } from './setup';

function skip(state: Battle) {
    const unit = state.units.find(u => selectable(state, u))!;
    expect(play(state, { kind: 'end', id: unit.id })).toBe(true);
}

test('DEP-01, DEP-02: the default squads can deploy in the reference formation and start round one', () => {
    const state = newBattle();
    expect(state.arenaId).toBe('classic');
    expect(state.units.map(u => u.name)).toEqual(squads.flatMap(s => s.units.map(u => u.name)));
    const { spawns } = getArena(state.arenaId);
    const positions = squads.flatMap((s, side) =>
        s.units.map((_, i) => {
            const name = `${side ? 'b' : 'a'}${i + 1}`;
            const cell = spawns[name];
            if (cell === undefined) throw new Error(`Missing reference spawn: ${name}`);
            return cell;
        })
    );
    for (let i = 0; i < positions.length + squads.length; i++) {
        if (canReady(state)) {
            expect(play(state, { kind: 'ready' })).toBe(true);
        } else {
            const unit = state.units.find(u => selectable(state, u))!;
            expect(play(state, { kind: 'deploy', id: unit.id, cell: positions[unit.id] })).toBe(true);
        }
    }
    expect(state.units.map(u => u.cell)).toEqual(positions);
    expect(state.ready).toEqual([true, true]);
    expect(state.round).toBe(1);
    expect(state.turn).toBe(0);
});

test('a battle requires two populated rosters even when a slot is missing', () => {
    const roster = [dummy().profile];
    const missingSide = [roster];
    missingSide.length = 2;
    expect(() => newBattle(waterArenaId, missingSide)).toThrow('Expected 1–4 units');
    const missingUnit = [...roster];
    missingUnit.length = 2;
    expect(() => newBattle(waterArenaId, [roster, missingUnit])).toThrow('Invalid unit');
});

test('newBattle rejects invalid rosters', () => {
    const unit = dummy().profile;
    const squad = (size: number) => Array.from({ length: size }, () => unit);
    const cases: [string, ReturnType<typeof squad>[], RegExp, string?][] = [
        ['no sides', [], /two squads/],
        ['one side', [squad(1)], /two squads/],
        ['three sides', [squad(1), squad(1), squad(1)], /two squads/],
        ['empty squad', [squad(1), []], /1–4 units/],
        ['five units', [squad(1), squad(5)], /1–4 units/],
        ['four units for three cells', [squad(1), squad(4)], /deployment cells/, tightArenaId],
        ['unknown skill', [squad(1), [{ ...unit, skill: 'missing' }]], /Invalid unit/],
        ['inherited skill key', [squad(1), [{ ...unit, skill: 'toString' }]], /Invalid unit/]
    ];
    for (const stat of ['hp', 'damage', 'range', 'move'])
        for (const value of [0, 1.5])
            cases.push([`${stat} ${value}`, [squad(1), [{ ...unit, [stat]: value }]], /Invalid unit/]);
    for (const [name, rosters, error, arenaId = waterArenaId] of cases) {
        expect(() => newBattle(arenaId, rosters), name).toThrow(error);
    }
    expect(newBattle(tightArenaId, [squad(1), squad(3)]).units).toHaveLength(4);
});

test('fighters changed in earlier battles do not leak into a new regular battle', () => {
    const initial = structuredClone(squads);
    const regular = newBattle();
    expect(play(regular, { kind: 'deploy', id: 0, cell: getArena(regular.arenaId).zones[0][0] })).toBe(true);
    for (const unit of regular.units) Object.assign(unit, { hp: unit.hp - 1, marked: true, spent: true, readyAt: 3 });

    const withDummies = position(waterArenaId, { '2:3': 'Титан', '1:1': dummy() }, { '3:3': 'Клык' }, { turn: 1 });
    const [titan, , fang] = withDummies.units;
    expect(play(withDummies, { kind: 'attack', id: fang.id, cell: titan.cell })).toBe(true);
    expect(titan.hp).toBeLessThan(titan.maxHp);

    const fresh = newBattle();
    expect(fresh.units).toEqual(
        initial.flatMap((squad, side) =>
            squad.units.map((unit, i) => ({
                ...unit,
                id: side * initial[0].units.length + i,
                side,
                cell: -1,
                maxHp: unit.hp,
                spent: false,
                marked: false,
                readyAt: 1
            }))
        )
    );
    expect(fresh.log).toEqual([]);
});

test('a battle with an unknown arena fails explicitly when playing a deployment', () => {
    const state = { ...deployment(waterArenaId, [dummy()], [dummy()]), arenaId: 'missing-arena' };
    expect(() => play(state, { kind: 'deploy', id: 0, cell: 0 })).toThrow('Unknown arena: missing-arena');
});

test('attempts to edit a registered arena do not change deployment in an ongoing battle', () => {
    const state = deployment(rockArenaId, [dummy()], [dummy()]);
    const unit = state.units[0];
    const arena = getArena(state.arenaId);

    Reflect.set(arena.zones[0], 'length', 0);
    Reflect.set(arena.zones, 0, []);
    Reflect.set(arena, 'zones', [[], []]);

    expect(targets(state, unit, 'deploy').size).toBe(5);
    expect(play(state, { kind: 'deploy', id: unit.id, cell: cellAt(state, '1:3') })).toBe(true);
});

test('DEP-01, DEP-02: deployment alternates, accepts only free paired cells and waits for both squads', () => {
    const state = deployment(waterArenaId, [dummy(), dummy()], [dummy(), dummy()]);
    const arena = getArena(state.arenaId);
    expect(state.units.map(u => u.side)).toEqual([0, 0, 1, 1]);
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
    expect(play(state, { kind: 'deploy', id: 1, cell: blue[0] })).toBe(true);
    expect(play(state, { kind: 'deploy', id: 0, cell: blue[1] })).toBe(false);
    expect(play(state, { kind: 'deploy', id: 2, cell: red[0] })).toBe(true);
    expect(play(state, { kind: 'deploy', id: 1, cell: blue[1] })).toBe(false);
    expect(play(state, { kind: 'deploy', id: 0, cell: blue[0] })).toBe(false);
    expect(play(state, { kind: 'move', id: 1, cell: blue[1] })).toBe(false);
    expect(play(state, { kind: 'deploy', id: 0, cell: blue[1] })).toBe(true);
    expect(canReady(state)).toBe(true);
    expect(play(state, { kind: 'ready' })).toBe(true);
    expect(state.ready).toEqual([true, false]);
    expect(state.round).toBe(0);
    expect(state.turn).toBe(1);
    expect(play(state, { kind: 'ready' })).toBe(false);
    expect(play(state, { kind: 'deploy', id: 3, cell: red[1] })).toBe(true);
    expect(state.round).toBe(0);
    expect(play(state, { kind: 'end', id: 3 })).toBe(false);
    expect(play(state, { kind: 'ready' })).toBe(true);
    expect(state.round).toBe(1);
    expect(state.turn).toBe(0);
    expect(state.score).toEqual([0, 0]);
    expect(occupant(state, blue[0])?.id).toBe(1);
    expect(state.units.filter(u => selectable(state, u))).toHaveLength(2);
    expect(play(state, { kind: 'ready' })).toBe(false);
    expect(play(state, { kind: 'deploy', id: 0, cell: blue[4] })).toBe(false);
    expect(journalContent(state)).toContain('Высадка');
});

test('TURN-02, MOVE-01: blocked moves and actions by other units leave the activation unchanged', () => {
    const state = position(rockArenaId, { '1:3': 'Титан', '1:2': dummy() }, { '4:3': 'Клык' });
    const [titan, ally, fang] = state.units;
    expect(play(state, { kind: 'move', id: titan.id, cell: cellAt(state, '3:2') })).toBe(false);
    expect(play(state, { kind: 'move', id: titan.id, cell: ally.cell })).toBe(false);
    expect(play(state, { kind: 'move', id: titan.id, cell: cellAt(state, '3:3') })).toBe(true);
    const afterMove = structuredClone(state);
    expect(play(state, { kind: 'move', id: titan.id, cell: cellAt(state, '2:3') })).toBe(false);
    expect(play(state, { kind: 'end', id: ally.id })).toBe(false);
    expect(state).toEqual(afterMove);
    expect(play(afterMove, { kind: 'end', id: titan.id })).toBe(true);
    expect(afterMove.turn).toBe(1);
    expect(play(state, { kind: 'attack', id: titan.id, cell: fang.cell })).toBe(true);
    expect(fang.hp).toBe(4);
    expect(state.turn).toBe(1);
    expect(state.log.filter(e => e.round).map(e => e.action.kind)).toEqual(['move', 'attack']);
    expect(journalContent(state)).toContain('1:3 → 3:3 (маяк)');
    expect(journalContent(state)).toContain('Атака → Клык');
});

test('ATK-01, SK-00: water allows a shot, rock blocks it, and both allow Impulse in parallel battles', () => {
    const water = position(waterArenaId, { '2:2': 'Гром' }, { '4:2': dummy() });
    const rock = position(rockArenaId, { '2:2': 'Гром' }, { '4:2': dummy() });

    for (const [state, canShoot] of [
        [water, true],
        [rock, false],
        [water, true]
    ] as const) {
        const [gunner, enemy] = state.units;
        expect(targets(state, gunner, 'attack').has(enemy.cell)).toBe(canShoot);
        expect(targets(state, gunner, 'skill').has(enemy.cell)).toBe(true);
    }
});

test('ATK-01: a straight attack cannot cross a row boundary or a friendly unit', () => {
    const state = position(waterArenaId, { '3:3': 'Гром', '2:3': dummy() }, { '1:4': dummy(), '1:3': dummy() });
    const attack = targets(state, state.units[0], 'attack');
    expect(attack.has(cellAt(state, '1:4'))).toBe(false);
    expect(attack.has(cellAt(state, '1:3'))).toBe(false);
});

test('TURN-01, SCORE-02: the beacon scores only at round end, with alternating initiative and a five-round cutoff', () => {
    const state = position(waterArenaId, { '2:3': dummy() }, { '5:3': dummy() });
    const arena = getArena(state.arenaId);
    expect(play(state, { kind: 'move', id: 0, cell: arena.beacon })).toBe(true);
    skip(state);
    expect(state.score).toEqual([0, 0]);
    skip(state);
    expect(state.score).toEqual([2, 0]);
    for (const firstSide of [1, 0, 1, 0]) {
        expect(state.turn).toBe(firstSide);
        for (let i = 0; i < state.units.length; i++) skip(state);
    }
    expect(state.round).toBe(5);
    expect(state.score).toEqual([10, 0]);
    expect(state.winner).toBe(0);
    expect(play(state, { kind: 'end', id: 0 })).toBe(false);
    expect(
        state.log
            .filter(e => e.events.some(ev => ev.kind === 'PointsAwarded' && ev.reason === 'beacon'))
            .map(e => e.round)
    ).toEqual([1, 2, 3, 4, 5]);
    expect(journalContent(state)).toContain('Победа: Шторм · 10 : 0');
});

test('SCORE-02: a tie is possible when nobody scores', () => {
    const state = position(rockArenaId, { '1:3': dummy() }, { '5:3': dummy() });
    for (let i = 0; i < 5 * state.units.length; i++) skip(state);
    expect(state.winner).toBe('draw');
});

test('SCORE-02: the last beacon points can tie the battle without a sixth round', () => {
    const state = position(waterArenaId, { '3:3': 'Титан' }, { '5:3': 'Клык' }, { round: 5 });
    state.score = [2, 4];
    skip(state);
    expect(state.score).toEqual([2, 4]);
    skip(state);
    expect(state.score).toEqual([4, 4]);
    expect(state.winner).toBe('draw');
    expect(state.round).toBe(5);
    expect(state.units.some(unit => selectable(state, unit))).toBe(false);
    expect(journalContent(state)).toContain('Ничья · 4 : 4');
});

test.each([
    ['free', '4:2', '4:3', 0],
    ['occupied', '4:3', '3:3', 2]
] as const)(
    'SK-PULL, SCORE-02: pull resolves before beacon scoring with the destination %s',
    (_, blockerCell, targetCell, stormScore) => {
        const state = position(
            waterArenaId,
            { '3:3': 'Титан' },
            { '5:3': 'Магнит', [blockerCell]: 'Клык' },
            { round: 2, turn: 1 }
        );
        const [titan, magnet, fang] = state.units;
        expect(play(state, { kind: 'end', id: fang.id })).toBe(true);
        expect(play(state, { kind: 'end', id: titan.id })).toBe(true);
        expect(state.score).toEqual([0, 0]);
        expect(play(state, { kind: 'skill', id: magnet.id, cell: titan.cell })).toBe(true);
        expect(titan.cell).toBe(cellAt(state, targetCell));
        expect(titan.hp).toBe(6);
        expect(state.round).toBe(3);
        expect(state.score).toEqual([stormScore, 0]);
    }
);

test('SK-RAM, SK-00, SCORE-02: a ram removes an enemy from the beacon and spends the next round on cooldown', () => {
    const state = position(waterArenaId, { '1:3': 'Титан' }, { '3:3': dummy({ hp: 6 }) });
    const [titan, enemy] = state.units;
    const arena = getArena(state.arenaId);
    expect(play(state, { kind: 'move', id: titan.id, cell: cellAt(state, '2:3') })).toBe(true);
    expect(play(state, { kind: 'skill', id: titan.id, cell: arena.beacon })).toBe(true);
    expect(enemy.cell).toBe(cellAt(state, '4:3'));
    expect(enemy.hp).toBe(5);
    expect(journalContent(state)).toContain('3:3 (маяк) → 4:3');
    skip(state);
    expect(state.round).toBe(2);
    expect(state.score).toEqual([0, 0]);
    expect(play(state, { kind: 'move', id: enemy.id, cell: arena.beacon })).toBe(true);
    expect(play(state, { kind: 'end', id: enemy.id })).toBe(true);
    expect(targets(state, titan, 'attack').has(enemy.cell)).toBe(true);
    expect(play(state, { kind: 'skill', id: titan.id, cell: enemy.cell })).toBe(false);
});

test('SK-SWAP: Vector swaps cells with an ally who already acted this round', () => {
    const state = position(waterArenaId, { '1:1': 'Вектор', '1:2': dummy({ marked: true }) }, { '4:4': dummy() });
    const [vector, ally, enemy] = state.units;
    vector.marked = true;
    const [vectorCell, allyCell] = [vector.cell, ally.cell];
    expect(play(state, { kind: 'end', id: ally.id })).toBe(true);
    expect(play(state, { kind: 'end', id: enemy.id })).toBe(true);
    expect(state.turn).toBe(0);
    expect(selectable(state, ally)).toBe(false);
    expect(selectable(state, vector)).toBe(true);
    expect(targets(state, vector, 'skill').has(ally.cell)).toBe(true);
    expect(play(state, { kind: 'skill', id: vector.id, cell: ally.cell })).toBe(true);
    expect(vector.cell).toBe(allyCell);
    expect(ally.cell).toBe(vectorCell);
    expect(vector.hp).toBe(5);
    expect(ally.hp).toBe(5);
    expect(vector.marked).toBe(true);
    expect(ally.marked).toBe(true);
    expect(selectable(state, ally)).toBe(false);
});

test('SK-DRAIN: a wounded Fang deals 2 to an adjacent enemy and heals 2', () => {
    const state = position(waterArenaId, { '2:3': dummy() }, { '3:3': 'Клык' }, { turn: 1 });
    const [enemy, fang] = state.units;
    fang.hp = 3;
    expect(play(state, { kind: 'skill', id: fang.id, cell: enemy.cell })).toBe(true);
    expect(enemy.hp).toBe(3);
    expect(fang.hp).toBe(5);
    const journal = journalContent(state)
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ');
    expect(journal).toContain('Поглощение → Манекен');
    expect(journal).toContain('Манекен: -2 ОЗ');
    expect(journal).toContain('Клык: +2 ОЗ');
});

test('SK-DRAIN: Fang at full HP still drains, never overheals, and keeps her own mark', () => {
    const state = position(waterArenaId, { '2:3': dummy() }, { '3:3': 'Клык' }, { turn: 1 });
    const [enemy, fang] = state.units;
    fang.marked = true;
    expect(play(state, { kind: 'skill', id: fang.id, cell: enemy.cell })).toBe(true);
    expect(enemy.hp).toBe(3);
    expect(fang.hp).toBe(6);
    expect(fang.hp).toBe(fang.maxHp);
    expect(fang.marked).toBe(true);
});

test.each([
    ['rock', rockArenaId, '1:2', '2:2', null],
    ['field edge', waterArenaId, '4:3', '5:3', null],
    ['living fighter', waterArenaId, '1:3', '2:3', '3:3']
] as const)(
    'SK-RAM: a target behind %s stays in place and takes 3 damage',
    (_, arenaId, rammerCell, targetCell, blockerCell) => {
        const state = position(
            arenaId,
            { [rammerCell]: dummy({ readyAt: 1 }) },
            blockerCell ? { [targetCell]: dummy(), [blockerCell]: dummy() } : { [targetCell]: dummy() }
        );
        const [rammer, target] = state.units;
        const targetCellIndex = target.cell;
        expect(play(state, { kind: 'skill', id: rammer.id, cell: target.cell })).toBe(true);
        expect(target.cell).toBe(targetCellIndex);
        expect(target.hp).toBe(2);
    }
);

test('SK-MARK, SK-FINISH, HP-01: mark and finish combine, awarding a single kill and skipping a destroyed unit', () => {
    const state = position(
        waterArenaId,
        { '3:3': 'Вектор', '1:1': dummy() },
        { '3:4': 'Комета', '4:3': 'Блик' },
        { turn: 1 }
    );
    const [target, ally, comet, flash] = state.units;
    expect(play(state, { kind: 'skill', id: comet.id, cell: target.cell })).toBe(true);
    expect(target.hp).toBe(4);
    expect(target.marked).toBe(true);
    expect(play(state, { kind: 'end', id: ally.id })).toBe(true);
    expect(play(state, { kind: 'skill', id: flash.id, cell: target.cell })).toBe(true);
    expect(target.hp).toBe(0);
    expect(state.winner).toBeNull();
    expect(state.round).toBe(2);
    expect(state.score).toEqual([0, 2]);
    const journal = journalContent(state)
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ');
    expect(journal).toContain('Добивание → Вектор Вектор: -4 ОЗ · уничтожен');
});

test('SK-MARK, SK-FINISH, HP-01: Finish deals five damage to a marked target with enough HP', () => {
    const state = position(waterArenaId, { '2:3': dummy({ hp: 7 }) }, { '2:4': 'Комета', '3:3': 'Блик' }, { turn: 1 });
    const [target, comet, flash] = state.units;
    expect(play(state, { kind: 'skill', id: comet.id, cell: target.cell })).toBe(true);
    expect(target.hp).toBe(6);
    skip(state);
    expect(play(state, { kind: 'skill', id: flash.id, cell: target.cell })).toBe(true);
    expect(target.hp).toBe(1);
});

test('SK-MARK, HP-01: a second mark on a marked target deals 3 and keeps the mark', () => {
    const state = position(waterArenaId, { '3:3': dummy({ hp: 5 }) }, { '3:4': 'Комета' }, { turn: 1 });
    const [target, comet] = state.units;
    target.marked = true;
    expect(play(state, { kind: 'skill', id: comet.id, cell: target.cell })).toBe(true);
    expect(target.hp).toBe(2);
    expect(target.marked).toBe(true);
    const journal = journalContent(state)
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ');
    expect(journal).toContain('-3 ОЗ');
    expect(journal).not.toContain('метка наложена');
    expect(journal).not.toContain('метка снята');
});

test('SCORE-01, SK-BLAST: elimination wins before the final beacon calculation', () => {
    const state = position(
        waterArenaId,
        { '3:3': 'Гром', '1:1': dummy() },
        { '4:3': 'Клык', '5:3': dummy({ hp: 2 }) },
        { round: 5, turn: 1 }
    );
    const [gunner, ally, fang, enemy] = state.units;
    state.score[1] = 6;
    fang.hp = 2;
    expect(play(state, { kind: 'end', id: fang.id })).toBe(true);
    expect(play(state, { kind: 'end', id: ally.id })).toBe(true);
    expect(play(state, { kind: 'end', id: enemy.id })).toBe(true);
    expect(play(state, { kind: 'skill', id: gunner.id, cell: fang.cell })).toBe(true);
    expect(state.winner).toBe(0);
    expect(state.score).toEqual([4, 6]);
    expect(state.units.some(unit => selectable(state, unit))).toBe(false);
    const journal = journalContent(state);
    expect(journal).toContain('Импульс → Клык');
    expect(journal.match(/уничтожен</g)).toHaveLength(2);
    expect(journal).toContain('+4 за уничтожение');
    expect(journal).toContain('Победа: Шторм · 4 : 6');
});

test('SK-REPAIR, SK-FINISH, SK-00: repair blocks Finish and recharges after one round', () => {
    const state = position(
        rockArenaId,
        { '1:3': 'Вектор', '1:5': 'Пульс' },
        { '3:3': 'Комета', '2:3': 'Блик' },
        { round: 3, turn: 1 }
    );
    const [vector, pulse, comet, flash] = state.units;
    expect(play(state, { kind: 'skill', id: comet.id, cell: vector.cell })).toBe(true);
    expect(targets(state, pulse, 'skill').has(vector.cell)).toBe(true);
    expect(play(state, { kind: 'skill', id: pulse.id, cell: vector.cell })).toBe(true);
    expect(vector.hp).toBe(5);
    expect(vector.marked).toBe(false);
    expect(targets(state, flash, 'skill').has(vector.cell)).toBe(false);
    expect(play(state, { kind: 'skill', id: flash.id, cell: vector.cell })).toBe(false);
    const journal = journalContent(state);
    expect(journal).toContain('Раунд 3');
    expect(journal).toContain('Метка → Вектор');
    expect(journal).toContain('-1 ОЗ');
    expect(journal).toContain('метка наложена');
    expect(journal).toContain('Ремонт → Вектор');
    expect(journal).toContain('+1 ОЗ');
    expect(journal).toContain('метка снята');

    skip(state);
    skip(state);
    expect(state.round).toBe(4);
    expect(play(state, { kind: 'attack', id: flash.id, cell: vector.cell })).toBe(true);
    expect(vector.hp).toBeLessThan(vector.maxHp);
    expect(targets(state, pulse, 'skill').has(vector.cell)).toBe(false);
    expect(play(state, { kind: 'skill', id: pulse.id, cell: vector.cell })).toBe(false);
    skip(state);
    skip(state);
    skip(state);
    expect(state.round).toBe(5);
    expect(targets(state, pulse, 'skill').has(vector.cell)).toBe(true);
    expect(play(state, { kind: 'skill', id: pulse.id, cell: vector.cell })).toBe(true);
    expect(vector.hp).toBe(vector.maxHp);
});

test('applyEvent rejects an unknown event kind', () => {
    const state = position(waterArenaId, { '1:3': dummy() }, { '4:3': dummy() });
    const before = structuredClone(state);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberately invalid event kind to verify rejection.
    expect(() => applyEvent(state, { kind: 'Nonsense' } as unknown as BattleEvent)).toThrow('Unknown event');
    expect(state).toEqual(before);
});

function replay(initial: Battle, state: Battle) {
    const copy = structuredClone(initial);
    // oxlint-disable-next-line typescript/no-unsafe-assignment -- JSON round-trip deep-copies the log; JSON.parse yields any.
    copy.log = JSON.parse(JSON.stringify(state.log));
    for (const entry of copy.log) for (const event of entry.events) applyEvent(copy, event);
    return copy;
}

function plays(state: Battle, commands: Action[]) {
    const initial = structuredClone(state);
    for (const command of commands) expect(play(state, command)).toBe(true);
    expect(replay(initial, state)).toEqual(state);
}

test('DEP-01, DEP-02: replaying recorded events reproduces a deployment with readiness', () => {
    const state = deployment(waterArenaId, [dummy(), dummy()], [dummy(), dummy()]);
    const initial = structuredClone(state);
    const [blue, red] = getArena(state.arenaId).zones;
    expect(play(state, { kind: 'deploy', id: 1, cell: blue[0] })).toBe(true);
    expect(play(state, { kind: 'deploy', id: 2, cell: red[0] })).toBe(true);
    expect(play(state, { kind: 'deploy', id: 0, cell: blue[1] })).toBe(true);
    expect(play(state, { kind: 'ready' })).toBe(true);
    expect(play(state, { kind: 'deploy', id: 3, cell: red[1] })).toBe(true);
    expect(play(state, { kind: 'ready' })).toBe(true);
    expect(state.round).toBe(1);
    expect(state.log.find(e => e.action.kind === 'ready')!.action).toEqual({ kind: 'ready' });
    expect(replay(initial, state)).toEqual(state);
});

test('SK-00: replaying recorded events reproduces battles for all eight skills', () => {
    // Ram: the target is pushed one cell away and takes 1.
    const ram = position(waterArenaId, { '2:3': dummy({ skill: 'ram', readyAt: 1 }) }, { '3:3': dummy({ hp: 6 }) });
    plays(ram, [{ kind: 'skill', id: 0, cell: cellAt(ram, '3:3') }]);

    // Blast: the target and a neighbouring enemy die, elimination wins.
    const blast = position(
        waterArenaId,
        { '2:3': dummy({ skill: 'blast', readyAt: 1 }) },
        { '4:3': dummy({ hp: 2 }), '5:3': dummy({ hp: 2 }) }
    );
    plays(blast, [{ kind: 'skill', id: 0, cell: cellAt(blast, '4:3') }]);

    // Swap: Vector exchanges cells with an ally.
    const swap = position(
        waterArenaId,
        { '1:1': dummy({ skill: 'swap', readyAt: 1 }), '1:2': dummy() },
        { '4:4': dummy() }
    );
    plays(swap, [{ kind: 'skill', id: 0, cell: cellAt(swap, '1:2') }]);

    // Repair: heals a wounded marked ally and removes the mark.
    const repair = position(
        waterArenaId,
        { '1:5': dummy({ skill: 'repair', readyAt: 1 }), '1:3': dummy({ hp: 3, maxHp: 5, marked: true }) },
        { '4:4': dummy() }
    );
    plays(repair, [{ kind: 'skill', id: 0, cell: cellAt(repair, '1:3') }]);

    // Drain: deals 2 to an adjacent enemy and heals 2.
    const drain = position(
        waterArenaId,
        { '2:3': dummy({ hp: 3 }) },
        { '3:3': dummy({ skill: 'drain', readyAt: 1, hp: 3, maxHp: 5 }) },
        { turn: 1 }
    );
    plays(drain, [{ kind: 'skill', id: 1, cell: cellAt(drain, '2:3') }]);

    // Mark: deals 1 and applies the mark.
    const mark = position(
        waterArenaId,
        { '3:3': dummy() },
        { '3:4': dummy({ skill: 'mark', readyAt: 1 }) },
        { turn: 1 }
    );
    plays(mark, [{ kind: 'skill', id: 1, cell: cellAt(mark, '3:3') }]);

    // Finish: kills a wounded marked target, elimination wins.
    const finish = position(
        waterArenaId,
        { '2:3': dummy({ hp: 4, maxHp: 5, marked: true }) },
        { '2:4': dummy({ skill: 'finish', readyAt: 1 }) },
        { turn: 1 }
    );
    plays(finish, [{ kind: 'skill', id: 1, cell: cellAt(finish, '2:3') }]);

    // Pull: drags the target one cell closer along the row and deals 1.
    const pull = position(
        waterArenaId,
        { '3:3': dummy({ hp: 6 }) },
        { '5:3': dummy({ skill: 'pull', readyAt: 1 }) },
        {
            turn: 1
        }
    );
    plays(pull, [{ kind: 'skill', id: 1, cell: cellAt(pull, '3:3') }]);
});

test('ATK-01, SCORE-01: replaying recorded events reproduces a killing attack', () => {
    const state = position(waterArenaId, { '2:3': dummy({ damage: 3 }) }, { '3:3': dummy({ hp: 2 }) });
    plays(state, [{ kind: 'attack', id: 0, cell: cellAt(state, '3:3') }]);
});

test('SCORE-01: an elimination win emits the exact event order and replays', () => {
    const state = position(waterArenaId, { '2:3': dummy({ damage: 5 }) }, { '3:3': dummy({ hp: 2 }) });
    const initial = structuredClone(state);
    expect(play(state, { kind: 'attack', id: 0, cell: cellAt(state, '3:3') })).toBe(true);
    expect(state.log).toHaveLength(1);
    const { events } = state.log[0];
    expect(events.map(e => e.kind)).toEqual([
        'Attacked',
        'Damaged',
        'Destroyed',
        'PointsAwarded',
        'ActivationEnded',
        'BattleEnded'
    ]);
    expect(events[1]).toEqual({ kind: 'Damaged', id: 1, base: 5, bonus: 0, lost: 2 });
    expect(events.at(-1)).toEqual({ kind: 'BattleEnded', winner: 0 });
    expect(state.winner).toBe(0);
    expect(replay(initial, state)).toEqual(state);
});

test('SCORE-01, SK-BLAST: blast killing two enemies emits the exact event order and replays', () => {
    const state = position(
        waterArenaId,
        { '2:3': dummy({ skill: 'blast', readyAt: 1 }) },
        { '4:3': dummy({ hp: 2 }), '5:3': dummy({ hp: 2 }) }
    );
    const initial = structuredClone(state);
    expect(play(state, { kind: 'skill', id: 0, cell: cellAt(state, '4:3') })).toBe(true);
    expect(state.log).toHaveLength(1);
    const { events } = state.log[0];
    expect(events.map(e => e.kind)).toEqual([
        'SkillUsed',
        'Damaged',
        'Destroyed',
        'Damaged',
        'Destroyed',
        'PointsAwarded',
        'PointsAwarded',
        'ActivationEnded',
        'BattleEnded'
    ]);
    expect(events[0]).toEqual({
        kind: 'SkillUsed',
        id: 0,
        from: cellAt(state, '2:3'),
        target: 1,
        cell: cellAt(state, '4:3'),
        readyAt: 3
    });
    expect(events[1]).toEqual({ kind: 'Damaged', id: 1, base: 2, bonus: 0, lost: 2 });
    expect(events[3]).toEqual({ kind: 'Damaged', id: 2, base: 2, bonus: 0, lost: 2 });
    expect(events[5]).toEqual({ kind: 'PointsAwarded', side: 0, points: 2, reason: 'destroyed', id: 1 });
    expect(events[6]).toEqual({ kind: 'PointsAwarded', side: 0, points: 2, reason: 'destroyed', id: 2 });
    expect(events.at(-1)).toEqual({ kind: 'BattleEnded', winner: 0 });
    expect(state.score).toEqual([4, 0]);
    expect(state.winner).toBe(0);
    expect(replay(initial, state)).toEqual(state);
});

test('SCORE-02: closing a round on an occupied beacon emits the exact event order and replays', () => {
    const state = position(waterArenaId, { '2:3': dummy() }, { '5:3': dummy() });
    const initial = structuredClone(state);
    expect(play(state, { kind: 'move', id: 0, cell: cellAt(state, '3:3') })).toBe(true);
    expect(play(state, { kind: 'end', id: 0 })).toBe(true);
    expect(play(state, { kind: 'end', id: 1 })).toBe(true);
    expect(state.log.map(e => e.events.map(ev => ev.kind))).toEqual([
        ['Moved'],
        ['ActivationEnded', 'TurnPassed'],
        ['ActivationEnded', 'RoundEnded', 'PointsAwarded', 'RoundStarted']
    ]);
    expect(state.log[2].events).toEqual([
        { kind: 'ActivationEnded', id: 1 },
        { kind: 'RoundEnded', round: 1 },
        { kind: 'PointsAwarded', side: 0, points: 2, reason: 'beacon', id: 0 },
        { kind: 'RoundStarted', round: 2, side: 1 }
    ]);
    expect(state.score).toEqual([2, 0]);
    expect(state.round).toBe(2);
    expect(replay(initial, state)).toEqual(state);
});

test('SCORE-02: the fifth round ends the battle after the beacon points and replays', () => {
    const state = position(waterArenaId, { '3:3': dummy() }, { '5:3': dummy() }, { round: 5, turn: 0 });
    const initial = structuredClone(state);
    expect(play(state, { kind: 'end', id: 0 })).toBe(true);
    expect(state.log[0].events.map(e => e.kind)).toEqual(['ActivationEnded', 'TurnPassed']);
    expect(play(state, { kind: 'end', id: 1 })).toBe(true);
    expect(state.log[1].events.map(e => e.kind)).toEqual([
        'ActivationEnded',
        'RoundEnded',
        'PointsAwarded',
        'BattleEnded'
    ]);
    expect(state.log[1].events).toEqual([
        { kind: 'ActivationEnded', id: 1 },
        { kind: 'RoundEnded', round: 5 },
        { kind: 'PointsAwarded', side: 0, points: 2, reason: 'beacon', id: 0 },
        { kind: 'BattleEnded', winner: 0 }
    ]);
    expect(state.score).toEqual([2, 0]);
    expect(state.winner).toBe(0);
    expect(replay(initial, state)).toEqual(state);
});

test('TURN-02: play() rejects events and unknown commands without changing the battle', () => {
    const state = position(waterArenaId, { '1:3': dummy() }, { '4:3': dummy() });
    const before = structuredClone(state);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberately invalid command to verify rejection.
    expect(play(state, { kind: 'Deployed', id: 0, to: 7 } as unknown as Action)).toBe(false);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberately invalid command to verify rejection.
    expect(play(state, { kind: 'RoundStarted', round: 1, side: 0 } as unknown as Action)).toBe(false);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Deliberately invalid command to verify rejection.
    expect(play(state, { kind: 'fly', id: 0, cell: 7 } as unknown as Action)).toBe(false);
    expect(state).toEqual(before);
});

test('TURN-02: extra fields of a valid command stay out of the journal', () => {
    const state = position(waterArenaId, { '1:3': dummy() }, { '4:3': dummy() });
    const cell = cellAt(state, '2:3');
    const action = { kind: 'move', id: 0, cell, extra: true } as const;
    expect(play(state, action)).toBe(true);
    expect(state.log[0].action).toEqual({ kind: 'move', id: 0, cell });
    expect(play(state, { kind: 'end', id: 0, extra: true } as Action)).toBe(true);
    expect(state.log[1].action).toEqual({ kind: 'end', id: 0 });
});

test('SCORE-01: a kill awards the configured points when the enemy squad survives', () => {
    const state = position(
        waterArenaId,
        { '2:3': dummy({ damage: 5 }) },
        { '3:3': dummy({ hp: 2 }), '4:3': dummy() },
        { rules: { rounds: 5, destroyPoints: 3, beaconPoints: 2 } }
    );
    const initial = structuredClone(state);
    expect(play(state, { kind: 'attack', id: 0, cell: cellAt(state, '3:3') })).toBe(true);
    expect(state.log[0].events).toContainEqual({
        kind: 'PointsAwarded',
        side: 0,
        points: 3,
        reason: 'destroyed',
        id: 1
    });
    expect(state.score).toEqual([3, 0]);
    expect(state.winner).toBe(null);
    expect(replay(initial, state)).toEqual(state);
});

test('SCORE-02: a two-round battle with three beacon points ends on schedule and scores each round', () => {
    const state = position(
        waterArenaId,
        { '2:3': dummy() },
        { '5:3': dummy() },
        {
            rules: { rounds: 2, destroyPoints: 3, beaconPoints: 3 }
        }
    );
    expect(play(state, { kind: 'move', id: 0, cell: cellAt(state, '3:3') })).toBe(true);
    skip(state);
    skip(state);
    expect(state.score).toEqual([3, 0]);
    expect(state.round).toBe(2);
    expect(state.winner).toBe(null);
    skip(state);
    skip(state);
    expect(state.score).toEqual([6, 0]);
    expect(state.round).toBe(2);
    expect(state.winner).toBe(0);
});

test('SCORE-01, SCORE-02: zero point values emit no PointsAwarded events', () => {
    const kill = position(
        waterArenaId,
        { '2:3': dummy({ damage: 5 }) },
        { '3:3': dummy({ hp: 2 }), '4:3': dummy() },
        { rules: { rounds: 5, destroyPoints: 0, beaconPoints: 2 } }
    );
    expect(play(kill, { kind: 'attack', id: 0, cell: cellAt(kill, '3:3') })).toBe(true);
    expect(kill.log[0].events.some(e => e.kind === 'PointsAwarded')).toBe(false);
    expect(kill.score).toEqual([0, 0]);

    const beacon = position(
        waterArenaId,
        { '2:3': dummy() },
        { '5:3': dummy() },
        {
            rules: { rounds: 5, destroyPoints: 2, beaconPoints: 0 }
        }
    );
    expect(play(beacon, { kind: 'move', id: 0, cell: cellAt(beacon, '3:3') })).toBe(true);
    skip(beacon);
    skip(beacon);
    expect(beacon.log.at(-1)?.events.some(e => e.kind === 'PointsAwarded')).toBe(false);
    expect(beacon.score).toEqual([0, 0]);
});

test('newBattle validates and copies the mode numbers', () => {
    expect(defaultRules).toEqual({ rounds: 5, destroyPoints: 2, beaconPoints: 2 });
    const rules = { rounds: 3, destroyPoints: 1, beaconPoints: 4 };
    const state = newBattle(waterArenaId, undefined, rules);
    expect(state.rules).toEqual(rules);
    expect(state.rules).not.toBe(rules);
    rules.rounds = 99;
    expect(state.rules.rounds).toBe(3);
    const fresh = newBattle(waterArenaId);
    expect(fresh.rules).not.toBe(defaultRules);
    expect(defaultRules).toEqual({ rounds: 5, destroyPoints: 2, beaconPoints: 2 });
    expect(() => newBattle(waterArenaId, undefined, { rounds: 0 })).toThrow('rounds');
    expect(() => newBattle(waterArenaId, undefined, { rounds: 2.5 })).toThrow('rounds');
    expect(() => newBattle(waterArenaId, undefined, { destroyPoints: -1 })).toThrow('destroyPoints');
    expect(() => newBattle(waterArenaId, undefined, { beaconPoints: 1.5 })).toThrow('beaconPoints');
});
