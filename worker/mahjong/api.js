// 麻雀の部屋の入口。/api/mahjong/ で始まる URL を受け、確認を通ったものだけを部屋（room.js）に渡す。
//
//   GET  /api/mahjong/session  部屋が開いているかと、入室しているときの名前
//   POST /api/mahjong/login    入室する（JSON: name, password）
//   POST /api/mahjong/logout   この端末の入室を取り消す
//   GET  /api/mahjong/ws       対局の通信（WebSocket）
//
// 安全のための決まりごと
// - 部屋のパスワードは秘密の値 MAHJONG_PASSWORD。登録されていないか短すぎるときは、誰も入れない
// - 入室した人には推測できない乱数の印（token）を Cookie で渡す。ページのプログラムからは読めない（HttpOnly）
// - 入室していない人には、対局の内容も参加者の名前も返さない

import { INVALID, isFromThisSite, json, networkOf, readJson } from '../http.js';
import { cleanLabel } from '../rules.js';
import { NAME_MAX, PASSWORD_MAX, SESSION_SECONDS } from './limits.js';

const MAX_REQUEST_BYTES = 2 * 1024;
const COOKIE = 'mahjong_session';

/**
 * @param {Request} request
 * @param {any} env
 * @param {URL} url
 */
export async function handleMahjong(request, env, url) {
	const handlers = {
		'/api/mahjong/session': { GET: getSession },
		'/api/mahjong/login': { POST: login },
		'/api/mahjong/logout': { POST: logout },
		'/api/mahjong/ws': { GET: openSocket },
	}[url.pathname];
	if (!handlers) return json({ error: '見つかりません' }, 404);
	const handler = handlers[request.method];
	if (!handler) return json({ error: 'この操作はできません' }, 405, { Allow: Object.keys(handlers).join(', ') });
	if (!env.MAHJONG || !env.SITE_ORIGIN) return json({ error: '部屋はまだ開いていません' }, 503);
	try {
		return await handler(request, env);
	} catch (err) {
		console.error('mahjong API failed:', err instanceof Error ? err.message : String(err));
		return json({ error: 'エラーが発生しました。時間をおいてもう一度お試しください' }, 500);
	}
}

/** 部屋は 1 つだけなので、いつも同じ名前で呼び出す */
const roomOf = (env) => env.MAHJONG.getByName('main', { locationHint: 'apac' });

async function getSession(request, env) {
	return json(await roomOf(env).status(tokenOf(request)));
}

async function login(request, env) {
	if (!isFromThisSite(request, env)) return json({ error: '送信元が正しくありません' }, 403);
	const { data, refusal } = await readJson(request, MAX_REQUEST_BYTES);
	if (refusal) return refusal;
	const { name: rawName, password } = data;
	if (typeof rawName !== 'string' || typeof password !== 'string' || password.length > PASSWORD_MAX) {
		return json({ error: INVALID }, 400);
	}
	const name = cleanLabel(rawName, NAME_MAX);
	if (name.error !== undefined) return json({ error: name.error }, 400);
	if (name.value === '') return json({ error: '名前を入力してください' }, 400);

	const network = networkOf(request.headers.get('CF-Connecting-IP') ?? '');
	const result = await roomOf(env).login({ name: name.value, password, network });
	if (result.error !== undefined) return json({ error: result.error }, result.status);
	return json({ name: name.value }, 200, { 'Set-Cookie': cookie(env, result.token, SESSION_SECONDS) });
}

async function logout(request, env) {
	if (!isFromThisSite(request, env)) return json({ error: '送信元が正しくありません' }, 403);
	const token = tokenOf(request);
	if (token) await roomOf(env).logout(token);
	return json({}, 200, { 'Set-Cookie': cookie(env, '', 0) });
}

async function openSocket(request, env) {
	// WebSocket はほかのサイトのページからもつなげるので、送信元をここで必ず確かめる
	if (!isFromThisSite(request, env)) return json({ error: '送信元が正しくありません' }, 403);
	if ((request.headers.get('Upgrade') ?? '').toLowerCase() !== 'websocket') {
		return json({ error: 'この操作はできません' }, 426, { Upgrade: 'websocket' });
	}
	if (!tokenOf(request)) return json({ error: '入室していません' }, 401);
	return roomOf(env).fetch(request);
}

/** Cookie に入っている入室の印。形が正しくなければ空 */
export function tokenOf(request) {
	const cookies = request.headers.get('Cookie') ?? '';
	return new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})(?:;|$)`).exec(cookies)?.[1] ?? '';
}

function cookie(env, value, maxAge) {
	// 手元で http のまま試すときだけ Secure を外す（公開しているサイトは https）
	const secure = new URL(env.SITE_ORIGIN).protocol === 'https:' ? '; Secure' : '';
	return `${COOKIE}=${value}; Path=/api/mahjong; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`;
}
