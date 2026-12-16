// コメント欄の API。/api/ で始まる URL だけがここに来る（wrangler.jsonc の assets.run_worker_first）。
// 記事などのページは今までどおりファイルを配るだけで、このプログラムは通らない。
//
//   GET  /api/comments?post=<記事名>  コメント一覧と、投稿を受け付けているか
//   POST /api/comments                 コメントを投稿する（JSON: post, name, body, token）
//
// 安全のための決まりごと
// - データベースへの命令は、値を後から渡す形（prepare + bind）だけで組み立てる。入力を SQL の文字列に混ぜない
// - コメントは JSON の文字列として返すだけで、HTML は組み立てない。表示側も textContent で文字として入れる
// - 秘密の値（Turnstile の秘密鍵、送信元の目印を作る鍵）がなければ投稿を受け付けない
// - ここから保存するコメントは常に訪問者のもの（owner = 0）。管理人のコメントは npm run comments -- post でだけ書ける
// - 新着コメントは、秘密の値 DISCORD_WEBHOOK_URL があれば Discord に知らせる（メンションはしない）。
//   知らせるだけで、削除などの操作は Discord からはできない

import { POST_ID_PATTERN, TURNSTILE_ACTION, cleanBody, cleanName, duplicateKey } from './rules.js';

/** 受け付ける送信内容の大きさの上限（バイト） */
const MAX_REQUEST_BYTES = 8 * 1024;
/** 一覧で返すコメントの数（新しいものから） */
const LIST_LIMIT = 200;
/** 同じ送信元から続けて投稿できるまでの間隔 */
const MIN_INTERVAL_MS = 60 * 1000;
/** 同じ送信元から 1 日（日本時間）に投稿できる数 */
const SENDER_DAILY_LIMIT = 10;
/** サイト全体で 1 日（日本時間）に受け付ける数 */
const SITE_DAILY_LIMIT = 100;
/** 同じ内容のコメントを受け付けない期間 */
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;
/** 送信元の目印と、削除したコメントの行を残す期間（連投の判定に使い終わったら消す） */
const SENDER_KEEP_MS = 2 * 24 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** 新着コメントの通知先として認める Discord の Webhook のホスト */
const DISCORD_HOSTS = new Set(['discord.com', 'discordapp.com', 'ptb.discord.com', 'canary.discord.com']);

const INVALID = '送信内容が正しくありません';

const API_HEADERS = {
	'Content-Type': 'application/json; charset=utf-8',
	'Cache-Control': 'no-store',
	'X-Content-Type-Options': 'nosniff',
	'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
	'Cross-Origin-Resource-Policy': 'same-origin',
	'Referrer-Policy': 'no-referrer',
};

// 連投の条件。?1 送信元の目印、?2 間隔の起点、?3 今日の 0 時、?4 内容の目印、?5 重複を見る期間の起点。
// サイト全体の上限は訪問者のコメントだけで数える（管理人のコメントの送信元と内容の目印は空なので、ほかの条件にも当たらない）
const LIMIT_CONDITIONS = `
	(SELECT value FROM settings WHERE key = 'posting') = 'open'
	AND NOT EXISTS (SELECT 1 FROM comments WHERE sender = ?1 AND created_at > ?2)
	AND (SELECT COUNT(*) FROM comments WHERE sender = ?1 AND created_at >= ?3) < ${SENDER_DAILY_LIMIT}
	AND (SELECT COUNT(*) FROM comments WHERE owner = 0 AND created_at >= ?3) < ${SITE_DAILY_LIMIT}
	AND NOT EXISTS (SELECT 1 FROM comments WHERE fingerprint = ?4 AND created_at > ?5)`;

// 条件を満たすときだけ保存する。確かめてから保存するまでの間に別の投稿が入って上限を超えることがないよう、
// 確認と保存を 1 つの SQL で行う（D1 は SQL を 1 つずつ順に実行する）
const INSERT_SQL = `
	INSERT INTO comments (post, name, body, created_at, sender, fingerprint, owner)
	SELECT ?6, ?7, ?8, ?9, ?1, ?4, 0
	WHERE ${LIMIT_CONDITIONS}
	RETURNING id, name, body, created_at, owner`;

// 保存できなかったときに、その理由を調べる
const STATE_SQL = `
	SELECT
		(SELECT value FROM settings WHERE key = 'posting') AS posting,
		EXISTS (SELECT 1 FROM comments WHERE sender = ?1 AND created_at > ?2) AS too_soon,
		(SELECT COUNT(*) FROM comments WHERE sender = ?1 AND created_at >= ?3) AS sender_today,
		(SELECT COUNT(*) FROM comments WHERE owner = 0 AND created_at >= ?3) AS site_today,
		EXISTS (SELECT 1 FROM comments WHERE fingerprint = ?4 AND created_at > ?5) AS duplicate`;

