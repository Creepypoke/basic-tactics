const launchKeys = ['tgWebAppVersion', 'tgWebAppPlatform', 'tgWebAppData', 'tgWebAppStartParam'];

export function readTelegramLaunch(search: string, hash: string) {
    const query = new URLSearchParams(search);
    const fragment = new URLSearchParams(hash.slice(1));
    const isTelegram = launchKeys.some(key => fragment.has(key) || query.has(key));
    const start = new URLSearchParams(fragment.get('tgWebAppData') ?? query.get('tgWebAppData') ?? '');
    const code = query.get('room') ?? query.get('tgWebAppStartParam') ?? fragment.get('tgWebAppStartParam') ?? start.get('start_param');
    const room = code && /^[a-f0-9]{8}$/i.test(code) ? code.toUpperCase() : null;
    return { isTelegram, room };
}

export function withRoom(url: URL, code: string, isTelegram: boolean) {
    const next = new URL(url);
    // An empty room overrides the original start parameter without rewriting the SDK's launch data.
    if (code || isTelegram) next.searchParams.set('room', code);
    else next.searchParams.delete('room');
    return next;
}

type WebApp = {
    ready(): void;
    expand(): void;
    isVersionAtLeast?(version: string): boolean;
    disableVerticalSwipes?(): void;
};

export function initTelegram() {
    document.documentElement.classList.add('telegram');
    const sdk = document.createElement('script');
    sdk.src = 'https://telegram.org/js/telegram-web-app.js';
    sdk.onload = () => {
        const app = (window as Window & { Telegram?: { WebApp?: WebApp } }).Telegram?.WebApp;
        app?.ready();
        app?.expand();
        if (app?.isVersionAtLeast?.('7.7')) app.disableVerticalSwipes?.();
    };
    document.head.append(sdk);
}
