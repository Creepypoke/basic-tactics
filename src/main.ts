import './style.css';
import { at } from './game/at';
import { getArena } from './game/arenas';
import {
    canReady,
    newBattle,
    occupant,
    play,
    selectable,
    squads,
    targets,
    type Action,
    type TargetedAction,
    type Unit
} from './game/main';
import { coordinate, passable } from './game/map';
import { getSkill } from './game/skills';
import type { BoardView } from './scene';
import { icon } from './icons';
import { connect, OUTDATED, randomId, report, turnStatus, type ActionResult, type CommandOptions } from './online';
import { initTelegram, readTelegramLaunch, shareTelegramInvite, withRoom } from './telegram';
import { registerWebMCP } from './webmcp';

const $ = (query: string) => document.querySelector<HTMLElement>(query)!;
const field = $('#board');
const a11y = $('#board-a11y');
const dialog = document.querySelector<HTMLDialogElement>('#info')!;
const journal = document.querySelector<HTMLDialogElement>('#journal')!;
const wide = matchMedia('(min-width: 1180px)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
$('#journal .close').innerHTML = icon('close');
let battle = newBattle();
let active = at(battle.units, 0);
let command: TargetedAction = 'deploy';
const launch = readTelegramLaunch(location.search, location.hash);
const params = new URLSearchParams(location.search);
const live = params.get('live');
const replay = params.get('replay');
const spectator = live !== null || replay !== null;
let online: ReturnType<typeof connect> | undefined;
let room = '',
    invite = '',
    audience = '',
    side = -1,
    connected = false;
let sound = localStorage.getItem('sound') !== 'off';
let audio: AudioContext | undefined;
let toastTimer: number;
let resultTimer: number;
const session = () => ({ battle, side: online ? side : null, connected, pending: online?.pending ?? false, spectator });
const canPlay = () => turnStatus(session()) === 'ready';

function beep(frequency: number, delay = 0) {
    if (!sound || !window.AudioContext || (navigator.userActivation && !navigator.userActivation.hasBeenActive)) return;
    audio ??= new AudioContext();
    const start = audio.currentTime + delay / 1000;
    const oscillator = audio.createOscillator(),
        gain = audio.createGain();
    oscillator.type = 'square';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.045, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.12);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.12);
}
function toast(text: string) {
    clearTimeout(toastTimer);
    $('#toast').textContent = text;
    toastTimer = window.setTimeout(() => ($('#toast').textContent = ''), 2400);
}

function header() {
    const journalButton = `<button data-btn="journal" aria-label="Журнал боя" aria-controls="journal" aria-expanded="${journal.open}">
            ${icon('journal')}<span>Журнал</span></button>`;
    if (spectator) {
        // На повторе есть куда вернуться: главный экран с локальным боем.
        const back = replay !== null ? '<a class="button" href="/">К игре</a>' : '';
        $('header').innerHTML = `<div class="top broadcast">
            <strong class="team0">${at(squads, 0).name}</strong><span id="live">Связь…</span>
            <strong class="team1">${at(squads, 1).name}</strong>
            <button id="pause">Пауза</button>${journalButton}${back}</div>`;
        return;
    }
    $('header').innerHTML = `<div class="top">
        <h1 class="wordmark"><img src="/swords.png" alt="" width="32" height="32">BASIC <span>TACTICS</span></h1>
        <button data-btn="network" class="network" aria-label="Сетевая игра">${icon('online')}
            ${online ? room || 'Связь…' : '<span>Играть онлайн</span><span class="short">Онлайн</span>'}</button>
        ${journalButton}
        ${online ? '' : `<button data-btn="reset" aria-label="Начать заново">${icon('reset')}</button>`}
        <button data-btn="sound" aria-label="${sound ? 'Выключить' : 'Включить'} звук">${icon(sound ? 'sound' : 'mute')}</button>
        <button data-btn="help" aria-label="Правила игры">${icon('help')}</button>
    </div>`;
}

