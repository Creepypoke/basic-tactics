import { getArena } from './arenas';
import { at } from './at';
import type { Emit } from './events';
import { occupant, selectable, type Battle, type Unit } from './state';

// DEP-01: высадка ставит нерасставленного бойца на свободную клетку своей зоны; только в нулевом раунде.
export function targets(state: Battle, u: Unit): Set<number> {
    const cells = new Set<number>();
    if (!selectable(state, u) || state.round !== 0) return cells;
    for (const cell of at(getArena(state.arenaId).zones, u.side)) if (!occupant(state, cell)) cells.add(cell);
    return cells;
}

// Высадка порождает только Deployed; очередь после неё ведёт система очереди по DEP-01.
export function resolve(id: number, cell: number, emit: Emit): void {
    emit({ kind: 'Deployed', id, to: cell });
}
