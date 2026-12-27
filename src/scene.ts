import * as Phaser from 'phaser';
import { getArena, getArenaMap } from './game/arenas';
import { at } from './game/at';
import type { BattleEvent } from './game/events';
import { squads, type Battle, type TargetedAction, type Unit } from './game/main';
import { distance, type Arena } from './game/map';
import { getSkill } from './game/skills';
import { summarize } from './summary';
import { icon } from './icons';

/**
 * Phaser 4 view of the battle field. The scene is a dumb view: every state
 * change arrives via sync(), every tap leaves through hooks.onCell(). Game
 * rules stay in src/game; this module is loaded lazily by src/main.ts.
 */

export type BoardHooks = {
    /** A cell was tapped; the host decides what action (if any) it means. */
    onCell: (cell: number) => void;
    /** Reduced-motion preference, mirrored from the host page. */
    reduced: () => boolean;
    /** Sound hook shared with the DOM UI; delay is in milliseconds. */
    beep: (hz: number, delay?: number) => void;
};

export type BoardState = { battle: Battle; active: Unit; legal: Set<number>; command: TargetedAction; canAct: boolean };

export type BoardView = {
    sync: (state: BoardState) => void;
    animate: (entry: Entry) => void;
    reset: () => void;
    /** Draws the keyboard focus frame for the a11y mirror; null hides it. */
    focus: (cell: number | null) => void;
};

type Entry = Battle['log'][number];
type CastEvent = Extract<BattleEvent, { kind: 'Attacked' | 'SkillUsed' }>;
type UnitView = {
    body: Phaser.GameObjects.Container;
    sprite: Phaser.GameObjects.Image;
    hp: Phaser.GameObjects.Graphics;
    mark: Phaser.GameObjects.Text;
};
type Point = { x: number; y: number };
type Range = { from: number; to: number };

/** Tile size in world units for every arena. */
const S = 32;
/** Internal render scale: the canvas is drawn at 3x and downscaled by CSS, so text stays crisp. */
const Z = 3;
const zoneColor = [0x66d8ff, 0xff7773];
const tintColor = [0x8fe8ff, 0xff9d99];
const skillColor: Record<string, number> & { swap: number } = {
    attack: 0xffba43,
    ram: 0xffa346,
    blast: 0xd88aff,
    swap: 0x64faff,
    repair: 0x65ffac,
    drain: 0xff527f,
    mark: 0xff527f,
    finish: 0xff5467,
    pull: 0x64faff
};
const fxIcons = ['burst', 'ring', 'lock', 'slash', 'heart', 'plus', 'end'] as const;
type FxIcon = (typeof fxIcons)[number];
const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

/** Rasterises the pixel icons from src/icons.ts into white images that Phaser can tint. */
async function rasterize(name: FxIcon) {
    const svg = icon(name)
        .replace('<svg ', `<svg xmlns="http://www.w3.org/2000/svg" width="${S * Z}" height="${S * Z}" `)
        .replace('currentColor', '#fff');
    const img = new Image();
    img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    await img.decode();
    return [name, img] as const;
}

class CanvasTerrainTile extends Phaser.GameObjects.Image {
    renderCanvas(
        renderer: Phaser.Renderer.Canvas.CanvasRenderer,
        tile: CanvasTerrainTile,
        camera: Phaser.Cameras.Scene2D.Camera
    ) {
        camera.addToRenderList(tile);
        const roundPixels = camera.roundPixels;
        // Canvas rounds sprites by padding their draw size, which would bleed into adjacent cells.
        camera.roundPixels = false;
        try {
            renderer.batchSprite(tile, tile.frame, camera);
        } finally {
            camera.roundPixels = roundPixels;
        }
    }
}

class BattleScene extends Phaser.Scene {
    private views = new Map<number, UnitView>();
    /** Units with running tweens: sync() leaves them alone until the tween releases them. */
    private busy = new Map<number, number>();
    private state: BoardState | null = null;
    private seen: { battle: Battle | null; log: number } = { battle: null, log: -1 };
    private zone!: Phaser.GameObjects.Graphics;
    private hint!: Phaser.GameObjects.Graphics;
    private danger!: Phaser.GameObjects.Graphics;
    private selected!: Phaser.GameObjects.Graphics;
    private effects!: Phaser.GameObjects.Layer;
    private focusFrame!: Phaser.GameObjects.Graphics;