// Loaded on first opening: keeps the main script within the first TCP window.
let journalContent: typeof import('./journal').journalContent | undefined;

function drawJournal(latest = false) {
    if (!journal.open || !journalContent) return;
    const entries = $('#journal .entries');
    const atEnd = entries.scrollHeight - entries.clientHeight - entries.scrollTop < 4;
    entries.innerHTML = journalContent(battle);
    if (latest || atEnd) entries.scrollTop = entries.scrollHeight;
}

async function openJournal() {
    if (wide.matches) journal.show();
    else journal.showModal();
    $('header [data-btn="journal"]').setAttribute('aria-expanded', 'true');
    try {
        ({ journalContent } = await import('./journal'));
    } catch (error) {
        console.error(error);
        $('#journal .entries').textContent = 'Не удалось загрузить журнал';
        return;
    }
    drawJournal(true);
}
journal.addEventListener('close', () =>
    $('header [data-btn="journal"]').setAttribute('aria-expanded', String(journal.open))
);
wide.addEventListener('change', () => {
    if (!journal.open) return;
    journal.close();
    void openJournal();
});

// The Phaser canvas draws the field. Its hidden DOM mirror supports keyboard and screen-reader play.
let boardView: BoardView | undefined;
let mirrorArenaId: string | undefined;
let a11yCells: HTMLButtonElement[] = [];

function syncMirror() {
    const { arenaId } = battle;
    const arena = getArena(arenaId);
    if (mirrorArenaId !== arenaId) {
        field.style.setProperty('--cols', String(arena.width));
        a11y.style.setProperty('--cols', String(arena.width));
        field.style.aspectRatio = `${arena.width}/${arena.height}`;
        a11yCells = arena.tiles.map((_, cell) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.addEventListener('click', () => void tap(cell));
            button.addEventListener('focus', () => boardView?.focus(cell));
            button.addEventListener('blur', () => boardView?.focus(null));
            return button;
        });
        a11y.replaceChildren(...a11yCells);
        mirrorArenaId = arenaId;
    }
    return arena;
}

function boardState() {
    return { battle, active, legal: targets(battle, active, command), command, canAct: canPlay() };
}
async function mountBoard() {
    try {
        const { createBoard } = await import('./scene');
        const view = await createBoard(field, battle.arenaId, {
            onCell: cell => void tap(cell),
            reduced: () => reducedMotion.matches,
            beep
        });
        view.sync(boardState());
        boardView = view;
        field.classList.add('ready');
    } catch (error) {
        console.error('Board renderer failed; the accessible cell list stays available', error);
        a11y.classList.remove('visually-hidden');
    }
}

function hp(u: Unit) {
    return `<span class="hp">${Array.from(
        { length: u.maxHp },
        (_, i) => `<i class="${i < u.hp ? 'full' : ''}"></i>`
    ).join('')}</span>`;
}
const sprite = (u: Unit) => `<img alt="" src="/${u.sprite}.png" width="36" height="36">`;

function drawField() {
    const arena = syncMirror();
    const legal = targets(battle, active, command);
    const action = {
        deploy: `высадить: ${active.name}`,
        move: 'переместиться',
        attack: 'атаковать',
        skill: `применить навык «${getSkill(active.skill).name}»`
    }[command];
    // Canvas rendering lives in the Phaser scene; this mirror keeps the
    // screen-reader/keyboard surface equivalent to the old DOM grid.
    a11yCells.forEach((el, cell) => {
        const u = occupant(battle, cell);
        const target = legal.has(cell) && canPlay();
        const terrain = { grass: 'Трава', rock: 'Скала', water: 'Вода', beacon: 'Маяк' }[at(arena.tiles, cell)];
        const zone = battle.round === 0 ? arena.zones.findIndex(zoneCells => zoneCells.includes(cell)) : -1;
        el.setAttribute(
            'aria-label',
            `${terrain} ${coordinate(arena, cell)}` +
                (zone < 0 ? '' : `, зона высадки: ${at(squads, zone).name}`) +
                (u ? `, ${at(squads, u.side).name}, ${u.name}, ${u.hp} ОЗ` : '') +
                (target ? `, ${action}` : '') +
                (u?.marked ? ', метка' : '') +
                (u?.spent && battle.round ? ', уже ходил' : '') +
                (active === u && battle.round > 0 && battle.winner === null ? ', выбран' : '')
        );
    });
    boardView?.sync({ battle, active, legal, command, canAct: canPlay() });
}

