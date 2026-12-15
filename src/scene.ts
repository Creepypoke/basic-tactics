import Phaser from 'phaser';
import { board } from './game/map';
import type { Battle, Unit } from './game/main';

/**
 * Phaser 4 scene: renders the battle state onto the 9x9 tilemap and turns
 * pointer input into cell taps. The scene is a dumb view — every mutation
 * goes through onCell, and every state change arrives via sync().
 */

export type SceneHooks = {
    /** A cell was tapped; the view layer decides what action (if any) it means. */
    onCell: (cell: number) => void;
    /** Reduced-motion preference, mirrored from the host page. */
    reduced: () => boolean;
    /** Sound hook: negative delta -> hurt tone, positive -> heal tone. */
    beep: (hz: number, delay?: number) => void;
};

const zoneColor = [0x66d8ff, 0xff7773];
const tintColor = [0x8fe8ff, 0xff9d99];

type UnitView = {
    sprite: Phaser.GameObjects.Image;
    hp: Phaser.GameObjects.Graphics;
    mark: Phaser.GameObjects.Text;
    unit: Unit | null;
};

type Entry = Battle['log'][number];

export class BattleScene extends Phaser.Scene {
    hooks!: SceneHooks;
    private layer!: Phaser.Tilemaps.TilemapLayerBase;
    private hint!: Phaser.GameObjects.Graphics;
    private zone!: Phaser.GameObjects.Graphics;
    private selected!: Phaser.GameObjects.Graphics;
    private views = new Map<number, UnitView>();
    private battle: Battle | null = null;
    private active: Unit | null = null;
    private legal = new Set<number>();
    private pending: [Battle, Unit | null, Set<number>, boolean] | null = null;

    init(data?: SceneHooks) {
        // Phaser passes the scene data object (possibly {}) — never let it
        // clobber hooks assigned by the host before the game boots.
        if (data?.onCell) this.hooks = data;
    }

    /** Loads the shipped Tiled map and sprite atlases before create(). */
    preload() {
        this.load.tilemapTiledJSON('arena', '/game/arena.tmj');
        this.load.image('terrain', '/terrain.png');
        for (let i = 0; i < 8; i++) this.load.image(`bot${i}`, `/bot${i}.png`);
    }

    create() {
        this.buildMap();
        this.hint = this.add.graphics().setDepth(5);
        this.zone = this.add.graphics().setDepth(4);
        this.selected = this.add.graphics().setDepth(6);
        // The tilemap layer is the input surface: every pointer press maps to a cell.
        this.input.on('pointerdown', (_p: Phaser.Input.Pointer, _o: unknown, x: number, y: number) => {
            const cell = this.cellAt(x, y);
            if (cell !== null) this.hooks.onCell(cell);
        });
        if (this.pending) {
            const [b, a, l, c] = this.pending;
            this.pending = null;
            this.sync(b, a, l, c);
        }
    }

    /** Builds the tilemap from the Tiled JSON map the game already ships. */
    private buildMap() {
        const map = this.make.tilemap({ key: 'arena' });
        const tiles = map.addTilesetImage('terrain', 'terrain');
        if (!tiles) throw new Error('Missing terrain tileset');
        this.layer = map.createLayer('ground', tiles)!;
        this.layer.setDepth(0);
        // Tiled encodes tile transforms in the high bits; the game logic uses
        // its own type table, so visual variety comes from deterministic flips.
        for (let y = 0; y < board.height; y++)
            for (let x = 0; x < board.width; x++) {
                const tile = (this.layer as Phaser.Tilemaps.TilemapLayer).getTileAt(x, y);
                if (!tile) continue;
                const variant = (x * 7 + y * 3) % 8;
                tile.flipX = variant % 2 === 1;
                tile.flipY = variant % 4 >= 2;
            }
        this.layout();
    }

    private layout() {
        const { width, height } = this.scale;
        const size = Math.floor(Math.min(width / board.width, height / board.height));
        this.cameras.main.setZoom(size / 32);
    }

    private cellAt(x: number, y: number) {
        // pointerdown gives canvas-pixel coords; convert through the camera.
        const cam = this.cameras.main;
        const wx = x / cam.zoom + cam.scrollX,
            wy = y / cam.zoom + cam.scrollY;
        const tx = Math.floor(wx / 32),
            ty = Math.floor(wy / 32);
        return tx < 0 || ty < 0 || tx >= board.width || ty >= board.height ? null : ty * board.width + tx;
    }

    private center(cell: number) {
        return { x: (cell % board.width) * 32 + 16, y: Math.floor(cell / board.width) * 32 + 16 };
    }

    private view(id: number): UnitView {
        let view = this.views.get(id);
        if (view) return view;
        const sprite = this.add.image(0, 0, 'unit').setDepth(10).setVisible(false);
        const hp = this.add.graphics().setDepth(11);
        const mark = this.add
            .text(0, 0, '!', { fontFamily: 'Arial Black', fontSize: '14px', color: '#ff527f' })
            .setOrigin(0.5, 1)
            .setDepth(12)
            .setVisible(false);
        view = { sprite, hp, mark, unit: null };
        this.views.set(id, view);
        return view;
    }

