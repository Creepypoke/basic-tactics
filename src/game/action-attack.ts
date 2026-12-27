import { getArena } from './arenas';
import type { Emit } from './events';
import { adjacent, distance } from './map';
import { occupant, selectable, type Battle, type Unit } from './state';
import { hit } from './skills';

// Атака завершает активацию бойца (TURN-02).
export const endsActivation = true;

// ATK-01: атака летит по лучу в радиусе range; помеха — камень и первый боец на трассе.
export function targets(state: Battle, u: Unit): Set<number> {
    const cells = new Set<number>();
    if (!selectable(state, u) || state.round === 0) return cells;
    const arena = getArena(state.arenaId);
    for (const n of adjacent(arena, u.cell)) {
        const delta = n - u.cell;
        for (let i = 1; i <= u.range; i++) {
            const cell = u.cell + delta * i;
            if (!arena.tiles[cell] || arena.tiles[cell] === 'rock' || distance(arena, cell - delta, cell) !== 1) break;
            const target = occupant(state, cell);
            if (target) {
                if (target.side !== u.side) cells.add(cell);
                break;
            }
        }
    }
    return cells;
}

export function resolve(actor: Unit, target: Unit, cell: number, emit: Emit): void {
    emit({ kind: 'Attacked', id: actor.id, from: actor.cell, target: target.id, cell });
    hit(target, actor.damage, emit);
}
