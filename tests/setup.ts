import { newBattle, occupant, rounds, squads, type Battle, type Unit } from '../src/game/main';
import { getArena, registerArena } from '../src/game/arenas';
import { coordinate, passable } from '../src/game/map';

function testArena(arenaId: string, rows: string[]) {
    const terrain = { '.': 'grass', '~': 'water', '#': 'rock', B: 'beacon' };
    const symbols = Object.keys(terrain);
    registerArena(arenaId, {
        orientation: 'orthogonal',
        infinite: false,
        width: rows[0].length,
        height: rows.length,
        tilewidth: 32,
        tileheight: 32,
        tilesets: [{ firstgid: 1, tiles: Object.values(terrain).map((type, id) => ({ id, type })) }],
        layers: [
            { name: 'ground', data: Array.from(rows.join(''), symbol => symbols.indexOf(symbol) + 1) },
            { name: 'spawns', objects: [] }
        ]
    });
    return arenaId;
}

export const waterArena = testArena('test-water', ['.....', '..~..', '..B..', '.....', '.....']);
export const rockArena = testArena('test-rock', ['.....', '..#..', '..B..', '.....', '.....']);

type DummyOptions = Partial<
    Pick<Unit, 'hp' | 'maxHp' | 'move' | 'damage' | 'range' | 'skill' | 'marked' | 'spent' | 'readyAt'>
>;

export function dummy({
    hp,
    maxHp = hp ?? 5,
    marked = false,
    spent = false,
    readyAt = rounds + 1,
    ...stats
}: DummyOptions = {}) {
    return {
        profile: {
            name: 'Манекен',
            role: 'Цель',
            sprite: 'dummy',
            hp: maxHp,
            move: 1,
            damage: 1,
            range: 1,
            skill: 'ram',
            ...stats
        },
        initial: { hp: hp ?? maxHp, marked, spent, readyAt }
    };
}

type Fighter = string | ReturnType<typeof dummy>;

function resolveFighter(fighter: Fighter) {
    if (typeof fighter !== 'string') return fighter;
    const profile = squads.flatMap(s => s.units).find(u => u.name === fighter);
    if (!profile) throw new Error(`Unknown fighter: ${fighter}`);
    return { profile, initial: {} };
}

export function deployment(arenaId: string, storm: Fighter[], spark: Fighter[]) {
    const rosters = [storm.map(resolveFighter), spark.map(resolveFighter)];
    const state = newBattle(
        arenaId,
        rosters.map(roster => roster.map(fighter => fighter.profile))
    );
    rosters.flat().forEach(({ initial }, id) => Object.assign(state.units[id], initial));
    return state;
}

export function cell(state: Battle, label: string) {
    const arena = getArena(state.arenaId);
    const index = arena.tiles.findIndex((_, i) => coordinate(arena, i) === label);
    if (index < 0) throw new Error(`Outside arena: ${label}`);
    return index;
}

export function position(
    arenaId: string,
    storm: Record<string, Fighter>,
    spark: Record<string, Fighter>,
    { round = 1, turn = 0 } = {}
) {
    const state = deployment(arenaId, Object.values(storm), Object.values(spark));
    const arena = getArena(state.arenaId);
    const labels = [...Object.keys(storm), ...Object.keys(spark)];
    state.round = round;
    state.turn = turn;
    state.ready = [true, true];
    for (const unit of state.units) {
        const label = labels[unit.id];
        const index = cell(state, label);
        if (!passable(arena, index) || (unit.hp > 0 && occupant(state, index))) {
            throw new Error(`Invalid position: ${label}`);
        }
        unit.cell = index;
    }
    return state;
}
