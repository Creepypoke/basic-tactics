import { defaultRules, newBattle, occupant, squads, type Battle, type Rules, type Unit } from '../src/game/main';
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

export const waterArenaId = testArena('test-water', ['.....', '..~..', '..B..', '.....', '.....']);
export const rockArenaId = testArena('test-rock', ['.....', '..#..', '..B..', '.....', '.....']);
// Only three cells per side have a grass counterpart after a half-turn.
export const tightArenaId = testArena('test-tight', ['#....', '#....', '..B..', '.....', '.....']);

type DummyOptions = Partial<
    Pick<Unit, 'hp' | 'maxHp' | 'move' | 'damage' | 'range' | 'skill' | 'marked' | 'spent' | 'readyAt'>
>;

export function dummy({
    hp,
    maxHp = hp ?? 5,
    marked = false,
    spent = false,
    readyAt = defaultRules.rounds + 1,
    ...stats
}: DummyOptions = {}) {
    return {
        profile: {
            name: 'Манекен',
            role: 'Цель',
            // public/dummy.png is intentionally absent: Phaser never runs in tests, the sprite is never drawn.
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

type UnitSource = string | ReturnType<typeof dummy>;

function resolveUnit(source: UnitSource) {
    if (typeof source !== 'string') return source;
    const profile = squads.flatMap(s => s.units).find(u => u.name === source);
    if (!profile) throw new Error(`Unknown fighter: ${source}`);
    return { profile, initial: {} };
}

export function deployment(arenaId: string, storm: UnitSource[], spark: UnitSource[], rules?: Partial<Rules>) {
    const rosters = [storm.map(resolveUnit), spark.map(resolveUnit)];
    const state = newBattle(
        arenaId,
        rosters.map(roster => roster.map(fighter => fighter.profile)),
        rules
    );
    rosters.flat().forEach(({ initial }, id) => Object.assign(state.units[id], initial));
    return state;
}

export function cellAt(state: Battle, label: string) {
    const arena = getArena(state.arenaId);
    const cell = arena.tiles.findIndex((_, i) => coordinate(arena, i) === label);
    if (cell < 0) throw new Error(`Outside arena: ${label}`);
    return cell;
}

export function position(
    arenaId: string,
    storm: Record<string, UnitSource>,
    spark: Record<string, UnitSource>,
    { round = 1, turn = 0, rules }: { round?: number; turn?: number; rules?: Partial<Rules> } = {}
) {
    const state = deployment(arenaId, Object.values(storm), Object.values(spark), rules);
    const arena = getArena(state.arenaId);
    const labels = [...Object.keys(storm), ...Object.keys(spark)];
    state.round = round;
    state.turn = turn;
    state.ready = [true, true];
    for (const unit of state.units) {
        const label = labels[unit.id];
        const cell = cellAt(state, label);
        if (!passable(arena, cell) || (unit.hp > 0 && occupant(state, cell))) {
            throw new Error(`Invalid position: ${label}`);
        }
        unit.cell = cell;
    }
    return state;
}
