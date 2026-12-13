import type { Unit } from './main';
import { board, distance, passable } from './map';

export function hit(target: Unit, damage: number) {
    target.hp = Math.max(0, target.hp - damage - (target.marked ? 2 : 0));
    target.marked = false;
}

type Skill = {
    name: string;
    text: string;
    range: number;
    ally?: boolean;
    valid?: (actor: Unit, target: Unit) => boolean;
    apply: (actor: Unit, target: Unit, living: Unit[]) => void;
};

export const skills: Record<string, Skill> = {
    ram: {
        name: 'Таран',
        text: 'Толчок и 1 урон, при столкновении 3',
        range: 1,
        apply(a, t, living) {
            const dest = t.cell + (t.cell - a.cell);
            if (passable(dest) && distance(dest, t.cell) === 1 && !living.some(u => u.cell === dest)) {
                t.cell = dest;
                hit(t, 1);
            } else hit(t, 3);
        }
    },
    blast: {
        name: 'Импульс',
        text: '2 урона цели и соседним врагам',
        range: 3,
        apply(a, t, living) {
            for (const u of living) if (u.side !== a.side && distance(u.cell, t.cell) <= 1) hit(u, 2);
        }
    },
    swap: {
        name: 'Рокировка',
        text: 'Обмен местами с союзником',
        range: 4,
        ally: true,
        valid: (a, t) => a !== t,
        apply(a, t) {
            [a.cell, t.cell] = [t.cell, a.cell];
        }
    },
    repair: {
        name: 'Ремонт',
        text: '+3 ОЗ себе или союзнику, снятие метки',
        range: 3,
        ally: true,
        valid: (_, t) => t.hp < t.maxHp || t.marked,
        apply(_, t) {
            t.hp = Math.min(t.maxHp, t.hp + 3);
            t.marked = false;
        }
    },
    drain: {
        name: 'Поглощение',
        text: '2 урона врагу и +2 ОЗ себе',
        range: 1,
        apply(a, t) {
            hit(t, 2);
            a.hp = Math.min(a.maxHp, a.hp + 2);
        }
    },
    mark: {
        name: 'Метка',
        text: '1 урон сейчас и +2 к следующему удару',
        range: 5,
        apply(_, t) {
            hit(t, 1);
            t.marked = true;
        }
    },
    finish: {
        name: 'Добивание',
        text: '3 урона раненому врагу',
        range: 2,
        valid: (_, t) => t.hp < t.maxHp,
        apply(_, t) {
            hit(t, 3);
        }
    },
    pull: {
        name: 'Притяжение',
        text: '1 урон и притяжение на клетку',
        range: 4,
        valid: (a, t) =>
            a.cell % board.width === t.cell % board.width ||
            Math.floor(a.cell / board.width) === Math.floor(t.cell / board.width),
        apply(a, t, living) {
            const dest = t.cell + (a.cell - t.cell) / distance(a.cell, t.cell);
            if (passable(dest) && !living.some(u => u.cell === dest)) t.cell = dest;
            hit(t, 1);
        }
    }
};
