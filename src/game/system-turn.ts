import type { Emit } from './events';
import { canAct, canReady, type Battle } from './state';

// DEP-01: после высадки очередь уходит сопернику, пока свой отряд не высадился полностью и соперник не готов.
export function afterDeploy(state: Battle, emit: Emit): void {
    if (!canReady(state) && !state.ready[1 - state.turn]) emit({ kind: 'TurnPassed', side: 1 - state.turn });
}

// DEP-02: первая готовость передаёт очередь, вторая открывает первый раунд.
export function afterReady(state: Battle, emit: Emit): void {
    if (state.ready.every(Boolean)) emit({ kind: 'RoundStarted', round: 1, side: 0 });
    else emit({ kind: 'TurnPassed', side: 1 - state.turn });
}

// TURN-01: очередь уходит сопернику, если у него есть доступный боец; иначе очередь остаётся.
export function pass(state: Battle, emit: Emit): boolean {
    const opponent = 1 - state.turn;
    if (!state.units.some(u => u.side === opponent && canAct(u))) return false;
    emit({ kind: 'TurnPassed', side: opponent });
    return true;
}
