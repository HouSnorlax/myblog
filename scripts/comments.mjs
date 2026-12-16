// コメントの管理。Cloudflare 上のデータベースを、自分のログインで直接操作する
// （サイトに管理画面は作っていないので、ほかの人が削除や管理人としての投稿を行う入口はない）。
// 初めて使う前に一度だけ `npx wrangler login` でログインしておく。
//
//   npm run comments                         最近のコメント（全記事・新しい順に30件）
//   npm run comments -- <記事名>              その記事のコメント（例: npm run comments -- 20261126）
//   npm run comments -- post <記事名> [本文]  管理人としてコメントする（本文を省くとその場で入力する。確認あり）
//   npm run comments -- delete <番号>...      コメントを削除する（確認あり。--yes で確認を省く）
//   npm run comments -- close                コメントの受付を止める（今あるコメントは表示されたまま）
//   npm run comments -- open                 受付を再開する
//   npm run comments -- status               受付中かどうかと件数
//
// --local を付けると、手元の試験用データベース（npx wrangler dev が使うもの）を操作する

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { OWNER_NAME, POST_ID_PATTERN, cleanBody } from '../worker/rules.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wranglerBin = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const blogDir = path.join(root, 'src', 'content', 'blog');

const args = process.argv.slice(2);
const local = args.includes('--local');
const skipConfirm = args.includes('--yes');
// --local と --yes 以外はそのまま使う（管理人のコメントの本文が - で始まっていてもよいように）
const [command, ...rest] = args.filter((arg) => arg !== '--local' && arg !== '--yes');

const ID_PATTERN = /^[1-9][0-9]{0,15}$/;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const COLUMNS = 'id, post, name, body, created_at, owner';
const BODY_EXAMPLE = 'npm run comments -- post 20261126 "コメントありがとうございます"';

const dateFormat = new Intl.DateTimeFormat('ja-JP', {
	timeZone: 'Asia/Tokyo',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit',
});

/**
 * SQL を 1 つ実行して結果の行を返す。
 * wrangler の d1 execute は値を後から渡せないので、SQL には決まった文字列と、形を確かめた番号・記事名と、
 * sqlText で 16 進数にした文字列だけを入れる
 */
function query(sql) {
	const result = spawnSync(
		process.execPath,
		[wranglerBin, 'd1', 'execute', 'DB', local ? '--local' : '--remote', '--json', '--command', sql],
		{
			cwd: root,
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'pipe'],
			env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
		},
	);
	if (result.error) throw result.error;
	let output;
	try {
		output = JSON.parse(result.stdout);
	} catch {
		output = undefined;
	}
	if (result.status !== 0 || !Array.isArray(output)) {
		console.error('データベースの操作に失敗しました。');
		const detail = output?.error?.text || result.stderr.trim() || result.stdout.trim();
		if (detail) console.error(detail.split('\n').slice(-10).join('\n'));
		if (!local) console.error('ログインしていなければ、先に npx wrangler login を実行してください。');
		process.exit(1);
	}
	return output[0]?.results ?? [];
}

/** 文字列を SQL に入れる形にする。16 進数で表すので、引用符などの記号があっても SQL の文として壊れない */
function sqlText(text) {
	return `CAST(X'${Buffer.from(text, 'utf8').toString('hex')}' AS TEXT)`;
}

/** 端末の表示を乱す文字（制御文字など）を除く */
function printable(text) {
	return String(text).replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === '\n' ? c : ''));
}

function oneLine(text, max = 80) {
	const chars = Array.from(printable(text).replace(/\s*\n\s*/g, ' / '));
	return chars.length > max ? `${chars.slice(0, max).join('')}…` : chars.join('');
}

function show(rows) {
	if (rows.length === 0) {
		console.log('コメントはありません。');
		return;
	}
	for (const row of rows) {
		const name = `${oneLine(row.name, 20)}${row.owner === 1 ? '【管理人】' : ''}`;
		console.log(`#${row.id}  ${dateFormat.format(new Date(row.created_at))}  記事: ${row.post}  名前: ${name}`);
		console.log(`    ${oneLine(row.body)}`);
	}
}