function drawScore() {
    function team(id: number) {
        const squad = battle.units.filter(u => u.side === id);
        const placed = squad.filter(u => u.cell >= 0).length;
        const value = battle.round ? battle.score[id] : battle.ready[id] ? 'Готов' : `${placed}/${squad.length}`;
        return `<div class="team team${id}"><img alt="" src="/crest${id}.png" width="24" height="24">
            ${at(squads, id).name}<strong>${value}</strong></div>`;
    }
    $('.score').classList.toggle('deploying', !battle.round);
    if (!battle.round) {
        $('.score').innerHTML = `${team(0)}<div class="round">Высадка</div>${team(1)}`;
        return;
    }
    $('.score').innerHTML = `${team(0)}
        <div class="round">Раунд ${battle.round}<span> / ${battle.rules.rounds}</span>
        <div>${Array.from({ length: battle.rules.rounds }, (_, i) => `<i class="${i < battle.round ? 'on' : ''}"></i>`).join('')}</div>
        </div>${team(1)}`;
}

function drawPanel() {
    const u = active,
        team = battle.units.filter(t => t.side === battle.turn);
    const skill = getSkill(u.skill);
    const owner = occupant(battle, getArena(battle.arenaId).beacon);
    const moves = battle.moved === null;
    const ready = u.readyAt <= battle.round;
    const over = battle.winner !== null;
    const action = (key: TargetedAction, label: string, info: string, enabled = true) => `
        <button class="action ${key}" data-btn="${key}" aria-pressed="${command === key}"
            ${!enabled || !canPlay() ? 'disabled' : ''}>
            ${icon(key)}<span>${label}<small>${info}</small></span>
        </button>`;
    const status = over
        ? 'Бой завершён'
        : online && !connected
          ? room
              ? 'Ожидание соперника'
              : 'Подключение…'
          : online
            ? canPlay()
                ? 'Ваш ход'
                : 'Ход соперника'
            : `Ход: ${at(squads, battle.turn).name}`;
    const roster = `
        <div class="turn"><i></i>${status}
            <small>${spectator ? 'Просмотр' : online ? `Вы: ${squads[side]?.name ?? '…'}` : 'Локальный PvP'}</small>
        </div>
        <div class="roster">${team
            .map(
                t => `<button aria-label="${t.name}${!battle.round && t.cell >= 0 ? ', на поле' : ''}" aria-pressed="${t === u && (battle.round > 0 || t.cell < 0)}"
            data-btn="unit" data-id="${t.id}" class="${!battle.round && t.cell >= 0 ? 'placed' : !t.hp ? 'dead' : t.spent ? 'spent' : ''}">
            ${sprite(t)}${hp(t)}</button>`
            )
            .join('')}</div>
        <div class="profile"><div>${u.name}<small>${u.role}${u.marked ? ' · Метка' : ''}</small></div>
            <span>${icon('heart')}${u.hp}/${u.maxHp}</span></div>`;
    if (!battle.round || spectator) {
        const confirm = canReady(battle);
        const prompt = spectator
            ? 'Нажмите на бойца, чтобы узнать его характеристики.'
            : !canPlay()
              ? 'Ожидайте своей очереди.'
              : confirm
                ? 'Отряд на поле. Подтвердите готовность.'
                : 'Выберите бойца и коснитесь подсвеченной клетки.';
        $('aside').innerHTML = `<section class="panel control team${battle.turn}">
            ${roster}
            <button class="portrait" data-btn="unit" data-id="${u.id}" aria-label="Характеристики: ${u.name}">${sprite(u)}</button>
            <div class="brief"><b>${skill.name}</b><small>${skill.text} · до ${skill.range} кл.</small>
            <small>Движение: ${u.move} · Урон: ${u.damage} · Дальность: ${u.range}</small></div>
            <div class="orders">${icon('deploy')}${prompt}</div>
            ${confirm && canPlay() ? `<button class="gold end" data-btn="ready">Готов ${icon('ready')}</button>` : ''}
            ${over ? '<button class="gold end" data-btn="result">Результаты</button>' : ''}
            ${online && !connected ? '<button class="gold end" data-btn="network">Комната</button>' : ''}
            </section>
            <div class="panel goal">${icon('flag')}<div>${battle.round ? 'Контроль маяка' : 'Высадка по очереди'}
            <small>${battle.round ? (owner ? `${at(squads, owner.side).name} удерживает маяк` : 'Маяк свободен') : 'По одному бойцу за ход'}</small></div></div>`;
        return;
    }
    $('aside').innerHTML = `
        <section class="panel control team${battle.turn}">
        ${roster}
        <div class="actions">
            ${action('move', 'Движение', moves ? `До ${u.move} кл.` : 'Выполнено', moves)}
            ${action('attack', 'Атака', `Урон ${u.damage} · Дальность ${u.range}`)}
            ${action('skill', skill.name, ready ? `${skill.text} · до ${skill.range} кл.` : `Доступно с раунда ${u.readyAt}`, ready)}
        </div>
        <button class="gold end" data-btn="${over ? 'result' : online && !connected ? 'network' : 'end'}"
            ${!over && online && connected && !canPlay() ? 'disabled' : ''}>
            ${over ? 'Результаты' : online && !connected ? 'Комната' : 'Завершить ход'}${icon('end')}</button>
        </section>
        <div class="panel goal">${icon('flag')}<div>Контроль маяка
        <small>${owner ? `${at(squads, owner.side).name} удерживает маяк` : 'Удержите до конца раунда'}</small>
        </div><b>+${battle.rules.beaconPoints}</b></div>`;
}
function render() {
    $('#toast').textContent = '';
    drawField();
    drawScore();
    drawPanel();
}

