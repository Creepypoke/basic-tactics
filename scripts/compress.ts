// Precompresses dist/**/*.js and dist/**/*.css into .gz and .br siblings.
// Run automatically after `bun run build`.
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { gzipSync } from 'bun';

const dir = 'dist';
const files = [...globSync(`${dir}/**/*.js`), ...globSync(`${dir}/**/*.css`)].filter(
    (f: string) => !f.endsWith('.gz') && !f.endsWith('.br')
);
let total = 0;

async function compressFile(p: string) {
    const data = readFileSync(p);
    const gz = gzipSync(data, { level: 9 });
    // Brotli via zlib (sync, available at runtime even if not typed in 'bun')
    const { brotliCompressSync } = await import('node:zlib');
    const br = brotliCompressSync(data);
    writeFileSync(`${p}.gz`, gz);
    writeFileSync(`${p}.br`, br);
    total += data.length;
    console.log(
        `  ${basename(p)}: ${(data.length / 1024) | 0}K -> gz ${(gz.length / 1024) | 0}K, br ${(br.length / 1024) | 0}K`
    );
}

for (const p of files) await compressFile(p);
console.log(`compressed ${files.length} file(s), ${(total / 1024) | 0}K total`);
