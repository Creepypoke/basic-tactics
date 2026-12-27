import { getArena } from './arenas';
import type { Emit } from './events';
import { distance } from './map';
import { selectable, type Battle, type Unit } from './state';
import { getSkill } from './skills';

// Навык завершает активацию бойца (TURN-02).
export const endsActivation = true;

// SK-00: навык выбирает цели по стороне, манхэттенской дистанции и своему фильтру; перезарядка проверяется первой.
export function targets(state: Battle, u: Unit): Set<number> {
    const cells = new Set<number>();
    if (!selectable(state, u) || state.round === 0 || u.readyAt > state.round) return cells;
    const arena = getArena(state.arenaId);
    const skill = getSkill(u.skill);
    for (const t of state.units) {
        if (!t.hp || (t.side === u.side) !== !!skill.ally || distance(arena, u.cell, t.cell) > skill.range) continue;
        if (!skill.valid || skill.valid(u, t, arena)) cells.add(t.cell);
    }
    return cells;
}

export function resolve(state: Battle, actor: Unit, target: Unit, living: Unit[], emit: Emit): void {
    emit({
        kind: 'SkillUsed',
        id: actor.id,
        from: actor.cell,
        target: target.id,
        cell: target.cell,
        readyAt: state.round + 2
    });
    getSkill(actor.skill).apply(actor, target, living, getArena(state.arenaId), emit);
}
