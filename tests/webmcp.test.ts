import { expect, test } from 'bun:test';
import { newBattle, play } from '../src/game/main';
import type { Session } from '../src/online';
import { createAPI } from '../src/webmcp';
import { deployedBattle } from './setup';

function setup(battle = deployedBattle()) {
    const session: Session = { battle, side: null, connected: false, pending: false };
    const api = createAPI(
        () => session,
        async action => play(session.battle, action)
    );
    return { session, api };
}

test('deployment exposes coordinates, confirms without a unit and starts combat only after two confirmations', async () => {
    const { api } = setup(newBattle());
    const initial = api.state();
    expect(initial.phase).toBe('deployment');
    expect(initial.units.every(u => u.cell === null)).toBe(true);
    expect(initial.legal[0].end).toBe(false);
    expect(initial.legal[0].move).toEqual([]);
    expect((await api.preview({ kind: 'deploy', id: 0, cell: '3:5' })).turn).toBe(1);
    expect(api.state()).toEqual(initial);
    expect((await api.play({ kind: 'ready' })).ok).toBe(false);
    for (let i = 0; i < 10; i++) {
        const state = api.state();
        if (state.canReady) {
            expect(state.legal).toHaveLength(0);
            expect((await api.play({ kind: 'ready', id: 0 })).ok).toBe(false);
            expect((await api.play({ kind: 'ready' })).ok).toBe(true);
        } else {
            const { id, deploy } = state.legal[0];
            expect((await api.play({ kind: 'deploy', id, cell: deploy[0] })).ok).toBe(true);
        }
    }
    expect(api.state().phase).toBe('battle');
    expect(api.state().squads.map(s => s.ready)).toEqual([true, true]);
});

test('spectators can read units but cannot play or preview', async () => {
    const { api, session } = setup();
    session.spectator = true;
    const before = api.state();
    expect(before.status).toBe('spectating');
    expect(before.units[0].cell).toBe('3:5');
    expect(before.legal).toHaveLength(0);
    expect((await api.play({ kind: 'end', id: 0 })).ok).toBe(false);
    expect((await api.preview({ kind: 'end', id: 0 })).ok).toBe(false);
    expect(api.state()).toEqual(before);
});

test('preview returns real follow-ups without moving a unit or leaking live state', async () => {
    const { api, session } = setup();
    const entries = session.battle.log.length;
    const before = api.state();
    const move = { id: 0, kind: 'move', cell: '6:5' };
    expect(before.legal[0].move).toContain(move.cell);
    const preview = await api.preview(move);
    expect(preview.lockedUnit).toBe(0);
    expect(preview.legal).toHaveLength(1);
    expect(preview.legal[0].attack).toContain('7:5');
    expect(api.state()).toEqual(before);
    expect(session.battle.log).toHaveLength(entries);
    expect((await api.play(move)).legal).toEqual(preview.legal);
    expect(session.battle.log).toHaveLength(entries + 1);
    expect((await api.play({ id: 1, kind: 'end' })).ok).toBe(false);
    const next = await api.play({ id: 0, kind: 'skill', cell: '7:5' });
    expect(next.units[4].cell).toBe('8:5');
    expect(next.turn).toBe(1);
    next.units[4].hp = 0;
    expect(api.state().units[4].hp).toBe(5);
});

test('invalid inputs never consume a turn', async () => {
    const { api } = setup();
    const initial = api.state();
    for (const input of [
        null,
        { id: '0', kind: 'end' },
        { id: 0, kind: 'end', cell: '1:1' },
        { id: 0, kind: 'move', cell: '10:4' },
        { id: 0, kind: 'move', cell: '3:4' },
        { id: 0, kind: 'attack' },
        { id: 0, kind: 'end', side: 1 },
        { id: 4, kind: 'end' }
    ])
        expect((await api.play(input)).ok).toBe(false);
    expect(api.state()).toEqual(initial);
});

test('online play is limited to the connected player and blocks concurrent actions', async () => {
    const { api, session } = setup();
    session.side = 0;
    expect(api.state().legal).toHaveLength(0);
    const end = { id: 0, kind: 'end' };
    expect((await api.play(end)).ok).toBe(false);
    session.connected = true;
    session.pending = true;
    expect((await api.play(end)).ok).toBe(false);
    session.pending = false;
    expect((await api.play(end)).status).toBe('opponent_turn');
    expect((await api.play({ id: 4, kind: 'end' })).ok).toBe(false);
    expect(api.state().legal).toHaveLength(0);
});