export default {
	async fetch(request, env, ctx) {
		const url = new URL(request.url);
		if (url.pathname === '/api/comments') {
			try {
				if (request.method === 'GET') return await listComments(url, env);
				if (request.method === 'POST') return await postComment(request, env, ctx);
				return json({ error: 'この操作はできません' }, 405, { Allow: 'GET, POST' });
			} catch (err) {
				console.error('comments API failed:', err instanceof Error ? err.message : String(err));
				return json({ error: 'エラーが発生しました。時間をおいてもう一度お試しください' }, 500);
			}
		}
		if (url.pathname.startsWith('/api/')) return json({ error: '見つかりません' }, 404);
		// それ以外はファイルの配信に任せる（当てはまるファイルがなければ、404.html を状態 404 で返す）
		return env.ASSETS.fetch(request);
	},
};

async function listComments(url, env) {
	const post = url.searchParams.get('post') ?? '';
	if (!POST_ID_PATTERN.test(post)) return json({ error: INVALID }, 400);

	const [setting, list] = await env.DB.batch([
		env.DB.prepare("SELECT value FROM settings WHERE key = 'posting'"),
		env.DB.prepare(
			'SELECT id, name, body, created_at, owner FROM comments WHERE post = ?1 AND deleted = 0 ORDER BY created_at DESC, id DESC LIMIT ?2',
		).bind(post, LIST_LIMIT),
	]);
	const open = isConfigured(env) && setting.results[0]?.value === 'open';
	return json({
		open,
		siteKey: open ? env.TURNSTILE_SITE_KEY : '',
		comments: list.results.reverse().map(toPublic),
	});
}

async function postComment(request, env, ctx) {
	if (!isConfigured(env)) return json({ error: '現在コメントを送信できません' }, 503);

	// 他のサイトのページからの送信を断る
	if (request.headers.get('Origin') !== new URL(env.SITE_ORIGIN).origin) {
		return json({ error: '送信元が正しくありません' }, 403);
	}
	const fetchSite = request.headers.get('Sec-Fetch-Site');
	if (fetchSite !== null && fetchSite !== 'same-origin') return json({ error: '送信元が正しくありません' }, 403);

	const contentType = (request.headers.get('Content-Type') ?? '').trim();
	if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(contentType)) return json({ error: INVALID }, 415);

	const text = await readBody(request, MAX_REQUEST_BYTES);
	if (text === null) return json({ error: '送信内容が大きすぎます' }, 413);
	let data;
	try {
		data = JSON.parse(text);
	} catch {
		return json({ error: INVALID }, 400);
	}
	if (data === null || typeof data !== 'object' || Array.isArray(data)) return json({ error: INVALID }, 400);

	const { post, token } = data;
	if (typeof post !== 'string' || !POST_ID_PATTERN.test(post)) return json({ error: INVALID }, 400);
	if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
		return json({ error: 'ロボットでないことの確認が済んでいません' }, 400);
	}
	const name = cleanName(data.name);
	if (name.error !== undefined) return json({ error: name.error }, 400);
	const body = cleanBody(data.body);
	if (body.error !== undefined) return json({ error: body.error }, 400);

	const page = await commentPage(env, request.url, post);
	if (!page) return json({ error: '記事が見つかりません' }, 404);

	// Turnstile の確認を通ったものだけがデータベースまで進む
	const ip = request.headers.get('CF-Connecting-IP') ?? '';
	if (!(await verifyTurnstile(env, token, ip))) {
		return json({ error: 'ロボットでないことの確認に失敗しました。もう一度お試しください' }, 403);
	}

	const now = Date.now();
	const dayStart = Math.floor((now + JST_OFFSET_MS) / DAY_MS) * DAY_MS - JST_OFFSET_MS;
	const limitParams = [
		await senderKey(env.SENDER_SECRET, ip, now),
		now - MIN_INTERVAL_MS,
		dayStart,
		await sha256Hex(duplicateKey(body.value)),
		now - DUPLICATE_WINDOW_MS,
	];

	const saved = await env.DB.prepare(INSERT_SQL)
		.bind(...limitParams, post, name.value, body.value, now)
		.first();
	if (!saved) {
		const state = await env.DB.prepare(STATE_SQL).bind(...limitParams).first();
		const refusal = refusalFor(state);
		return json({ error: refusal.error }, refusal.status);
	}

	ctx.waitUntil(cleanup(env, now));
	ctx.waitUntil(notifyDiscord(env, post, page.title, saved));
	return json({ comment: toPublic(saved) }, 201);
}

