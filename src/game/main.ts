import squads from './squads.json';
import { defaultArenaId, getArena } from './arenas';
import { adjacent, distance, passable } from './map';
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
export type Mode = 'deploy' | 'move' | 'attack' | 'skill';
export type Action = { kind: Mode | 'end'; id: number; cell?: number } | { kind: 'ready' };
type Effect = { id: number; from: number; to: number; delta: number; hp: number; mark: number };
type UnitEntry = { round: number; id: number } & (
    | { kind: 'deploy'; to: number }
    | { kind: 'move'; from: number; to: number }
    | { kind: 'attack' | 'skill'; target: number; cell: number; effects: Effect[]; points: number }
    | { kind: 'end' }
    | { kind: 'flag'; points: number }
);
type LogEntry = UnitEntry | { round: 0; kind: 'ready'; side: number };
export type Battle = {
    readonly arenaId: string;
    units: Unit[];
    log: LogEntry[];
    ready: boolean[];
    round: number;
    turn: number;
    moved: number | null;
    score: number[];
    winner: number | 'draw' | null;
};

export function newBattle(arenaId = defaultArenaId, rosters = squads.map(s => s.units)): Battle {
    const arena = getArena(arenaId);
    const units: Unit[] = [];
    if (rosters.length !== 2) throw new Error('Expected two squads');
    for (const [side, roster] of rosters.entries()) {
        if (!roster?.length || roster.length > 4) throw new Error('Expected 1–4 units');
        if (arena.zones[side].length < roster.length) throw new Error('Not enough deployment cells');
        for (const unit of roster) {
            if (!unit) throw new Error('Invalid unit: missing roster entry');
            if (
                !Object.hasOwn(skills, unit.skill) ||
                ![unit.hp, unit.damage, unit.range, unit.move].every(n => Number.isInteger(n) && n > 0)
            ) {
                throw new Error(`Invalid unit: ${unit.name}`);
            }
            units.push({
                ...unit,
                id: units.length,
                side,
                cell: -1,
                maxHp: unit.hp,
                spent: false,
                marked: false,
                readyAt: 1
            });
        }
    }
    return {
        arenaId,
        units,
        log: [],
        ready: [false, false],
        round: 0,
        turn: 0,
        moved: null,
        score: [0, 0],
        winner: null
    };
}

export const occupant = (state: Battle, cell: number) => state.units.find(u => u.hp && u.cell >= 0 && u.cell === cell);
export const canReady = (state: Battle) =>
    state.round === 0 && !state.ready[state.turn] && state.units.every(u => u.side !== state.turn || u.cell >= 0);
export const selectable = (state: Battle, u: Unit) =>
    state.winner === null &&
    u.side === state.turn &&
    u.hp > 0 &&
    !u.spent &&
    (state.round === 0 ? u.cell < 0 : u.cell >= 0) &&
    (state.moved === null || state.moved === u.id);

// Movement follows open tiles. Attacks follow a ray; skills use Manhattan distance.
export function targets(state: Battle, u: Unit, mode: Mode) {
    const arena = getArena(state.arenaId);
    const cells = new Set<number>();
    if (!selectable(state, u)) return cells;
    if (state.round === 0) {
        if (mode === 'deploy')
            for (const cell of arena.zones[u.side]) {
                if (!occupant(state, cell)) cells.add(cell);
            }
        return cells;
    }
    if (mode === 'move') {
        if (state.moved !== null) return cells;
        let edge = [u.cell];
        for (let step = 0; step < u.move; step++) {
            const next: number[] = [];
            for (const cell of edge)
                for (const n of adjacent(arena, cell)) {
                    if (!cells.has(n) && passable(arena, n) && !occupant(state, n)) {
                        cells.add(n);
                        next.push(n);
                    }
                }
            edge = next;
        }
    } else if (mode === 'attack') {
        for (const n of adjacent(arena, u.cell)) {
            const delta = n - u.cell;
            for (let i = 1; i <= u.range; i++) {
                const cell = u.cell + delta * i;
                if (!arena.tiles[cell] || arena.tiles[cell] === 'rock' || distance(arena, cell - delta, cell) !== 1)
                    break;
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
            if (!t.hp || (t.side === u.side) !== !!skill.ally || distance(arena, u.cell, t.cell) > skill.range)
                continue;
            if (!skill.valid || skill.valid(u, t, arena)) cells.add(t.cell);
        }
    }
    return cells;
}

export function play(state: Battle, action: Action): boolean {
    const arena = getArena(state.arenaId);
    if (!action || typeof action !== 'object') return false;
    if (action.kind === 'ready') {
        if (!canReady(state) || 'cell' in action || 'id' in action) return false;
        state.log.push({ round: 0, kind: 'ready', side: state.turn });
        state.ready[state.turn] = true;
        if (state.ready.every(Boolean)) {
            state.round = 1;
            state.turn = 0;
        } else state.turn = 1 - state.turn;
        return true;
    }
    if (!Number.isInteger(action.id)) return false;
    const actor = state.units[action.id];
    if (!actor || !selectable(state, actor)) return false;
    const { id, kind, cell } = action;
    const { round, log } = state;
    if (kind === 'end') {
        if (!round || cell !== undefined) return false;
        log.push({ round, id, kind });
    } else {
        if (cell === undefined || !targets(state, actor, kind).has(cell)) return false;
        if (kind === 'deploy') {
            actor.cell = cell;
            log.push({ round, id, kind, to: cell });
            if (!canReady(state) && !state.ready[1 - state.turn]) state.turn = 1 - state.turn;
            return true;
        }
        if (kind === 'move') {
            log.push({ round, id, kind, from: actor.cell, to: cell });
            actor.cell = cell;
            state.moved = actor.id;
            return true;
        }
        const living = state.units.filter(u => u.hp);
        const before = living.map(u => ({ ...u }));
        const target = occupant(state, cell)!;
        if (kind === 'attack') hit(target, actor.damage);
        else {
            skills[actor.skill].apply(actor, target, living, arena);
            actor.readyAt = state.round + 2;
        }
        const points = 2 * living.filter(u => !u.hp).length;
        state.score[state.turn] += points;
        const effects: Effect[] = [];
        for (const prev of before) {
            const u = state.units[prev.id];
            const delta = u.hp - prev.hp,
                mark = Number(u.marked) - Number(prev.marked);
            if (delta || mark || u.cell !== prev.cell) {
                effects.push({ id: u.id, from: prev.cell, to: u.cell, delta, hp: u.hp, mark });
            }
        }
        log.push({ round, id, kind, target: target.id, cell, effects, points });
    }
    actor.spent = true;
    state.moved = null;
    const opponent = 1 - state.turn;
    if (!state.units.some(u => u.side === opponent && u.hp)) {
        state.winner = state.turn;
    } else if (state.units.some(u => u.hp && !u.spent && u.side === opponent)) {
        state.turn = opponent;
    } else if (!state.units.some(u => u.hp && !u.spent)) {
        const owner = occupant(state, arena.beacon);
        if (owner) {
            const points = 2;
            state.score[owner.side] += points;
            log.push({ round, id: owner.id, kind: 'flag', points });
        }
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
