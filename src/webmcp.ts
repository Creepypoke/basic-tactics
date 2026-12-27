import { at } from './game/at';
import { getArena } from './game/arenas';
import { canReady, occupant, play, selectable, squads, targets, type Action } from './game/main';
import { coordinate, type Arena } from './game/map';
import { getSkill } from './game/skills';
import { turnStatus, type Session } from './online';

type Dispatch = (action: Action) => Promise<boolean>;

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
    return {
        status: phase,
        mode: session.spectator ? 'live' : side === null ? 'local' : 'online',
        mySide: side === -1 ? null : side,
        phase: battle.round === 0 ? 'deployment' : 'battle',
        canReady: phase === 'ready' && canReady(battle),
        round: battle.round,
        rounds: battle.rules.rounds,
        turn: battle.turn,
        lockedUnit: battle.moved,
        winner: battle.winner,
        squads: squads.map((s, id) => ({ id, name: s.name, score: battle.score[id], ready: battle.ready[id] })),
        rules: 'First alternate deploying one unit to a legal deploy cell. When canReady, send {kind:"ready"} without id or cell. Both sides must confirm before round 1. Alternate one unit at a time, once per round. Optional move locks that unit. Attack, skill or end finishes its activation. +2 per kill and +2 for holding the beacon at round end. Highest score or elimination wins.',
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
    if (!input || typeof input !== 'object' || Object.keys(input).some(k => !['id', 'kind', 'cell'].includes(k)))
        return null;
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
    async function run(input: unknown, preview: boolean) {
        const session = read();
        const fail = (error: string) => ({ ok: false, error, ...state() });
        const phase = turnStatus(session);
        if (phase !== 'ready') return fail(`Cannot act: ${phase}`);
        const action = parseAction(getArena(session.battle.arenaId), input);
        if (!action)
            return fail(
                'Expected {id, kind, cell}. Use column:row, omit cell for end, omit both id and cell for ready.'
            );
        const battle = structuredClone(session.battle);
        if (!play(battle, action)) return fail('Illegal action. Choose an id and target from legal.');
        if (preview) return { ok: true, preview: true, ...snapshot({ ...session, battle }) };
        if (!(await dispatch(action))) return fail('Action not confirmed. Read tactics_state before retrying.');
        return { ok: true, ...state() };
    }
    return Object.freeze({
        state,
        preview: (input: unknown) => run(input, true),
        play: (input: unknown) => run(input, false)
    });
}

const actionSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['kind'],
    properties: {
        id: { type: 'integer', minimum: 0, description: 'Unit id from legal, not a squad id.' },
        kind: {
            type: 'string',
            enum: ['deploy', 'ready', 'move', 'attack', 'skill', 'end'],
            description:
                'Deploy one unit. When canReady, send ready alone. Move locks this unit; attack, skill or end finishes its activation.'
        },
        cell: {
            type: 'string',
            pattern: '^[1-9][0-9]*:[1-9][0-9]*$',
            description: 'Copy column:row from the matching action in legal. Omit for end and ready.'
        }
    },
    if: { properties: { kind: { const: 'ready' } } },
    // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema keyword; its value is not a function.
    then: { maxProperties: 1 },
    else: {
        required: ['id'],
        if: { properties: { kind: { const: 'end' } } },
        // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema keyword; its value is not a function.
        then: { not: { required: ['cell'] } },
        else: { required: ['cell'] }
    }
};

type WebMCPContext = { registerTool(tool: object): void | Promise<void> };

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
    const descriptions = {
        state: 'Read Basic Tactics match, rules, units, scores and legal targets grouped by unit id. Local controls both sides; online only mySide. Act only when status is ready.',
        preview:
            'Simulate one legal Basic Tactics action and return the resulting state and next legal targets without changing the game.',
        play: 'Perform one Basic Tactics action from tactics_state. Returns updated state and legal targets. Online waits for server confirmation. On error check status and legal before retrying.'
    };
    for (const key of ['state', 'preview', 'play'] as const) {
        const tool = {
            name: `tactics_${key}`,
            description: descriptions[key],
            inputSchema:
                key === 'state' ? { type: 'object', properties: {}, additionalProperties: false } : actionSchema,
            annotations: { readOnlyHint: key !== 'play' },
            execute: async (input: unknown) => api[key](input)
        };
        void Promise.resolve()
            .then(() => context.registerTool(tool))
            .catch(error => console.warn(tool.name, error));
    }
}