    constructor(
        private arenaId: string,
        private arena: Arena,
        private hooks: BoardHooks,
        private icons: (readonly [FxIcon, HTMLImageElement])[],
        private ready: () => void
    ) {
        super('battle');
    }

    preload() {
        // The same Tiled map the rules load: one source of truth for terrain.
        this.load.tilemapTiledJSON('arena', getArenaMap(this.arenaId));
        this.load.image('terrain', '/terrain.png');
        for (const squad of squads) for (const u of squad.units) this.load.image(u.sprite, `/${u.sprite}.png`);
    }

    create() {
        for (const [name, img] of this.icons) this.textures.addImage(`fx-${name}`, img);
        this.buildMap();
        this.cameras.main.setZoom(Z).centerOn((this.arena.width * S) / 2, (this.arena.height * S) / 2);
        this.zone = this.add.graphics().setDepth(2);
        this.hint = this.add.graphics().setDepth(3);
        this.danger = this.add.graphics().setDepth(3);
        this.selected = this.add.graphics().setDepth(4);
        this.effects = this.add.layer().setDepth(20);
        this.focusFrame = this.add.graphics().setDepth(40);
        if (!this.hooks.reduced())
            this.tweens.add({ targets: this.danger, alpha: 0.55, duration: 500, yoyo: true, repeat: -1 });
        // A DOM click (not Phaser pointer events) gives one event per tap for
        // mouse and touch and does not block page scrolling on mobile.
        const canvas = this.game.canvas;
        canvas.setAttribute('aria-hidden', 'true');
        canvas.addEventListener('click', event => {
            const rect = canvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const x = Math.floor(((event.clientX - rect.left) / rect.width) * this.arena.width),
                y = Math.floor(((event.clientY - rect.top) / rect.height) * this.arena.height);
            if (x >= 0 && y >= 0 && x < this.arena.width && y < this.arena.height)
                this.hooks.onCell(y * this.arena.width + x);
        });
        this.ready();
    }

    private buildMap() {
        const map = this.make.tilemap({ key: 'arena' });
        const tiles = map.addTilesetImage('terrain', 'terrain');
        const layer = tiles && map.createLayer('ground', tiles);
        if (!tiles || !(layer instanceof Phaser.Tilemaps.TilemapLayer))
            throw new Error('Missing ground layer or terrain tileset');
        // Phaser draws at the tileset's native size. Match the grid to it before scaling to world units.
        if (map.tileWidth !== tiles.tileWidth || map.tileHeight !== tiles.tileHeight)
            map.setBaseTileSize(tiles.tileWidth, tiles.tileHeight);
        layer.setScale(S / tiles.tileWidth, S / tiles.tileHeight);
        const canvasQuarterTurns = this.game.renderer.type === Phaser.CANVAS && tiles.tileWidth !== tiles.tileHeight;
        // Deterministic flips add variety to grass only; rocks and the beacon keep their orientation.
        layer.forEachTile(tile => {
            if (this.arena.tiles[tile.y * this.arena.width + tile.x] === 'grass') {
                const variant = (tile.x * 7 + tile.y * 3) % 8;
                tile.flipX = variant % 2 === 1;
                tile.flipY = variant % 4 >= 2;
            }
            if (!canvasQuarterTurns || tile.rotation % Math.PI === 0) return;

            // Canvas tile layers scale after rotating. An Image scales the frame before rotating,
            // matching the WebGL tile's size, flips and world-space offset.
            const coords = tiles.getTileTextureCoordinates(tile.index);
            if (!coords || !('x' in coords && 'y' in coords)) return;
            const { x, y } = coords;
            if (typeof x !== 'number' || typeof y !== 'number') return;
            const texture = this.textures.get('terrain');
            const frame = String(tile.index);
            if (!texture.has(frame)) texture.add(frame, 0, x, y, tiles.tileWidth, tiles.tileHeight);
            this.add.existing(
                new CanvasTerrainTile(
                    this,
                    layer.x + tile.pixelX * layer.scaleX + S / 2 - tiles.tileOffset.x,
                    layer.y + tile.pixelY * layer.scaleY + S / 2 - tiles.tileOffset.y,
                    texture,
                    frame
                )
                    .setDisplaySize(S, S)
                    .setRotation(tile.rotation)
                    .setFlip(tile.flipX, tile.flipY)
                    .setAlpha(layer.alpha * tile.alpha)
            );
            tile.visible = false;
        });
    }

