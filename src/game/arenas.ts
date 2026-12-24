import classicMap from './arena.tmj' with { type: 'json' };
import { compileArena, type Arena, type TiledMap } from './map';

export const defaultArenaId = 'classic';

const arenas = new Map<string, { arena: Arena; map: TiledMap }>();

export function registerArena(arenaId: string, source: TiledMap) {
    if (arenas.has(arenaId)) throw new Error(`Arena already registered: ${arenaId}`);
    const map = structuredClone(source);
    arenas.set(arenaId, { arena: compileArena(map), map });
}

function registeredArena(arenaId: string) {
    const entry = arenas.get(arenaId);
    if (!entry) throw new Error(`Unknown arena: ${arenaId}`);
    return entry;
}

export const getArena = (arenaId: string) => registeredArena(arenaId).arena;
export const getArenaMap = (arenaId: string) => structuredClone(registeredArena(arenaId).map);

registerArena(defaultArenaId, classicMap);
