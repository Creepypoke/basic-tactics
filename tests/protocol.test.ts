import { expect, test } from 'bun:test';
import { newBattle } from '../src/game/main';
import { isForeignVersion, parseCommand, parseJoin, parseLog, parseSnapshot, parseStream } from '../src/protocol';

const key = '0123456789abcdef0123456789abcdef';

test('parseJoin: accepts a hex key and any string code, drops extra fields', () => {
    expect(parseJoin({ key, code: '' })).toEqual({ key, code: '' });
    expect(parseJoin({ key, code: 'A1B2C3D4', extra: true })).toEqual({ key, code: 'A1B2C3D4' });
});

test('parseJoin: rejects bad keys, bad codes and non-objects', () => {
    expect(parseJoin(null)).toBeNull();
    expect(parseJoin(5)).toBeNull();
    expect(parseJoin('join')).toBeNull();
    expect(parseJoin([])).toBeNull();
    expect(parseJoin({})).toBeNull();
    expect(parseJoin({ key: key.toUpperCase(), code: '' })).toBeNull();
    expect(parseJoin({ key: key.slice(1), code: '' })).toBeNull();
    expect(parseJoin({ key: 5, code: '' })).toBeNull();
    expect(parseJoin({ key, code: 5 })).toBeNull();
    expect(parseJoin({ key, code: null })).toBeNull();
});

test('parseCommand: ready carries no id or cell', () => {
    expect(parseCommand({ kind: 'ready' })).toEqual({ kind: 'ready' });
    expect(parseCommand({ kind: 'ready', extra: true })).toEqual({ kind: 'ready' });
    expect(parseCommand({ kind: 'ready', id: 0 })).toBeNull();
    expect(parseCommand({ kind: 'ready', cell: 3 })).toBeNull();
});

test('parseCommand: cell actions need an integer id and an integer cell', () => {
    expect(parseCommand({ kind: 'deploy', id: 0, cell: 12 })).toEqual({ kind: 'deploy', id: 0, cell: 12 });
    expect(parseCommand({ kind: 'move', id: 2, cell: 7, extra: true })).toEqual({ kind: 'move', id: 2, cell: 7 });
    expect(parseCommand({ kind: 'attack', id: 1, cell: 5 })).toEqual({ kind: 'attack', id: 1, cell: 5 });
    expect(parseCommand({ kind: 'skill', id: 1, cell: 5 })).toEqual({ kind: 'skill', id: 1, cell: 5 });
    expect(parseCommand({ kind: 'move', id: '2', cell: 7 })).toBeNull();
    expect(parseCommand({ kind: 'move', cell: 7 })).toBeNull();
    expect(parseCommand({ kind: 'move', id: 1.5, cell: 7 })).toBeNull();
    expect(parseCommand({ kind: 'move', id: 2, cell: '5' })).toBeNull();
    expect(parseCommand({ kind: 'move', id: 2, cell: 1.5 })).toBeNull();
    expect(parseCommand({ kind: 'move', id: 2, cell: null })).toBeNull();
    expect(parseCommand({ kind: 'attack', id: 2 })).toBeNull();
});

test('parseCommand: out-of-range integers pass the parser and are rejected by play()', () => {
    expect(parseCommand({ kind: 'move', id: -1, cell: 7 })).toEqual({ kind: 'move', id: -1, cell: 7 });
    expect(parseCommand({ kind: 'move', id: Number.MAX_SAFE_INTEGER, cell: 7 })).toEqual({
        kind: 'move',
        id: Number.MAX_SAFE_INTEGER,
        cell: 7
    });
});

test('parseCommand: end takes no cell', () => {
    expect(parseCommand({ kind: 'end', id: 3 })).toEqual({ kind: 'end', id: 3 });
    expect(parseCommand({ kind: 'end', id: 3, extra: true })).toEqual({ kind: 'end', id: 3 });
    expect(parseCommand({ kind: 'end', id: 3, cell: 5 })).toBeNull();
    expect(parseCommand({ kind: 'end', id: 3, cell: null })).toBeNull();
});

test('parseCommand: rejects unknown kinds and non-objects', () => {
    expect(parseCommand(null)).toBeNull();
    expect(parseCommand(5)).toBeNull();
    expect(parseCommand('move')).toBeNull();
    expect(parseCommand([])).toBeNull();
    expect(parseCommand({ kind: 'fly', id: 0, cell: 7 })).toBeNull();
    expect(parseCommand({ kind: 5, id: 0, cell: 7 })).toBeNull();
    expect(parseCommand({ id: 0, cell: 7 })).toBeNull();
});

function snapshotFixture() {
    return { version: 1, side: 0, battle: newBattle(), code: 'A1B2C3D4', connected: true, watch: key };
}

