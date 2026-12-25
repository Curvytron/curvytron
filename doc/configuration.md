## Configuration

To setup a custom configuration, duplicate `config.json.sample` to `config.json`:

    cp config.json.sample config.json

Details of `config.json`:

```json
{
    "port": 8020,
    "controllerPlusRelay": null,
    "googleAnalyticsId": null,
    "inspector": {
        "enabled": false,
        "host": "127.0.0.1",
        "port": 8086,
        "username": "root",
        "password": "root",
        "database": "curvytron"
    }
}
```

## Configuration reference

| Variable | Description | Default value | Type | Required |
| -------- | ----------- | ------------- | ---- | -------- |
| port | The port on which Curvytron server will run | 8020 | Number | Required |
| controllerPlusRelay | [Phone controls](#phone-controls) relay origin, read at build time | null | String | Optional |
| googleAnalyticsId | Google Analytics Identifier | null | String | Optional |

__Inspector:__

The inspector watch the server to provides statistics like:
* Total of played games
* Number of players per game
* Game duration
* CPU / Memory usage of the server
* ...

| Variable | Description | Default value | Type | Required |
| -------- | ----------- | ------------- | ---- | -------- |
| enabled | Enable/Disable the Inspector | false | Boolean | Required |
| host | InfluxDb host | 127.0.0.1 | String | Required |
| port | InfluxDb port | 8086 | Number | Required |
| username | InfluxDb username | root | String | Required |
| password | InfluxDb password | root | String | Required |
| database | InfluxDb database | curvytorn | String | Required |

## Phone controls

Off by default. A phone is an optional input device for a local player on
the shared screen. The game server and multiplayer messages stay the same.

### Enable for a local game

From a fresh Curvytron checkout with Node 24 or newer, use a separate
checkout for the SDK. No SDK install is needed for the build.

```sh
git clone --branch v0.40.0 --depth 1 https://github.com/controller-plus/sdk.git ../sdk
git -C ../sdk rev-parse HEAD  # e0f534255a4457a3ae4babc0a3939e61003eb775
npm ci
cp config.json.sample config.json
```

In `config.json`, set `"controllerPlusRelay": "https://controller.plus"` for
the external Controller+ service. To bind only to loopback for this test,
set `"port": { "host": "127.0.0.1", "port": 8020 }` (Node listen options).
You can specify another trusted, compatible HTTPS relay origin without a
path or trailing slash. HTTP is accepted only on loopback for local fixtures.

```sh
npm run build
npm start
```

Open http://127.0.0.1:8020/ on the shared screen. Create a room, pick a
name and color and click **I'm done**. Choose **Play by phone**, read the
disclosure and select **Connect**. Scan the QR in a phone browser or use
the code if offered. Match the **Phone** number and select **P1** on the
shared screen. Tap **Ready** on the phone to play solo. Hold **Left** or
**Right** to turn. Both or neither means straight. Rounds advance
automatically. **Rematch** returns the shared screen to the lobby after
the game. Ready up again to start.

Use **Add a local player** in the lobby for each additional seat. Leave the
usual bindings in place or use **Pair another phone**. Only the shared
screen can assign a phone. Release a binding with **Use local controls**
before changing seats. Up to 16 phones can share one relay room, including
reserved seats. This does not cap the game's local players. Spectators
cannot steer. There is no CPU opponent or pause in the original game.

Open **Phones** during a game to recover. A dropped phone goes neutral.
Return in the original phone tab during the relay reservation (normally five
minutes) to keep the assignment. Removing a phone frees its binding without
deleting the local player. **Disconnect all phones** closes the invitation.
Leaving the room or page also closes it. Rebuild with `controllerPlusRelay`
set to `null` to disable. Omit `web/js/controller-plus/` from the disabled
deployment if reusing a build directory.

### Code and trust

`scripts/build-html.js` verifies the license and the complete browser module
list against a pinned digest before copying them from `CONTROLLER_PLUS_SDK`
(default `../sdk`) to `web/js/controller-plus/`. Keep the SDK's LICENSE.md
and notices with the modules (All Blue LLC, Controller+ SDK Integration
License 0.1, source available). They have their own terms separate from
Curvytron's MIT license. The vendor loader imports only the local
`src/relay-host.mjs` and `src/surface.mjs` graphs after Connect. Serve
`.mjs` as JavaScript. No CDN, relay discovery, peer links or SDK gamepad
polling. If policy blocks the relay, keep the feature off.

Trust the configured relay to issue invitations, authenticate devices and
route views and input. It can see network and device metadata, the game
identifier, controller actions and private layouts (seat/device numbers,
color and control phase). A hosted phone page runs the provider's code.
The adapter sends no player names, game room names or passwords, chat,
scores, positions, profile data or marketing events. Treat links, codes
and QR images as private. Removing a phone leaves the invitation valid.
Disconnect all to revoke it. The host ignores seat claims from phones.

### Tests

`node --test test/phones.test.mjs` covers local routing and failure paths.
For the additional real SDK loopback relay test, install test dependencies
in the SDK checkout with `npm ci --prefix ../sdk` and run
`CONTROLLER_PLUS_SDK=../sdk node --test test/phones.test.mjs`.
This uses simulated SDK players and requires no hosted room.
