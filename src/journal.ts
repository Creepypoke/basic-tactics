import { getArena } from './game/arenas';
import { squads, type Battle } from './game/main';
import { coordinate, type Arena } from './game/map';
import { skills } from './game/skills';
import { icon } from './icons';

function describe(arena: Arena, entry: Exclude<Battle['log'][number], { kind: 'ready' }>, units: Battle['units']) {
    const position = (cell: number) => coordinate(arena, cell) + (cell === arena.beacon ? ' (маяк)' : '');
    const route = (from: number, to: number) => `${position(from)} → ${position(to)}`;
    switch (entry.kind) {
        case 'deploy':
            return `Высадка → ${position(entry.to)}`;
        case 'move':
            return route(entry.from, entry.to);
        case 'end':
            return 'Завершение хода';
        case 'flag':
            return `Контроль маяка · <b>+${entry.points} очка</b>`;
    }
    const action = entry.kind === 'attack' ? 'Атака' : skills[units[entry.id].skill].name;
    let text = `${action} → ${units[entry.target].name}`;
    for (const { id, from, to, delta, hp, mark } of entry.effects) {
        const changes = [];
        if (from !== to) changes.push(route(from, to));
        if (delta)
            changes.push(`<span class="${delta > 0 ? 'heal' : 'damage'}">${delta > 0 ? '+' : ''}${delta} ОЗ</span>`);
        if (!hp) changes.push('уничтожен');
        else if (mark) changes.push(mark > 0 ? 'метка наложена' : 'метка снята');
        text += `<small>${units[id].name}: ${changes.join(' · ')}</small>`;
    }
    if (entry.points) text += `<b>+${entry.points} за уничтожение</b>`;
    return text;
}

export function journalContent({ arenaId, units, log, round, winner, score }: Battle) {
    const arena = getArena(arenaId);
    let html = '';
    for (let i = 0; i <= round; i++) {
        html += `<section><h3>${i ? `Раунд ${i}` : 'Высадка'}</h3>`;
        for (const entry of log) {
            if (entry.round !== i) continue;
            if (entry.kind === 'ready') {
                html += `<div class="record team${entry.side}">${icon('ready')}<div class="actor">${squads[entry.side].name} · Готов</div></div>`;
                continue;
            }
            const u = units[entry.id];
            html += `<div class="record team${u.side} ${entry.kind}">
                ${icon(entry.kind)}<div><div class="actor">${u.name}<span>${squads[u.side].name}</span></div>
                ${describe(arena, entry, units)}</div></div>`;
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