    /** Full state -> pixels. Called by the host after every battle change. */
    sync(battle: Battle, active: Unit | null, legal: Set<number>, canAct: boolean) {
        // sync() may run before the scene's create() (first render fires on boot).
        if (!this.hint || !this.zone || !this.selected || !this.layer) {
            this.pending = [battle, active, legal, canAct];
            return;
        }
        this.battle = battle;
        this.active = active;
        this.legal = canAct ? legal : new Set();
        this.drawZones(battle);
        this.drawUnits(battle);
        this.drawSelection();
        this.drawHints();
    }

    private drawZones(battle: Battle) {
        const g = this.zone;
        g.clear();
        if (battle.round !== 0) return;
        for (let side = 0; side < 2; side++)
            for (const cell of board.zones[side]) {
                const { x, y } = this.center(cell);
                g.fillStyle(zoneColor[side], 0.22);
                g.fillRect(x - 16, y - 16, 32, 32);
                g.lineStyle(1, zoneColor[side], 0.65);
                g.strokeRect(x - 15.5, y - 15.5, 31, 31);
            }
    }

    private drawUnits(battle: Battle) {
        const seen = new Set<number>();
        for (const u of battle.units) {
            if (!u.hp || u.cell < 0) continue;
            seen.add(u.id);
            const view = this.view(u.id);
            view.unit = u;
            const { x, y } = this.center(u.cell);
            view.sprite
                .setTexture(u.sprite)
                .setPosition(x, y)
                .setVisible(true)
                .setAlpha(u.spent && battle.round ? 0.55 : 1)
                .setTint(tintColor[u.side]);
            this.drawHp(view, u);
            view.mark.setVisible(u.marked).setPosition(x + 12, y - 10);
        }
        for (const [id, view] of this.views)
            if (!seen.has(id)) {
                view.sprite.setVisible(false);
                view.hp.clear();
                view.mark.setVisible(false);
            }
    }

    private drawHp(view: UnitView, u: Unit) {
        const g = view.hp;
        g.clear();
        const width = 26,
            per = width / u.maxHp;
        const { x, y } = this.center(u.cell);
        g.fillStyle(0x10142c, 0.85);
        g.fillRect(x - width / 2 - 1, y - 23, width + 2, 5);
        for (let i = 0; i < u.maxHp; i++) {
            g.fillStyle(i < u.hp ? (u.hp / u.maxHp > 0.5 ? 0x65ffac : 0xffba43) : 0x3a3f63, 1);
            g.fillRect(x - width / 2 + i * per, y - 22, per - 1, 3);
        }
    }

    private drawSelection() {
        const g = this.selected;
        g.clear();
        const u = this.battle && this.battle.round && this.active;
        if (!u || this.battle!.winner !== null || u.hp <= 0 || u.cell < 0) return;
        const { x, y } = this.center(u.cell);
        g.lineStyle(2, 0xffffff, 0.9);
        g.strokeRect(x - 15, y - 15, 30, 30);
    }

    private drawHints() {
        const g = this.hint;
        g.clear();
        for (const cell of this.legal) {
            const { x, y } = this.center(cell);
            g.fillStyle(0xc0faff, 0.16);
            g.fillRect(x - 16, y - 16, 32, 32);
            g.lineStyle(1, 0xc0faff, 0.8);
            g.strokeRect(x - 15.5, y - 15.5, 31, 31);
            g.fillStyle(0xc0faff, 0.9);
            g.fillCircle(x, y, 3.5);
        }
    }

    /** Animates one log entry; resolves when the view settles. */
    async animate(entry: Entry | undefined, before: Battle) {
        if (!entry || entry.kind === 'ready' || entry.kind === 'end' || entry.kind === 'flag') return;
        const reduced = this.hooks.reduced();
        if (entry.kind === 'move') return this.slide(entry.from, entry.to, 0, reduced, entry.id);
        if (entry.kind === 'deploy') {
            const unit = before.units[entry.id];
            const view = this.view(entry.id);
            const { x, y } = this.center(entry.to);
            view.unit = unit;
            view.sprite
                .setTexture(unit.sprite)
                .setPosition(x, y)
                .setVisible(true)
                .setAlpha(1)
                .setTint(tintColor[unit.side]);
            this.drawHp(view, unit);
            if (reduced) return;
            view.sprite.setAlpha(0);
            this.tweens.add({ targets: view.sprite, alpha: 1, y: y - 6, duration: 120, yoyo: true });
            return;
        }
        await this.cast(entry, before, reduced);
    }

    private async slide(from: number, to: number, delay: number, reduced: boolean, id?: number) {
        if (reduced || from === to) return;
        const view = this.view(id ?? this.battle!.units.find(u => u.cell === to)?.id ?? -1);
        const a = this.center(from),
            b = this.center(to);
        if (!view.sprite.visible) return;
        await new Promise<void>(resolve =>
            this.tweens.add({
                targets: view.sprite,
                x: { from: a.x, to: b.x },
                y: { from: a.y, to: b.y },
                duration: 220,
                delay,
                ease: 'Quad.easeOut',
                onComplete: () => resolve()
            })
        );
    }

