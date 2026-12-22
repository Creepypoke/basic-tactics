// Статика для production-сервера: кэш с хэшем в имени, no-cache для HTML,
// заранее сжатые .gz/.br по Accept-Encoding. Dev-сервер (routes '/': home)
// Bun обслуживает сам и эти заголовки не нужны.
import { extname, join, normalize } from 'node:path';

const CACHEABLE = new Set(['.png', '.js', '.css', '.woff', '.woff2']);
const IMMUTABLE = /-[A-Za-z0-9_-]{8,}\.\w{1,5}$/;

export type StaticReply = Response | null;

// Только безопасные пути: ни .., ни абсолютных, ни query-сегментов.
function safePath(path: string) {
    const name = normalize(path);
    if (!name.startsWith('/') || name.includes('..')) return null;
    return name;
}

function withEncoding(file: import('bun').BunFile, headers: Headers, encoding: 'gzip' | 'br') {
    headers.set('Content-Encoding', encoding);
    headers.delete('Content-Length');
    headers.set('Vary', 'Accept-Encoding');
    return new Response(file.stream(), { status: 200, headers });
}

export async function staticResponse(path: string, req: Request, dir = 'dist'): Promise<StaticReply> {
    const name = safePath(path);
    if (name === null) return new Response('Not found', { status: 404 });
    const file = Bun.file(join(dir, name === '/' ? 'index.html' : name));
    if (!(await file.exists())) return new Response('Not found', { status: 404 });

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
    for (const encoding of ['br', 'gzip'] as const) {
        if (encoding === 'br' ? !accept.includes('br') : !accept.includes('gzip')) continue;
        const compressed = Bun.file(join(dir, `${name}${encoding === 'br' ? '.br' : '.gz'}`));
        if (await compressed.exists()) return withEncoding(compressed, headers, encoding);
    }

    return new Response(file, { status: 200, headers });
}
