import { registerArena } from './game/arenas';
import type { Battle } from './game/main';
import type { TiledMap } from './game/map';
import { skills, type Skill } from './game/skills';
import { createPlayer } from './player';
import { isArray, isBattle, isForeignVersion, isObject, parseLog } from './protocol';

type SkillText = Pick<Skill, 'name' | 'text' | 'range'>;

// Всё, что нужно для показа партии без нынешних правил, карты и описаний (ADR 0004).
export type Replay = {
    version: number;
    map: TiledMap;
    skills: Record<string, SkillText>;
    initial: Battle;
} & Pick<Battle, 'log' | 'score' | 'winner'>;

const DAMAGED = 'Повтор повреждён';

// Остальное содержимое карты проверяет compileArena().
function isMap(value: unknown): value is TiledMap {
    return isObject(value) && isArray(value.layers) && isArray(value.tilesets);
}

function isSkillText(value: unknown): value is SkillText {
    if (!isObject(value)) return false;
    return typeof value.name === 'string' && typeof value.text === 'string' && typeof value.range === 'number';
}

function isSkillTexts(value: unknown): value is Replay['skills'] {
    return isObject(value) && Object.values(value).every(isSkillText);
}

// Возвращает партию до первой команды и её журнал либо текст ошибки для зрителя.
export function readReplay(id: string, input: unknown) {
    if (isForeignVersion(input)) return 'Повтор другой версии игры не поддерживается';
    if (!isObject(input)) return DAMAGED;
    const { map, skills: texts, initial, log: entries } = input;
    const log = parseLog(entries);
    if (!log || !isMap(map) || !isSkillTexts(texts) || !isBattle(initial)) return DAMAGED;
    if (!initial.units.every(({ skill }) => Object.hasOwn(texts, skill))) return DAMAGED;
    // Свой id: под исходным в сборке может быть уже другая карта.
    const arenaId = `replay:${id}`;
    try {
        registerArena(arenaId, map);
    } catch (error) {
        console.error(error);
        return DAMAGED;
    }
    // Повтор только показывает навык и не применяет его, поэтому удалённому навыку эффект не нужен.
    for (const [key, text] of Object.entries(texts)) {
        const known = skills[key];
        skills[key] = known ? { ...known, ...text } : { ...text, apply() {} };
    }
    return { battle: { ...initial, arenaId, log: [] } satisfies Battle, log };
}

export async function openReplay(id: string) {
    let input: unknown;
    try {
        const response = await fetch(`/battles/${encodeURIComponent(id)}`);
        if (response.status === 404) return 'Повтор не найден';
        if (!response.ok) throw new Error(response.statusText);
        input = await response.json();
    } catch (error) {
        console.error(error);
        return 'Не удалось загрузить повтор';
    }
    const replay = readReplay(id, input);
    if (typeof replay === 'string') return replay;
    const { battle, log } = replay;
    return {
        battle,
        play(refresh: (seen?: number) => void) {
            const player = createPlayer(battle, refresh, 'Ошибка повтора', () => location.reload());
            document.querySelector<HTMLElement>('#live')!.textContent = 'Повтор';
            player.show(log, { complete: true });
        }
    };
}
