import { afterEach, beforeEach, expect, test } from 'bun:test';
import { newBattle } from '../src/game/main';
import { connect, OUTDATED } from '../src/online';

const original = {
    WebSocket: globalThis.WebSocket,
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
    location: Object.getOwnPropertyDescriptor(globalThis, 'location')
};
let sockets: FakeSocket[] = [];

class FakeSocket extends EventTarget {
    closed = false;
    constructor() {
        super();
        sockets.push(this);
    }
    send() {}
    close() {
        this.closed = true;
        this.dispatchEvent(new CloseEvent('close', { code: 1000 }));
    }
    receive(data: unknown) {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
    }
}

function restore(name: 'localStorage' | 'location') {
    const descriptor = original[name];
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
}

beforeEach(() => {
    sockets = [];
    Object.assign(globalThis, { WebSocket: FakeSocket });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => 'key' } });
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { protocol: 'http:', host: 'test' } });
});

afterEach(() => {
    globalThis.WebSocket = original.WebSocket;
    restore('localStorage');
    restore('location');
});

function receive(message: unknown) {
    const updates: unknown[][] = [];
    connect('A1B2C3D4', (...args) => updates.push(args));
    sockets[0].receive(message);
    return updates;
}

const snapshot = { version: 1, side: 0, battle: newBattle(), code: 'A1B2C3D4', connected: true, watch: 'watch' };

test('a snapshot of another version stops the session once and asks to refresh the page', () => {
    expect(receive({ ...snapshot, version: 2 })).toEqual([[null, OUTDATED]]);
    expect(sockets).toHaveLength(1);
    expect(sockets[0].closed).toBe(true);
});

test('a damaged snapshot of the current version is still a connection error', () => {
    expect(receive({ ...snapshot, battle: null })).toEqual([[null, 'Ошибка подключения']]);
});

test('a snapshot of the current version reaches the game', () => {
    expect(receive(snapshot)).toEqual([[snapshot]]);
});
