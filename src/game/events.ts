import { at } from './at';
import type { Battle } from './state';

export type BattleEvent =
    | { kind: 'Deployed'; id: number; to: number }
    | { kind: 'SquadReady'; side: number }
    | { kind: 'Moved'; id: number; from: number; to: number }
    | { kind: 'Attacked'; id: number; from: number; target: number; cell: number }
    | {
          kind: 'SkillUsed';
          id: number;
          from: number;
          target: number;
          cell: number;
          readyAt: number;
      }
    | { kind: 'Damaged'; id: number; base: number; bonus: number; lost: number }
    | { kind: 'Healed'; id: number; amount: number }
    | { kind: 'Displaced'; id: number; from: number; to: number; cause: 'push' | 'pull' | 'swap' }
    | { kind: 'StatusChanged'; id: number; status: 'mark'; active: boolean }
    | { kind: 'Destroyed'; id: number }
    | { kind: 'PointsAwarded'; side: number; points: number; reason: 'destroyed' | 'beacon'; id: number }
    | { kind: 'ActivationEnded'; id: number }
    | { kind: 'TurnPassed'; side: number }
    | { kind: 'RoundEnded'; round: number }
    | { kind: 'RoundStarted'; round: number; side: number }
    | { kind: 'BattleEnded'; winner: number | 'draw' };

export type Emit = (event: BattleEvent) => void;

export function applyEvent(state: Battle, event: BattleEvent): void {
    switch (event.kind) {
        case 'Deployed':
            at(state.units, event.id).cell = event.to;
            break;
        case 'SquadReady':
            state.ready[event.side] = true;
            break;
        case 'Moved':
            at(state.units, event.id).cell = event.to;
            state.moved = event.id;
            break;
        case 'Attacked':
        case 'Destroyed':
        case 'RoundEnded':
            break;
        case 'SkillUsed':
            at(state.units, event.id).readyAt = event.readyAt;
            break;
        case 'Damaged':
            at(state.units, event.id).hp -= event.lost;
            break;
        case 'Healed':
            at(state.units, event.id).hp += event.amount;
            break;
        case 'Displaced':
            at(state.units, event.id).cell = event.to;
            break;
        case 'StatusChanged':
            at(state.units, event.id).marked = event.active;
            break;
        case 'PointsAwarded':
            state.score[event.side] = at(state.score, event.side) + event.points;
            break;
        case 'ActivationEnded':
            at(state.units, event.id).spent = true;
            state.moved = null;
            break;
        case 'TurnPassed':
            state.turn = event.side;
            break;
        case 'RoundStarted':
            state.round = event.round;
            state.turn = event.side;
            for (const unit of state.units) unit.spent = false;
            break;
        case 'BattleEnded':
            state.winner = event.winner;
            break;
        default: {
            const unknown: never = event;
            throw new Error(`Unknown event: ${JSON.stringify(unknown)}`);
        }
    }
}
