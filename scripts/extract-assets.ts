// Извлекает base64-ассеты (url(data:...) в CSS) из dist/**/*.css в отдельные файлы dist/assets/asset-<хэш>.<ext>.
// Bun встраивает все url() из CSS как data:, из-за чего рендер-блокирующая таблица стилей
// раздувается на сотни кибибайт; шрифты с font-display:swap и фоновые картинки грузятся параллельно
// и не блокируют отрисовку. Хэш в имени даёт immutable-кэш (см. src/static.ts).
// Run automatically after `bun run build`, before compression.
/// <reference types="node" />
import { createHash } from 'node:crypto';
import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { at } from '../src/game/at';

const dir = 'dist/assets';
const pattern = /url\(data:([\w.+/+-]+);base64,([A-Za-z0-9+/=]+)\)/g;
const names = new Map<string, string>();
mkdirSync(dir, { recursive: true });
let extracted = 0;

for (const path of globSync('dist/**/*.css')) {
    let count = 0;
    const css = readFileSync(path, 'utf8');
    const updated = css.replace(pattern, (_match, mime: string, data: string) => {
        const ext = at(mime.split('/'), 1).replace(/\+.*/, '');
        const hash = createHash('sha1').update(data).digest('hex').slice(0, 8);
        let name = names.get(hash);
        if (!name) {
            name = `asset-${hash}.${ext}`;
            names.set(hash, name);
            writeFileSync(`${dir}/${name}`, Buffer.from(data, 'base64'));
            extracted++;
        }
        count++;
        return `url(/assets/${name})`;
    });
    if (updated !== css) {
        writeFileSync(path, updated);
        console.log(`  ${basename(path)}: ${count} ассет(ов) извлечено`);
    }
}
console.log(`assets: ${extracted} файл(ов) в ${dir}`);
