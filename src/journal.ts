import { getArena } from './game/arenas';
import { squads, type Battle } from './game/main';
import { coordinate, type Arena } from './game/map';
import { skills } from './game/skills';
import { icon } from './icons';
import type { BattleEvent } from './game/events';

type LogEntry = Battle['log'][number];
type Summary = { from?: number; to?: number; delta: number; mark: number; destroyed: boolean };

function summarize(events: BattleEvent[]) {
    const byId = new Map<number, Summary>();
    let points = 0;
    const summary = (id: number) => {
        let found = byId.get(id);
        if (!found) {
            found = { delta: 0, mark: 0, destroyed: false };
            byId.set(id, found);
        }
        return found;
    };
    for (const event of events) {
        switch (event.kind) {
            case 'Displaced': {
                const found = summary(event.id);
                found.from ??= event.from;
                found.to = event.to;
                break;
            }
            case 'Damaged':
                summary(event.id).delta -= event.lost;
                break;
            case 'Healed':
                summary(event.id).delta += event.amount;
                break;
            case 'StatusChanged':
                summary(event.id).mark += event.active ? 1 : -1;
                break;
            case 'Destroyed':
                summary(event.id).destroyed = true;
                break;
            case 'PointsAwarded':
                if (event.reason === 'destroyed') points += event.points;
                break;
            default:
                break;
        }
    }
    return { byId, points };
}

function describe(arena: Arena, entry: LogEntry, units: Battle['units']) {
    const position = (cell: number) => coordinate(arena, cell) + (cell === arena.beacon ? ' (маяк)' : '');
    const route = (from: number, to: number) => `${position(from)} → ${position(to)}`;
    const action = entry.action;
    if (action.kind === 'ready') return '';
    const { kind, id } = action;
    if (kind === 'deploy') {
        const [event] = entry.events;
        if (event.kind === 'Deployed') return `Высадка → ${position(event.to)}`;
    } else if (kind === 'move') {
        const [event] = entry.events;
        if (event.kind === 'Moved') return route(event.from, event.to);
    } else if (kind === 'end') return 'Завершение хода';
    else {
        const [used] = entry.events;
        if (used.kind === 'Attacked' || used.kind === 'SkillUsed') {
            const label = kind === 'attack' ? 'Атака' : skills[units[id].skill].name;
            let text = `${label} → ${units[used.target].name}`;
            const { byId, points } = summarize(entry.events);
            for (const u of units) {
                const found = byId.get(u.id);
                if (!found) continue;
                const { from, to, delta, mark, destroyed } = found;
                const changes = [];
                if (from !== undefined && to !== undefined && from !== to) changes.push(route(from, to));
                if (delta)
                    changes.push(
                        `<span class="${delta > 0 ? 'heal' : 'damage'}">${delta > 0 ? '+' : ''}${delta} ОЗ</span>`
                    );
                if (destroyed) changes.push('уничтожен');
                else if (mark) changes.push(mark > 0 ? 'метка наложена' : 'метка снята');
                text += `<small>${u.name}: ${changes.join(' · ')}</small>`;
            }
            if (points) text += `<b>+${points} за уничтожение</b>`;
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
                const [event] = entry.events;
                if (event.kind === 'SquadReady') {
                    html += `<div class="record team${event.side}">${icon('ready')}<div class="actor">${squads[event.side].name} · Готов</div></div>`;
                }
                continue;
            }
            const u = units[action.id];
            html += `<div class="record team${u.side} ${action.kind}">
                ${icon(action.kind)}<div><div class="actor">${u.name}<span>${squads[u.side].name}</span></div>
                ${describe(arena, entry, units)}</div></div>`;
            const beacon = entry.events.find(e => e.kind === 'PointsAwarded' && e.reason === 'beacon');
            if (beacon?.kind === 'PointsAwarded') {
                const owner = units[beacon.id];
                html += `<div class="record team${owner.side} flag">
                ${icon('flag')}<div><div class="actor">${owner.name}<span>${squads[owner.side].name}</span></div>
                Контроль маяка · <b>+${beacon.points} очка</b></div></div>`;
            }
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
