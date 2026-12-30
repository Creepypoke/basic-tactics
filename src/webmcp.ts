import { at } from './game/at';
import { getArena } from './game/arenas';
import type { BattleEvent } from './game/events';
import { canReady, occupant, play, selectable, squads, targets, type Action } from './game/main';
import { coordinate, type Arena } from './game/map';
import { getSkill } from './game/skills';
import { turnStatus, type ActionError, type ActionResult, type CommandOptions, type Session } from './online';
import { isCommandId, isObject, isRevision } from './protocol';

type Dispatch = (action: Action, options: CommandOptions) => Promise<ActionResult>;

const actionErrors: Record<ActionError, string> = {
    invalid_action: 'Expected {id, kind, cell}. Use column:row, omit cell for end, omit both id and cell for ready.',
    illegal_action: 'Illegal action. Choose an id and target from legal.',
    opponent_turn: 'Wait for your turn.',
    waiting_for_opponent: 'Wait for the other player to reconnect.',
    stale_revision: 'State changed. Choose an action from the current legal list and use the current revision.',
    command_id_conflict: 'This commandId already belongs to a different action or revision.',
    command_limit: 'The room reached its limit for command IDs for this player.',
    disconnected: 'Disconnected. Rejoin the same room and retry with the same commandId and requestRevision.',
    pending: 'Wait for the previous command to finish.',
    timeout: 'No confirmation received. Rejoin the same room and retry with the same commandId and requestRevision.',
    not_ready: 'Cannot act in the current state.'
};

function describeEvents(arena: Arena, events: readonly BattleEvent[]) {
    const position = (cell: number) => coordinate(arena, cell);
    return events.map(event => {
        switch (event.kind) {
            case 'Deployed':
                return { ...event, to: position(event.to) };
            case 'Moved':
            case 'Displaced':
                return { ...event, from: position(event.from), to: position(event.to) };
            case 'Attacked':
            case 'SkillUsed':
                return { ...event, from: position(event.from), cell: position(event.cell) };
            default:
                return { ...event };
        }
    });
}

function snapshot(session: Session) {
    const { battle, side } = session;
    const arena = getArena(battle.arenaId);
    const position = (cell: number) => coordinate(arena, cell);
    const rocks: string[] = [],
        water: string[] = [];
    arena.tiles.forEach((tile, cell) => {
        if (tile === 'rock') rocks.push(position(cell));
        if (tile === 'water') water.push(position(cell));
    });
    const phase = turnStatus(session);
    const available = phase === 'ready' ? battle.units.filter(u => selectable(battle, u)) : [];
    const ruleNumbers = { ...battle.rules };
    return {
        status: phase,
        revision: battle.log.length,
        mode: session.spectator ? 'live' : side === null ? 'local' : 'online',
        mySide: side === -1 ? null : side,
        phase: battle.round === 0 ? 'deployment' : 'battle',
        canReady: phase === 'ready' && canReady(battle),
        round: battle.round,
        rounds: ruleNumbers.rounds,
        turn: battle.turn,
        lockedUnit: battle.moved,
        winner: battle.winner,
        squads: squads.map((s, id) => ({ id, name: s.name, score: battle.score[id], ready: battle.ready[id] })),
        ruleNumbers,
        rules: `First alternate deploying one unit to a legal deploy cell. When canReady, send {kind:"ready"} without id or cell. Both sides must confirm before round 1. Alternate one unit at a time, once per round. Optional move locks that unit. Attack, skill or end finishes its activation. +${ruleNumbers.destroyPoints} per kill and +${ruleNumbers.beaconPoints} for holding the beacon at round end. Round limit is ${ruleNumbers.rounds}. Elimination wins immediately. At the round limit the highest score wins, with equal scores drawing.`,
        board: {
            width: arena.width,
            height: arena.height,
            coordinates: 'column:row from 1:1 top left',
            beacon: position(arena.beacon),
            heldBySide: occupant(battle, arena.beacon)?.side ?? null,
            rocks,
            water
        },
        units: battle.units.map(u => {
            const skill = getSkill(u.skill);
            return {
                id: u.id,
                side: u.side,
                name: u.name,
                cell: u.hp && u.cell >= 0 ? position(u.cell) : null,
                hp: u.hp,
                maxHp: u.maxHp,
                spent: u.spent,
                marked: u.marked,
                move: u.move,
                damage: u.damage,
                range: u.range,
                skill: {
                    name: skill.name,
                    effect: skill.text,
                    range: skill.range,
                    cooldown: Math.max(0, u.readyAt - Math.max(1, battle.round))
                }
            };
        }),
        legal: available.map(u => ({
            id: u.id,
            deploy: [...targets(battle, u, 'deploy')].map(position),
            move: [...targets(battle, u, 'move')].map(position),
            attack: [...targets(battle, u, 'attack')].map(position),
            skill: [...targets(battle, u, 'skill')].map(position),
            end: battle.round > 0
        }))
    };
}

