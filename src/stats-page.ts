// Страница статистики: /stats — HTML с фильтром и сортировкой, /stats/api — JSON.
// Данные читаются из той же SQLite, что и CLI-сводка (`bun src/stats.ts`).
import { at } from './game/at';
import type { StatsRow } from './stats';

// Направление сортировки по умолчанию для каждой разрешённой колонки.
const SORT_DEFAULTS = {
    startedAt: 'desc',
    updatedAt: 'desc',
    round: 'asc',
    version: 'desc',
    source: 'asc',
    winner: 'asc',
    score: 'desc'
} as const;

export type StatsQuery = {
    source?: 'online' | 'local' | undefined;
    winner?: '0' | '1' | 'draw' | 'none' | undefined;
    version?: string | undefined;
    sort: SortColumn;
    dir: 'asc' | 'desc';
};

export type SortColumn = keyof typeof SORT_DEFAULTS;

function isSortColumn(value: string | null): value is SortColumn {
    return value !== null && Object.hasOwn(SORT_DEFAULTS, value);
}

// Разбор query-строки запроса к /stats/api. Неверные значения молча заменяются умолчанием.
export function parseStatsQuery(params: URLSearchParams): StatsQuery {
    const source = params.get('source');
    const winner = params.get('winner');
    const version = params.get('version')?.trim();
    const sort = params.get('sort');
    const dir = params.get('dir');
    // Неизвестный столбец сортировки отбрасывается к startedAt.
    const key = isSortColumn(sort) ? sort : 'startedAt';
    return {
        source: source === 'online' || source === 'local' ? source : undefined,
        winner: winner === '0' || winner === '1' || winner === 'draw' || winner === 'none' ? winner : undefined,
        version: version || undefined,
        sort: key,
        dir: dir === 'asc' || dir === 'desc' ? dir : SORT_DEFAULTS[key]
    };
}

// Фильтрация и сортировка на стороне сервера: список партий небольшой, SQL тут только усложнил бы.
export function filterSort(battles: StatsRow[], query: StatsQuery): StatsRow[] {
    const rows = battles
        .filter(b => (query.source ? b.source === query.source : true))
        .filter(b =>
            query.winner === 'none'
                ? b.winner === null
                : query.winner === 'draw'
                  ? b.winner === 'draw'
                  : query.winner
                    ? b.winner === Number(query.winner)
                    : true
        )
        .filter(b => (query.version ? b.version.includes(query.version) : true));
    const key = query.sort;
    const sign = query.dir === 'asc' ? 1 : -1;
    const comparable = (v: Exclude<StatsRow[SortColumn], null>): string | number => {
        if (Array.isArray(v)) return at(v, 0) - at(v, 1);
        return key === 'winner' && v === 'draw' ? 2 : v;
    };
    rows.sort((a, b) => {
        const first = a[key];
        const second = b[key];
        if (first === second) return 0;
        // null (недоигранная) всегда ниже значений.
        if (first === null) return 1;
        if (second === null) return -1;
        const x = comparable(first);
        const y = comparable(second);
        return x === y ? 0 : (x < y ? -1 : 1) * sign;
    });
    return rows;
}

export function statsResponse(battles: StatsRow[], params: URLSearchParams): Response {
    const query = parseStatsQuery(params);
    const rows = filterSort(battles, query);
    return new Response(JSON.stringify({ query, rows }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' }
    });
}

export function statsPage(version: string): Response {
    const safeVersion = version.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
    const page = PAGE.replace('__SORT_DEFAULTS__', JSON.stringify(SORT_DEFAULTS)).replace(
        '__VERSION__',
        () => safeVersion
    );
    return new Response(page, {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }
    });
}

