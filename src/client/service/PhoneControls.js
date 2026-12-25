/**
 * One optional host per local room, shared by the lobby and game routes.
 * A relay seat is not a Curvytron player. Only the shared screen can bind them.
 */
function PhoneControls(room, relay)
{
    this.room = room;
    this.relay = relay;
    this.locals = [];
    this.seats = new Map();
    this.devices = [];
    this.status = 'idle';
    this.attempt = 0;
    this.serial = 0;
    this.revision = 0;
    this.unsubscribe = [];
    this.refresh = this.refresh.bind(this);
    this.close = this.close.bind(this);
}

PhoneControls.prototype.attach = function(controller)
{
    this.controller = controller;
    controller.$scope.phones = this;
    this.open = false;
    this.events = controller.game
        ? ['round:new', 'round:end', 'end']
        : ['player:join', 'player:leave', 'player:color', 'player:ready'];
    this.events.forEach(type => controller.repository.on(type, this.refresh));
    this.refresh();
};

PhoneControls.prototype.detach = function(keep)
{
    this.events.forEach(type => this.controller.repository.off(type, this.refresh));
    this.controller = null;
    if (!keep) { this.close(); }
};

PhoneControls.prototype.update = function()
{
    this.controller?.$scope.$evalAsync();
};

PhoneControls.prototype.connect = async function()
{
    this.close();
    const attempt = this.attempt;
    this.status = 'connecting';
    window.addEventListener('pagehide', this.close);

    try {
        const [sdk, layout] = await window.loadPhoneControls();
        if (attempt !== this.attempt) { return; }
        this.layout = layout;
        const host = await sdk.createRoom({
            game: { id: 'curvytron-local', name: 'Curvytron' },
            maxPlayers: 16,
            relay: this.relay,
            peer: false,
            localControllers: false,
            fetchImpl: (url, options) => fetch(url, {
                ...options, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer'
            })
        });
        if (attempt !== this.attempt) { return host.close(); }

        this.host = host;
        this.invite = true;
        this.qr = host.qrSVG ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(host.qrSVG) : null;
        if (host.expires) {
            this.expiry = setTimeout(() => this.fail(), Math.max(0, Date.parse(host.expires) - Date.now()));
        }
        this.roster = sdk.trackPlayers(host, {
            create: () => ({ label: 'Phone ' + (++this.serial) }),
            changed: roster => this.reconcile(roster)
        });
        this.unsubscribe = [
            host.on('input', frame => this.input(frame)),
            host.on('event', frame => this.action(frame)),
            host.on('error', ({ code }) => {
                if (code === 'room_expired' || code === 'unauthorized') { this.fail(); }
            }),
            host.on('connection', ({ state }) => {
                if (state === 'disconnected' || state === 'moved') { this.fail(); }
            })
        ];
    } catch {
        if (attempt === this.attempt) { this.fail(); }
    }
};

PhoneControls.prototype.fail = function()
{
    this.close();
    this.status = 'error';
    this.update();
};

PhoneControls.prototype.close = function()
{
    this.attempt++;
    clearTimeout(this.expiry);
    window.removeEventListener('pagehide', this.close);
    this.unsubscribe.splice(0).forEach(off => off());
    this.roster?.close();
    this.devices.forEach(phone => this.release(phone));
    this.devices = [];
    this.roster = null;
    this.status = 'idle';
    this.qr = null;
    this.away = false;
    const host = this.host;
    this.host = null;
    try { host?.close(); } catch { /* Already detached locally. */ }
    this.update();
};

PhoneControls.prototype.reconcile = function(roster)
{
    this.status = roster.online ? 'online' : 'reconnecting';
    for (const phone of this.devices) {
        if (!roster.has(phone.id)) { this.release(phone); }
    }
    this.devices = Array.from(roster.values());
    this.away = this.devices.some(phone => !phone.connected);
    for (const phone of this.devices) {
        if (!phone.connected || !roster.online) {
            phone.view = null;
        } else if (!phone.view) {
            this.invite = false;
        }
    }
    this.refresh();
};

PhoneControls.prototype.owner = function(player)
{
    return this.devices.find(phone => phone.player === player);
};

PhoneControls.prototype.assign = function(phone, player)
{
    if (this.status !== 'online' || !phone.connected || phone.player || this.owner(player) ||
        !this.devices.includes(phone) || !this.locals.includes(player) || !player.local) { return; }

    phone.player = player;
    this.refresh();
};

