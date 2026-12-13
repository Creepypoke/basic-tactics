import { expect, mock, test } from 'bun:test';
import { readTelegramLaunch, shareTelegramInvite, withRoom } from '../src/telegram';

const code = 'A1B2C3D4';
const launchHash = `#tgWebAppVersion=9.0&tgWebAppData=${encodeURIComponent(`start_param=${code}`)}`;

test('an ordinary browser invitation opens the room without Telegram SDK', () => {
    expect(readTelegramLaunch('?room=a1b2c3d4', '')).toEqual({ isTelegram: false, room: code });
    expect(readTelegramLaunch('', '#replay')).toEqual({ isTelegram: false, room: null });
});

test('Telegram can launch the game with or without a room', () => {
    expect(readTelegramLaunch('', '#tgWebAppVersion=9.0')).toEqual({ isTelegram: true, room: null });
    expect(readTelegramLaunch(`?tgWebAppStartParam=${code}`, '')).toEqual({ isTelegram: true, room: code });
    expect(readTelegramLaunch('', `#tgWebAppStartParam=${code}`)).toEqual({ isTelegram: true, room: code });
    expect(readTelegramLaunch('', launchHash)).toEqual({ isTelegram: true, room: code });
    expect(readTelegramLaunch('', '#tgWebAppData=')).toEqual({ isTelegram: true, room: null });
    expect(readTelegramLaunch('', '#tgWebAppData=start_param%3Dnot-a-room').room).toBeNull();
});

test('an explicit room takes precedence over the original Telegram invite', () => {
    expect(readTelegramLaunch('?room=00000001', launchHash).room).toBe('00000001');
    expect(readTelegramLaunch('?room=invalid', launchHash).room).toBeNull();
    expect(readTelegramLaunch('?room=', launchHash)).toEqual({ isTelegram: true, room: null });
});

test('leaving a room suppresses the Telegram invite on reload without dropping launch parameters', () => {
    const opened = new URL(`https://example.org/?tgWebAppStartParam=${code}${launchHash}`);
    const left = withRoom(opened, '', true);
    expect(left.searchParams.get('tgWebAppStartParam')).toBe(code);
    expect(left.hash).toBe(launchHash);
    expect(readTelegramLaunch(left.search, left.hash)).toEqual({ isTelegram: true, room: null });
    const next = withRoom(left, '00000001', true);
    expect(readTelegramLaunch(next.search, next.hash).room).toBe('00000001');
    expect(withRoom(new URL(`https://example.org/?room=${code}`), '', false).search).toBe('');
});

test('sharing passes a Telegram share URL containing the exact room link to the SDK', () => {
    const invite = `https://t.me/basictactics_bot?startapp=${code}`;
    const opened: string[] = [];
    expect(
        shareTelegramInvite(invite, {
            isVersionAtLeast: () => true,
            openTelegramLink: link => opened.push(link)
        })
    ).toBe(true);
    expect(opened).toHaveLength(1);
    const share = new URL(opened[0]);
    expect(share.origin + share.pathname).toBe('https://t.me/share/url');
    expect(share.searchParams.get('url')).toBe(invite);
});

test('sharing falls back without opening the link on legacy Telegram clients', () => {
    const app = { isVersionAtLeast: mock(() => false), openTelegramLink: mock() };
    expect(shareTelegramInvite('https://example.org/?room=A1B2C3D4', app)).toBe(false);
    expect(app.isVersionAtLeast).toHaveBeenCalledWith('7.0');
    expect(app.openTelegramLink).not.toHaveBeenCalled();
});

test('sharing allows a copy fallback when Telegram does not expose a link opener', () => {
    expect(shareTelegramInvite('https://example.org/?room=A1B2C3D4', { isVersionAtLeast: () => true })).toBe(false);
});

test('sharing allows a copy fallback when the Telegram link opener throws', () => {
    const openTelegramLink = mock(() => {
        throw new Error('SDK unavailable');
    });
    expect(
        shareTelegramInvite('https://example.org/?room=A1B2C3D4', {
            isVersionAtLeast: () => true,
            openTelegramLink
        })
    ).toBe(false);
    expect(openTelegramLink).toHaveBeenCalledTimes(1);
});
