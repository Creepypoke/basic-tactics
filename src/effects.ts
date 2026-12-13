import type { Battle } from './game/main';
import { board, distance } from './game/map';
import { skills } from './game/skills';
import { icon } from './icons';

export const effects = document.createElement('div');
effects.id = 'effects';
effects.setAttribute('aria-hidden', 'true');

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const white = 'brightness(0) invert(1)';
const fade = { opacity: 0 };
const colors: Record<string, string> = {
    attack: '#ffba43',
    ram: '#ffa346',
    blast: '#d88aff',
    swap: '#64faff',
    repair: '#65ffac',
    drain: '#ff527f',
    mark: '#ff527f',
    finish: '#ff5467',
    pull: '#64faff'
};
const x = (cell: number) => cell % board.width;
const y = (cell: number) => Math.floor(cell / board.width);
const offset = (from: number, to: number, amount = 100) =>
    `${(x(to) - x(from)) * amount}% ${(y(to) - y(from)) * amount}%`;

function show(cell: number, html: string, color: string, frames: Keyframe[], duration: number, delay = 0) {
    const el = document.createElement('span');
    el.innerHTML = html;
    el.style.color = color;
    el.style.left = `${(100 * x(cell)) / board.width}%`;
    el.style.top = `${(100 * y(cell)) / board.height}%`;
    effects.append(el);
    el.animate(
        frames.map(frame => ({ opacity: 1, ...frame })),
        { duration, delay, easing: 'ease-out' }
    ).onfinish = () => el.remove();
}

function burst(cell: number, color: string, delay: number, destroyed: boolean) {
    const size = destroyed ? 1.65 : 1;
    show(
        cell,
        icon('burst'),
        color,
        [{ scale: 0.35 }, { scale: size, offset: 0.25 }, { scale: 1.3 * size, opacity: 0 }],
        250,
        delay
    );
    for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        const radius = (i % 2 ? 72 : 54) * size;
        show(
            cell,
            '<i></i>',
            i % 2 ? color : '#fffad3',
            [
                { scale: 1.4 },
                { translate: `${Math.cos(angle) * radius}% ${Math.sin(angle) * radius}%`, scale: 0.25, opacity: 0 }
            ],
            410,
            delay
        );
    }
}

function heal(cell: number, delay: number) {
    for (const shift of [-26, 22, 0]) {
        show(
            cell,
            icon('plus'),
            '#65ffac',
            [
                { translate: `${shift}% 30%`, scale: 0.2 },
                { translate: `${shift}% -10%`, scale: 0.36 },
                { translate: `${shift}% -65%`, scale: 0.28, opacity: 0 }
            ],
            520,
            delay
        );
        delay += 95;
    }
}

function cast(from: number, target: number, skill: string, sprite: Element | null) {
    const range = distance(from, target);
    const impact = reduced.matches ? 0 : 110 + range * 28;
    const tint = colors[skill] ?? '#d88aff';
    if (skill !== 'attack') {
        const dx = x(from) === 0 ? 80 : x(from) === board.width - 1 ? -80 : 0;
        const below = y(from) === 0 || (y(from) < board.height - 1 && y(target) <= y(from));
        const translate = `${dx}% ${below ? 84 : -84}%`;
        show(
            from,
            `<b>${skills[skill].name}</b>`,
            tint,
            [{ translate }, { translate, offset: 0.76 }, { translate, ...fade }],
            900
        );
    }
    if (reduced.matches || skill === 'swap') return impact;
    const reach = range === 1 ? (skill === 'ram' ? 62 : 34) : -4;
    sprite?.animate(
        [
            { translate: '0 0', opacity: 1, filter: 'none' },
            { translate: offset(from, target, reach), filter: `drop-shadow(0 0 6px ${tint})`, opacity: 1 },
            { translate: '0 0' }
        ],
        impact * 2
    );
    if (range > 1 || skill === 'pull') {
        const pull = skill === 'pull';
        const a = pull ? target : from,
            b = pull ? from : target;
        const rotate = `${Math.atan2(y(b) - y(a), x(b) - x(a))}rad`;
        show(
            a,
            pull ? icon('end') : '<i class="bolt"></i>',
            tint,
            [
                { translate: '0 0', rotate, scale: pull ? 0.65 : 1 },
                { translate: offset(a, b), rotate, scale: pull ? 0.35 : 1 }
            ],
            impact
        );
    }
    if (skill === 'blast') {
        show(target, icon('ring'), tint, [{ scale: 0.3 }, { scale: 2.8, ...fade }], 450, impact);
    } else if (skill === 'mark') {
        show(target, icon('lock'), tint, [{ scale: 1.65 }, { scale: 0.9 }, { scale: 0.9, ...fade }], 650, impact);
    } else if (skill === 'finish') {
        for (const sign of [1, -1])
            show(
                target,
                icon('slash'),
                tint,
                [
                    { scale: `${sign * 0.3} .3` },
                    { scale: `${sign * 1.3} 1.3` },
                    { scale: `${sign * 1.5} 1.5`, ...fade }
                ],
                350,
                impact + (sign < 0 ? 90 : 0)
            );
    } else if (skill === 'drain') {
        show(
            target,
            icon('heart'),
            tint,
            [
                { translate: '0 0', scale: 0.35 },
                { translate: offset(target, from), scale: 0.6 }
            ],
            290,
            impact
        );
    } else if (skill === 'repair') heal(target, impact);
    return impact;
}

