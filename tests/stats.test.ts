import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { play, type Battle } from '../src/game/main';
import { openStats } from '../src/stats';
import { cellAt, dummy, position, waterArenaId } from './setup';

let dir = '';
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'basic-tactics-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

// The attacker destroys the only enemy with one hit.
function wonBy(side: number): Battle {
    const winner = { '1:1': dummy() };
    const loser = { '2:1': dummy({ hp: 1 }) };
    const battle = position(waterArenaId, side ? loser : winner, side ? winner : loser, { turn: side });
    const target = cellAt(battle, '2:1');
    if (!play(battle, { kind: 'attack', id: side, cell: target })) throw new Error('Атака отклонена');
    return battle;
}

test('stored battles survive reopening and are counted by side for each version and source', () => {
    const unfinished = position(waterArenaId, { '1:1': dummy() }, { '5:5': dummy() });
    const before = openStats(join(dir, 'nested'));
    const save = (version: string, source: 'online' | 'local', battle: Battle) =>
        before.save({ id: crypto.randomUUID(), version, source, initial: JSON.stringify(battle) }, battle);
    save('old', 'online', wonBy(0));
    save('old', 'online', wonBy(0));
    save('old', 'local', wonBy(1));
    save('new', 'online', wonBy(1));
    save('new', 'online', unfinished);
    before.close();

    const after = openStats(join(dir, 'nested'));
    expect(after.battles()).toHaveLength(5);
    expect(after.summary()).toEqual([
        { version: 'new', source: 'online', battles: 2, storm: 0, spark: 1, draws: 0, unfinished: 1 },
        { version: 'old', source: 'local', battles: 1, storm: 0, spark: 1, draws: 0, unfinished: 0 },
        { version: 'old', source: 'online', battles: 2, storm: 2, spark: 0, draws: 0, unfinished: 0 }
    ]);
    after.close();
});

test('stats --json preserves textual winners in the full export', async () => {
    const db = openStats(dir);
    for (const side of [0, 1]) {
        const battle = wonBy(side);
        db.save({ id: String(side), version: 'v1', source: 'online', initial: JSON.stringify(battle) }, battle);
    }
    db.close();

    const cli = Bun.spawn([process.execPath, 'src/stats.ts', '--json'], {
        env: { ...process.env, DATA_DIR: dir },
        stdout: 'pipe'
    });
    const output: unknown = await new Response(cli.stdout).json();
    expect(await cli.exited).toBe(0);
    expect(output).toMatchObject([{ winner: '0' }, { winner: '1' }]);
});
