// Precompresses dist/**/*.js and dist/**/*.css into .gz and .br siblings.
// Run automatically after `bun run build`.
/// <reference types="node" />
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const dir = 'dist';
const files = [...globSync(`${dir}/**/*.js`), ...globSync(`${dir}/**/*.css`)];
let total = 0;

for (const p of files) {
    const data = readFileSync(p);
    const gz = gzipSync(data, { level: 9 });
    const br = brotliCompressSync(data, {
        params: {
            [constants.BROTLI_PARAM_QUALITY]: 11,
            [constants.BROTLI_PARAM_SIZE_HINT]: data.length
        }
    });
    writeFileSync(`${p}.gz`, gz);
    writeFileSync(`${p}.br`, br);
    total += data.length;
    console.log(
        `  ${basename(p)}: ${(data.length / 1024) | 0}K -> gz ${(gz.length / 1024) | 0}K, br ${(br.length / 1024) | 0}K`
    );
}
console.log(`compressed ${files.length} file(s), ${(total / 1024) | 0}K total`);