function inspect(u: Unit) {
    const skill = getSkill(u.skill);
    modal(
        u.name,
        `<p>${at(squads, u.side).name} · ${u.role} · ${u.hp}/${u.maxHp} ОЗ</p>
        <p>Движение: ${u.move} кл. · Урон: ${u.damage} · Дальность: ${u.range}</p>
        <p><b>${skill.name}</b> · до ${skill.range} кл.<br>${skill.text}.</p>
        ${u.marked ? '<p>Метка: следующий удар нанесёт на 2 урона больше.</p>' : ''}
        ${u.readyAt > Math.max(1, battle.round) ? `<p>Навык доступен с раунда ${u.readyAt}.</p>` : ''}
        ${!u.hp ? '<p>Боец уничтожен.</p>' : u.spent ? '<p>Уже ходил в этом раунде.</p>' : ''}`
    );
    dialog.dataset.unit = String(u.id);
}

function select(u: Unit) {
    if (canPlay() && battle.moved !== null && u !== active && u.side === active.side) {
        return toast(`После движения нельзя сменить бойца. Завершите ход: ${active.name}`);
    }
    if (u === active || !canPlay() || !selectable(battle, u)) return inspect(u);
    active = u;
    command = battle.round ? 'move' : 'deploy';
    render();
}

