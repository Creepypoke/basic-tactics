import type { Emit } from './events';
import { canReady, type Battle } from './state';

// Готовность подтверждает окончание высадки (DEP-02); проверка — нынешний canReady().
export function available(state: Battle): boolean {
    return canReady(state);
}

// Готовность порождает только SquadReady; очередь после неё ведёт система очереди по DEP-02.
export function resolve(state: Battle, emit: Emit): void {
    emit({ kind: 'SquadReady', side: state.turn });
}
