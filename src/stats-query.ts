// Направление сортировки по умолчанию для каждой разрешённой колонки.
export const SORT_DEFAULTS = {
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

export function isSortColumn(value: string | null): value is SortColumn {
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
