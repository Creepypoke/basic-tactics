import squads from './squads.json';
import { adjacent, board, distance, passable } from './map';
import { hit, skills } from './skills';

export { squads };
export const rounds = 5;
export type Unit = (typeof squads)[number]['units'][number] & {
    id: number;
    side: number;
    cell: number;
    maxHp: number;
    spent: boolean;
    marked: boolean;
    readyAt: number;
};
export type Mode = 'move' | 'attack' | 'skill';
export type Action = { kind: Mode | 'end'; id: number; cell?: number };
export type Battle = {
    units: Unit[];
    round: number;
    turn: number;
    moved: number | null;
    score: number[];
    winner: number | 'draw' | null;
};

export function newBattle(): Battle {
    const units: Unit[] = [];
    if (squads.length !== 2) throw new Error('Expected two squads');
    squads.forEach((squad, side) => {
        if (!squad.units.length || squad.units.length > 4) throw new Error('Expected 1–4 units');
        squad.units.forEach((unit, i) => {
            const cell = board.spawns.get(`${side ? 'b' : 'a'}${i + 1}`);
            if (cell === undefined || !Object.hasOwn(skills, unit.skill) ||
                ![unit.hp, unit.damage, unit.range, unit.move].every(n => Number.isInteger(n) && n > 0)) {
                throw new Error(`Invalid spawn or unit: ${unit.name}`);
            }
            units.push({ ...unit, id: units.length, side, cell, maxHp: unit.hp,
                spent: false, marked: false, readyAt: 1 });
        });
    });
    return { units, round: 1, turn: 0, moved: null, score: [0, 0], winner: null };
}

export const occupant = (state: Battle, cell: number) => state.units.find(u => u.hp && u.cell === cell);
export const selectable = (state: Battle, u: Unit) =>
    state.winner === null && u.side === state.turn && u.hp > 0 && !u.spent &&
    (state.moved === null || state.moved === u.id);

// Movement follows open tiles. Attacks follow a ray; skills use Manhattan distance.
export function targets(state: Battle, u: Unit, mode: Mode) {
    const cells = new Set<number>();
    if (!selectable(state, u)) return cells;
    if (mode === 'move') {
        if (state.moved !== null) return cells;
        let edge = [u.cell];
        for (let step = 0; step < u.move; step++) {
            const next: number[] = [];
            for (const cell of edge) for (const n of adjacent(cell)) {
                if (!cells.has(n) && passable(n) && !occupant(state, n)) {
                    cells.add(n);
                    next.push(n);
                }
            }
            edge = next;
        }
    } else if (mode === 'attack') {
        for (const n of adjacent(u.cell)) {
            const delta = n - u.cell;
            for (let i = 1; i <= u.range; i++) {
                const cell = u.cell + delta * i;
                if (!board.tiles[cell] || board.tiles[cell] === 'rock' || distance(cell - delta, cell) !== 1) break;
                const target = occupant(state, cell);
                if (target) {
                    if (target.side !== u.side) cells.add(cell);
                    break;
                }
            }
        }
    } else if (mode === 'skill' && u.readyAt <= state.round) {
        const skill = skills[u.skill];
        for (const t of state.units) {
            if (!t.hp || (t.side === u.side) !== !!skill.ally || distance(u.cell, t.cell) > skill.range) continue;
            if (!skill.valid || skill.valid(u, t)) cells.add(t.cell);
        }
    }
    return cells;
}

export function play(state: Battle, action: Action): boolean {
    if (!action || !Number.isInteger(action.id)) return false;
    const actor = state.units[action.id];
    if (!actor || !selectable(state, actor)) return false;
    const { kind, cell } = action;
    if (kind !== 'end') {
        if (cell === undefined || !targets(state, actor, kind).has(cell)) return false;
        if (kind === 'move') {
            actor.cell = cell;
            state.moved = actor.id;
            return true;
        }
        const living = state.units.filter(u => u.hp);
        const target = occupant(state, cell)!;
        if (kind === 'attack') hit(target, actor.damage);
        else {
            skills[actor.skill].apply(actor, target, living);
            actor.readyAt = state.round + 2;
        }
        state.score[state.turn] += 2 * living.filter(u => !u.hp).length;
    }
    actor.spent = true;
    state.moved = null;
    const opponent = 1 - state.turn;
    if (!state.units.some(u => u.side === opponent && u.hp)) {
        state.winner = state.turn;
    } else if (state.units.some(u => u.hp && !u.spent && u.side === opponent)) {
        state.turn = opponent;
    } else if (!state.units.some(u => u.hp && !u.spent)) {
        const owner = occupant(state, board.beacon);
        if (owner) state.score[owner.side] += 2;
        if (state.round === rounds) {
            const [a, b] = state.score;
            state.winner = a === b ? 'draw' : a > b ? 0 : 1;
        } else {
            state.turn = state.round % 2;
            state.round++;
            for (const u of state.units) u.spent = false;
        }
    }
    return true;
}