function refusalFor(state) {
	if (!state || state.posting !== 'open') return { status: 503, error: '現在コメントの受付を停止しています' };
	if (state.too_soon) return { status: 429, error: '続けて投稿できません。1分ほど待ってから送信してください' };
	if (state.sender_today >= SENDER_DAILY_LIMIT) {
		return { status: 429, error: `今日はこれ以上コメントできません（1日${SENDER_DAILY_LIMIT}件まで）` };
	}
	if (state.site_today >= SITE_DAILY_LIMIT) {
		return { status: 429, error: '今日はコメントの受付数が上限に達しました。明日またお試しください' };
	}
	if (state.duplicate) return { status: 409, error: '同じ内容のコメントが最近投稿されています' };
	// 確かめている間に状況が変わった
	return { status: 429, error: '短い間に送信が重なりました。少し待ってからもう一度お試しください' };
}

function isConfigured(env) {
	return Boolean(
		env.DB &&
			env.SITE_ORIGIN &&
			env.TURNSTILE_SITE_KEY &&
			env.TURNSTILE_SECRET_KEY &&
			typeof env.SENDER_SECRET === 'string' &&
			env.SENDER_SECRET.length >= 32,
	);
}

function toPublic(row) {
	return { id: row.id, name: row.name, body: row.body, createdAt: row.created_at, owner: row.owner === 1 };
}

/** 本文を上限まで読む。超えたら null */
async function readBody(request, limit) {
	const declared = Number(request.headers.get('Content-Length'));
	if (Number.isFinite(declared) && declared > limit) return null;
	if (!request.body) return '';
	const reader = request.body.getReader();
	const chunks = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.byteLength;
		if (size > limit) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		// UTF-8 として壊れている。空文字を返して JSON の読み取りで断る
		return '';
	}
}

/**
 * その記事のページに、この記事のコメント欄があるか（ビルドしたファイルを見る）。
 * あれば記事の題名（通知に使う）を返し、なければ null。
 * 記事一覧の 2 ページ目（/posts/2/）のような、記事ではないページには書き込ませない
 */
async function commentPage(env, requestUrl, post) {
	const res = await env.ASSETS.fetch(new Request(new URL(`/posts/${post}/`, requestUrl)));
	if (res.status !== 200) {
		await res.body?.cancel();
		return null;
	}
	// コメント欄（src/components/Comments.astro）に付けた data-post を探す。
	// post は英小文字・数字・-・_ だけなので、そのまま属性の値として探せる（正規表現にもそのまま入れられる）
	const html = await res.text();
	if (!html.includes(`data-post="${post}"`)) return null;
	// 通知に載せる題名は、data-post のすぐ後の data-title から読む（見つからなければ記事名）
	const match = new RegExp(`\\sdata-post="${post}"\\s+data-title="([^"]*)"`).exec(html);
	return { title: match ? decodeHtml(match[1]) : post };
}

const HTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** HTML の属性の値に書かれた文字参照（&#38; や &amp; など）を元の文字に戻す */
function decodeHtml(text) {
	return text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (whole, dec, hex, name) => {
		if (name) return HTML_ENTITIES[name.toLowerCase()];
		const code = dec ? Number(dec) : parseInt(hex, 16);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
	});
}

/**
 * 新しいコメントを Discord に知らせる（秘密の値 DISCORD_WEBHOOK_URL を登録したときだけ）。
 * @everyone などのメンションは働かせない。失敗してもコメントの投稿には影響しない
 */
async function notifyDiscord(env, post, title, saved) {
	try {
		const webhook = discordWebhook(env.DISCORD_WEBHOOK_URL);
		if (!webhook) return;
		const payload = {
			username: 'ブログのコメント',
			allowed_mentions: { parse: [] },
			embeds: [
				{
					title: truncate(`「${title}」に新しいコメント`, 256),
					url: `${new URL(env.SITE_ORIGIN).origin}/posts/${post}/#post-comments`,
					author: { name: saved.name },
					description: escapeMarkdown(saved.body),
					color: 0x2563eb,
					footer: { text: `#${saved.id}（消すとき: npm run comments -- delete ${saved.id}）` },
					timestamp: new Date(saved.created_at).toISOString(),
				},
			],
		};
		const res = await fetch(webhook, {
			method: 'POST',
			// User-Agent は Discord が求める形（DiscordBot (URL, 版)）にする
			headers: { 'Content-Type': 'application/json', 'User-Agent': `DiscordBot (${new URL(env.SITE_ORIGIN).origin}, 1.0)` },
			body: JSON.stringify(payload),
			signal: AbortSignal.timeout(10_000),
		});
		if (!res.ok) console.error(`discord notification failed: HTTP ${res.status}`);
		await res.body?.cancel();
	} catch (err) {
		// エラーの文に Webhook の URL（秘密の値）が入ることがあるので、種類だけを記録する
		console.error('discord notification failed:', err instanceof Error ? err.name : 'error');
	}
}

