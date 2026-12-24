import type { BattleEvent } from './game/events';

export type Change = { id: number; from?: number; to?: number; delta: number; mark: number; destroyed: boolean };

/** Per-unit changes in id order and the total points awarded for kills. */
export function summarize(events: BattleEvent[]) {
    const byId = new Map<number, Change>();
    let points = 0;
    const summary = (id: number) => {
        let found = byId.get(id);
        if (!found) {
            found = { id, delta: 0, mark: 0, destroyed: false };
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
    const changes = [...byId.values()].toSorted((a, b) => a.id - b.id);
    return { changes, points };
}
