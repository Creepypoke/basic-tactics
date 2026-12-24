import { describe, expect, test } from 'bun:test';
import { medianRun, regressions, type Report } from '../scripts/vitals-compare';

function report(): Report {
    return {
        lighthouseVersion: '13.9.1',
        categories: { performance: { score: 0.9, auditRefs: [{ id: 'example' }] } },
        audits: {
            'largest-contentful-paint': { score: 1, numericValue: 2000 },
            'total-blocking-time': { score: 1, numericValue: 100 },
            'cumulative-layout-shift': { score: 1, numericValue: 0 },
            example: { score: 1 }
        }
    };
}

test('median run is chosen by LCP and rejects broken reports', () => {
    const runs = [3913, 935, 2848].map(numericValue => {
        const run = report();
        run.audits['largest-contentful-paint'].numericValue = numericValue;
        return run;
    });
    expect(medianRun(runs)).toBe(2);
    delete runs[0].audits['largest-contentful-paint'].numericValue;
    expect(() => medianRun(runs)).toThrow('LCP');
});

describe('Lighthouse regression gate', () => {
    test('accepts small changes and existing serious recommendations', () => {
        const base = report();
        base.audits.example = { score: 0, details: { overallSavingsBytes: 300 * 1024 } };
        const current = structuredClone(base);
        current.audits['largest-contentful-paint'].numericValue = 2400;
        expect(regressions(base, current)).toEqual([]);
    });

    test('rejects metric regressions and new serious recommendations', () => {
        const base = report();
        const current = structuredClone(base);
        current.categories.performance.score = 0.7;
        current.audits['largest-contentful-paint'].numericValue = 2600;
        current.audits['total-blocking-time'].numericValue = 500;
        current.audits['cumulative-layout-shift'].numericValue = 0.12;
        current.audits.example = { score: 0, details: { overallSavingsBytes: 250 * 1024 } };
        expect(regressions(base, current)).toHaveLength(5);
    });

    test('rejects incomparable and incomplete reports', () => {
        const base = report();
        const current = report();
        current.lighthouseVersion = 'other';
        expect(() => regressions(base, current)).toThrow('Версии Lighthouse');
        current.lighthouseVersion = base.lighthouseVersion;
        delete current.audits['total-blocking-time'].numericValue;
        expect(() => regressions(base, current)).toThrow('total-blocking-time');
    });
});