    // ---------- state -> pixels ----------

    private center(cell: number): Point {
        return { x: (cell % this.arena.width) * S + S / 2, y: this.row(cell) * S + S / 2 };
    }

    private row(cell: number) {
        return Math.floor(cell / this.arena.width);
    }

    sync(state: BoardState) {
        if (state.battle.arenaId !== this.arenaId)
            throw new Error(`Board renderer cannot switch arenas: ${this.arenaId} → ${state.battle.arenaId}`);
        const fresh = state.battle !== this.seen.battle || state.battle.log.length !== this.seen.log;
        // A new snapshot wins over any animation still running for the previous one.
        if (fresh) this.settleAll();
        this.seen = { battle: state.battle, log: state.battle.log.length };
        this.state = state;
        this.drawZones();
        for (const u of state.battle.units) this.drawUnit(u.id);
        this.drawSelection();
        this.drawHints();
    }

    reset() {
        this.settleAll();
        this.time.clearPendingEvents().removeAllEvents();
        const effects = this.effects.list.slice();
        this.tweens.killTweensOf(effects);
        for (const effect of effects) effect.destroy();
        this.focus(null);
    }

    focus(cell: number | null) {
        const g = this.focusFrame;
        g.clear();
        if (cell === null) return;
        const { x, y } = this.center(cell);
        g.lineStyle(3, 0x11192d, 1).strokeRect(x - S / 2 + 1.5, y - S / 2 + 1.5, S - 3, S - 3);
        g.lineStyle(1.5, 0xffffff, 1).strokeRect(x - S / 2 + 1.5, y - S / 2 + 1.5, S - 3, S - 3);
    }

    private settleAll() {
        for (const v of this.views.values()) this.tweens.killTweensOf([v.body, v.sprite]);
        this.busy.clear();
    }

    private view(u: Unit): UnitView {
        let v = this.views.get(u.id);
        if (v) return v;
        const sprite = this.add.image(0, 0, u.sprite);
        const hp = this.add.graphics();
        const mark = this.add
            .text(12, -10, '!', {
                fontFamily: 'Arial Black, sans-serif',
                fontSize: '14px',
                color: '#ff527f',
                stroke: '#32162e',
                strokeThickness: 3,
                resolution: Z
            })
            .setOrigin(0.5, 1)
            .setVisible(false);
        const body = this.add.container(0, 0, [sprite, hp, mark]).setVisible(false);
        v = { body, sprite, hp, mark };
        this.views.set(u.id, v);
        return v;
    }

    private hold(id: number) {
        this.busy.set(id, (this.busy.get(id) ?? 0) + 1);
    }

    private release(id: number) {
        const n = (this.busy.get(id) ?? 1) - 1;
        if (n > 0) {
            this.busy.set(id, n);
            return;
        }
        this.busy.delete(id);
        this.drawUnit(id);
    }

    /** Puts a unit exactly where the current snapshot says, resetting any tween leftovers. */
    private drawUnit(id: number) {
        if (!this.state || this.busy.has(id)) return;
        const { battle } = this.state;
        const u = at(battle.units, id);
        const v = this.view(u);
        if (!u.hp || u.cell < 0) {
            v.body.setVisible(false);
            return;
        }
        const { x, y } = this.center(u.cell);
        v.body
            .setPosition(x, y)
            .setDepth(10 + this.row(u.cell) / 100)
            .setScale(1)
            .setAlpha(u.spent && battle.round ? 0.55 : 1)
            .setVisible(true);
        v.sprite.setTexture(u.sprite).setPosition(0, 0).setScale(1).setTintMode(Phaser.TintModes.MULTIPLY);
        v.sprite.setTint(at(tintColor, u.side));
        this.drawHp(v, u);
        v.mark.setVisible(u.marked);
    }

    private drawHp(v: UnitView, u: Unit) {
        const g = v.hp;
        g.clear();
        const width = 26,
            per = width / u.maxHp;
        g.fillStyle(0x10142c, 0.85).fillRect(-width / 2 - 1, -23, width + 2, 5);
        for (let i = 0; i < u.maxHp; i++) {
            g.fillStyle(i < u.hp ? (u.hp / u.maxHp > 0.5 ? 0x65ffac : 0xffba43) : 0x3a3f63, 1);
            g.fillRect(-width / 2 + i * per, -22, per - 1, 3);
        }
    }

