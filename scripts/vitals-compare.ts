export type Audit = {
    score: number | null;
    metricSavings?: Record<string, number>;
    details?: {
        overallSavingsBytes?: number;
        overallSavingsMs?: number;
        debugData?: { metricSavings?: Record<string, number> };
    };
};
export type Report = {
    lighthouseVersion: string;
    runtimeError?: { message: string };
    categories: { performance: { score: number | null; auditRefs: { id: string }[] } };
    audits: Record<string, Audit & { numericValue?: number; title?: string }>;
};

function serious(audit: Audit | undefined) {
    if (!audit || audit.score === null || audit.score >= 0.5) return false;
    const savings = audit.metricSavings ?? audit.details?.debugData?.metricSavings;
    return (
        (audit.details?.overallSavingsBytes ?? 0) >= 200 * 1024 ||
        (audit.details?.overallSavingsMs ?? 0) >= 1000 ||
        Object.values(savings ?? {}).some(value => value >= 1000)
    );
}

/** Индекс запуска с медианным LCP: он сильнее других метрик скачет между запусками одной и той же сборки. */
export function medianRun(reports: Report[]): number {
    const runs = reports.map((report, index) => {
        if (report.runtimeError) throw new Error('Lighthouse сообщил об ошибке выполнения');
        const lcp = report.audits['largest-contentful-paint']?.numericValue;
        if (lcp === undefined || !Number.isFinite(lcp)) throw new Error('В отчёте отсутствует метрика LCP');
        return { index, lcp };
    });
    runs.sort((left, right) => left.lcp - right.lcp);
    return runs[Math.floor(runs.length / 2)].index;
}

export function regressions(base: Report, current: Report): string[] {
    if (base.runtimeError || current.runtimeError) throw new Error('Lighthouse сообщил об ошибке выполнения');
    if (base.lighthouseVersion !== current.lighthouseVersion)
        throw new Error('Версии Lighthouse различаются; обновите базовый отчёт');
    const oldScore = base.categories.performance.score;
    const newScore = current.categories.performance.score;
    if (oldScore === null || newScore === null) throw new Error('В отчёте отсутствует оценка производительности');
    const failures: string[] = [];
    if (oldScore - newScore >= 0.15) failures.push(`Оценка производительности: ${oldScore * 100} → ${newScore * 100}`);
    for (const [id, absolute, relative] of [
        ['largest-contentful-paint', 500, 0.25],
        ['total-blocking-time', 300, 1],
        ['cumulative-layout-shift', 0.1, 0]
    ] as const) {
        const before = base.audits[id]?.numericValue;
        const after = current.audits[id]?.numericValue;
        if (before === undefined || after === undefined || !Number.isFinite(before) || !Number.isFinite(after)) {
            throw new Error(`В отчёте отсутствует метрика ${id}`);
        }
        if (after - before >= absolute && after > before * (1 + relative))
            failures.push(`${id}: ${before.toFixed(2)} → ${after.toFixed(2)}`);
    }
    for (const { id } of current.categories.performance.auditRefs) {
        if (serious(current.audits[id]) && !serious(base.audits[id])) {
            failures.push(`Новая серьёзная рекомендация: ${current.audits[id].title ?? id} (${id})`);
        }
    }
    return failures;
}