test('parseLog: checks the top-level shape of journal entries', () => {
    expect(parseLog([])).toEqual([]);
    expect(parseLog([{ round: 1, action: { kind: 'ready' }, events: [] }])).toEqual([
        { round: 1, action: { kind: 'ready' }, events: [] }
    ]);
    expect(
        parseLog([
            {
                round: 1,
                action: { kind: 'move', id: 0, cell: 3 },
                events: [{ kind: 'Moved', id: 0, from: 0, to: 3 }]
            }
        ])
    ).toHaveLength(1);
    // Only the top-level shape is checked; the engine validates kinds downstream.
    expect(parseLog([{ round: 1, action: { kind: 'fly' }, events: [{ kind: 'Nonsense' }] }])).toHaveLength(1);
    expect(parseLog(null)).toBeNull();
    expect(parseLog('{}')).toBeNull();
    expect(parseLog([5])).toBeNull();
    expect(parseLog([{ round: '1', action: { kind: 'ready' }, events: [] }])).toBeNull();
    expect(parseLog([{ round: 1, action: 'ready', events: [] }])).toBeNull();
    expect(parseLog([{ round: 1, action: { kind: 5 }, events: [] }])).toBeNull();
    expect(parseLog([{ round: 1, action: { kind: 'ready' }, events: {} }])).toBeNull();
    expect(parseLog([{ round: 1, action: { kind: 'ready' }, events: [{ kind: 5 }] }])).toBeNull();
});

test('parseSnapshot: returns the server snapshot unchanged and ignores extra fields', () => {
    const snapshot = { ...snapshotFixture(), extra: true };
    expect(parseSnapshot(snapshot)).toBe(snapshot);
    expect(parseSnapshot({ ...snapshotFixture(), telegram: '12345' })).toEqual({
        ...snapshotFixture(),
        telegram: '12345'
    });
});

test('parseSnapshot: checks the top-level fields', () => {
    expect(parseSnapshot(null)).toBeNull();
    expect(parseSnapshot(5)).toBeNull();
    expect(parseSnapshot([])).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), side: '0' })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), code: 5 })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), watch: undefined })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), connected: 'yes' })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), telegram: 5 })).toBeNull();
});

test('parseSnapshot: requires the current format version', () => {
    const { battle, code, connected, watch, side } = snapshotFixture();
    expect(parseSnapshot({ side, battle, code, connected, watch })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), version: 2 })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), version: '1' })).toBeNull();
});

test('parseStream: requires the current format version and a valid log', () => {
    const log = [{ round: 1, action: { kind: 'ready' }, events: [] }];
    expect(parseStream({ version: 1, log })).toEqual([{ round: 1, action: { kind: 'ready' }, events: [] }]);
    expect(parseStream({ version: 2, log })).toBeNull();
    expect(parseStream({ log })).toBeNull();
    expect(parseStream(log)).toBeNull();
    expect(parseStream({ version: 1, log: [5] })).toBeNull();
});

test('isForeignVersion: tells another format from a damaged message', () => {
    expect(isForeignVersion({ ...snapshotFixture(), version: 2 })).toBe(true);
    expect(isForeignVersion({ log: [] })).toBe(true);
    expect(isForeignVersion({ version: 1 })).toBe(false);
    expect(isForeignVersion(null)).toBe(false);
});

test('parseSnapshot: checks the battle shape and its log', () => {
    expect(parseSnapshot({ ...snapshotFixture(), battle: null })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), battle: { ...snapshotFixture().battle, arenaId: 5 } })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), battle: { ...snapshotFixture().battle, units: {} } })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), battle: { ...snapshotFixture().battle, score: 5 } })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), battle: { ...snapshotFixture().battle, ready: {} } })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), battle: { ...snapshotFixture().battle, round: '1' } })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), battle: { ...snapshotFixture().battle, turn: null } })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), battle: { ...snapshotFixture().battle, log: 'log' } })).toBeNull();
    expect(
        parseSnapshot({
            ...snapshotFixture(),
            battle: { ...snapshotFixture().battle, log: [{ round: 1, action: { kind: 5 }, events: [] }] }
        })
    ).toBeNull();
});

test('parseSnapshot: rejects a battle without valid rules', () => {
    const battle = snapshotFixture().battle;
    const { rules, ...withoutRules } = battle;
    expect(rules).toEqual({ rounds: 5, destroyPoints: 2, beaconPoints: 2 });
    expect(parseSnapshot({ ...snapshotFixture(), battle: withoutRules })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), battle: { ...battle, rules: null } })).toBeNull();
    expect(parseSnapshot({ ...snapshotFixture(), battle: { ...battle, rules: 'rules' } })).toBeNull();
    expect(
        parseSnapshot({
            ...snapshotFixture(),
            battle: { ...battle, rules: { rounds: 0, destroyPoints: 2, beaconPoints: 2 } }
        })
    ).toBeNull();
    expect(
        parseSnapshot({
            ...snapshotFixture(),
            battle: { ...battle, rules: { rounds: 1.5, destroyPoints: 2, beaconPoints: 2 } }
        })
    ).toBeNull();
    expect(
        parseSnapshot({
            ...snapshotFixture(),
            battle: { ...battle, rules: { rounds: 2, destroyPoints: -1, beaconPoints: 2 } }
        })
    ).toBeNull();
    expect(
        parseSnapshot({
            ...snapshotFixture(),
            battle: { ...battle, rules: { rounds: 2, destroyPoints: 2, beaconPoints: '2' } }
        })
    ).toBeNull();
});
