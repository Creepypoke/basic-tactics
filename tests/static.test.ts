import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { staticResponse } from '../src/static';

const dir = mkdtempSync(join(tmpdir(), 'bt-static-'));
const pub = mkdtempSync(join(tmpdir(), 'bt-public-'));
const write = (name: string, body: string) => writeFileSync(join(dir, name), body);
const req = (encoding = '') => new Request('http://x/', { headers: encoding ? { 'accept-encoding': encoding } : {} });

afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(pub, { recursive: true, force: true });
});

test('hashed chunks get immutable cache, plain assets get bounded cache, html gets no-cache', async () => {
    write('scene-hash9999.js', 'chunk');
    write('style.css', 'css');
    write('index.html', '<html>');
    const hashed = await staticResponse('/scene-hash9999.js', req(), dir);
    expect(hashed.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    const css = await staticResponse('/style.css', req(), dir);
    expect(css.headers.get('Cache-Control')).toBe('public, max-age=3600');
    const html = await staticResponse('/index.html', req(), dir);
    expect(html.headers.get('Cache-Control')).toBe('no-cache');
    const root = await staticResponse('/', req(), dir);
    expect(root.headers.get('Cache-Control')).toBe('no-cache');
});

test('compressed responses keep source Content-Type; br beats gz; identity still has Vary', async () => {
    write('scene-hash9999.js', 'chunk');
    write('scene-hash9999.js.br', 'brotlied');
    write('scene-hash9999.js.gz', 'gzipped');
    const br = await staticResponse('/scene-hash9999.js', req('gzip, br, zstd'), dir);
    expect(br.headers.get('Content-Encoding')).toBe('br');
    expect(br.headers.get('Content-Type')).toStartWith('text/javascript');
    expect(br.headers.get('Vary')).toBe('Accept-Encoding');
    expect(await br.text()).toBe('brotlied');
    const gz = await staticResponse('/scene-hash9999.js', req('gzip'), dir);
    expect(gz.headers.get('Content-Encoding')).toBe('gzip');
    expect(gz.headers.get('Content-Type')).toStartWith('text/javascript');
    expect(await gz.text()).toBe('gzipped');
    const identity = await staticResponse('/scene-hash9999.js', req(), dir);
    expect(identity.headers.get('Content-Encoding')).toBeNull();
    expect(identity.headers.get('Vary')).toBe('Accept-Encoding');
    expect(await identity.text()).toBe('chunk');
});

test('q=0 excludes an encoding: "br;q=0, gzip" serves gzip, not br', async () => {
    const r = await staticResponse('/scene-hash9999.js', req('br;q=0, gzip'), dir);
    expect(r.headers.get('Content-Encoding')).toBe('gzip');
    const both = await staticResponse('/scene-hash9999.js', req('gzip;q=0.5, br;q=0.8'), dir);
    expect(both.headers.get('Content-Encoding')).toBe('br');
});

test('direct .br/.gz URLs are 404, traversal is 404, legit dotted names still served', async () => {
    const gzUrl = await staticResponse('/scene-hash9999.js.gz', req(), dir);
    expect(gzUrl.status).toBe(404);
    const brUrl = await staticResponse('/scene-hash9999.js.br', req(), dir);
    expect(brUrl.status).toBe(404);
    const trav = await staticResponse('/../server.ts', req(), dir);
    expect(trav.status).toBe(404);
    write('a..b-hash1234.js', 'ok');
    const legit = await staticResponse('/a..b-hash1234.js', req(), dir);
    expect(legit.status).toBe(200);
    const missing = await staticResponse('/nope-hash123.js', req(), dir);
    expect(missing.status).toBe(404);
    write('data.json', '{}');
    const json = await staticResponse('/data.json', req(), dir);
    expect(json.status).toBe(200);
    expect(json.headers.get('Cache-Control')).toBeNull();
});

test('dev directory serves png from public/ with bounded cache', async () => {
    writeFileSync(join(pub, 'terrain.png'), 'png');
    const r = await staticResponse('/terrain.png', req(), pub);
    expect(r.status).toBe(200);
    expect(r.headers.get('Cache-Control')).toBe('public, max-age=3600');
    const trav = await staticResponse('/../dist/scene-hash9999.js', req(), pub);
    expect(trav.status).toBe(404);
});
