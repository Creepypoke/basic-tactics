// Страница статистики: /stats — HTML с фильтром и сортировкой, /stats/api — JSON.
// Данные читаются из той же SQLite, что и CLI-сводка (`bun src/stats.ts`).
import { at } from './game/at';
import type { StatsRow } from './stats';

import { parseStatsQuery, type SortColumn, type StatsQuery } from './stats-query';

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

export type StatsData = { query: StatsQuery; rows: StatsRow[]; version: string };

export function statsResponse(battles: StatsRow[], params: URLSearchParams, version: string): Response {
    const query = parseStatsQuery(params);
    const rows = filterSort(battles, query);
    return new Response(JSON.stringify({ query, rows, version } satisfies StatsData), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' }
    });
}