export function parseAction(arena: Arena, input: unknown): Action | null {
    if (!isObject(input) || Object.keys(input).some(k => !['id', 'kind', 'cell'].includes(k))) return null;
    const id = 'id' in input ? input.id : undefined;
    const kind = 'kind' in input ? input.kind : undefined;
    const cell = 'cell' in input ? input.cell : undefined;
    if (kind === 'ready') return id === undefined && cell === undefined ? { kind } : null;
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0) return null;
    if (kind === 'end') return cell === undefined ? { id, kind } : null;
    if (kind !== 'deploy' && kind !== 'move' && kind !== 'attack' && kind !== 'skill') return null;
    if (typeof cell !== 'string' || !/^[1-9][0-9]*:[1-9][0-9]*$/.test(cell)) return null;
    const parts = cell.split(':').map(Number);
    const col = at(parts, 0);
    const row = at(parts, 1);
    if (col > arena.width || row > arena.height) return null;
    return { id, kind, cell: (row - 1) * arena.width + col - 1 };
}

export function createAPI(read: () => Session, dispatch: Dispatch) {
    function state() {
        return snapshot(read());
    }
    function fail(errorCode: ActionError, error = actionErrors[errorCode]) {
        return { ok: false as const, errorCode, error, ...state() };
    }
    async function preview(input: unknown) {
        const session = read();
        const phase = turnStatus(session);
        if (phase !== 'ready') return fail('not_ready', `Cannot act: ${phase}`);
        const arena = getArena(session.battle.arenaId);
        const action = parseAction(arena, input);
        if (!action) return fail('invalid_action');
        const battle = structuredClone(session.battle);
        if (!play(battle, action)) return fail('illegal_action');
        return {
            ok: true as const,
            preview: true,
            ...snapshot({ ...session, battle }),
            revision: session.battle.log.length,
            events: describeEvents(arena, at(battle.log, battle.log.length - 1).events)
        };
    }
    async function submit(input: unknown) {
        if (!isObject(input)) return fail('invalid_action');
        const { revision, commandId, ...payload } = input;
        if (revision !== undefined && !isRevision(revision))
            return fail('invalid_action', 'Expected a non-negative integer revision from tactics_state.');
        const session = read();
        const online = !session.spectator && session.side !== null && session.side >= 0;
        if (commandId !== undefined && (!isCommandId(commandId) || revision === undefined || !online))
            return fail(
                'invalid_action',
                'commandId is for online play and requires a revision. Use 1–64 letters, digits, underscores or hyphens.'
            );
        const phase = turnStatus(session);
        if (phase === 'pending') return fail('pending');
        if (phase !== 'ready' && commandId === undefined) return fail('not_ready', `Cannot act: ${phase}`);
        const arena = getArena(session.battle.arenaId);
        const action = parseAction(arena, payload);
        if (!action) return fail('invalid_action');
        const expected = revision ?? session.battle.log.length;
        if (!online && expected !== session.battle.log.length) return fail('stale_revision');
        const result = await dispatch(
            action,
            commandId === undefined ? { revision: expected } : { revision: expected, commandId }
        );
        if (!result.ok) return { ...result, error: actionErrors[result.errorCode], ...state() };
        return { ...result, ...state(), events: describeEvents(arena, result.events) };
    }
    return Object.freeze({ state, preview, play: submit });
}

export type WebMCPContext = { registerTool(tool: object): void | Promise<void> };

declare global {
    interface Document {
        modelContext?: WebMCPContext;
    }
    interface Navigator {
        modelContext?: WebMCPContext;
    }
}

export function registerWebMCP(read: () => Session, dispatch: Dispatch) {
    const api = createAPI(read, dispatch);
    Object.assign(window, { basicTactics: api });
    const context = document.modelContext ?? navigator.modelContext;
    if (!context?.registerTool) return;
    void import('./webmcp-tools')
        .then(({ registerTools }) => registerTools(context, api))
        .catch(error => console.warn('WebMCP', error));
}
