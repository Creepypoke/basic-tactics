import type { Emit } from './events';
import { canAct, type Battle } from './state';
import { awardBeacon } from './system-score';
import { byScore } from './system-victory';

// SCORE-02/TURN-01: расчёт раунда наступает, когда доступных бойцов нет ни у кого.
export function end(state: Battle, emit: Emit): void {
    if (state.units.some(u => canAct(u))) return;
    emit({ kind: 'RoundEnded', round: state.round });
    awardBeacon(state, emit);
    if (state.round === state.rules.rounds) byScore(state, emit);
    else emit({ kind: 'RoundStarted', round: state.round + 1, side: state.round % 2 });
}
