import { squads, type Battle } from './game/main';
import { board, coordinate } from './game/map';
import { skills } from './game/skills';
import { icon } from './icons';

const position = (cell: number) => coordinate(cell) + (cell === board.beacon ? ' (маяк)' : '');
const route = (from: number, to: number) => `${position(from)} → ${position(to)}`;

function describe(entry: Battle['log'][number], units: Battle['units']) {
    switch (entry.kind) {
        case 'move': return route(entry.from, entry.to);
        case 'end': return 'Завершение хода';
        case 'flag': return `Контроль маяка · <b>+${entry.points} очка</b>`;
    }
    const action = entry.kind === 'attack' ? 'Атака' : skills[units[entry.id].skill].name;
    let text = `${action} → ${units[entry.target].name}`;
    for (const { id, from, to, delta, hp, mark } of entry.effects) {
        const changes = [];
        if (from !== to) changes.push(route(from, to));
        if (delta) changes.push(`<span class="${delta > 0 ? 'heal' : 'damage'}">${delta > 0 ? '+' : ''}${delta} ОЗ</span>`);
        if (!hp) changes.push('уничтожен');
        else if (mark) changes.push(mark > 0 ? 'метка наложена' : 'метка снята');
        text += `<small>${units[id].name}: ${changes.join(' · ')}</small>`;
    }
    if (entry.points) text += `<b>+${entry.points} за уничтожение</b>`;
    return text;
}

export function journalContent({ units, log, round, winner, score }: Battle) {
    let html = '';
    for (let i = 1; i <= round; i++) {
        html += `<section><h3>Раунд ${i}</h3>`;
        for (const entry of log) {
            if (entry.round !== i) continue;
            const u = units[entry.id];
            html += `<div class="record team${u.side} ${entry.kind}">
                ${icon(entry.kind)}<div><div class="actor">${u.name}<span>${squads[u.side].name}</span></div>
                ${describe(entry, units)}</div></div>`;
        }
        html += '</section>';
    }
    if (!log.length) html += '<p>Здесь появятся ходы обоих отрядов.</p>';
    if (winner !== null) {
        const result = winner === 'draw' ? 'Ничья' : `Победа: ${squads[winner].name}`;
        html += `<h3>${result} · ${score.join(' : ')}</h3>`;
    }
    return html;
}
