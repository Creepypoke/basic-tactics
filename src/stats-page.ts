// Страница статистики: /stats — HTML с фильтром и сортировкой, /stats/api — JSON.
// Данные читаются из той же SQLite, что и CLI-сводка (`bun src/stats.ts`).
import type { Battle } from './game/main';
import type { Game } from './stats';

// Строка таблицы battles: метаданные строки + разобранные score/initial/log.
// Типы score/winner совпадают с Battle из game/state: winner — число или 'draw' | null.
export type BattleRow = {
    id: string;
    version: string;
    source: Game['source'];
    format: number;
    startedAt: string;
    updatedAt: string;
    round: number;
    score: Battle['score'];
    winner: Battle['winner'];
    initial: Battle;
    log: Battle['log'];
};

export type StatsRow = {
    id: string;
    version: string;
    source: 'online' | 'local';
    format: number;
    startedAt: string;
    updatedAt: string;
    round: number;
    score: number[];
    winner: number | 'draw' | null;
};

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
export function filterSort(battles: BattleRow[], query: StatsQuery): StatsRow[] {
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
        .filter(b => (query.version ? b.version.includes(query.version) : true))
        .map(b => ({
            id: b.id,
            version: b.version,
            source: b.source,
            format: b.format,
            startedAt: b.startedAt,
            updatedAt: b.updatedAt,
            round: b.round,
            score: b.score,
            winner: b.winner
        }));
    const key = query.sort;
    const sign = query.dir === 'asc' ? 1 : -1;
    const comparable = (v: StatsRow[SortColumn]): string | number =>
        Array.isArray(v) ? (v[0] ?? 0) - (v[1] ?? 0) : typeof v === 'string' ? v : (v ?? 0);
    rows.sort((a, b) => {
        const x = a[key],
            y = b[key];
        if (x === y) return 0;
        // null (недоигранная) всегда ниже значений.
        if (x === null) return 1;
        if (y === null) return -1;
        return (comparable(x) < comparable(y) ? -1 : 1) * sign;
    });
    return rows;
}

export function statsResponse(battles: BattleRow[], params: URLSearchParams): Response {
    const query = parseStatsQuery(params);
    const rows = filterSort(battles, query);
    return new Response(JSON.stringify({ query, rows }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' }
    });
}

// HTML-страница: таблица, фильтры и сортировка по клику на заголовок — всё на клиентском fetch к /stats/api.
// versionSeed подставляется в заголовок: тесты проверяют, что страница действительно отдаёт данные.
export function statsPage(versionSeed?: string): Response {
    let page = PAGE.replace('__VERSION__', versionSeed ?? '');
    // Клиентский обработчик сортировки берёт направление по умолчанию из того же SORT_DEFAULTS.
    page = page.replace('__SORT_DEFAULTS__', JSON.stringify(SORT_DEFAULTS));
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
h1 { font-size: 1.2rem; margin: 0 0 1rem; }
.controls { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: 1rem; align-items: center; }
.controls label { font-size: .85rem; opacity: .8; }
select, input { background: #1e2126; color: inherit; border: 1px solid #3a3f47; border-radius: 6px; padding: .3rem .5rem; }
table { border-collapse: collapse; width: 100%; font-size: .9rem; }
th, td { text-align: left; padding: .4rem .6rem; border-bottom: 1px solid #2a2e35; white-space: nowrap; }
th { cursor: pointer; user-select: none; position: sticky; top: 0; background: #14161a; }
th:hover { color: #9fd3ff; }
th.sorted::after { content: attr(data-arrow); margin-left: .3em; }
.num { text-align: right; }
.empty { opacity: .6; padding: 2rem 0; text-align: center; }
.w0 { color: #7ec9ff; } .w1 { color: #ff9f7e; } .wd { color: #ffd479; } .wn { color: #8a8f98; }
@media (max-width: 700px) { .hide-s { display: none; } }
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
<table>
<thead>
<tr>
    <th data-sort="startedAt">Начата</th>
    <th data-sort="round" class="num">Раунд</th>
    <th data-sort="winner">Итог</th>
    <th data-sort="score" class="num">Счёт</th>
    <th data-sort="source">Игра</th>
    <th data-sort="version" class="hide-s">Версия</th>
    <th data-sort="updatedAt" class="hide-s">Обновлена</th>
</tr>
</thead>
<tbody id="rows"></tbody>
</table>
<div class="empty" id="empty" hidden>Партий нет</div>
<script>
const state = { sort: 'startedAt', dir: 'desc' };
const SORT_DEFAULTS = __SORT_DEFAULTS__;
const fmt = iso => iso ? iso.replace('T', ' ').slice(0, 16) : '—';
const winnerCell = w => w === 0 ? '<span class="w0">Шторм</span>'
    : w === 1 ? '<span class="w1">Искра</span>'
    : w === 'draw' ? '<span class="wd">ничья</span>'
    : '<span class="wn">недоиграна</span>';
async function load() {
    const p = new URLSearchParams(location.search);
    p.set('sort', state.sort); p.set('dir', state.dir);
    const src = document.getElementById('f-source').value;
    const win = document.getElementById('f-winner').value;
    const ver = document.getElementById('f-version').value.trim();
    if (src) p.set('source', src); else p.delete('source');
    if (win) p.set('winner', win); else p.delete('winner');
    if (ver) p.set('version', ver); else p.delete('version');
    const res = await fetch('/stats/api?' + p);
    const data = await res.json();
    const tbody = document.getElementById('rows');
    tbody.replaceWith(tbody.cloneNode(false));
    const fresh = document.getElementById('rows');
    for (const r of data.rows) {
        const tr = document.createElement('tr');
        tr.innerHTML = '<td>' + fmt(r.startedAt) + '</td><td class="num">' + r.round + '</td><td>' +
            winnerCell(r.winner) + '</td><td class="num">' + r.score[0] + ':' + r.score[1] + '</td><td>' +
            (r.source === 'online' ? 'по сети' : 'локально') + '</td><td class="hide-s">' +
            r.version.slice(0, 7) + '</td><td class="hide-s">' + fmt(r.updatedAt) + '</td>';
        fresh.append(tr);
    }
    document.getElementById('empty').hidden = data.rows.length > 0;
    document.getElementById('count').textContent = data.rows.length + ' шт.';
    for (const th of document.querySelectorAll('th[data-sort]')) {
        const on = th.dataset.sort === state.sort;
        th.classList.toggle('sorted', on);
        th.dataset.arrow = on ? (state.dir === 'asc' ? '↑' : '↓') : '';
    }
    history.replaceState(null, '', p.toString() ? '?' + p : location.pathname);
}
for (const th of document.querySelectorAll('th[data-sort]')) {
    th.addEventListener('click', () => {
        const s = th.dataset.sort;
        if (state.sort === s) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
        else {
            state.sort = s;
            state.dir = SORT_DEFAULTS[s] ?? 'asc';
        }
        load();
    });
}
for (const id of ['f-source', 'f-winner', 'f-version']) {
    const el = document.getElementById(id);
    el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', load);
}
// Из URL (например, после replaceState) восстанавливаем состояние.
const q = new URLSearchParams(location.search);
if (q.get('sort')) state.sort = q.get('sort');
if (q.get('dir')) state.dir = q.get('dir');
if (q.get('source')) document.getElementById('f-source').value = q.get('source');
if (q.get('winner')) document.getElementById('f-winner').value = q.get('winner');
if (q.get('version')) document.getElementById('f-version').value = q.get('version');
load();
setInterval(load, 30000);
</script>
</body>
</html>`;
