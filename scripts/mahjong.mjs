// 麻雀の部屋を、このパソコンの中だけで動かして試す。相手役のボットが 2 人入るので、1 人でも打てる。
// 公開しているサイトには何もしない（インターネットからもつながらない）。
//
//   npm run mahjong          ボット 2 人と打つ
//   npm run mahjong -- 0     ボットなし。別々のブラウザー（ふつうの窓・シークレットの窓・Edge など）で 3 人分入る
//
// 終わるときは Ctrl+C。データは .wrangler/mahjong-local/ に置き、起動するたびに空から始める

import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isHonor, isYaochu, kindOf, numberOf, suitOf } from '../worker/mahjong/tiles.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const dataDir = path.join(root, '.wrangler', 'mahjong-local');

const PORT = 8787;
const ORIGIN = `http://localhost:${PORT}`;
const API = `${ORIGIN}/api/mahjong`;
// このパソコンの中だけで使う。公開する部屋のパスワードは wrangler secret put で登録する
const PASSWORD = 'local-test';
const BOT_NAMES = ['ボットA', 'ボットB'];

const [countText = String(BOT_NAMES.length), ...extra] = process.argv.slice(2);
if (!/^[0-2]$/.test(countText) || extra.length > 0) {
	console.error('ボットの人数を 0〜2 で指定してください（例: npm run mahjong -- 0）');
	process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------- 部屋

function startRoom() {
	rmSync(dataDir, { recursive: true, force: true });
	const vars = { SITE_ORIGIN: ORIGIN, MAHJONG_PASSWORD: PASSWORD };
	const child = spawn(
		process.execPath,
		[
			wranglerBin,
			'dev',
			...['--port', String(PORT), '--ip', '127.0.0.1', '--persist-to', dataDir, '--show-interactive-dev-session=false'],
			...Object.entries(vars).flatMap(([name, value]) => ['--var', `${name}:${value}`]),
		],
		{ cwd: root, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } },
	);
	let log = '';
	for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (log = (log + data).slice(-5000)));
	return { child, readLog: () => log };
}

/** 部屋が開くまで待つ。先に wrangler が止まったら false */
async function waitUntilOpen(child) {
	while (child.exitCode === null) {
		const session = await fetch(`${API}/session`)
			.then((res) => res.json())
			.catch(() => null);
		if (session?.open) return true;
		await sleep(300);
	}
	return false;
}

// ---------------------------------------------------------------- ボット

async function joinBot(name) {
	const res = await fetch(`${API}/login`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
		body: JSON.stringify({ name, password: PASSWORD }),
	});
	if (!res.ok) throw new Error(`${name}が入室できません（${res.status}）`);
	const cookie = res.headers.get('Set-Cookie').split(';')[0];
	const socket = new WebSocket(API.replace('http', 'ws') + '/ws', { headers: { Cookie: cookie, Origin: ORIGIN } });
	const send = (message) => socket.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message));
	setInterval(() => socket.readyState === WebSocket.OPEN && socket.send('ping'), 20_000);

	let latest = 0;
	socket.addEventListener('message', async ({ data }) => {
		if (data === 'pong') return;
		const state = JSON.parse(data);
		if (state.type !== 'state') return;
		const turn = ++latest;
		// 人が打つくらいの間を空ける。その間に状況が変わったら、新しいほうだけに答える
		await sleep(state.game?.phase === 'result' ? 1500 : 700);
		if (turn !== latest) return;
		if (!state.game) {
			if (state.seat === null) send({ type: 'join' });
			else if (!state.seats[state.seat].ready) send({ type: 'ready', value: true, rule: state.rule });
		} else if (state.aborting && !state.aborting.agreed.includes(state.seat)) {
			send({ type: 'abort', value: true });
		} else if (state.game.me?.actions.length > 0) {
			send({ type: 'act', version: state.version, action: choose(state.game.me) });
		}
	});
}

/** アガれるならアガり、リーチできるならする。鳴かずに、つながりの一番弱い牌から切る */
function choose({ actions, tiles, drawn, riichiWaits }) {
	for (const action of ['roll', 'ok', 'tsumo', 'ron', 'nuki', 'pass']) if (actions.includes(action)) return action;
	const bestTile = (prefix, score) =>
		actions
			.filter((action) => action.startsWith(prefix))
			.map((action) => Number(action.slice(prefix.length)))
			.sort((a, b) => score(b) - score(a))[0];

	const left = (id) => riichiWaits[id].reduce((sum, wait) => sum + wait.left, 0);
	const riichi = bestTile('riichi:', left);
	if (riichi !== undefined && left(riichi) > 0) {
		// ラグナ立直は、待ちが多く残っているときだけ
		const ragna = `ragna:${riichi}`;
		return left(riichi) >= 5 && actions.includes(ragna) ? ragna : `riichi:${riichi}`;
	}
	const held = [...tiles, drawn].filter((id) => id !== null);
	return `discard:${bestTile('discard:', (id) => -connection(id, held))}`;
}

/** 手牌の中での、ほかの牌とのつながりの強さ */
function connection(id, held) {
	const kind = kindOf(id);
	let value = isHonor(kind) ? 0 : isYaochu(kind) ? 0.2 : 0.5;
	for (const other of held) {
		if (other === id) continue;
		if (kindOf(other) === kind) value += 3;
		else if (!isHonor(kind) && suitOf(kind) !== 'm' && suitOf(kindOf(other)) === suitOf(kind)) {
			value += { 1: 2, 2: 1 }[Math.abs(numberOf(kindOf(other)) - numberOf(kind))] ?? 0;
		}
	}
	return value;
}

// ---------------------------------------------------------------- 起動と終了

const isPortUsed = await fetch(ORIGIN).then(
	() => true,
	() => false,
);
if (isPortUsed) {
	console.error(`ポート ${PORT} をほかのプログラムが使っています。それを止めてから、もう一度お試しください`);
	process.exit(1);
}
console.log('麻雀の部屋を準備しています…');
const { child, readLog } = startRoom();
const stop = (code) => {
	// wrangler が起動したプログラムも残さず止める
	if (child.exitCode === null) {
		if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
		else child.kill();
	}
	process.exit(code);
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => stop(0));

if (!(await waitUntilOpen(child))) {
	console.error(`部屋を開けませんでした\n\n${readLog()}`);
	stop(1);
}
for (const name of BOT_NAMES.slice(0, Number(countText))) await joinBot(name);
console.log(`
準備ができました。

  開くページ  ${ORIGIN}/mahjong/
  パスワード  ${PASSWORD}

${countText === '0' ? '3 人分の席に着いて「準備する」を押すと始まります。' : '名前とパスワードを入れて入室し、「席に着く」→「準備する」で始まります。'}
五等サンマかラグナ麻雀かは、「準備する」を押す前に部屋の中で選べます。
終わるときは、ここで Ctrl+C を押してください。`);

child.on('exit', () => {
	console.error(`部屋が止まりました\n\n${readLog()}`);
	stop(1);
});