function tap(cell: number) {
    beep(340);
    const u = occupant(battle, cell);
    if (spectator) return u && inspect(u);
    if (canPlay() && targets(battle, active, command).has(cell)) return act({ kind: command, id: active.id, cell });
    if (u) return select(u);
    if (!battle.round)
        return toast(
            !canPlay()
                ? 'Дождитесь своего хода'
                : canReady(battle)
                  ? 'Нажмите «Готов»'
                  : 'Выберите свободную клетку своей зоны'
        );
    const arena = getArena(battle.arenaId);
    if (cell === arena.beacon)
        return toast(`Займите маяк до конца раунда. Очки за него: +${battle.rules.beaconPoints}`);
    if (!passable(arena, cell)) return toast('Непроходимая клетка');
    toast(
        !canPlay()
            ? 'Дождитесь своего хода'
            : command === 'move'
              ? 'Выберите подсвеченную клетку'
              : 'Выберите подсвеченную цель'
    );
}

async function act(
    action: Action,
    { revision, commandId }: CommandOptions = { revision: battle.log.length }
): Promise<ActionResult> {
    if (!canPlay() && !(online && commandId !== undefined)) return { ok: false, errorCode: 'not_ready' };
    if (online) {
        const id = commandId ?? randomId();
        const reply = await online.send({ action, revision, commandId: id });
        const receipt = {
            commandId: id,
            requestRevision: revision,
            ...('revision' in reply ? { resultRevision: reply.revision } : {})
        };
        return reply.ok ? { ok: true, ...receipt } : { ok: false, errorCode: reply.errorCode, ...receipt };
    }
    if (revision !== battle.log.length) return { ok: false, errorCode: 'stale_revision' };
    if (!play(battle, action)) return { ok: false, errorCode: 'illegal_action' };
    if (battle.winner !== null) report(battle);
    refresh(battle.log.length - 1);
    return { ok: true };
}

function refresh(seen?: number) {
    const fresh = battle.log.slice(seen ?? battle.log.length);
    if (seen === undefined) boardView?.reset();
    active = battle.units.find(u => selectable(battle, u)) ?? battle.units.find(u => u.hp && u.side === battle.turn)!;
    command = !battle.round ? 'deploy' : battle.moved === null ? 'move' : 'attack';
    render();
    if (spectator && dialog.open && dialog.dataset.unit) inspect(at(battle.units, Number(dialog.dataset.unit)));
    drawJournal(seen === undefined);
    if (seen !== undefined && !fresh.length && battle.winner !== null) return;
    const entry = fresh.length === 1 ? fresh[0] : undefined;
    if (entry) boardView?.animate(entry);
    if (fresh.some(e => e.events.some(event => event.kind === 'RoundStarted')))
        toast(`Раунд ${battle.round} · Первый ход: ${at(squads, battle.turn).name}`);
    clearTimeout(resultTimer);
    if (battle.winner !== null) {
        if (entry?.action.kind === 'attack' || entry?.action.kind === 'skill')
            resultTimer = window.setTimeout(result, 850);
        else result();
    } else if (canPlay() && battle.moved !== null && !targets(battle, active, 'attack').size) {
        toast(
            targets(battle, active, 'skill').size ? 'Нет цели для атаки. Доступен навык' : 'Нет целей. Завершите ход'
        );
    }
}

