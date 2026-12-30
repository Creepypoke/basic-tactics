import { commandIdPattern } from './protocol';
import type { createAPI, WebMCPContext } from './webmcp';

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
    then: { not: { anyOf: [{ required: ['id'] }, { required: ['cell'] }] } },
    else: {
        required: ['id'],
        if: { properties: { kind: { const: 'end' } } },
        // oxlint-disable-next-line unicorn/no-thenable -- JSON Schema keyword; its value is not a function.
        then: { not: { required: ['cell'] } },
        else: { required: ['cell'] }
    }
};

const playSchema = {
    ...actionSchema,
    properties: {
        ...actionSchema.properties,
        revision: {
            type: 'integer',
            minimum: 0,
            description: 'Revision from tactics_state. For a retry, use the original requestRevision.'
        },
        commandId: {
            type: 'string',
            pattern: commandIdPattern.source,
            description: 'Online command ID. Repeat the same action and revision with this ID to retrieve its result.'
        }
    },
    dependentRequired: { commandId: ['revision'] }
};

export function registerTools(context: WebMCPContext, api: ReturnType<typeof createAPI>) {
    const descriptions = {
        state: 'Start here. Read the rules and strategy guide at /agent.txt on the game origin. Returns match rules, units, scores and legal targets grouped by unit id. Local controls both sides; online only mySide. Act only when status is ready.',
        preview:
            'Simulate one legal Basic Tactics action and return the resulting state and next legal targets without changing the game.',
        play: 'Perform one Basic Tactics action from tactics_state. Send its revision. On timeout or disconnection in online play, retry in the same room with the returned commandId and requestRevision.'
    };
    for (const key of ['state', 'preview', 'play'] as const) {
        const tool = {
            name: `tactics_${key}`,
            description: descriptions[key],
            inputSchema:
                key === 'state'
                    ? { type: 'object', properties: {}, additionalProperties: false }
                    : key === 'play'
                      ? playSchema
                      : actionSchema,
            annotations: { readOnlyHint: key !== 'play' },
            execute: async (input: unknown) => api[key](input)
        };
        void Promise.resolve()
            .then(() => context.registerTool(tool))
            .catch(error => console.warn(tool.name, error));
    }
}
