import type { Action, Battle, Rules } from './game/main';

// Поднимать при смене формата снимка или записей журнала; игрок и зритель отклоняют сообщения чужой версии.
export const SNAPSHOT_VERSION = 1;

export type Snapshot = {
    version: number;
    side: number;
    battle: Battle;
    code: string;
    connected: boolean;
    watch: string;
    telegram?: string;
    commandResult?: CommandResult;
};

export type CommandRequest = { commandId: string; revision: number; action: Action };
type CommandOutcome = { ok: true } | { ok: false; errorCode: CommandError };
export type CommandResult = CommandOutcome & { commandId: string; revision: number };

const commandErrors = [
    'invalid_action',
    'illegal_action',
    'opponent_turn',
    'waiting_for_opponent',
    'stale_revision',
    'command_id_conflict',
    'command_limit'
] as const;
export type CommandError = (typeof commandErrors)[number];

const keyPattern = /^[a-f0-9]{32}$/;
export const commandIdPattern = /^[A-Za-z0-9_-]{1,64}$/;

export function isCommandId(value: unknown): value is string {
    return typeof value === 'string' && commandIdPattern.test(value);
}

export function isRevision(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isArray(value: unknown): value is unknown[] {
    return Array.isArray(value);
}

function isInt(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value);
}

export function parseJoin(input: unknown): { key: string; code: string } | null {
    if (!isObject(input)) return null;
    const { key, code } = input;
    if (typeof key !== 'string' || !keyPattern.test(key)) return null;
    if (typeof code !== 'string') return null;
    return { key, code };
}

export function parseCommand(input: unknown): Action | null {
    if (!isObject(input)) return null;
    const { kind, id, cell } = input;
    if (kind === 'ready') return 'id' in input || 'cell' in input ? null : { kind };
    if (!isInt(id)) return null;
    switch (kind) {
        case 'end':
            return 'cell' in input ? null : { kind, id };
        case 'deploy':
        case 'move':
        case 'attack':
        case 'skill':
            return isInt(cell) ? { kind, id, cell } : null;
        default:
            return null;
    }
}

export function parseCommandRequest(input: unknown) {
    if (!isObject(input) || !isCommandId(input.commandId) || !isRevision(input.revision)) return null;
    return { commandId: input.commandId, revision: input.revision, action: parseCommand(input.action) };
}

function isCommandResult(value: unknown): value is CommandResult {
    if (!isObject(value) || !isCommandId(value.commandId) || !isRevision(value.revision)) return false;
    return value.ok === true || (value.ok === false && commandErrors.some(code => code === value.errorCode));
}

function isEntry(value: unknown): value is Battle['log'][number] {
    if (!isObject(value)) return false;
    const { round, action, events } = value;
    if (typeof round !== 'number') return false;
    if (!isObject(action) || typeof action.kind !== 'string') return false;
    if (!isArray(events)) return false;
    return events.every(event => isObject(event) && typeof event.kind === 'string');
}

export function parseLog(input: unknown): Battle['log'] | null {
    if (!isArray(input) || !input.every(isEntry)) return null;
    return input;
}

// The viewer gets only the journal, under the same version as the players' snapshot.
export function parseStream(input: unknown): Battle['log'] | null {
    return isObject(input) && input.version === SNAPSHOT_VERSION ? parseLog(input.log) : null;
}

// Tells a client and a server of different releases from a damaged message: only the former is cured by a page refresh.
export function isForeignVersion(input: unknown): boolean {
    return isObject(input) && input.version !== SNAPSHOT_VERSION;
}

function isRules(value: unknown): value is Rules {
    if (!isObject(value)) return false;
    const { rounds, destroyPoints, beaconPoints } = value;
    if (!isInt(rounds) || rounds < 1) return false;
    if (!isInt(destroyPoints) || destroyPoints < 0) return false;
    return isInt(beaconPoints) && beaconPoints >= 0;
}

export function isBattle(value: unknown): value is Battle {
    if (!isObject(value)) return false;
    const { arenaId, rules, units, score, ready, round, turn, log } = value;
    if (typeof arenaId !== 'string') return false;
    if (!isRules(rules)) return false;
    if (!isArray(units) || !isArray(score) || !isArray(ready)) return false;
    if (typeof round !== 'number' || typeof turn !== 'number') return false;
    return parseLog(log) !== null;
}

function isSnapshot(value: unknown): value is Snapshot {
    if (!isObject(value)) return false;
    const { version, side, code, watch, connected, telegram, battle, commandResult } = value;
    if (version !== SNAPSHOT_VERSION) return false;
    if (typeof side !== 'number') return false;
    if (typeof code !== 'string' || typeof watch !== 'string') return false;
    if (typeof connected !== 'boolean') return false;
    if (telegram !== undefined && typeof telegram !== 'string') return false;
    if (!isBattle(battle)) return false;
    if (commandResult === undefined) return true;
    return (
        isCommandResult(commandResult) &&
        (!commandResult.ok || (commandResult.revision > 0 && commandResult.revision <= battle.log.length))
    );
}

export function parseSnapshot(input: unknown): Snapshot | null {
    return isSnapshot(input) ? input : null;
}
