import type { BattleEvent } from './events';
import type squads from './squads.json';

// Общая основа движка: типы партии и проверки состояния. Модули действий и систем берут их отсюда, а не из main.ts,
// иначе получится циклический импорт.

export type Rules = { readonly rounds: number; readonly destroyPoints: number; readonly beaconPoints: number };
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
