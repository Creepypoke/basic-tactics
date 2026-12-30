import { expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { agentPrompt } from '../src/invite';
import { readTelegramLaunch } from '../src/telegram';

test('VIEW-01: the agent invitation links to the published guide and opens the room in a browser', () => {
    const urls = agentPrompt('https://example.org', 'A1B2C3D4').match(/https?:\/\/\S+/g) ?? [];
    expect(urls).toEqual(['https://example.org/agent.txt', 'https://example.org/?room=A1B2C3D4']);
    expect(existsSync(resolve(import.meta.dir, '../public/agent.txt'))).toBe(true);
    expect(readTelegramLaunch(new URL(urls[1]).search, '')).toEqual({ isTelegram: false, room: 'A1B2C3D4' });
});

test('VIEW-01: the agent invitation explains how to start with and without WebMCP', () => {
    const prompt = agentPrompt('https://example.org', 'A1B2C3D4');
    for (const call of ['tactics_state', 'tactics_play', 'window.basicTactics.state()', 'window.basicTactics.play('])
        expect(prompt).toContain(call);
});
