import { expect, test } from 'bun:test';
import { at } from '../src/game/at';
import { play, type Battle } from '../src/game/main';
import type { Session } from '../src/online';
import { createAPI } from '../src/webmcp';
import { deployment, dummy, position, rockArenaId, waterArenaId } from './setup';

function setup(battle: Battle) {
    const session: Session = { battle, side: null, connected: false, pending: false };
    const api = createAPI(
        () => session,
        async action => {
            if (!play(session.battle, action)) return { ok: false, errorCode: 'illegal_action' };
            const { log } = session.battle;
            return { ok: true, events: at(log, log.length - 1).events };
        }
    );
    return { session, api };
}

test('VIEW-01, SCORE-01, SCORE-02: the first agent snapshot describes the rules of this battle', () => {
    const battle = deployment(waterArenaId, [dummy()], [dummy()], { rounds: 3, destroyPoints: 0, beaconPoints: 7 });
    const { api } = setup(battle);
    const state = api.state();
    expect(state.ruleNumbers).toEqual({ rounds: 3, destroyPoints: 0, beaconPoints: 7 });
    expect(state.ruleNumbers).not.toBe(battle.rules);
    expect(state.rules).toContain('+0 per kill and +7 for holding the beacon at round end');
    expect(state.rules).toContain('Round limit is 3');
});

test('VIEW-01, SK-RAM, SCORE-01: an agent sees damage, displacement and points for one command', async () => {
    const { api, session } = setup(
        position(
            waterArenaId,
            { '1:3': 'Титан' },
            { '2:3': dummy({ hp: 1 }), '5:4': dummy() },
            { rules: { destroyPoints: 7 } }
        )
    );
    const command = { kind: 'skill', id: 0, cell: '2:3' };
    const forecast = await api.preview(command);
    if (!forecast.ok) throw new Error('Expected the skill forecast');
    expect(forecast.revision).toBe(0);
    expect(forecast.events).toEqual([
        { kind: 'SkillUsed', id: 0, from: '1:3', target: 1, cell: '2:3', readyAt: 3 },
        { kind: 'Displaced', id: 1, from: '2:3', to: '3:3', cause: 'push' },
        { kind: 'Damaged', id: 1, base: 1, bonus: 0, lost: 1 },
        { kind: 'Destroyed', id: 1 },
        { kind: 'PointsAwarded', side: 0, points: 7, reason: 'destroyed', id: 1 },
        { kind: 'ActivationEnded', id: 0 },
        { kind: 'TurnPassed', side: 1 }
    ]);
    expect(at(api.state().units, 1)).toMatchObject({ hp: 1, cell: '2:3' });
    const committed = await api.play(command);
    expect(committed).toMatchObject({ ok: true, revision: 1, events: forecast.events });
    if (!committed.ok) throw new Error('Expected the skill result');
    const damage = committed.events.find(event => event.kind === 'Damaged');
    if (!damage) throw new Error('Expected a damage event');
    damage.lost = 10;
    expect(at(session.battle.log, 0).events).toContainEqual({ kind: 'Damaged', id: 1, base: 1, bonus: 0, lost: 1 });
});

