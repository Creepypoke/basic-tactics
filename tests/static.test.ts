import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { staticResponse } from '../src/static';

const dir = mkdtempSync(join(tmpdir(), 'bt-static-'));
const write = (name: string, body: string) => writeFileSync(join(dir, name), body);
const req = (encoding = '') => new Request('http://x/', { headers: encoding ? { 'accept-encoding': encoding } : {} });

afterAll(() => rmSync(dir, { recursive: true, force: true }));

test('hashed chunks get immutable cache, plain assets get bounded cache, html gets no-cache', async () => {
    write('scene-hash9999.js', 'chunk');
    write('style.css', 'css');
    write('index.html', '<html>');
    const hashed = await staticResponse('/scene-hash9999.js', req(), dir);
    expect(hashed!.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    const css = await staticResponse('/style.css', req(), dir);
    expect(css!.headers.get('Cache-Control')).toBe('public, max-age=3600');
    const html = await staticResponse('/index.html', req(), dir);
    expect(html!.headers.get('Cache-Control')).toBe('no-cache');
    const root = await staticResponse('/', req(), dir);
    expect(root!.headers.get('Cache-Control')).toBe('no-cache');
});

test('precompressed .br wins over .gz when both accepted, .gz otherwise, identity when neither', async () => {
    write('scene-hash9999.js.br', 'brotlied');
    write('scene-hash9999.js.gz', 'gzipped');
    const br = await staticResponse('/scene-hash9999.js', req('gzip, br, zstd'), dir);
    expect(br!.headers.get('Content-Encoding')).toBe('br');
    expect(br!.headers.get('Vary')).toBe('Accept-Encoding');
    expect(await br!.text()).toBe('brotlied');
    const gz = await staticResponse('/scene-hash9999.js', req('gzip'), dir);
    expect(gz!.headers.get('Content-Encoding')).toBe('gzip');
    expect(await gz!.text()).toBe('gzipped');
    const identity = await staticResponse('/scene-hash9999.js', req(), dir);
    expect(identity!.headers.get('Content-Encoding')).toBeNull();
    expect(await identity!.text()).toBe('chunk');
});

test('path traversal and missing files are 404, unknown extensions are not cached immutable', async () => {
    const trav = await staticResponse('/../server.ts', req(), dir);
    expect(trav!.status).toBe(404);
    const missing = await staticResponse('/nope-hash123.js', req(), dir);
    expect(missing!.status).toBe(404);
    write('data.json', '{}');
    const json = await staticResponse('/data.json', req(), dir);
    expect(json!.status).toBe(200);
    expect(json!.headers.get('Cache-Control')).toBeNull();
});