    private async cast(entry: Extract<Entry, { kind: 'attack' | 'skill' }>, before: Battle, reduced: boolean) {
        const actor = before.units[entry.id],
            target = before.units[entry.target];
        const skill = entry.kind === 'skill' ? actor.skill : 'attack';
        const tint = 0xffba43;
        const from = this.center(actor.cell),
            to = this.center(target.cell);
        const actorView = this.view(entry.id);
        if (skill === 'swap') {
            // Both sides trade cells: tween each sprite to the other's cell.
            const partner = before.units.find(u => u.cell === target.cell && u.id !== entry.id);
            if (!reduced && partner) {
                const a = this.view(entry.id),
                    b = this.view(partner.id);
                const pa = this.center(actor.cell),
                    pb = this.center(target.cell);
                await Promise.all([this.tweenPos(a.sprite, pb, 260), this.tweenPos(b.sprite, pa, 260)]);
            }
            return;
        }
        const impact = reduced ? 0 : 110 + Phaser.Math.Distance.Between(from.x, from.y, to.x, to.y) * 2;
        if (!reduced && impact) {
            this.tweens.add({
                targets: actorView.sprite,
                x: { from: from.x, to: to.x },
                y: { from: from.y, to: to.y },
                duration: impact,
                yoyo: true,
                ease: 'Quad.easeIn'
            });
        }
        if (!reduced) {
            const flash = this.add.rectangle(to.x, to.y, 34, 34, tint, 0.5).setDepth(13);
            this.tweens.add({ targets: flash, alpha: 0, scale: 1.6, duration: 320, onComplete: () => flash.destroy() });
        }
        await new Promise(r => this.time.delayedCall(Math.min(impact, 220), () => r(undefined), []));
        for (const eff of entry.effects) {
            const delay = impact;
            if (eff.to !== eff.from) await this.slide(eff.from, eff.to, 0, reduced, eff.id);
            if (!eff.delta) continue;
            this.hooks.beep(eff.delta < 0 ? 105 : 780, delay);
            const view = this.view(eff.id);
            if (reduced) continue;
            if (eff.delta < 0) {
                if (!eff.hp) {
                    this.tweens.add({
                        targets: view.sprite,
                        alpha: 0,
                        scale: 0.2,
                        duration: 300,
                        delay,
                        onComplete: () => view.sprite.setVisible(false)
                    });
                } else {
                    this.tweens.add({ targets: view.sprite, x: '+=5', duration: 40, yoyo: true, repeat: 3, delay });
                    this.flash(view.sprite, delay, eff.hp !== 0 ? before.units[eff.id].side : 0);
                }
            } else this.heal(view, delay);
            this.floatText(eff.to, eff.delta, delay);
        }
        if (entry.points) this.floatText(entry.target, entry.points, impact + 200, '#ffd76a');
    }

    private tweenPos(sprite: Phaser.GameObjects.Image, pos: { x: number; y: number }, duration: number) {
        return new Promise<void>(resolve =>
            this.tweens.add({
                targets: sprite,
                x: pos.x,
                y: pos.y,
                duration,
                ease: 'Quad.easeInOut',
                onComplete: () => resolve()
            })
        );
    }

    private flash(sprite: Phaser.GameObjects.Image, delay: number, side = 0) {
        this.time.delayedCall(delay, () => {
            sprite.setTint(0xffffff);
            this.time.delayedCall(delay + 90, () => sprite.setTint(tintColor[side]), []);
        }, []);
    }

    private heal(view: UnitView, delay: number) {
        if (!view.unit) return;
        const { x, y } = this.center(view.unit.cell);
        for (let i = 0; i < 3; i++)
            this.time.delayedCall(delay + i * 95, () => {
                const plus = this.add
                    .text(x, y - 10, '+', {
                        fontFamily: 'Arial',
                        fontSize: '16px',
                        color: '#65ffac',
                        fontStyle: 'bold'
                    })
                    .setOrigin(0.5)
                    .setDepth(14);
                this.tweens.add({
                    targets: plus,
                    y: '-=22',
                    alpha: 0,
                    duration: 500,
                    onComplete: () => plus.destroy()
                });
            });
    }

    private floatText(cell: number, delta: number, delay: number, color = delta > 0 ? '#87ffae' : '#fff1aa') {
        if (this.hooks.reduced()) return;
        const { x, y } = this.center(cell);
        const text = this.add
            .text(x, y - 14, `${delta > 0 ? '+' : ''}${delta}`, {
                fontFamily: 'Arial Black',
                fontSize: '15px',
                color
            })
            .setOrigin(0.5)
            .setDepth(15)
            .setAlpha(0);
        this.tweens.add({
            targets: text,
            alpha: 1,
            y: y - 30,
            duration: 400,
            delay,
            hold: 250,
            yoyo: false,
            onComplete: () => text.destroy()
        });
    }

    get rendering() {
        return this.layer !== undefined;
    }
}