PhoneControls.prototype.release = function(phone)
{
    phone.player?.avatar?.input?.setPhone(false);
    phone.player = null;
    phone.view = null;
};

PhoneControls.prototype.remove = function(phone)
{
    this.release(phone);
    this.host.remove(phone.id);
    this.refresh();
};

PhoneControls.prototype.steer = function(phone, buttons)
{
    phone.player?.avatar?.input?.setPhone(true, buttons?.[0] > 0.5, buttons?.[1] > 0.5);
};

PhoneControls.prototype.input = function({ playerId, input })
{
    const phone = this.roster.get(playerId);
    if (this.roster.online && phone?.connected && phone.player?.local &&
        this.controller?.game?.inRound && phone.phase === 'play') {
        this.steer(phone, input.buttons);
    }
};

PhoneControls.prototype.action = function({ playerId, event })
{
    const phone = this.roster.get(playerId);
    if (!this.roster.online || !phone?.connected) { return; }
    if (event === 'controller-leave') { return this.remove(phone); }

    const player = phone.player;
    const controller = this.controller;
    if (!controller || !player?.local || event !== phone.action || !this.locals.includes(player)) { return; }

    // Consume a menu press once, even if the server hasn't replied yet.
    phone.action = null;
    if (controller.game) {
        if (!this.room.game && !controller.game.started && phone.phase === 'results') {
            controller.$scope.$evalAsync(controller.backToRoom);
        }
    } else if (!this.room.game && phone.phase === (player.ready ? 'ready' : 'lobby')) {
        controller.setReady(player);
    }
};

PhoneControls.prototype.refresh = function()
{
    if (!this.controller) { return; }
    // Display numbers stay with the local Player, even after another seat
    // leaves or the scoreboard sorts the avatars.
    this.locals = this.room.players.items.filter(player => player.local);
    for (const player of this.seats.keys()) {
        if (!this.locals.includes(player)) { this.seats.delete(player); }
    }
    const used = new Set(this.seats.values());
    let next = 1;
    for (const player of this.locals) {
        if (this.seats.has(player)) { continue; }
        while (used.has('P' + next)) { next++; }
        this.seats.set(player, 'P' + next++);
    }

    for (const phone of this.devices) {
        if (phone.player && !this.locals.includes(phone.player)) { this.release(phone); }
        if (!phone.connected || this.status !== 'online') {
            this.steer(phone);
            continue;
        }
        const player = phone.player;
        const game = this.controller.game;
        let phase = 'waiting';
        if (player) {
            if (game) {
                phase = !this.room.game ? 'results' : game.inRound ? 'play' : 'between';
            } else {
                phase = player.ready ? 'ready' : 'lobby';
            }
        }
        const seat = this.seats.get(player) || '';
        const color = player && player.validateColor(player.color) ? player.color : '#56abc4';
        const view = [phase, seat, color].join('/');
        if (phone.view === view) { continue; }
        this.steer(phone);
        phone.view = view;
        phone.phase = phase;
        phone.seat = seat;
        phone.action = 'menu.' + (++this.revision);
        try {
            this.host.view(phone.id, this.makeView(phone, color));
        } catch {
            this.fail();
            return;
        }
    }
    this.update();
};

PhoneControls.prototype.makeView = function(phone, color)
{
    const { surface, column, row, lcd, keys } = this.layout;
    const { phase, label, seat, action } = phone;
    const menu = { lobby: 'Ready', ready: 'Not ready', results: 'Rematch' };
    const hint = {
        waiting: 'Choose a local player on the shared screen',
        lobby: 'Ready up to start',
        ready: 'Ready · waiting for everyone',
        play: 'Hold to turn · release to go straight',
        between: 'Waiting for the next round',
        results: 'Return to the room, then ready up again'
    };
    const parts = [lcd({
        title: 'Curvytron',
        text: seat ? seat + ' · ' + label : label,
        sub: hint[phase],
        size: 132
    })];
    if (phase === 'play') {
        parts.push(row([
            keys([{ id: 'left', label: 'Left', button: 0, color }], { shape: 'tile' }),
            keys([{ id: 'right', label: 'Right', button: 1, color }], { shape: 'tile' })
        ]));
    } else if (menu[phase]) {
        parts.push(keys([{ id: 'menu-action', label: menu[phase], event: action, color }], { shape: 'tile' }));
    }
    return surface({ id: 'curvytron/' + action, root: column(parts), accent: color });
};