const PAGE = `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Статистика — Basic Tactics</title>
<style>
:root { color-scheme: dark; }
body { font-family: system-ui, sans-serif; background: #14161a; color: #e8e6e3; margin: 0; padding: 1rem; }
h1 { font-size: 1.2rem; margin: 0 0 1rem; overflow-wrap: anywhere; }
.controls { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: 1rem; align-items: center; }
.controls label { font-size: .85rem; opacity: .8; }
select, input { background: #1e2126; color: inherit; border: 1px solid #3a3f47; border-radius: 6px; padding: .3rem .5rem; }
table { border-collapse: collapse; width: 100%; font-size: .9rem; }
th, td { text-align: left; padding: .4rem .6rem; border-bottom: 1px solid #2a2e35; white-space: nowrap; }
th { padding: 0; position: sticky; top: 0; background: #14161a; }
th button { display: block; width: 100%; padding: .4rem .6rem; color: inherit; background: none;
    border: 0; font: inherit; text-align: inherit; cursor: pointer; }
th button:hover, th button:focus-visible { color: #9fd3ff; }
th[aria-sort] button::after { margin-left: .3em; }
th[aria-sort="ascending"] button::after { content: '↑' / ''; }
th[aria-sort="descending"] button::after { content: '↓' / ''; }
.num { text-align: right; }
.empty { opacity: .6; padding: 2rem 0; text-align: center; }
.w0 { color: #7ec9ff; } .w1 { color: #ff9f7e; } .wd { color: #ffd479; } .wn { color: #8a8f98; }
@media (max-width: 700px) { .hide-s { display: none; } .table-wrap { overflow-x: auto; } }
</style>
</head>
<body>
<h1>Статистика партий <small style="opacity:.5">__VERSION__</small></h1>
<div class="controls">
    <label>Игра
        <select id="f-source">
            <option value="">все</option>
            <option value="online">по сети</option>
            <option value="local">на одном экране</option>
        </select>
    </label>
    <label>Итог
        <select id="f-winner">
            <option value="">все</option>
            <option value="0">победа «Шторма»</option>
            <option value="1">победа «Искры»</option>
            <option value="draw">ничья</option>
            <option value="none">недоиграна</option>
        </select>
    </label>
    <label>Версия
        <input id="f-version" type="search" placeholder="часть хэша">
    </label>
    <span id="count"></span>
</div>
<div class="table-wrap">
<table>
<thead>
<tr>
    <th scope="col" data-sort="startedAt"><button type="button">Начата</button></th>
    <th scope="col" data-sort="round" class="num"><button type="button">Раунд</button></th>
    <th scope="col" data-sort="winner"><button type="button">Итог</button></th>
    <th scope="col" data-sort="score" class="num"><button type="button">Счёт</button></th>
    <th scope="col" data-sort="source"><button type="button">Игра</button></th>
    <th scope="col" data-sort="version" class="hide-s"><button type="button">Версия</button></th>
    <th scope="col" data-sort="updatedAt" class="hide-s"><button type="button">Обновлена</button></th>
</tr>
</thead>
<tbody id="rows"></tbody>
</table>
</div>
<p id="error" role="status" hidden>Не удалось загрузить статистику</p>
<div class="empty" id="empty" hidden>Партий нет</div>
<script>
const SORT_DEFAULTS = __SORT_DEFAULTS__;
const initial = new URLSearchParams(location.search);
const sort = initial.get('sort');
const dir = initial.get('dir');
const state = { sort: Object.hasOwn(SORT_DEFAULTS, sort) ? sort : 'startedAt' };
state.dir = dir === 'asc' || dir === 'desc' ? dir : SORT_DEFAULTS[state.sort];
const headers = document.querySelectorAll('th[data-sort]');
const filters = ['source', 'winner', 'version'].map(key => [key, document.getElementById('f-' + key)]);
const tbody = document.getElementById('rows');
const error = document.getElementById('error');
let latestRequest = 0;

const fmt = iso => iso ? iso.replace('T', ' ').slice(0, 16) : '—';
const outcomes = { 0: ['Шторм', 'w0'], 1: ['Искра', 'w1'], draw: ['ничья', 'wd'], null: ['недоиграна', 'wn'] };

function renderRows(rows) {
    const fragment = document.createDocumentFragment();
    for (const row of rows) {
        const tr = document.createElement('tr');
        const cell = (text, className = '') => {
            const td = tr.insertCell();
            td.textContent = text;
            td.className = className;
        };
        cell(fmt(row.startedAt));
        cell(row.round, 'num');
        cell(...outcomes[row.winner]);
        cell(row.score.join(':'), 'num');
        cell(row.source === 'online' ? 'по сети' : 'локально');
        cell(row.version.slice(0, 7), 'hide-s');
        cell(fmt(row.updatedAt), 'hide-s');
        fragment.append(tr);
    }
    tbody.replaceChildren(fragment);
    document.getElementById('empty').hidden = rows.length > 0;
    document.getElementById('count').textContent = rows.length + ' шт.';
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
    let data;
    try {
        const response = await fetch('/stats/api?' + params);
        if (!response.ok) throw new Error(response.statusText);
        data = await response.json();
    } catch {
        if (request === latestRequest) error.hidden = false;
        return;
    }
    if (request !== latestRequest) return;

    error.hidden = true;
    renderRows(data.rows);
    state.sort = data.query.sort;
    state.dir = data.query.dir;
    for (const th of headers) {
        if (th.dataset.sort === state.sort) th.setAttribute('aria-sort', state.dir === 'asc' ? 'ascending' : 'descending');
        else th.removeAttribute('aria-sort');
    }
    params.set('sort', state.sort);
    params.set('dir', state.dir);
    history.replaceState(null, '', '?' + params + location.hash);
}

for (const th of headers) {
    th.querySelector('button').addEventListener('click', () => {
        const sort = th.dataset.sort;
        state.dir = sort === state.sort ? (state.dir === 'asc' ? 'desc' : 'asc') : SORT_DEFAULTS[sort];
        state.sort = sort;
        load();
    });
}
for (const [key, field] of filters) {
    field.value = initial.get(key) ?? '';
    field.addEventListener(field.tagName === 'SELECT' ? 'change' : 'input', load);
}
load();
setInterval(load, 30000);
</script>
</body>
</html>`;
