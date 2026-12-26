// 麻雀の部屋を、このパソコンの中だけで動かして試す（npm run mahjong）。
// 公開しているサイトには何もしない（インターネットからもつながらない）。
// 1 人なら、公開している部屋と同じように、空席に BOT を入れて打つ。何人かで入るときは、
// 別々のブラウザー（ふつうの窓・シークレットの窓・Edge など）を使う（1 つのブラウザーで 1 人になるため）。
//
// 終わるときは Ctrl+C。データは .wrangler/mahjong-local/ に置き、起動するたびに空から始める

import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const dataDir = path.join(root, '.wrangler', 'mahjong-local');

const PORT = 8787;
const ORIGIN = `http://localhost:${PORT}`;
// このパソコンの中だけで使う。公開する部屋のパスワードは wrangler secret put で登録する
const PASSWORD = 'local-test';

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
		const session = await fetch(`${ORIGIN}/api/mahjong/session`)
			.then((res) => res.json())
			.catch(() => null);
		if (session?.open) return true;
		await sleep(300);
	}
	return false;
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
console.log(`
準備ができました。

  開くページ  ${ORIGIN}/mahjong/
  パスワード  ${PASSWORD}

名前とパスワードを入れて入室し、「席に着く」→ 空席の「BOTを入れる」→「準備する」で始まります。
五等サンマ・ラグナ麻雀・麻雀jewel のどれで打つかは、「準備する」を押す前に部屋の中で選べます。
終わるときは、ここで Ctrl+C を押してください。`);

child.on('exit', () => {
	console.error(`部屋が止まりました\n\n${readLog()}`);
	stop(1);
});