    private drawZones() {
        const g = this.zone;
        g.clear();
        if (!this.state || this.state.battle.round !== 0) return;
        this.arena.zones.forEach((cells, side) => {
            for (const cell of cells) {
                const { x, y } = this.center(cell);
                g.fillStyle(at(zoneColor, side), 0.22).fillRect(x - S / 2, y - S / 2, S, S);
                g.lineStyle(1, at(zoneColor, side), 0.65).strokeRect(x - 15.5, y - 15.5, 31, 31);
            }
        });
    }

    private drawSelection() {
        const g = this.selected;
        g.clear();
        const s = this.state;
        if (!s || !s.battle.round || s.battle.winner !== null || s.active.hp <= 0 || s.active.cell < 0) return;
        const { x, y } = this.center(s.active.cell);
        g.fillStyle(0x0b5678, 0.5).fillRect(x - S / 2, y - S / 2, S, S);
        g.lineStyle(2, 0xffef88, 1).strokeRect(x - 15, y - 15, 30, 30);
    }

    /** Command-specific target highlight, mirroring the former CSS hints. */
    private drawHints() {
        const g = this.hint,
            d = this.danger;
        g.clear();
        d.clear();
        const s = this.state;
        if (!s?.canAct) return;
        for (const cell of s.legal) {
            const { x, y } = this.center(cell);
            const left = x - S / 2,
                top = y - S / 2;
            if (s.command === 'deploy') {
                const color = at(zoneColor, s.active.side);
                g.fillStyle(color, 0.44).fillRect(left, top, S, S);
                g.lineStyle(2, color, 1).strokeRect(left + 1, top + 1, S - 2, S - 2);
                g.fillStyle(color, 1).fillCircle(x, y, 3.8);
                g.fillStyle(0xffffff, 1).fillCircle(x, y, 2.2);
            } else if (s.command === 'move') {
                if (cell === this.arena.beacon) {
                    g.lineStyle(3, 0xa0f4ff, 1).strokeRect(left + 1.5, top + 1.5, S - 3, S - 3);
                    continue;
                }
                g.fillStyle(0x008fdb, 0.39).fillRect(left, top, S, S);
                g.lineStyle(2, 0x77deff, 0.82).strokeRect(left + 1, top + 1, S - 2, S - 2);
                g.fillStyle(0x318bc6, 1).fillCircle(x, y, 3.8);
                g.fillStyle(0xc0faff, 1).fillCircle(x, y, 2.6);
            } else {
                d.fillStyle(s.command === 'skill' ? 0xaf59f7 : 0xf74b3a, 0.6).fillRect(left, top, S, S);
                d.lineStyle(3, 0xffefbf, 1).strokeRect(left + 1.5, top + 1.5, S - 3, S - 3);
            }
        }
    }

    // ---------- log entry -> effects ----------

    /** Animates one log entry on top of the already synced final state. */
    animate(entry: Entry) {
        if (!this.state) return;
        const used = at(entry.events, 0);
        if (this.hooks.reduced()) {
            if (used.kind === 'Attacked' || used.kind === 'SkillUsed') this.castReduced(entry, used);
            return;
        }
        if (used.kind === 'Moved') return this.slide(used.id, used.from, used.to, 0);
        if (used.kind === 'Deployed') {
            const v = this.view(at(this.state.battle.units, used.id));
            const { x, y } = this.center(used.to);
            this.hold(used.id);
            v.body.setPosition(x, y - 14).setAlpha(0);
            this.tweens.add({
                targets: v.body,
                y,
                alpha: 1,
                duration: 240,
                ease: 'Quad.easeOut',
                onComplete: () => this.release(used.id)
            });
            return;
        }
        if (used.kind === 'Attacked' || used.kind === 'SkillUsed') this.cast(entry, used);
    }

    private castReduced(entry: Entry, used: CastEvent) {
        if (!this.state) return;
        const { changes, points } = summarize(entry.events);
        for (const eff of changes) {
            if (!eff.delta) continue;
            this.hooks.beep(eff.delta < 0 ? 105 : 780, 0);
            this.floatText(eff.to ?? at(this.state.battle.units, eff.id).cell, eff.delta, 0, true);
        }
        if (points) this.floatText(used.cell, points, 0, true, '#ffd76a');
    }

