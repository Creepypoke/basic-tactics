import type { Unit } from './state';
import { distance, passable, type Arena } from './map';
import type { Emit } from './events';

export function hit(target: Unit, damage: number, emit: Emit) {
    const bonus = target.marked ? 2 : 0;
    const lost = Math.min(target.hp, damage + bonus);
    emit({ kind: 'Damaged', id: target.id, base: damage, bonus, lost });
    if (target.marked) emit({ kind: 'StatusChanged', id: target.id, status: 'mark', active: false });
    if (target.hp === 0) emit({ kind: 'Destroyed', id: target.id });
}

export type Skill = {
    name: string;
    text: string;
    range: number;
    ally?: boolean;
    valid?: (actor: Unit, target: Unit, arena: Arena) => boolean;
    apply: (actor: Unit, target: Unit, living: Unit[], arena: Arena, emit: Emit) => void;
};

export const skills: Record<string, Skill> = {
    ram: {
        name: 'Таран',
        text: 'Толчок и 1 урон, при столкновении 3',
        range: 1,
        apply(a, t, living, arena, emit) {
            const dest = t.cell + (t.cell - a.cell);
            if (passable(arena, dest) && distance(arena, dest, t.cell) === 1 && !living.some(u => u.cell === dest)) {
                emit({ kind: 'Displaced', id: t.id, from: t.cell, to: dest, cause: 'push' });
                hit(t, 1, emit);
            } else hit(t, 3, emit);
        }
    },
    blast: {
        name: 'Импульс',
        text: '2 урона цели и соседним врагам',
        range: 3,
        apply(a, t, living, arena, emit) {
            for (const u of living) if (u.side !== a.side && distance(arena, u.cell, t.cell) <= 1) hit(u, 2, emit);
        }
    },
    swap: {
        name: 'Рокировка',
        text: 'Обмен местами с союзником',
        range: 4,
        ally: true,
        valid: (a, t) => a !== t,
        apply(a, t, _living, _arena, emit) {
            const [fromA, fromT] = [a.cell, t.cell];
            emit({ kind: 'Displaced', id: a.id, from: fromA, to: fromT, cause: 'swap' });
            emit({ kind: 'Displaced', id: t.id, from: fromT, to: fromA, cause: 'swap' });
        }
    },
    repair: {
        name: 'Ремонт',
        text: '+3 ОЗ себе или союзнику, снятие метки',
        range: 3,
        ally: true,
        valid: (_, t) => t.hp < t.maxHp || t.marked,
        apply(_, t, _living, _arena, emit) {
            const amount = Math.min(3, t.maxHp - t.hp);
            if (amount > 0) emit({ kind: 'Healed', id: t.id, amount });
            if (t.marked) emit({ kind: 'StatusChanged', id: t.id, status: 'mark', active: false });
        }
    },
    drain: {
        name: 'Поглощение',
        text: '2 урона врагу и +2 ОЗ себе',
        range: 1,
        apply(a, t, _living, _arena, emit) {
            hit(t, 2, emit);
            const amount = Math.min(2, a.maxHp - a.hp);
            if (amount > 0) emit({ kind: 'Healed', id: a.id, amount });
        }
    },
    mark: {
        name: 'Метка',
        text: '1 урон сейчас и +2 к следующему удару',
        range: 5,
        apply(_, t, _living, _arena, emit) {
            hit(t, 1, emit);
            emit({ kind: 'StatusChanged', id: t.id, status: 'mark', active: true });
        }
    },
    finish: {
        name: 'Добивание',
        text: '3 урона раненому врагу',
        range: 2,
        valid: (_, t) => t.hp < t.maxHp,
        apply(_, t, _living, _arena, emit) {
            hit(t, 3, emit);
        }
    },
    pull: {
        name: 'Притяжение',
        text: '1 урон и притяжение на клетку',
        range: 4,
        valid: (a, t, arena) =>
            a.cell % arena.width === t.cell % arena.width ||
            Math.floor(a.cell / arena.width) === Math.floor(t.cell / arena.width),
        apply(a, t, living, arena, emit) {
            const dest = t.cell + (a.cell - t.cell) / distance(arena, a.cell, t.cell);
            if (passable(arena, dest) && !living.some(u => u.cell === dest)) {
                emit({ kind: 'Displaced', id: t.id, from: t.cell, to: dest, cause: 'pull' });
            }
            hit(t, 1, emit);
        }
    }
};

// Object.hasOwn rejects inherited keys like toString; the undefined check narrows the Record type.
export function getSkill(id: string): Skill {
    const skill = skills[id];
    if (!Object.hasOwn(skills, id) || skill === undefined) throw new Error(`Unknown skill: ${id}`);
    return skill;
}
