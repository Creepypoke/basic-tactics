export type TiledMap = {
    orientation: string;
    infinite: boolean;
    width: number;
    height: number;
    tilewidth: number;
    tileheight: number;
    tilesets: { firstgid: number; tiles: { id: number; type: string }[] }[];
    layers: {
        name: string;
        data?: number[];
        objects?: { name: string; x: number; y: number; point: boolean }[];
    }[];
};

export type Arena = {
    readonly width: number;
    readonly height: number;
    readonly tiles: readonly ('grass' | 'rock' | 'water' | 'beacon')[];
    readonly spawns: Readonly<Partial<Record<string, number>>>;
    readonly zones: readonly (readonly number[])[];
    readonly beacon: number;
};

export function compileArena(map: TiledMap): Arena {
    const { width, height, tilewidth, tileheight } = map;
    const data = map.layers.find(l => l.name === 'ground')?.data;
    const points = map.layers.find(l => l.name === 'spawns')?.objects;
    if (
        map.infinite ||
        map.orientation !== 'orthogonal' ||
        !Array.isArray(data) ||
        !points ||
        data.length !== width * height ||
        width < 2 ||
        height < 2
    ) {
        throw new Error('Expected finite orthogonal Tiled map with ground and spawns');
    }
    const types = new Map<number, string>();
    for (const set of map.tilesets)
        for (const tile of set.tiles ?? []) {
            types.set(set.firstgid + tile.id, tile.type);
        }
    const tiles = data.map(gid => {
        // The four high bits in Tiled encode transformations, not terrain.
        const type = types.get(gid & 0x0fffffff);
        if (type !== 'grass' && type !== 'rock' && type !== 'water' && type !== 'beacon') {
            throw new Error(`Unknown ground tile ${gid}; use embedded tilesets with tile classes`);
        }
        return type;
    });
    if (tiles.filter(t => t === 'beacon').length !== 1) throw new Error('Expected exactly one beacon');
    // Object.create(null) returns any; drop the prototype separately to keep the type.
    const spawns: Record<string, number> = {};
    Object.setPrototypeOf(spawns, null);
    for (const p of points) {
        const x = Math.floor(p.x / tilewidth),
            y = Math.floor(p.y / tileheight);
        const cell = y * width + x;
        if (
            !p.point ||
            x < 0 ||
            x >= width ||
            tiles[cell] !== 'grass' ||
            Object.hasOwn(spawns, p.name) ||
            Object.values(spawns).includes(cell)
        ) {
            throw new Error(`Invalid spawn: ${p.name}`);
        }
        spawns[p.name] = cell;
    }
    // Both sides get the same terrain after a half-turn, even on an asymmetric map.
    const zones: [number[], number[]] = [[], []];
    const depth = Math.max(1, Math.floor(width / 3));
    tiles.forEach((tile, cell) => {
        const opposite = tiles.length - 1 - cell;
        if (cell % width < depth && tile === 'grass' && tiles[opposite] === 'grass') {
            zones[0].push(cell);
            zones[1].push(opposite);
        }
    });
    return Object.freeze({
        width,
        height,
        tiles: Object.freeze(tiles),
        spawns: Object.freeze(spawns),
        zones: Object.freeze(zones.map(zone => Object.freeze(zone))),
        beacon: tiles.indexOf('beacon')
    });
}

export const coordinate = (arena: Arena, cell: number) =>
    `${(cell % arena.width) + 1}:${Math.floor(cell / arena.width) + 1}`;
export function distance(arena: Arena, a: number, b: number) {
    const w = arena.width;
    return Math.abs((a % w) - (b % w)) + Math.abs(Math.floor(a / w) - Math.floor(b / w));
}
export const adjacent = (arena: Arena, cell: number) =>
    [cell - 1, cell + 1, cell - arena.width, cell + arena.width].filter(
        n => arena.tiles[n] && distance(arena, cell, n) === 1
    );
export const passable = (arena: Arena, cell: number) => arena.tiles[cell] === 'grass' || arena.tiles[cell] === 'beacon';
