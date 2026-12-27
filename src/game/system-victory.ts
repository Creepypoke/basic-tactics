import { at } from './at';
import type { Emit } from './events';
import type { Battle } from './state';

// SCORE-01: победа уничтожением — немедленная, в любом раунде; проверяется до бонуса маяка.
export function elimination(state: Battle, emit: Emit): boolean {
    const opponent = 1 - state.turn;
    if (state.units.some(u => u.side === opponent && u.hp)) return false;
    emit({ kind: 'BattleEnded', winner: state.turn });
    return true;
}

// SCORE-02: в последнем раунде побеждает сторона с большим счётом; при равенстве — ничья.
export function byScore(state: Battle, emit: Emit): void {
    const a = at(state.score, 0);
    const b = at(state.score, 1);
    emit({ kind: 'BattleEnded', winner: a === b ? 'draw' : a > b ? 0 : 1 });
}
