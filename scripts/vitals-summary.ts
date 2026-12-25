// Сводит JSON-отчёты Lighthouse в таблицу Markdown: bun scripts/vitals-summary.ts <отчёт.json>...
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { at } from '../src/game/at';

type Report = {
    runtimeError?: { message: string };
    categories: { performance: { score: number | null } };
    audits: Record<string, { numericValue?: number }>;
};

const audit = (id: string) => (report: Report) => report.audits[id]?.numericValue ?? NaN;
const metrics: [string, (report: Report) => number, (value: number) => string][] = [
    ['Оценка', r => (r.categories.performance.score ?? NaN) * 100, v => v.toFixed(0)],
    ['FCP, мс', audit('first-contentful-paint'), v => v.toFixed(0)],
    ['LCP, мс', audit('largest-contentful-paint'), v => v.toFixed(0)],
    ['TBT, мс', audit('total-blocking-time'), v => v.toFixed(0)],
    ['CLS', audit('cumulative-layout-shift'), v => v.toFixed(3)],
    ['Загрузка, КиБ', audit('total-byte-weight'), v => (v / 1024).toFixed(0)]
];

const reports = process.argv.slice(2).map(path => {
    // oxlint-disable-next-line typescript/no-unsafe-assignment -- Lighthouse report is external JSON input.
    const report: Report = JSON.parse(readFileSync(path, 'utf8'));
    return report;
});
if (!reports.length) throw new Error('Укажите JSON-отчёты Lighthouse');
for (const { runtimeError } of reports) if (runtimeError) throw new Error(runtimeError.message);

const row = (cells: string[]) => `| ${cells.join(' | ')} |`;
console.log(row(['Метрика', 'Медиана', ...reports.map((_, i) => `Запуск ${i + 1}`)]));
console.log(row(Array.from({ length: reports.length + 2 }, () => '---')));
for (const [name, read, format] of metrics) {
    const values = reports.map(read);
    const median = at(
        values.toSorted((a, b) => a - b),
        Math.floor(values.length / 2)
    );
    console.log(row([name, `**${format(median)}**`, ...values.map(format)]));
}
