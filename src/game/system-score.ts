import { getArena } from './arenas';
import type { Emit } from './events';
import { occupant, type Battle, type Unit } from './state';

// SCORE-01: очки за каждого уничтоженного бойцом действия, в порядке id; при нуле очков событие не создаётся.
export function awardDestroyed(state: Battle, living: Unit[], emit: Emit): void {
    if (state.rules.destroyPoints === 0) return;
    for (const u of living)
        if (!u.hp)
            emit({
                kind: 'PointsAwarded',
                side: state.turn,
                points: state.rules.destroyPoints,
                reason: 'destroyed',
                id: u.id
            });
}

// SCORE-02: живой боец на маяке приносит очки своей стороне в конце раунда; при нуле очков событие не создаётся.
export function awardBeacon(state: Battle, emit: Emit): void {
    if (state.rules.beaconPoints === 0) return;
    const owner = occupant(state, getArena(state.arenaId).beacon);
    if (owner)
        emit({
            kind: 'PointsAwarded',
            side: owner.side,
            points: state.rules.beaconPoints,
            reason: 'beacon',
            id: owner.id
        });
}