    private slide(id: number, from: number, to: number, delay: number) {
        if (from === to || !this.state) return;
        const v = this.view(at(this.state.battle.units, id));
        const a = this.center(from),
            b = this.center(to);
        this.hold(id);
        v.body.setPosition(a.x, a.y);
        this.tweens.add({
            targets: v.body,
            x: b.x,
            y: b.y,
            duration: 220,
            delay,
            ease: 'Quad.easeOut',
            onComplete: () => this.release(id)
        });
    }

    private cast(entry: Entry, used: CastEvent) {
        if (!this.state) return;
        const actor = at(this.state.battle.units, used.id);
        const { changes, points } = summarize(entry.events);
        const skill = used.kind === 'SkillUsed' ? actor.skill : 'attack';
        const tint = skillColor[skill] ?? 0xd88aff;
        const range = distance(this.arena, used.from, used.cell);
        const impact = 110 + range * 28;
        const from = this.center(used.from),
            to = this.center(used.cell);
        if (skill !== 'attack') this.label(used.from, used.cell, getSkill(skill).name, tint);
        if (skill !== 'swap') {
            // Melee lunges into the target; ranged units recoil and fire a projectile.
            const reach = range === 1 ? (skill === 'ram' ? 0.62 : 0.34) : -0.04;
            const v = this.view(actor);
            this.hold(actor.id);
            v.body.setPosition(from.x, from.y);
            this.tweens.add({
                targets: v.body,
                x: from.x + (to.x - from.x) * reach,
                y: from.y + (to.y - from.y) * reach,
                duration: impact,
                yoyo: true,
                ease: 'Quad.easeIn',
                onComplete: () => this.release(actor.id)
            });
            if (range > 1 || skill === 'pull')
                this.projectile(skill === 'pull' ? to : from, skill === 'pull' ? from : to, skill, tint, impact);
            this.skillEffect(skill, from, to, used.cell, tint, impact);
        }
        for (const eff of changes) {
            const delay = impact + (eff.delta > 0 && skill === 'drain' ? 290 : 0);
            const cell = at(this.state.battle.units, eff.id).cell;
            const effFrom = eff.from ?? cell,
                effTo = eff.to ?? cell;
            const dying = eff.destroyed;
            if (skill === 'swap') this.swapIn(eff.id, effTo);
            else if (!dying) this.slide(eff.id, effFrom, effTo, impact);
            if (!eff.delta) continue;
            this.hooks.beep(eff.delta < 0 ? 105 : 780, delay);
            if (dying) this.die(eff.id, effFrom, effTo, delay);
            else if (eff.delta < 0) this.hurt(eff.id, delay);
            else if (skill === 'drain') this.heal(effTo, delay);
            if (eff.delta < 0) this.burst(effFrom, dying ? 0xff642d : 0xffb733, delay, dying);
            this.floatText(effTo, eff.delta, delay, false);
        }
        // Points float over the cell that was hit, not over the target's unit id.
        if (points) this.floatText(used.cell, points, impact + 200, false, '#ffd76a');
    }

    private skillEffect(skill: string, from: Point, to: Point, cell: number, tint: number, impact: number) {
        if (skill === 'blast') this.fx('ring', to, tint, { scale: { from: 0.3, to: 2.8 }, fade: true }, 450, impact);
        else if (skill === 'mark')
            this.fx('lock', to, tint, { scale: { from: 1.65, to: 0.9 }, fade: true }, 650, impact);
        else if (skill === 'drain')
            this.fx('heart', to, tint, { scale: { from: 0.35, to: 0.6 }, move: from }, 290, impact);
        else if (skill === 'repair') this.heal(cell, impact);
        else if (skill === 'finish')
            for (const sign of [1, -1])
                this.fx(
                    'slash',
                    to,
                    tint,
                    { scale: { from: 0.3, to: 1.5 }, flip: sign < 0, fade: true },
                    350,
                    impact + (sign < 0 ? 90 : 0)
                );
    }

