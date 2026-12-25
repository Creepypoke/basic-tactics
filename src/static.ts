// Статика для сервера: кэш с хэшем в имени, no-cache для HTML,
// заранее сжатые .gz/.br по Accept-Encoding. В dev-режиме dir='public'
// (там нет .br/.gz и index.html — его отдаёт routes['/']).
import { extname, join, normalize, resolve, sep } from 'node:path';
import { at } from './game/at';

const CACHEABLE = new Set(['.png', '.js', '.css', '.woff', '.woff2']);
const IMMUTABLE = /-[A-Za-z0-9_-]{8,}\.\w{1,5}$/;

const notFound = () => new Response('Not found', { status: 404 });

// Только безопасные пути: выход за dir и .br/.gz по прямому URL отсечены.
function safePath(path: string, dir: string) {
    const name = normalize(path);
    if (!name.startsWith('/')) return null;
    if (/\.(br|gz)$/.test(name)) return null;
    const base = resolve(dir);
    const target = resolve(base, `.${name}`);
    if (!target.startsWith(base + sep) && target !== base) return null;
    return name;
}

// q=0 означает «не использовать»: учитываем качество, как в HTTP-спеке.
function accepts(header: string, enc: string) {
    return header.split(',').some(part => {
        const parts = part.trim().split(';');
        const name = at(parts, 0);
        const params = parts.slice(1);
        if (name.trim() !== enc) return false;
        const q = params.map(p => p.trim()).find(p => p.startsWith('q='));
        return !q || Number(q.slice(2)) > 0;
    });
}

// Тип берём у исходного файла: по .br/.gz его не определить.
function withEncoding(
    source: import('bun').BunFile,
    compressed: import('bun').BunFile,
    headers: Headers,
    encoding: 'gzip' | 'br'
) {
    headers.set('Content-Type', source.type);
    headers.set('Content-Encoding', encoding);
    headers.set('Vary', 'Accept-Encoding');
    return new Response(compressed, { status: 200, headers });
}

export async function staticResponse(path: string, req: Request, dir = 'dist'): Promise<Response> {
    const name = safePath(path, dir);
    if (name === null) return notFound();
    const file = Bun.file(join(dir, name === '/' ? 'index.html' : name));
    if (!(await file.exists())) return notFound();

    const ext = extname(name === '/' ? '/index.html' : name);
    const headers = new Headers();
    if (ext === '.html' || name === '/') {
        headers.set('Cache-Control', 'no-cache');
    } else if (CACHEABLE.has(ext)) {
        headers.set(
            'Cache-Control',
            IMMUTABLE.test(name) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'
        );
    }

    const accept = req.headers.get('accept-encoding') ?? '';
    // Сжатый вариант существует только если он реально лежит рядом.
    for (const [enc, suffix] of [
        ['br', '.br'],
        ['gzip', '.gz']
    ] as const) {
        if (!accepts(accept, enc)) continue;
        const compressed = Bun.file(join(dir, `${name}${suffix}`));
        if (await compressed.exists()) return withEncoding(file, compressed, headers, enc);
    }

    // Vary и без сжатия: кэш-прокси не должен склеивать identity с br-версией.
    headers.set('Vary', 'Accept-Encoding');
    return new Response(file, { status: 200, headers });
}