test('deployment exposes coordinates, confirms without a unit and starts combat only after two confirmations', async () => {
    const { api } = setup(deployment(waterArenaId, [dummy(), dummy()], [dummy()]));
    const initial = api.state();
    expect(initial.phase).toBe('deployment');
    expect(initial.units.every(u => u.cell === null)).toBe(true);
    expect(initial.legal[0].end).toBe(false);
    expect(initial.legal[0].move).toEqual([]);
    expect(initial.units).toHaveLength(3);
    expect((await api.preview({ kind: 'deploy', id: 0, cell: '1:3' })).turn).toBe(1);
    expect(api.state()).toEqual(initial);
    expect((await api.play({ kind: 'ready' })).ok).toBe(false);
    for (let i = 0; i < initial.units.length + initial.squads.length; i++) {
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
    const battle = position(
        waterArenaId,
        { '1:3': dummy({ hp: 2, maxHp: 10, marked: true, move: 3, damage: 5, range: 2 }) },
        { '4:3': dummy({ hp: 2, spent: true, skill: 'mark', readyAt: 1 }) }
    );
    const { api, session } = setup(battle);
    session.spectator = true;
    const before = api.state();
    expect(before.status).toBe('spectating');
    expect(before.units[0]).toMatchObject({
        cell: '1:3',
        hp: 2,
        maxHp: 10,
        marked: true,
        move: 3,
        damage: 5,
        range: 2
    });
    expect(before.units[0].skill.cooldown).toBeGreaterThan(0);
    expect(before.units[1]).toMatchObject({
        hp: 2,
        maxHp: 2,
        spent: true,
        skill: { name: 'Метка', cooldown: 0 }
    });
    expect(before.legal).toHaveLength(0);
    expect((await api.play({ kind: 'end', id: 0 })).ok).toBe(false);
    expect((await api.preview({ kind: 'end', id: 0 })).ok).toBe(false);
    expect(api.state()).toEqual(before);
});

test('preview returns real follow-ups without moving a unit or leaking live state', async () => {
    const { api, session } = setup(
        position(waterArenaId, { '1:3': 'Титан', '1:1': dummy() }, { '4:3': dummy({ hp: 6 }) })
    );
    const entries = session.battle.log.length;
    const before = api.state();
    const move = { id: 0, kind: 'move', cell: '3:3' };
    expect(before.board).toMatchObject({ width: 5, height: 5, beacon: '3:3', water: ['3:2'] });
    expect(before.legal.map(u => u.id)).toEqual([0, 1]);
    expect(before.legal[0].move).toContain(move.cell);
    const preview = await api.preview(move);
    expect(preview.lockedUnit).toBe(0);
    expect(preview.legal).toHaveLength(1);
    expect(preview.legal[0].attack).toContain('4:3');
    expect(preview.legal[0].skill).toContain('4:3');
    expect(api.state()).toEqual(before);
    expect(session.battle.log).toHaveLength(entries);
    expect((await api.play(move)).legal).toEqual(preview.legal);
    expect(session.battle.log).toHaveLength(entries + 1);
    expect((await api.play({ id: 1, kind: 'end' })).ok).toBe(false);
    const next = await api.play({ id: 0, kind: 'skill', cell: '4:3' });
    expect(next.units[2].cell).toBe('5:3');
    expect(next.turn).toBe(1);
    next.units[2].hp = 0;
    expect(api.state().units[2].hp).toBe(5);
});

test('invalid inputs never consume a turn', async () => {
    const { api } = setup(position(rockArenaId, { '2:2': dummy({ move: 2 }) }, { '4:2': dummy() }));
    const initial = api.state();
    for (const input of [
        null,
        { id: '0', kind: 'end' },
        { id: 0, kind: 'end', cell: '1:1' },
        { id: 0, kind: 'move', cell: '6:2' },
        { id: 0, kind: 'move', cell: '3:2' },
        { id: 0, kind: 'attack' },
        { id: 0, kind: 'end', side: 1 },
        { id: 1, kind: 'end' }
    ])
        expect((await api.play(input)).ok).toBe(false);
    expect(api.state()).toEqual(initial);
});

test('online play is limited to the connected player and blocks concurrent actions', async () => {
    const { api, session } = setup(position(waterArenaId, { '1:3': dummy() }, { '5:3': dummy() }));
    session.side = 0;
    expect(api.state().legal).toHaveLength(0);
    const end = { id: 0, kind: 'end' };
    expect((await api.play(end)).ok).toBe(false);
    session.connected = true;
    session.pending = true;
    expect((await api.play(end)).ok).toBe(false);
    session.pending = false;
    expect((await api.play(end)).status).toBe('opponent_turn');
    expect((await api.play({ id: 1, kind: 'end' })).ok).toBe(false);
    expect(api.state().legal).toHaveLength(0);
});

test('NET-01: an agent can repeat a command from an older revision after losing the reply', async () => {
    const battle = position(waterArenaId, { '1:3': dummy() }, { '5:3': dummy() });
    const session: Session = { battle, side: 0, connected: true, pending: false };
    let first = true;
    const api = createAPI(
        () => session,
        async action => {
            if (first) {
                first = false;
                expect(play(battle, action)).toBe(true);
                return { ok: false, errorCode: 'timeout', commandId: 'host-0', requestRevision: 0 };
            }
            return {
                ok: true,
                commandId: 'host-0',
                requestRevision: 0,
                resultRevision: 1,
                events: at(battle.log, 0).events
            };
        }
    );
    const command = { kind: 'end', id: 0, revision: api.state().revision };
    const lost = await api.play(command);
    expect(lost).toMatchObject({
        ok: false,
        errorCode: 'timeout',
        commandId: 'host-0',
        requestRevision: 0,
        status: 'opponent_turn'
    });
    expect(lost).not.toHaveProperty('events');
    expect(await api.play({ ...command, commandId: 'host-0' })).toMatchObject({
        ok: true,
        commandId: 'host-0',
        requestRevision: 0,
        resultRevision: 1,
        revision: 1,
        status: 'opponent_turn',
        events: [
            { kind: 'ActivationEnded', id: 0 },
            { kind: 'TurnPassed', side: 1 }
        ]
    });
    expect(battle.log).toHaveLength(1);
});
