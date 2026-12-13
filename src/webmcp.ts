import { canReady, occupant, play, rounds, selectable, squads, targets, type Action } from './game/main';
import { board, coordinate } from './game/map';
import { skills } from './game/skills';
import { turnStatus, type Session } from './online';

type Dispatch = (action: Action) => Promise<boolean>;
const coordinates = board.tiles.map((_, cell) => coordinate(cell));

function snapshot(session: Session) {
    const { battle, side } = session;
    const phase = turnStatus(session);
    const available = phase === 'ready' ? battle.units.filter(u => selectable(battle, u)) : [];
    return {
        status: phase,
        mode: session.spectator ? 'live' : side === null ? 'local' : 'online',
        mySide: side === -1 ? null : side,
        phase: battle.round === 0 ? 'deployment' : 'battle',
        canReady: phase === 'ready' && canReady(battle),
        round: battle.round,
        rounds,
        turn: battle.turn,
        lockedUnit: battle.moved,
        winner: battle.winner,
        squads: squads.map((s, id) => ({ id, name: s.name, score: battle.score[id], ready: battle.ready[id] })),
        rules: 'First alternate deploying one unit to a legal deploy cell. When canReady, send {kind:"ready"} without id or cell. Both sides must confirm before round 1. Alternate one unit at a time, once per round. Optional move locks that unit. Attack, skill or end finishes its activation. +2 per kill and +2 for holding the beacon at round end. Highest score or elimination wins.',
        board: {
            width: board.width,
            height: board.height,
            coordinates: 'column:row from 1:1 top left',
            beacon: coordinate(board.beacon),
            heldBySide: occupant(battle, board.beacon)?.side ?? null,
            rocks: coordinates.filter((_, i) => board.tiles[i] === 'rock'),
            water: coordinates.filter((_, i) => board.tiles[i] === 'water')
        },
        units: battle.units.map(u => {
            const skill = skills[u.skill];
            return {
                id: u.id,
                side: u.side,
                name: u.name,
                cell: u.hp && u.cell >= 0 ? coordinate(u.cell) : null,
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
            deploy: [...targets(battle, u, 'deploy')].map(coordinate),
            move: [...targets(battle, u, 'move')].map(coordinate),
            attack: [...targets(battle, u, 'attack')].map(coordinate),
            skill: [...targets(battle, u, 'skill')].map(coordinate),
            end: battle.round > 0
        }))
    };
}

export function parseAction(input: unknown): Action | null {
    if (!input || typeof input !== 'object' || Object.keys(input).some(k => !['id', 'kind', 'cell'].includes(k)))
        return null;
    const id = 'id' in input ? input.id : undefined;
    const kind = 'kind' in input ? input.kind : undefined;
    const cell = 'cell' in input ? input.cell : undefined;
    if (kind === 'ready') return id === undefined && cell === undefined ? { kind } : null;
    if (typeof id !== 'number' || !Number.isInteger(id) || id < 0) return null;
    if (kind === 'end') return cell === undefined ? { id, kind } : null;
    if (kind !== 'deploy' && kind !== 'move' && kind !== 'attack' && kind !== 'skill') return null;
    const index = typeof cell === 'string' ? coordinates.indexOf(cell) : -1;
    return index < 0 ? null : { id, kind, cell: index };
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
        const action = parseAction(input);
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