function modal(title: string, content: string) {
    clearTimeout(resultTimer);
    delete dialog.dataset.unit;
    dialog.innerHTML = `<h2>${title}</h2><button class="close" data-btn="close" aria-label="Закрыть">${icon('close')}</button>${content}`;
    if (!dialog.open) dialog.showModal();
}
function result() {
    const winner = battle.winner;
    if (winner === null) return;
    modal(
        winner === 'draw' ? 'Ничья' : `Победа: ${at(squads, winner).name}`,
        `<p>${battle.units.every(u => !u.hp || u.side === winner) ? 'Отряд противника уничтожен' : 'Завершены все раунды'}</p>
         <p>${at(squads, 0).name} ${battle.score.join(' : ')} ${at(squads, 1).name}</p>
         <button data-btn="view-log">${icon('journal')}Журнал боя</button>
         ${spectator ? '' : '<button class="gold" data-btn="restart">Новый локальный бой</button>'}
         ${online ? '<button data-btn="create">Создать новую комнату</button>' : ''}`
    );
}
function network() {
    if (online) {
        // Loaded before the click: Safari denies clipboard access once a click has waited for the network.
        if (room) import('./invite').catch(console.error);
        modal(
            'Сетевая игра',
            `${
                room
                    ? `<p>Комната <b>${room}</b> · Вы: ${at(squads, side).name}</p>
          <p>${connected ? 'Соперник подключён' : 'Отправьте ссылку или код второму игроку.'}</p>
          ${launch.isTelegram ? '<button data-btn="share" class="gold">Поделиться в Telegram</button>' : ''}
          <button data-btn="copy"${launch.isTelegram ? '' : ' class="gold"'}>Скопировать ссылку</button>
          <button data-btn="agent">Пригласить ИИ-агента сыграть</button>
          <button data-btn="audience">Ссылка для зрителей</button>`
                    : '<p>Подключение…</p>'
            }
          <button data-btn="restart">Выйти в локальный бой</button>`
        );
    } else {
        const last = localStorage.getItem('lastRoom');
        modal(
            'Сетевая игра',
            `<p>Создайте комнату и отправьте ссылку другу или введите код приглашения.</p>
            ${last && /^[A-F0-9]{8}$/.test(last) ? `<button data-btn="rejoin">Вернуться в ${last}</button>` : ''}
            <button data-btn="create" class="gold">Создать комнату</button>
            <form><input required pattern="[a-fA-F0-9]{8}" maxlength="8" placeholder="Код комнаты" aria-label="Код комнаты">
            <button>Войти</button></form>`
        );
        $('form').addEventListener('submit', e => {
            e.preventDefault();
            join(document.querySelector<HTMLInputElement>('input')!.value.toUpperCase());
        });
    }
}
function join(code: string) {
    online?.close();
    connected = false;
    room = '';
    side = -1;
    online = connect(code, (data, error) => {
        if (error) {
            const last = room || code;
            // After a refresh the player returns to the same room, so an outdated page keeps it.
            if (error === OUTDATED) {
                if (last) localStorage.setItem('lastRoom', last);
            } else if (localStorage.getItem('lastRoom') === last) localStorage.removeItem('lastRoom');
            reset();
            return modal('Сетевая игра', `<p>${error}</p><button data-btn="network">К комнатам</button>`);
        }
        if (!data) {
            connected = false;
            render();
            toast('Восстанавливаем соединение…');
            return;
        }
        const first = !room;
        const seen = first ? undefined : battle.log.length;
        ({ battle, side, connected, code: room } = data);
        if (first) localStorage.setItem('lastRoom', room);
        invite = data.telegram ? `https://t.me/${data.telegram}?startapp=${room}` : `${location.origin}/?room=${room}`;
        audience = `${location.origin}/?live=${data.watch}`;
        history.replaceState(null, '', withRoom(new URL(location.href), room, launch.isTelegram));
        if (connected && dialog.querySelector('[data-btn="copy"],[data-btn="restart"]') && battle.winner === null)
            dialog.close();
        if (!connected && (first || dialog.querySelector('[data-btn="copy"]'))) network();
        header();
        refresh(seen);
    });
    header();
    render();
    network();
}
function reset() {
    online?.close();
    online = undefined;
    history.replaceState(null, '', withRoom(new URL(location.href), '', launch.isTelegram));
    battle = newBattle();
    dialog.close();
    header();
    refresh();
}

document.addEventListener('click', event => {
    void handleClick(event);
});

