import { at } from './game/at';
import { getArena } from './game/arenas';
import { squads, type Battle } from './game/main';
import { coordinate, type Arena } from './game/map';
import { getSkill } from './game/skills';
import { icon } from './icons';
import { summarize } from './summary';

type LogEntry = Battle['log'][number];

function describe(arena: Arena, entry: LogEntry, units: Battle['units']) {
    const position = (cell: number) => coordinate(arena, cell) + (cell === arena.beacon ? ' (маяк)' : '');
    const route = (from: number, to: number) => `${position(from)} → ${position(to)}`;
    const action = entry.action;
    if (action.kind === 'ready') return '';
    const { kind, id } = action;
    if (kind === 'deploy') {
        const event = at(entry.events, 0);
        if (event.kind === 'Deployed') return `Высадка → ${position(event.to)}`;
    } else if (kind === 'move') {
        const event = at(entry.events, 0);
        if (event.kind === 'Moved') return route(event.from, event.to);
    } else if (kind === 'end') return 'Завершение хода';
    else {
        const used = at(entry.events, 0);
        if (used.kind === 'Attacked' || used.kind === 'SkillUsed') {
            const label = kind === 'attack' ? 'Атака' : getSkill(at(units, id).skill).name;
            let text = `${label} → ${at(units, used.target).name}`;
            const summary = summarize(entry.events);
            for (const change of summary.changes) {
                const { from, to, delta, mark, destroyed } = change;
                const changes = [];
                if (from !== undefined && to !== undefined && from !== to) changes.push(route(from, to));
                if (delta)
                    changes.push(
                        `<span class="${delta > 0 ? 'heal' : 'damage'}">${delta > 0 ? '+' : ''}${delta} ОЗ</span>`
                    );
                if (destroyed) changes.push('уничтожен');
                else if (mark) changes.push(mark > 0 ? 'метка наложена' : 'метка снята');
                text += `<small>${at(units, change.id).name}: ${changes.join(' · ')}</small>`;
            }
            if (summary.points) text += `<b>+${summary.points} за уничтожение</b>`;
            return text;
        }
    }
    return '';
}

export function journalContent({ arenaId, units, log, round, winner, score }: Battle) {
    const arena = getArena(arenaId);
    let html = '';
    for (let i = 0; i <= round; i++) {
        html += `<section><h3>${i ? `Раунд ${i}` : 'Высадка'}</h3>`;
        for (const entry of log) {
            if (entry.round !== i) continue;
            const action = entry.action;
            if (action.kind === 'ready') {
                const event = at(entry.events, 0);
                if (event.kind === 'SquadReady') {
                    html += `<div class="record team${event.side}">${icon('ready')}<div class="actor">${at(squads, event.side).name} · Готов</div></div>`;
                }
                continue;
            }
            const u = at(units, action.id);
            html += `<div class="record team${u.side} ${action.kind}">
                ${icon(action.kind)}<div><div class="actor">${u.name}<span>${at(squads, u.side).name}</span></div>
                ${describe(arena, entry, units)}</div></div>`;
            const beacon = entry.events.find(e => e.kind === 'PointsAwarded' && e.reason === 'beacon');
            if (beacon?.kind === 'PointsAwarded') {
                const owner = at(units, beacon.id);
                html += `<div class="record team${owner.side} flag">
                ${icon('flag')}<div><div class="actor">${owner.name}<span>${at(squads, owner.side).name}</span></div>
                Контроль маяка · <b>+${beacon.points} очка</b></div></div>`;
            }
        }
        html += '</section>';
    }
    if (!log.length) html += '<p>Здесь появятся ходы обоих отрядов.</p>';
    if (winner !== null) {
        const result = winner === 'draw' ? 'Ничья' : `Победа: ${at(squads, winner).name}`;
        html += `<h3>${result} · ${score.join(' : ')}</h3>`;
    }
    return html;
}