    private projectile(a: Point, b: Point, skill: string, tint: number, duration: number) {
        const pull = skill === 'pull';
        const shot = pull
            ? this.icon('end', a, tint)
            : this.add.rectangle(a.x, a.y, S * 0.85, S * 0.09, 0xffffff).setStrokeStyle(2, tint);
        this.effects.add(shot);
        const base = shot.scale;
        shot.setRotation(Math.atan2(b.y - a.y, b.x - a.x))
            .setDepth(22)
            .setScale(base * (pull ? 0.65 : 1));
        this.tweens.add({
            targets: shot,
            x: b.x,
            y: b.y,
            scale: base * (pull ? 0.35 : 1),
            duration,
            ease: 'Quad.easeOut',
            onComplete: () => shot.destroy()
        });
    }

    private swapIn(id: number, cell: number) {
        const v = this.view(at(this.state!.battle.units, id));
        this.fx('ring', this.center(cell), skillColor.swap, { scale: { from: 0.2, to: 1.2 }, fade: true }, 460, 0);
        this.hold(id);
        v.sprite.setTintMode(Phaser.TintModes.FILL).setTint(0xffffff).setScale(0, 1.4);
        this.tweens.add({
            targets: v.sprite,
            scaleX: 1,
            scaleY: 1,
            duration: 380,
            ease: 'Back.easeOut',
            onComplete: () => this.release(id)
        });
    }

    private hurt(id: number, delay: number) {
        const v = this.view(at(this.state!.battle.units, id));
        this.hold(id);
        this.time.delayedCall(delay, () => v.sprite.setTintMode(Phaser.TintModes.FILL).setTint(0xffffff));
        this.time.delayedCall(delay + 110, () => v.sprite.setTintMode(Phaser.TintModes.MULTIPLY));
        this.tweens.add({
            targets: v.sprite,
            x: { from: -3, to: 3 },
            duration: 55,
            yoyo: true,
            repeat: 1,
            delay,
            onComplete: () => this.release(id)
        });
    }

    private die(id: number, from: number, to: number, delay: number) {
        const v = this.view(at(this.state!.battle.units, id));
        const a = this.center(from),
            b = this.center(to);
        this.hold(id);
        v.body.setPosition(a.x, a.y).setAlpha(1).setScale(1).setVisible(true);
        this.tweens.add({
            targets: v.body,
            x: b.x,
            y: b.y,
            alpha: 0,
            scale: 0.2,
            duration: 350,
            delay,
            ease: 'Quad.easeIn',
            onStart: () => void v.sprite.setTintMode(Phaser.TintModes.FILL).setTint(0xffffff),
            onComplete: () => this.release(id)
        });
    }

    private burst(cell: number, color: number, delay: number, destroyed: boolean) {
        const size = destroyed ? 1.65 : 1;
        const c = this.center(cell);
        this.fx('burst', c, color, { scale: { from: 0.35, to: 1.3 * size }, fade: true }, 250, delay);
        for (let i = 0; i < 8; i++) {
            const angle = (i * Math.PI) / 4;
            const radius = (i % 2 ? 0.72 : 0.54) * size * S;
            const bit = this.add
                .rectangle(c.x, c.y, S * 0.12, S * 0.12, i % 2 ? color : 0xfffad3)
                .setDepth(23)
                .setScale(1.4)
                .setVisible(false);
            this.effects.add(bit);
            this.tweens.add({
                targets: bit,
                x: c.x + Math.cos(angle) * radius,
                y: c.y + Math.sin(angle) * radius,
                scale: 0.25,
                alpha: { from: 1, to: 0 },
                duration: 410,
                delay,
                ease: 'Quad.easeOut',
                onStart: () => void bit.setVisible(true),
                onComplete: () => bit.destroy()
            });
        }
    }

    private heal(cell: number, delay: number) {
        const c = this.center(cell);
        [-0.26, 0.22, 0].forEach((shift, i) =>
            this.fx(
                'plus',
                { x: c.x + shift * S, y: c.y + 0.3 * S },
                0x65ffac,
                { scale: { from: 0.2, to: 0.32 }, move: { x: c.x + shift * S, y: c.y - 0.65 * S }, fade: true },
                520,
                delay + i * 95
            )
        );
    }

