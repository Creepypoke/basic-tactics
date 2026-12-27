import * as attackAction from './action-attack';
import * as deployAction from './action-deploy';
import * as endAction from './action-end';
import * as moveAction from './action-move';
import * as readyAction from './action-ready';
import * as skillAction from './action-skill';
import { defaultArenaId, getArena } from './arenas';
import { at } from './at';
import { applyEvent, type BattleEvent, type Emit } from './events';
import { skills } from './skills';
import squads from './squads.json';
import * as roundSystem from './system-round';
import * as scoreSystem from './system-score';
import * as turnSystem from './system-turn';
import * as victorySystem from './system-victory';

export { squads };
export type Rules = { readonly rounds: number; readonly destroyPoints: number; readonly beaconPoints: number };
// Числа режима стабильны: партия копирует их в себя и не мутирует (ADR 0003).
export const defaultRules: Rules = Object.freeze({ rounds: 5, destroyPoints: 2, beaconPoints: 2 });
export type Unit = (typeof squads)[number]['units'][number] & {
    id: number;
    side: number;
    cell: number;
    maxHp: number;
    spent: boolean;
    marked: boolean;
    readyAt: number;
};
export type TargetedAction = 'deploy' | 'move' | 'attack' | 'skill';
export type Action = { kind: TargetedAction | 'end'; id: number; cell?: number } | { kind: 'ready' };
type LogEntry = { round: number; action: Action; events: BattleEvent[] };
export type Battle = {
    readonly arenaId: string;
    rules: Rules;
    units: Unit[];
    log: LogEntry[];
    ready: boolean[];
    round: number;
    turn: number;
    moved: number | null;
    score: number[];
    winner: number | 'draw' | null;
};

export function newBattle(
    arenaId = defaultArenaId,
    rosters = squads.map(s => s.units),
    rules: Partial<Rules> = {}
): Battle {
    const arena = getArena(arenaId);
    const resolved: Rules = { ...defaultRules, ...rules };
    if (!Number.isInteger(resolved.rounds) || resolved.rounds < 1)
        throw new Error('Invalid rules: rounds must be an integer >= 1');
    if (!Number.isInteger(resolved.destroyPoints) || resolved.destroyPoints < 0)
        throw new Error('Invalid rules: destroyPoints must be an integer >= 0');
    if (!Number.isInteger(resolved.beaconPoints) || resolved.beaconPoints < 0)
        throw new Error('Invalid rules: beaconPoints must be an integer >= 0');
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
        rules: resolved,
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
// Боец жив и ещё не ходил: общее условие выбора бойца и передачи очереди (TURN-01, TURN-02).
export const canAct = (u: Unit) => u.hp > 0 && !u.spent;
export const selectable = (state: Battle, u: Unit) =>
    state.winner === null &&
    u.side === state.turn &&
    canAct(u) &&
    (state.round === 0 ? u.cell < 0 : u.cell >= 0) &&
    (state.moved === null || state.moved === u.id);

// Цель выбирается действием бойца: у каждого действия своя геометрия — зона, трассы атаки, дистанция навыка.
export function targets(state: Battle, u: Unit, command: TargetedAction) {
    switch (command) {
        case 'deploy':
            return deployAction.targets(state, u);
        case 'move':
            return moveAction.targets(state, u);
        case 'attack':
            return attackAction.targets(state, u);
        case 'skill':
            return skillAction.targets(state, u);
        default: {
            // Неизвестная команда (вызов из сырого JSON) просто не получает целей.
            const unknown: never = command;
            void unknown;
            return new Set<number>();
        }
    }
}

export function play(state: Battle, action: Action): boolean {
    if (!action || typeof action !== 'object') return false;
    const events: BattleEvent[] = [];
    const emit: Emit = event => {
        events.push(event);
        applyEvent(state, event);
    };
    if (action.kind === 'ready') {
        if (!readyAction.available(state) || 'cell' in action || 'id' in action) return false;
        const round = state.round;
        readyAction.resolve(state, emit);
        turnSystem.afterReady(state, emit);
        state.log.push({ round, action: { kind: 'ready' }, events });
        return true;
    }
    if (!Number.isInteger(action.id)) return false;
    const actor = state.units[action.id];
    if (!actor || !selectable(state, actor)) return false;
    const { id, kind, cell } = action;
    const { round } = state;
    // Снимок живых берётся до действия: очки за уничтоженных (SCORE-01) и смещения навыков считаются по нему.
    const living = state.units.filter(u => u.hp);
    if (kind === 'end') {
        if (!endAction.available(state) || cell !== undefined) return false;
        endAction.resolve();
    } else {
        if (cell === undefined || !targets(state, actor, kind).has(cell)) return false;
        switch (kind) {
            case 'deploy': {
                deployAction.resolve(id, cell, emit);
                turnSystem.afterDeploy(state, emit);
                state.log.push({ round, action: { kind, id, cell }, events });
                return true;
            }
            case 'move': {
                moveAction.resolve(actor, cell, emit);
                // Единый порядок расчёта после всех действий (тикет #13): у move он заканчивается
                // шагами очков. Move не меняет ОЗ, поэтому очков не будет, но вызов сохраняет порядок.
                scoreSystem.awardDestroyed(state, living, emit);
                state.log.push({ round, action: { kind, id, cell }, events });
                return true;
            }
            case 'attack': {
                attackAction.resolve(actor, occupant(state, cell)!, cell, emit);
                break;
            }
            case 'skill': {
                skillAction.resolve(state, actor, occupant(state, cell)!, living, emit);
                break;
            }
            default: {
                const unknown: never = kind;
                throw new Error(`Unknown action: ${JSON.stringify(unknown)}`);
            }
        }
    }
    // Модули attack, skill и end объявляют endsActivation (конвенция тикета), но play() флаг не читает:
    // до общего блока доходят только они — deploy и move вышли ранним return. Здесь play() сам создаёт
    // ActivationEnded и считает по порядку правил: очки за уничтоженных (SCORE-01) → конец активации →
    // победа уничтожением → очередь (TURN-01) → если ходить некем, расчёт раунда (SCORE-02).
    scoreSystem.awardDestroyed(state, living, emit);
    emit({ kind: 'ActivationEnded', id });
    if (!victorySystem.elimination(state, emit) && !turnSystem.pass(state, emit)) roundSystem.end(state, emit);
    // At this point cell is undefined only for 'end' (checked above), so narrowing by cell keeps the journal shape.
    state.log.push({ round, action: cell === undefined ? { kind, id } : { kind, id, cell }, events });
    return true;
}
