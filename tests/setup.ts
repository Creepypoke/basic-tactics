import { canReady, newBattle, play, selectable, squads } from '../src/game/main';
import { board } from '../src/game/map';

// Keep combat scenarios on the reference formation from Tiled.
export function deployedBattle() {
    const state = newBattle();
    const positions = squads.flatMap((s, side) =>
        s.units.map((_, i) => board.spawns.get(`${side ? 'b' : 'a'}${i + 1}`))
    );
    while (!state.round) {
        const unit = state.units.find(u => selectable(state, u));
        const ok = canReady(state)
            ? play(state, { kind: 'ready' })
            : unit && play(state, { kind: 'deploy', id: unit.id, cell: positions[unit.id] });
        if (!ok) throw new Error('Invalid reference formation');
    }
    return state;
}