    private label(cell: number, target: number, text: string, color: number) {
        const col = cell % this.arena.width;
        const dx = col === 0 ? 0.8 : col === this.arena.width - 1 ? -0.8 : 0;
        const below =
            this.row(cell) === 0 || (this.row(cell) < this.arena.height - 1 && this.row(target) <= this.row(cell));
        const c = this.center(cell);
        const tag = this.add
            .text(c.x + dx * S, c.y + (below ? 0.84 : -0.84) * S, text, {
                fontFamily: 'Russo One, sans-serif',
                fontSize: '9px',
                color: hex(color),
                backgroundColor: '#10152df2',
                padding: { x: 3, y: 2 },
                resolution: Z
            })
            .setOrigin(0.5)
            .setDepth(30);
        this.effects.add(tag);
        this.tweens.add({ targets: tag, alpha: 0, delay: 680, duration: 220, onComplete: () => tag.destroy() });
    }

    private floatText(cell: number, delta: number, delay: number, still: boolean, color?: string) {
        const c = this.center(cell);
        const text = this.add
            .text(c.x, c.y, `${delta > 0 ? '+' : ''}${delta}`, {
                fontFamily: '"Press Start 2P", monospace',
                fontSize: '8px',
                color: color ?? (delta > 0 ? '#87ffae' : '#fff1aa'),
                stroke: '#32162e',
                strokeThickness: 3,
                resolution: Z
            })
            .setOrigin(0.5)
            .setDepth(31)
            .setVisible(still);
        this.effects.add(text);
        if (still) {
            this.time.delayedCall(880, () => text.destroy());
            return;
        }
        const rise = this.row(cell) ? -0.8 * S : 0.7 * S;
        this.tweens.add({
            targets: text,
            y: c.y + rise,
            alpha: { from: 1, to: 0, ease: 'Cubic.easeIn' },
            scale: { from: 1.4, to: 1 },
            duration: 880,
            delay,
            onStart: () => void text.setVisible(true),
            onComplete: () => text.destroy()
        });
    }

    private icon(name: FxIcon, point: Point, tint: number) {
        const key = `fx-${name}`;
        const img = this.textures.exists(key)
            ? this.add.image(point.x, point.y, key).setDisplaySize(S, S)
            : this.add.image(point.x, point.y, '__WHITE').setDisplaySize(S / 3, S / 3);
        return img.setTint(tint).setDepth(24);
    }

    /** One-shot icon effect: scales (relative to one cell), optionally moves and fades, then removes itself. */
    private fx(
        name: FxIcon,
        point: Point,
        tint: number,
        opts: { scale: Range; move?: Point; fade?: boolean; flip?: boolean },
        duration: number,
        delay: number
    ) {
        const img = this.icon(name, point, tint).setVisible(false);
        this.effects.add(img);
        const base = img.scaleY;
        const sx = opts.flip ? -base : base;
        img.setScale(sx * opts.scale.from, base * opts.scale.from);
        this.tweens.add({
            targets: img,
            scaleX: sx * opts.scale.to,
            scaleY: base * opts.scale.to,
            ...(opts.move ? { x: opts.move.x, y: opts.move.y } : {}),
            ...(opts.fade ? { alpha: { from: 1, to: 0 } } : {}),
            duration,
            delay,
            ease: 'Quad.easeOut',
            onStart: () => void img.setVisible(true),
            onComplete: () => img.destroy()
        });
    }
}

/** Boots Phaser inside `parent` and resolves once the scene can draw. */
export async function createBoard(parent: HTMLElement, arenaId: string, hooks: BoardHooks): Promise<BoardView> {
    const arena = getArena(arenaId);
    const icons = (await Promise.allSettled(fxIcons.map(rasterize)))
        .filter(r => r.status === 'fulfilled')
        .map(r => r.value);
    return new Promise((resolve, reject) => {
        const scene = new BattleScene(arenaId, arena, hooks, icons, () => resolve(scene));
        try {
            const game = new Phaser.Game({
                // AUTO falls back to Canvas where WebGL is unavailable (old WebViews, headless agents).
                type: Phaser.AUTO,
                parent,
                transparent: true,
                pixelArt: true,
                banner: false,
                input: false,
                audio: { noAudio: true },
                scale: {
                    mode: Phaser.Scale.FIT,
                    autoCenter: Phaser.Scale.CENTER_BOTH,
                    width: arena.width * S * Z,
                    height: arena.height * S * Z
                },
                scene: [scene]
            });
            game.events.once(Phaser.Core.Events.DESTROY, () => reject(new Error('Board destroyed before start')));
        } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
        }
    });
}
