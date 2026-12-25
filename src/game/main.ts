import squads from './squads.json';
import { defaultArenaId, getArena } from './arenas';
import { at } from './at';
import { adjacent, distance, passable } from './map';
import { getSkill, hit, skills } from './skills';
import { applyEvent, type BattleEvent, type Emit } from './events';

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
type LogEntry = { round: number; action: Action; events: BattleEvent[] };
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
        if (at(arena.zones, side).length < roster.length) throw new Error('Not enough deployment cells');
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
            for (const cell of at(arena.zones, u.side)) {
                if (!occupant(state, cell)) cells.add(cell);
            }
        return cells;
    }
    switch (mode) {
        case 'deploy':
            // Deployment is only queried in round zero, which returned above.
            break;
        case 'move': {
            if (state.moved !== null) break;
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
            break;
        }
        case 'attack': {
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
            break;
        }
        case 'skill': {
            if (u.readyAt <= state.round) {
                const skill = getSkill(u.skill);
                for (const t of state.units) {
                    if (!t.hp || (t.side === u.side) !== !!skill.ally || distance(arena, u.cell, t.cell) > skill.range)
                        continue;
                    if (!skill.valid || skill.valid(u, t, arena)) cells.add(t.cell);
                }
            }
            break;
        }
        default: {
            // Untyped callers (raw JSON) land here: an unknown mode simply gets no targets.
            const unknown: never = mode;
            void unknown;
        }
    }
    return cells;
}

export function play(state: Battle, action: Action): boolean {
    const arena = getArena(state.arenaId);
    if (!action || typeof action !== 'object') return false;
    const events: BattleEvent[] = [];
    const emit: Emit = event => {
        events.push(event);
        applyEvent(state, event);
    };
    if (action.kind === 'ready') {
        if (!canReady(state) || 'cell' in action || 'id' in action) return false;
        const round = state.round;
        emit({ kind: 'SquadReady', side: state.turn });
        if (state.ready.every(Boolean)) emit({ kind: 'RoundStarted', round: 1, side: 0 });
        else emit({ kind: 'TurnPassed', side: 1 - state.turn });
        state.log.push({ round, action: { kind: 'ready' }, events });
        return true;
    }
    if (!Number.isInteger(action.id)) return false;
    const actor = state.units[action.id];
    if (!actor || !selectable(state, actor)) return false;
    const { id, kind, cell } = action;
    const { round } = state;
    if (kind === 'end') {
        if (!round || cell !== undefined) return false;
    } else {
        if (cell === undefined || !targets(state, actor, kind).has(cell)) return false;
        switch (kind) {
            case 'deploy': {
                emit({ kind: 'Deployed', id, to: cell });
                if (!canReady(state) && !state.ready[1 - state.turn])
                    emit({ kind: 'TurnPassed', side: 1 - state.turn });
                state.log.push({ round, action: { kind, id, cell }, events });
                return true;
            }
            case 'move': {
                emit({ kind: 'Moved', id, from: actor.cell, to: cell });
                state.log.push({ round, action: { kind, id, cell }, events });
                return true;
            }
            case 'attack':
            case 'skill': {
                const living = state.units.filter(u => u.hp);
                const target = occupant(state, cell)!;
                if (kind === 'attack') {
                    emit({ kind: 'Attacked', id, from: actor.cell, target: target.id, cell });
                    hit(target, actor.damage, emit);
                } else {
                    emit({
                        kind: 'SkillUsed',
                        id,
                        from: actor.cell,
                        target: target.id,
                        cell,
                        readyAt: state.round + 2
                    });
                    getSkill(actor.skill).apply(actor, target, living, arena, emit);
                }
                for (const u of living)
                    if (!u.hp)
                        emit({ kind: 'PointsAwarded', side: state.turn, points: 2, reason: 'destroyed', id: u.id });
                break;
            }
            default: {
                const unknown: never = kind;
                throw new Error(`Unknown action: ${JSON.stringify(unknown)}`);
            }
        }
    }
    emit({ kind: 'ActivationEnded', id });
    const opponent = 1 - state.turn;
    if (!state.units.some(u => u.side === opponent && u.hp)) {
        emit({ kind: 'BattleEnded', winner: state.turn });
    } else if (state.units.some(u => u.hp && !u.spent && u.side === opponent)) {
        emit({ kind: 'TurnPassed', side: opponent });
    } else if (!state.units.some(u => u.hp && !u.spent)) {
        emit({ kind: 'RoundEnded', round: state.round });
        const owner = occupant(state, arena.beacon);
        if (owner) emit({ kind: 'PointsAwarded', side: owner.side, points: 2, reason: 'beacon', id: owner.id });
        if (state.round === rounds) {
            const a = at(state.score, 0);
            const b = at(state.score, 1);
            emit({ kind: 'BattleEnded', winner: a === b ? 'draw' : a > b ? 0 : 1 });
        } else {
            emit({ kind: 'RoundStarted', round: state.round + 1, side: state.round % 2 });
        }
    }
    // At this point cell is undefined only for 'end' (checked above), so narrowing by cell keeps the journal shape.
    state.log.push({ round, action: cell === undefined ? { kind, id } : { kind, id, cell }, events });
    return true;
}
