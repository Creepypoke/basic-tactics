import { getArena } from './arenas';
import type { Emit } from './events';
import { adjacent, passable } from './map';
import { occupant, selectable, type Battle, type Unit } from './state';

// Движение не завершает активацию бойца (TURN-02): ход остаётся у закреплённого бойца.
export const endsActivation = false;

// TURN-02: движение необязательно и закрепляет бойца до конца активации; в нулевом раунде движения нет.
export function targets(state: Battle, u: Unit): Set<number> {
    const cells = new Set<number>();
    if (!selectable(state, u) || state.round === 0 || state.moved !== null) return cells;
    const arena = getArena(state.arenaId);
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
    return cells;
}

// Движение порождает только Moved; боец остаётся закреплённым (TURN-02).
export function resolve(u: Unit, cell: number, emit: Emit): void {
    emit({ kind: 'Moved', id: u.id, from: u.cell, to: cell });
}