async function handleClick(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLElement>('[data-btn]');
    if (!button) return;
    const key = button.dataset.btn;
    if (key !== 'sound') beep(480);
    switch (key) {
        case 'unit':
            return select(at(battle.units, Number(button.dataset.id)));
        case 'ready':
            return act({ kind: 'ready' });
        case 'move':
        case 'attack':
        case 'skill': {
            command = key;
            render();
            const legal = targets(battle, active, key);
            const skill = getSkill(active.skill);
            if (key === 'skill') toast(`${skill.text} · до ${skill.range} кл.${legal.size ? '' : ' · Нет целей'}`);
            else if (!legal.size)
                toast(key === 'move' ? 'Нет доступных клеток' : `Нет целей по прямой · до ${active.range} кл.`);
            else
                toast(
                    key === 'move'
                        ? `Выберите клетку · до ${active.move} кл.`
                        : `Урон ${active.damage} · выберите врага`
                );
            break;
        }
        case 'end':
            return act({ kind: 'end', id: active.id });
        case 'journal':
            return journal.open ? journal.close() : openJournal();
        case 'view-log':
            dialog.close();
            return openJournal();
        case 'sound':
            sound = !sound;
            localStorage.setItem('sound', sound ? 'on' : 'off');
            beep(560);
            return header();
        case 'help':
            return showRules();
        case 'reset':
            return modal(
                'Начать заново?',
                `<p>Текущий бой будет сброшен.</p><button class="gold" data-btn="restart">Начать новый бой</button>`
            );
        case 'restart':
            return reset();
        case 'result':
            return result();
        case 'network':
            return network();
        case 'rejoin':
            return join(localStorage.getItem('lastRoom')!);
        case 'create':
            return join('');
        case 'share':
        case 'copy':
        case 'audience': {
            const link = key === 'audience' ? audience : invite;
            if (key === 'share' && shareTelegramInvite(link)) return;
            return copy(
                key === 'share' ? (dialog.querySelector<HTMLElement>('[data-btn="copy"]') ?? button) : button,
                link
            );
        }
        case 'agent':
            return copy(button);
        case 'close':
            return dialog.close();
        default:
            break;
    }
}

async function copy(button: HTMLElement, link?: string) {
    try {
        const { agentPrompt, copyText } = await import('./invite');
        await copyText(
            button,
            link ?? agentPrompt(location.origin, room),
            link ? 'Ссылка скопирована' : 'Приглашение скопировано'
        );
    } catch (error) {
        console.error(error);
        toast('Не удалось скопировать');
    }
}

async function showRules() {
    try {
        const { rulesText } = await import('./rules');
        modal('Правила боя', rulesText);
    } catch (error) {
        console.error(error);
        toast('Не удалось загрузить правила');
    }
}

// Only viewers need the broadcast code: loading it on demand keeps the main script within the first TCP window.
async function watchLive(token: string) {
    try {
        const { watch } = await import('./live');
        watch(token, battle, refresh);
    } catch (error) {
        console.error(error);
        $('#live').textContent = 'Ошибка эфира';
    }
}

// The board is created for one arena, so a replay mounts it only after its own map has arrived.
async function watchReplay(id: string) {
    let opened: Awaited<ReturnType<typeof import('./replay').openReplay>>;
    try {
        const { openReplay } = await import('./replay');
        opened = await openReplay(id);
    } catch (error) {
        console.error(error);
        opened = 'Не удалось загрузить повтор';
    }
    if (typeof opened === 'string') {
        $('#live').textContent = 'Нет повтора';
        $('#pause').remove();
        return modal('Повтор', `<p>${opened}</p><a class="button" href="/stats">К списку партий</a>`);
    }
    battle = opened.battle;
    refresh();
    await mountBoard();
    opened.play(refresh);
}

header();
render();
// Agents must keep their tools even if the canvas cannot start (no WebGL/Canvas, headless).
registerWebMCP(session, act);
if (replay === null) void mountBoard();
if (launch.isTelegram) initTelegram();
if (spectator && wide.matches) void openJournal();
if (live !== null) void watchLive(live);
else if (replay !== null) void watchReplay(replay);
else if (launch.room) join(launch.room);