export function animateAction(
    cells: HTMLElement[],
    before: Battle,
    entry: Battle['log'][number],
    beep: (hz: number, delay: number) => void
) {
    const bot = (cell: number) => cells[cell].querySelector('.bot');
    function slide(from: number, to: number, delay: number) {
        if (reduced.matches || from === to) return;
        bot(to)?.animate([{ translate: offset(to, from) }, { translate: '0 0' }], {
            duration: 220,
            delay,
            fill: 'backwards',
            easing: 'ease-out'
        });
    }
    if (entry.kind === 'move') return slide(entry.from, entry.to, 0);
    if (entry.kind === 'deploy') {
        if (!reduced.matches)
            bot(entry.to)?.animate(
                [
                    { translate: '0 -45%', opacity: 0 },
                    { translate: '0 0', opacity: 1 }
                ],
                240
            );
        return;
    }
    if (entry.kind === 'ready' || entry.kind === 'end' || entry.kind === 'flag') return;

    const actor = before.units[entry.id],
        target = before.units[entry.target];
    const skill = entry.kind === 'skill' ? actor.skill : 'attack';
    const impact = cast(actor.cell, target.cell, skill, cells[actor.cell].querySelector('img'));
    for (const { id, from: start, to, delta, hp } of entry.effects) {
        const delay = impact + (!reduced.matches && delta > 0 && skill === 'drain' ? 290 : 0);
        const sprite = bot(to)?.querySelector('img');
        if (!reduced.matches && skill === 'swap') {
            show(to, icon('ring'), colors.swap, [{ scale: 0.2 }, { scale: 1.2 }, { scale: 0.6, ...fade }], 460);
            sprite?.animate([{ scale: '0 1.4', filter: white }, { scale: '1 1' }], 380);
        } else slide(start, to, impact);
        if (!delta) continue;
        beep(delta < 0 ? 105 : 780, delay);
        if (!reduced.matches && delta < 0) {
            if (!hp) {
                show(
                    start,
                    `<img src="/${before.units[id].sprite}.png" alt="">`,
                    '#fff',
                    [
                        { scale: 1 },
                        { scale: 1, filter: 'none', offset: impact / (impact + 350) },
                        { offset: 0.65, filter: white },
                        { scale: 0.2, ...fade }
                    ],
                    impact + 350
                );
            } else {
                sprite?.animate(
                    [
                        { filter: white, translate: '-9% 0' },
                        { filter: white, translate: '9% 0' },
                        { translate: '-5% 0' },
                        { translate: '3% 0' },
                        { translate: '0 0' }
                    ],
                    { duration: 270, delay }
                );
            }
            burst(start, hp ? '#ffb733' : '#ff642d', delay, !hp);
        } else if (!reduced.matches && skill === 'drain') heal(to, delay);
        const rise = y(to) ? '-80%' : '70%';
        show(
            to,
            `<em>${delta > 0 ? '+' : ''}${delta}</em>`,
            delta > 0 ? '#87ffae' : '#fff1aa',
            reduced.matches
                ? [{}, {}]
                : [{ scale: 1.4 }, { translate: `0 ${rise}` }, { translate: `0 ${rise}`, ...fade }],
            880,
            delay
        );
    }
}
