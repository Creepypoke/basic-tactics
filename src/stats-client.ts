import './stats.css';
import { at } from './game/at';
import { SNAPSHOT_VERSION } from './protocol';
import type { StatsData } from './stats-page';
import { parseStatsQuery, SORT_DEFAULTS, isSortColumn } from './stats-query';
import type { StatsRow } from './stats';

const initial = new URLSearchParams(location.search);
const state = parseStatsQuery(initial);
const headers = document.querySelectorAll<HTMLTableCellElement>('th[data-sort]');
const filters = (['source', 'winner', 'version'] as const).map(
    key => [key, document.querySelector<HTMLInputElement | HTMLSelectElement>('#f-' + key)!] as const
);
const tbody = document.querySelector<HTMLTableSectionElement>('#rows')!;
const error = document.querySelector<HTMLElement>('#error')!;
const count = document.querySelector<HTMLElement>('#count')!;
const empty = document.querySelector<HTMLElement>('#empty')!;
const gameVersion = document.querySelector<HTMLElement>('#game-version')!;
let latestRequest = 0;

const formatDate = (iso: string) => iso.replace('T', ' ').slice(0, 16);

function renderRows(rows: StatsRow[]) {
    const fragment = document.createDocumentFragment();
    for (const row of rows) {
        const tr = document.createElement('tr');
        const cell = (text: string | number, className = '') => {
            const td = tr.insertCell();
            td.textContent = String(text);
            td.className = className;
        };
        const action = tr.insertCell();
        action.className = 'replay';
        // Партию другого формата игра показать не сможет.
        if (row.format === SNAPSHOT_VERSION) {
            const link = document.createElement('a');
            link.href = '/?replay=' + encodeURIComponent(row.id);
            link.textContent = 'Повтор';
            link.setAttribute('aria-label', 'Повтор партии от ' + formatDate(row.startedAt));
            action.append(link);
        } else action.textContent = '—';
        cell(formatDate(row.startedAt));
        cell(row.round, 'num');
        if (row.winner === 0) cell('Шторм', 'outcome team0');
        else if (row.winner === 1) cell('Искра', 'outcome team1');
        else if (row.winner === 'draw') cell('ничья', 'outcome draw');
        else cell('недоиграна', 'outcome unfinished');
        cell(at(row.score, 0) + ':' + at(row.score, 1), 'num result-score');
        cell(row.source === 'online' ? 'по сети' : 'локально');
        cell(row.version.slice(0, 7), 'hide-s revision');
        cell(formatDate(row.updatedAt), 'hide-s');
        fragment.append(tr);
    }
    tbody.replaceChildren(fragment);
    empty.hidden = rows.length > 0;
    count.hidden = rows.length === 0;
    count.textContent = 'Всего партий ' + rows.length;
}

async function load() {
    const request = ++latestRequest;
    const params = new URLSearchParams(location.search);
    params.set('sort', state.sort);
    params.set('dir', state.dir);
    for (const [key, field] of filters) {
        const value = field.value.trim();
        if (value) params.set(key, value);
        else params.delete(key);
    }
    let data: StatsData;
    try {
        const response = await fetch('/stats/api?' + params);
        if (!response.ok) throw new Error(response.statusText);
        // API страницы и клиент используют один тип ответа.
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON приходит от /stats/api приложения.
        data = (await response.json()) as StatsData;
    } catch {
        if (request === latestRequest) error.hidden = false;
        return;
    }
    if (request !== latestRequest) return;

    error.hidden = true;
    gameVersion.textContent = data.version;
    renderRows(data.rows);
    state.sort = data.query.sort;
    state.dir = data.query.dir;
    for (const th of headers) {
        if (th.dataset.sort === state.sort)
            th.setAttribute('aria-sort', state.dir === 'asc' ? 'ascending' : 'descending');
        else th.removeAttribute('aria-sort');
    }
    params.set('sort', state.sort);
    params.set('dir', state.dir);
    history.replaceState(null, '', '?' + params + location.hash);
}

for (const th of headers) {
    const sort = th.getAttribute('data-sort');
    if (!isSortColumn(sort)) continue;
    th.querySelector('button')!.addEventListener('click', () => {
        state.dir = sort === state.sort ? (state.dir === 'asc' ? 'desc' : 'asc') : SORT_DEFAULTS[sort];
        state.sort = sort;
        void load();
    });
}
for (const [key, field] of filters) {
    field.value = initial.get(key) ?? '';
    field.addEventListener(field.tagName === 'SELECT' ? 'change' : 'input', () => void load());
}
void load();
setInterval(() => void load(), 30000);