async function confirm(question) {
	if (skipConfirm) return true;
	if (!process.stdin.isTTY) {
		console.error('確認の入力ができません。確認を省くときは --yes を付けてください。');
		return false;
	}
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	// Ctrl+C や入力の終わりは「いいえ」として扱う
	const answer = await new Promise((resolve) => {
		rl.on('SIGINT', () => {
			process.stdout.write('\n');
			resolve('');
		});
		rl.on('close', () => resolve(''));
		rl.question(`${question} [y/N] `).then(resolve, () => resolve(''));
	});
	rl.close();
	return /^y(es)?$/i.test(answer.trim());
}

/** 記事のタイトル（frontmatter の title）。記事のファイルがなければ null */
function postTitle(post) {
	const file = path.join(blogDir, `${post}.md`);
	if (!existsSync(file)) return null;
	const match = readFileSync(file, 'utf8').match(/^title:[ \t]*(.*)$/m);
	return match ? match[1].trim().replace(/^(['"])(.*)\1$/, '$2') : '';
}

/** 本文をその場で入力してもらう。空の行で Enter を 2 回押すと終わる。Ctrl+C でやめたら null */
function readBodyFromTerminal() {
	console.log('本文を入力してください（改行できます）。');
	console.log('書き終えたら、空の行で Enter を 2 回押してください。やめるときは Ctrl+C を押します。');
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	const lines = [];
	return new Promise((resolve) => {
		let finished = false;
		const finish = (value) => {
			if (finished) return;
			finished = true;
			rl.close();
			resolve(value);
		};
		rl.on('line', (line) => {
			lines.push(line);
			const blank = line.trim() === '';
			// 本文の空の行は 1 つまでしか残らないので、2 つ続いたら入力の終わりとみなす
			if (blank && lines.length >= 2 && lines[lines.length - 2].trim() === '') {
				finish(lines.join('\n'));
				return;
			}
			rl.setPrompt(blank ? '（もう一度 Enter で入力を終えます）> ' : '> ');
			rl.prompt();
		});
		rl.on('SIGINT', () => {
			process.stdout.write('\n');
			finish(null);
		});
		// 空の行で Ctrl+D を押したとき（入力の終わり）も終える
		rl.on('close', () => finish(lines.join('\n')));
		rl.setPrompt('> ');
		rl.prompt();
	});
}

/** 管理人としてコメントする。名前は OWNER_NAME で、記事のページでは「管理人」の印が付く */
async function postAsOwner([post, ...words]) {
	if (post === undefined || !POST_ID_PATTERN.test(post)) {
		console.error(`記事名を指定してください（例: ${BODY_EXAMPLE}）`);
		process.exit(1);
	}
	const title = postTitle(post);
	if (title === null) {
		console.error(`記事が見つかりません（src/content/blog/${post}.md がありません）`);
		process.exit(1);
	}
	let raw;
	if (words.length > 0) {
		raw = words.join(' ');
	} else if (process.stdin.isTTY) {
		raw = await readBodyFromTerminal();
		if (raw === null) {
			console.log('投稿しませんでした。');
			return;
		}
	} else {
		console.error(`本文を指定してください（例: ${BODY_EXAMPLE}）`);
		process.exit(1);
	}
	// 訪問者と同じルールで整える。ただし URL は書ける（リンクにはならず、文字のまま表示される）
	const body = cleanBody(raw, { allowLinks: true });
	if (body.error !== undefined) {
		console.error(body.error);
		process.exit(1);
	}

	console.log('');
	console.log(`記事「${printable(title)}」（${post}）に、管理人としてコメントします。`);
	console.log(`  名前: ${OWNER_NAME}【管理人】`);
	for (const line of body.value.split('\n')) console.log(`  | ${printable(line)}`);
	if (!(await confirm('この内容で投稿しますか？'))) {
		console.log('投稿しませんでした。');
		return;
	}
	const [saved] = query(
		'INSERT INTO comments (post, name, body, created_at, owner)' +
			` VALUES ('${post}', ${sqlText(OWNER_NAME)}, ${sqlText(body.value)}, ${Date.now()}, 1) RETURNING id`,
	);
	console.log(`${saved?.id ? `#${saved.id} として` : ''}投稿しました。記事のページを再読み込みすると表示されます。`);
}

async function remove(idArgs) {
	if (idArgs.length === 0 || !idArgs.every((id) => ID_PATTERN.test(id))) {
		console.error('削除するコメントの番号を指定してください（例: npm run comments -- delete 12 13）');
		process.exit(1);
	}
	const ids = [...new Set(idArgs)];
	const rows = query(`SELECT ${COLUMNS} FROM comments WHERE deleted = 0 AND id IN (${ids.join(', ')}) ORDER BY id`);
	const found = rows.map((row) => row.id).filter((id) => Number.isSafeInteger(id));
	const missing = ids.filter((id) => !found.includes(Number(id)));
	if (missing.length > 0) console.log(`見つからない番号（違う番号か、削除済み）: ${missing.join(', ')}`);
	if (found.length === 0) return;
	show(rows);
	if (!(await confirm(`この ${found.length} 件を削除しますか？`))) {
		console.log('削除しませんでした。');
		return;
	}
	// 名前と本文を消して削除済みにする。行そのものは連投の判定のため 2 日間残り、その後自動で消える
	query(`UPDATE comments SET name = '', body = '', deleted = 1 WHERE deleted = 0 AND id IN (${found.join(', ')})`);
	console.log(`${found.length} 件を削除しました。記事のページを再読み込みすると消えています。`);
}

function setPosting(state) {
	query(
		`INSERT INTO settings (key, value) VALUES ('posting', '${state}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
	);
	console.log(state === 'open' ? 'コメントの受付を再開しました。' : 'コメントの受付を止めました（今あるコメントは表示されたままです）。');
}

function status() {
	const now = Date.now();
	const dayStart = Math.floor((now + JST_OFFSET_MS) / DAY_MS) * DAY_MS - JST_OFFSET_MS;
	const [row] = query(
		`SELECT (SELECT value FROM settings WHERE key = 'posting') AS posting,` +
			` (SELECT COUNT(*) FROM comments WHERE deleted = 0) AS total,` +
			` (SELECT COUNT(*) FROM comments WHERE owner = 0 AND created_at >= ${dayStart}) AS today`,
	);
	console.log(`受付: ${row?.posting === 'open' ? '受付中' : '停止中'}`);
	console.log(`コメント: ${row?.total ?? 0} 件（今日の訪問者からの投稿 ${row?.today ?? 0} 件。削除したものも含む）`);
}

function help() {
	console.log(`使い方:
  npm run comments                         最近のコメント（全記事・新しい順に30件）
  npm run comments -- <記事名>              その記事のコメント
  npm run comments -- post <記事名> [本文]  管理人としてコメントする（本文を省くとその場で入力。改行もできる）
  npm run comments -- delete <番号>...      コメントを削除する（--yes で確認を省く）
  npm run comments -- close                コメントの受付を止める（管理人のコメントは止めても書ける）
  npm run comments -- open                 受付を再開する
  npm run comments -- status               受付中かどうかと件数
  （--local を付けると手元の試験用データベースを操作する）`);
}

switch (command) {
	case undefined:
		show(query(`SELECT ${COLUMNS} FROM comments WHERE deleted = 0 ORDER BY id DESC LIMIT 30`));
		break;
	case 'post':
		await postAsOwner(rest);
		break;
	case 'delete':
		await remove(rest);
		break;
	case 'close':
		setPosting('closed');
		break;
	case 'open':
		setPosting('open');
		break;
	case 'status':
		status();
		break;
	case 'help':
	case '--help':
	case '-h':
		help();
		break;
	default:
		if (rest.length === 0 && POST_ID_PATTERN.test(command) && !command.startsWith('-')) {
			show(query(`SELECT ${COLUMNS} FROM comments WHERE deleted = 0 AND post = '${command}' ORDER BY id`));
		} else {
			help();
			process.exit(1);
		}
}
