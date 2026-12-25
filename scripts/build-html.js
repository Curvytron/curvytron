import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
const src = join(root, 'src/client/views/index.html');
const dest = join(root, 'web/index.html');

// Read the build config to decide which optional integrations to wire in.
// Prefer the local (gitignored) config.json, fall back to the tracked sample,
// and degrade gracefully to "everything off" if neither is readable.
function loadConfig() {
    for (const file of ['config.json', 'config.json.sample']) {
        try {
            return JSON.parse(readFileSync(join(root, file), 'utf8'));
        } catch {
            // Try the next candidate.
        }
    }
    return {};
}

const config = loadConfig();

// Umami analytics: only emit the script when both endpoint and site id are set.
function analyticsSnippet({ umami }) {
    if (umami && umami.src && umami.websiteId) {
        return `<script defer src="${umami.src}" data-website-id="${umami.websiteId}" data-performance="true"></script>`;
    }
    return '';
}

// "Try Curvytron 2" promo banner: only emit the link when a URL is configured.
function curvytron2Snippet({ curvytron2 }) {
    if (curvytron2) {
        return `<a href="${curvytron2}" title="Try Curvytron 2!" class="curvytron2"><span>Try</span>Curvytron 2</a>`;
    }
    return '';
}

// Optional local SDK distribution. Only the two browser entry points and their
// imports from controller-plus/sdk v0.40.0 (e0f5342), plus the license.
function phoneConfig({ controllerPlusRelay }) {
    if (!controllerPlusRelay) return '';
    const relay = new URL(controllerPlusRelay);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(relay.hostname);
    if (relay.origin !== controllerPlusRelay || !(relay.protocol === 'https:' || (local && relay.protocol === 'http:'))) {
        throw new Error('controllerPlusRelay must be an HTTPS origin (HTTP allowed on loopback)');
    }

    const modules = [
        'client', 'connection-info', 'controls', 'feedback-cues', 'feedback', 'instruments',
        'motion-compatibility', 'output', 'peer', 'player-connection', 'players', 'protocol',
        'relay-host', 'relays', 'remote-aim', 'remote-center', 'remote-hand', 'remote',
        'surface-patches', 'surface', 'timing', 'wire',
    ];
    const sdk = resolve(root, process.env.CONTROLLER_PLUS_SDK || '../sdk');
    const files = ['LICENSE.md', ...modules.map(name => 'src/' + name + '.mjs')];
    const sources = files.map(file => readFileSync(join(sdk, file)));
    const hash = createHash('sha256');
    for (const source of sources) hash.update(createHash('sha256').update(source).digest());
    if (hash.digest('hex') !== '508c1576c8c24ac476756406ed377fbfe5120f7750c262410a606a7fcda9d408') {
        throw new Error('Expected Controller+ SDK v0.40.0 with original notices and LF line endings');
    }

    const dir = join(root, 'web/js/controller-plus');
    mkdirSync(join(dir, 'src'), { recursive: true });
    files.forEach((file, i) => writeFileSync(join(dir, file), sources[i]));
    return `<meta name="controller-plus" content="${relay.origin}">`;
}

mkdirSync(join(root, 'web'), { recursive: true });

const html = readFileSync(src, 'utf8')
    .replace('<!-- Phone controls -->', phoneConfig(config))
    .replace('<!-- Analytics -->', analyticsSnippet(config))
    .replace('<!-- Curvytron2 -->', curvytron2Snippet(config));

writeFileSync(dest, html);
console.log('HTML built → web/index.html');