/** DISCORD_WEBHOOK_URL が Discord の Webhook の URL なら、その URL を返す。違えば null（ほかの宛先には送らない） */
function discordWebhook(value) {
	if (typeof value !== 'string' || value.trim() === '') return null;
	let url;
	try {
		url = new URL(value.trim());
	} catch {
		console.error('DISCORD_WEBHOOK_URL is not a URL');
		return null;
	}
	if (
		url.protocol !== 'https:' ||
		url.port !== '' ||
		url.username !== '' ||
		url.password !== '' ||
		!DISCORD_HOSTS.has(url.hostname) ||
		!/^\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]+\/?$/.test(url.pathname)
	) {
		console.error('DISCORD_WEBHOOK_URL is not a Discord webhook URL');
		return null;
	}
	return url.href;
}

/** Discord で書式として読まれる記号の前に \ を付け、書かれたとおりの文字で表示させる */
function escapeMarkdown(text) {
	return text.replace(/[\\`*_~|>#\-[\]()<]/g, '\\$&');
}

/** 長さの上限（文字数）に収める */
function truncate(text, max) {
	const chars = Array.from(text);
	return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}

async function verifyTurnstile(env, token, ip) {
	const form = new FormData();
	form.append('secret', env.TURNSTILE_SECRET_KEY);
	form.append('response', token);
	if (ip) form.append('remoteip', ip);
	let result;
	try {
		const res = await fetch(SITEVERIFY_URL, { method: 'POST', body: form, signal: AbortSignal.timeout(10_000) });
		if (!res.ok) return false;
		result = await res.json();
	} catch {
		return false;
	}
	if (!result || result.success !== true) return false;
	// テスト用の鍵での結果は、手元での動作確認（ALLOW_TURNSTILE_TEST_KEYS を設定したとき）でだけ認める
	if (result.metadata?.result_with_testing_key === true) return env.ALLOW_TURNSTILE_TEST_KEYS === 'true';
	return result.hostname === new URL(env.SITE_ORIGIN).hostname && result.action === TURNSTILE_ACTION;
}

const encoder = new TextEncoder();

const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * 送信元の目印。IP アドレスと日本時間の日付から鍵付きハッシュを作る。
 * IP アドレスそのものは保存せず、日付が変わると別の値になるので、日をまたいで同じ人を追うこともできない
 */
async function senderKey(secret, ip, now) {
	const day = new Date(now + JST_OFFSET_MS).toISOString().slice(0, 10);
	const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
		'sign',
	]);
	const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(`${day}|${networkOf(ip)}`));
	return toHex(new Uint8Array(mac, 0, 16));
}

/** IPv6 は末尾を利用者が自由に変えられるので、先頭 64 ビットごとにまとめる */
function networkOf(ip) {
	if (!ip.includes(':')) return ip;
	const halves = ip.toLowerCase().split('::');
	if (halves.length > 2) return ip;
	const head = halves[0] ? halves[0].split(':') : [];
	const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
	const fill = 8 - head.length - tail.length;
	if (halves.length === 2 ? fill < 1 : fill !== 0) return ip;
	const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...tail];
	if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return ip;
	return `${groups
		.slice(0, 4)
		.map((g) => g.padStart(4, '0'))
		.join(':')}::/64`;
}

async function sha256Hex(text) {
	const digest = await crypto.subtle.digest('SHA-256', encoder.encode(text));
	return toHex(new Uint8Array(digest, 0, 16));
}

/** 使い終わった送信元の目印と、削除済みの行を片付ける（投稿のたびに裏で行う） */
async function cleanup(env, now) {
	const before = now - SENDER_KEEP_MS;
	try {
		await env.DB.batch([
			env.DB.prepare("UPDATE comments SET sender = '' WHERE sender > '' AND created_at < ?1").bind(before),
			env.DB.prepare('DELETE FROM comments WHERE deleted = 1 AND created_at < ?1').bind(before),
		]);
	} catch (err) {
		console.error('comments cleanup failed:', err instanceof Error ? err.message : String(err));
	}
}

function json(data, status = 200, extraHeaders = {}) {
	return new Response(JSON.stringify(data), { status, headers: { ...API_HEADERS, ...extraHeaders } });
}
