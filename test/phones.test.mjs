import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import EventEmitter from 'tom32i-event-emitter.js';

function setup(t) {
    const window = new EventTarget();
    const context = { window, EventEmitter, setTimeout, clearTimeout };
    const load = path => readFileSync(new URL('../src/client/' + path, import.meta.url), 'utf8');
    runInNewContext(load('model/PlayerInput.js') + '\n' + load('service/PhoneControls.js'), context);

    const players = [1, 2, 3].map(id => ({
        id, local: id < 3, ready: false, color: '#fc7851', validateColor: () => true,
        avatar: { input: new context.PlayerInput({ id }) }
    }));
    const room = { players: { items: players.slice() } };
    const controller = {
        repository: new EventEmitter(),
        $scope: { $evalAsync(fn) { fn?.(); } },
        setReady(player) { player.ready = !player.ready; }
    };
    const phones = new context.PhoneControls(room, 'http://localhost');
    phones.attach(controller);
    t.after(() => {
        phones.detach(false);
        players.forEach(p => p.avatar.input.detachEvents());
    });
    return { phones, controller, room, window, players };
}

test('phone snapshots resolve atomically and leave keyboard bindings intact', t => {
    const { players } = setup(t);
    const input = players[0].avatar.input;
    const moves = [];
    input.on('move', e => moves.push(e.detail.move));
    input.setPhone(true, true, false);
    input.onKeyDown({ keyCode: 39 });
    input.setPhone(true, false, true);
    input.setPhone(true, true, true);
    input.setPhone(false);
    input.onKeyDown({ keyCode: 37 });
    input.onKeyUp({ keyCode: 37 });
    assert.deepEqual(moves, [-1, 1, false, -1, false]);
});

test('removed players free only their own seat, including when IDs are reused', t => {
    const { phones, players, room } = setup(t);
    const [first, second, remote] = players;
    const phone = { connected: true };
    phones.devices = [phone];
    phones.status = 'online';
    phones.host = { view() {}, close() {} };
    phones.makeView = () => ({});
    phones.assign(phone, remote);
    assert.equal(phone.player, undefined);
    phones.assign(phone, first);
    phones.assign(phone, second);
    assert.equal(phone.player, first);
    room.players.items[0] = { ...first };
    phones.refresh();
    assert.equal(phone.player, null);
    assert.equal(phones.seats.get(second), 'P2');
});

test('decline, failed load and cancelled late welcome keep local play available', async t => {
    const { phones, window } = setup(t);
    assert.equal(phones.status, 'idle');
    window.loadPhoneControls = () => Promise.reject(new Error('offline'));
    await phones.connect();
    assert.equal(phones.status, 'error');
    const welcome = Promise.withResolvers();
    let closed = 0;
    window.loadPhoneControls = () => [{ createRoom: () => welcome.promise }];
    const pending = phones.connect();
    await Promise.resolve();
    assert.equal(phones.status, 'connecting');
    phones.close();
    welcome.resolve({ close() { closed++; } });
    await pending;
    assert.equal(phones.status, 'idle');
    assert.equal(closed, 1);
    assert.equal(phones.host, null);
});

const sdk = process.env.CONTROLLER_PLUS_SDK;
test('SDK relay routes menu events and held input, reserves and resumes, then frees P1', {
    skip: !sdk, timeout: 15000
}, async t => {
    const module = file => import(pathToFileURL(resolve(sdk, file)).href);
    const { networkRelay } = await module('tests/network-relay-fixture.mjs');
    const { Session } = await module('src/client.mjs');
    const host = await module('src/relay-host.mjs');
    const layout = await module('src/surface.mjs');
    const relay = await networkRelay();
    const { phones, window, controller, players, room } = setup(t);
    const [p1, p2] = players;
    const input = p1.avatar.input;
    // The fixture supplies the room normally returned by the creation POST.
    window.loadPhoneControls = () => [{
        ...host,
        createRoom: options => host.createRoom({
            ...options, fetchImpl: async () => Response.json(relay.created)
        })
    }, layout];
    const sessions = [];
    t.after(async () => {
        sessions.forEach(session => session.close());
        await relay.close();
    });
    const until = async condition => {
        for (let i = 0; i < 200 && !condition(); i++) await delay(10);
        assert.ok(condition());
    };
    let view;
    async function join(resume) {
        const session = Session.fromQR(relay.created.joinURL, { resume, peer: false, reconnect: false });
        sessions.push(session);
        session.on('view', frame => { view = frame.view; });
        await session.connect();
        await until(() => phones.roster.get(session.playerId)?.connected);
        return session;
    }

    await phones.connect();
    const first = await join();
    const phone = phones.devices[0];
    phones.assign(phone, p1);
    await until(() => view?.surface?.root.children[1]?.keys?.[0]?.label === 'Ready');
    const ready = view.surface.root.children[1].keys[0].event;
    first.event(ready);
    first.event(ready);
    await until(() => p1.ready);
    assert.equal(p2.ready, false);
    phones.detach(true);
    controller.game = room.game = { inRound: true };
    phones.attach(controller);
    await until(() => view?.surface?.root.children[1]?.type === 'row');
    const [left, right] = view.surface.root.children[1].children.map(tray => tray.keys[0]);
    assert.equal(left.color, p1.color);
    const steer = (session, key) => {
        const state = host.NEUTRAL();
        state.buttons[key.button] = 1;
        session.input(state, true);
    };
    steer(first, left);
    await until(() => input.move === -1);
    relay.players.get(first.playerId).socket.terminate();
    await until(() => !phone.connected && !input.move);
    const resumed = await join(first.resume);
    assert.equal(phones.owner(p1), phone);
    steer(resumed, right);
    await until(() => input.move === 1);
    assert.equal(p2.avatar.input.move, 0);
    resumed.event('controller-leave');
    await until(() => !phones.devices.length);
    assert.equal(input.move, false);
    assert.equal(input.phone, false);
});
