// 麻雀の部屋の本体（Durable Object）。部屋は 1 つで、対局の状態をここだけが持つ。
// 参加者とは WebSocket で通信し、操作が 1 つ届くたびに保存してから、全員の画面を新しくする。
//
// - 山とほかの人の手牌は送らない。1 人ずつ、その人に見えてよいものだけを組み立てて送る（view.js）
// - 誰も操作していない間は、接続を保ったままメモリーから降ろされる（WebSocket Hibernation）。
//   メモリーの内容はそのとき消えるので、消えて困るものは必ず ctx.storage に保存する

import { DurableObject } from 'cloudflare:workers';
import { hmac, json, toHex } from '../http.js';
import { tokenOf } from './api.js';
import { PASSWORD_MAX, PASSWORD_MIN, SESSION_SECONDS } from './limits.js';
import { createTable, handle, tableView, tidySeats } from './table.js';

/** 卓を保存する名前。保存する内容の形を変えたら番号を上げる（進行中の対局と成績は消える） */
const TABLE_KEY = 'table:2';

// パスワードの間違いの上限。同じ送信元からは 10 分に 5 回、全体では 1 時間に 100 回まで
const SENDER_TRIES = 5;
const SENDER_WINDOW_MS = 10 * 60 * 1000;
const TOTAL_TRIES = 100;
const TOTAL_WINDOW_MS = 60 * 60 * 1000;
const MAX_SESSIONS = 50;

const MAX_MESSAGE_CHARS = 500;
/** 1 つの画面から 10 秒間に受け付ける操作の数 */
const MESSAGES_PER_WINDOW = 40;
const MESSAGE_WINDOW_MS = 10 * 1000;
const MAX_SOCKETS = 20;
const MAX_SOCKETS_PER_MEMBER = 3;

// 画面は 20 秒ごとに ping を送る。しばらく届かなければ、切れたものとして扱う
// （隠れたタブでは 1 分に 1 回まで減るので、それより長くする）
const STALE_MS = 100 * 1000;
const CHECK_INTERVAL_MS = 30 * 1000;

export class MahjongRoom extends DurableObject {
	/** 画面ごとの、最近の操作の数 */
	#traffic = new WeakMap();
	/** その人の画面が、1 つでもつながっているか */
	#isOnline = (id) => this.#openSockets(id).length > 0;

	constructor(ctx, env) {
		super(ctx, env);
		// ping には、メモリーに戻さずに自動で答える
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
		this.table = this.#loadTable();
	}

	#loadTable() {
		return this.ctx.storage.kv.get(TABLE_KEY) ?? createTable();
	}

	// ---------------------------------------------------------------- 入室（api.js から呼ばれる）

	/** 部屋が開いているかと、入室しているときの名前 */
	async status(token) {
		const member = await this.#memberOf(token);
		return { open: this.#password() !== '', name: member?.name ?? null };
	}

	/**
	 * パスワードを確かめて、入室の印を渡す
	 * @param {{ name: string, password: string, network: string }} request
	 * @returns {Promise<{ token: string, error?: undefined } | { error: string, status: number }>}
	 */
	async login({ name, password, network }) {
		const secret = this.#password();
		if (!secret) return { status: 503, error: '部屋はまだ開いていません' };
		// 送信元は、部屋ごとの乱数を混ぜたハッシュだけを残す（IP アドレスは保存しない）
		const sender = toHex(await hmac(this.#salt(), network)).slice(0, 32);

		// 確かめる前に 1 回と数える。ここから保存までは途中で割り込まれないので、
		// 同時に送っても上限を超えて試すことはできない
		const now = Date.now();
		const tries = this.#tries(now);
		const own = tries.filter((t) => t.sender === sender && t.at > now - SENDER_WINDOW_MS);
		if (own.length >= SENDER_TRIES || tries.length >= TOTAL_TRIES) {
			return { status: 429, error: 'パスワードの間違いが続いたため、しばらく入室できません。時間をおいてお試しください' };
		}
		this.ctx.storage.kv.put('tries', [...tries, { sender, at: now }]);

		if (!(await sameText(normalizePassword(password), secret))) return { status: 403, error: 'パスワードが違います' };

		const token = randomHex(32);
		const key = await this.#sessionKey(token);
		this.ctx.storage.kv.put(
			'tries',
			this.#tries(now).filter((t) => t.sender !== sender),
		);
		const sessions = Object.entries(this.#sessions()).filter(([, s]) => s.expires > now);
		sessions.push([key, { id: randomHex(8), name, expires: now + SESSION_SECONDS * 1000 }]);
		sessions.sort((a, b) => a[1].expires - b[1].expires);
		this.ctx.storage.kv.put('sessions', Object.fromEntries(sessions.slice(-MAX_SESSIONS)));
		return { token };
	}

	async logout(token) {
		const member = await this.#memberOf(token);
		if (!member) return;
		const key = await this.#sessionKey(token);
		const { [key]: _, ...rest } = this.#sessions();
		this.ctx.storage.kv.put('sessions', rest);
		// 対局中なら席は残る（ほかの人が引き継げる）
		this.#receive(member, { type: 'leave' });
		for (const ws of this.ctx.getWebSockets(member.id)) ws.close(4001, 'logout');
		this.#presenceChanged();
	}

	/** 部屋のパスワード。使えないとき（登録されていない・短すぎる・長すぎる）は空 */
	#password() {
		const { MAHJONG_PASSWORD: raw } = this.env;
		if (typeof raw !== 'string') return '';
		const password = normalizePassword(raw);
		return password.length >= PASSWORD_MIN && password.length <= PASSWORD_MAX ? password : '';
	}

	#salt() {
		const { kv } = this.ctx.storage;
		const saved = kv.get('salt');
		if (saved) return saved;
		const salt = randomHex(32);
		kv.put('salt', salt);
		return salt;
	}

	/** 最近のパスワードの間違い */
	#tries(now) {
		return (this.ctx.storage.kv.get('tries') ?? []).filter((t) => t.at > now - TOTAL_WINDOW_MS);
	}

	#sessions() {
		return this.ctx.storage.kv.get('sessions') ?? {};
	}

	/**
	 * 入室の印を保存するときの名前。印そのものは保存しない。
	 * パスワードを鍵にしているので、パスワードを変えると、それまでの入室はすべて無効になる
	 */
	#sessionKey(token) {
		return hmac(this.#password(), `session ${token}`).then(toHex);
	}

	/** @returns {Promise<{ id: string, name: string } | null>} */
	async #memberOf(token) {
		if (!token || !this.#password()) return null;
		const session = this.#sessions()[await this.#sessionKey(token)];
		return session && session.expires > Date.now() ? { id: session.id, name: session.name } : null;
	}

	// ---------------------------------------------------------------- 通信

	/** WebSocket の接続（api.js で送信元を確かめてある） */
	async fetch(request) {
		const member = await this.#memberOf(tokenOf(request));
		if (!member) return json({ error: '入室していません' }, 401);

		// 同じ人の画面が多すぎたら、古いものから閉じる
		const own = this.#openSockets(member.id).sort((a, b) => sinceOf(b) - sinceOf(a));
		for (const ws of own.slice(MAX_SOCKETS_PER_MEMBER - 1)) ws.close(4002, 'too many');
		if (this.#openSockets().length >= MAX_SOCKETS) return json({ error: '部屋がいっぱいです' }, 503);

		const { 0: client, 1: server } = new WebSocketPair();
		this.ctx.acceptWebSocket(server, [member.id]);
		server.serializeAttachment({ member, since: Date.now() });
		this.#presenceChanged();
		if ((await this.ctx.storage.getAlarm()) === null) {
			await this.ctx.storage.setAlarm(Date.now() + CHECK_INTERVAL_MS);
		}
		return new Response(null, { status: 101, webSocket: client });
	}

	webSocketMessage(ws, data) {
		const { member } = ws.deserializeAttachment();
		if (this.#isFlooding(ws)) {
			ws.close(1008, 'too many messages');
			this.#presenceChanged();
			return;
		}
		const message = parseMessage(data);
		const refusal = message ? this.#receive(member, message) : '不明な操作です';
		if (refusal) ws.send(JSON.stringify({ type: 'refused', reason: refusal }));
	}

	webSocketClose(ws, code, reason) {
		// 1004〜1006 と 1015 は、こちらから送れない番号
		if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) ws.close(code, reason);
		else ws.close();
		this.#presenceChanged();
	}

	webSocketError() {
		this.#presenceChanged();
	}

	/** 応答のなくなった画面と、戻らない人の席を片付ける（つながっている画面がある間だけ、くり返す） */
	async alarm() {
		const stale = this.ctx.getWebSockets().filter((ws) => isOpen(ws) && !this.#isFresh(ws));
		for (const ws of stale) ws.close(1001, 'no response');
		if (this.#tidy() || stale.length > 0) this.#broadcast();
		if (this.#openSockets().length > 0) await this.ctx.storage.setAlarm(Date.now() + CHECK_INTERVAL_MS);
	}

	/**
	 * 操作を 1 つ処理する。保存が済んでから画面に送る。途中で失敗したら、操作の前の状態に戻す
	 * @returns {string | null} 断った理由
	 */
	#receive(member, message) {
		const outbox = [];
		const { version } = this.table;
		try {
			const refusal = handle(this.table, member, message, {
				random: randomInt,
				now: Date.now(),
				isOnline: this.#isOnline,
				emit: () => outbox.push(...this.#compose()),
			});
			if (refusal) return refusal;
			// 何も変わらない連絡（ほかの人の画面が先に BOT の番を進めたときなど）は、保存しない
			if (this.table.version === version) return null;
			this.ctx.storage.kv.put(TABLE_KEY, this.table);
		} catch (err) {
			console.error('mahjong room failed:', err instanceof Error ? err.stack : String(err));
			this.table = this.#loadTable();
			this.#broadcast();
			return 'エラーが発生したため、操作を取り消しました';
		}
		deliver(outbox);
		return null;
	}

	/** 誰かがつながったか、切れたとき */
	#presenceChanged() {
		this.#tidy();
		this.#broadcast();
	}

	/** 席に着いている人の接続の状態を、卓に反映して保存する。卓が変わったら true */
	#tidy() {
		const changed = tidySeats(this.table, Date.now(), this.#isOnline);
		if (changed) this.ctx.storage.kv.put(TABLE_KEY, this.table);
		return changed;
	}

	#broadcast() {
		deliver(this.#compose());
	}

	/** 今の状態から、画面ごとに送る内容を作る */
	#compose() {
		const online = new Set(this.#openSockets().map((ws) => ws.deserializeAttachment().member.id));
		const payloads = new Map();
		return this.#openSockets().map((ws) => {
			const { member } = ws.deserializeAttachment();
			if (!payloads.has(member.id)) {
				payloads.set(member.id, JSON.stringify(tableView(this.table, member, (id) => online.has(id))));
			}
			return { ws, payload: payloads.get(member.id) };
		});
	}

	/** つながっている画面。id を渡すと、その人のものだけ */
	#openSockets(id) {
		return this.ctx.getWebSockets(id).filter((ws) => isOpen(ws) && this.#isFresh(ws));
	}

	#isFresh(ws) {
		const pinged = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
		return Date.now() - Math.max(pinged, sinceOf(ws)) < STALE_MS;
	}

	#isFlooding(ws) {
		const now = Date.now();
		let traffic = this.#traffic.get(ws);
		if (!traffic || now - traffic.since > MESSAGE_WINDOW_MS) {
			traffic = { since: now, count: 0 };
			this.#traffic.set(ws, traffic);
		}
		traffic.count++;
		return traffic.count > MESSAGES_PER_WINDOW;
	}
}

const isOpen = (ws) => ws.readyState === WebSocket.OPEN;
/** 接続した時刻 */
const sinceOf = (ws) => ws.deserializeAttachment().since;

function deliver(outbox) {
	for (const { ws, payload } of outbox) {
		try {
			ws.send(payload);
		} catch {
			// 送る直前に切れた画面。片付けは webSocketClose で行う
		}
	}
}

function parseMessage(data) {
	if (typeof data !== 'string' || data.length > MAX_MESSAGE_CHARS) return null;
	try {
		const message = JSON.parse(data);
		return message !== null && typeof message === 'object' && !Array.isArray(message) ? message : null;
	} catch {
		return null;
	}
}

/** 全角と半角や、入力方法による文字の表し方の違いをそろえる */
const normalizePassword = (text) => text.normalize('NFKC').trim();

/** 途中まで合っているかを、かかった時間から推測されない比べ方 */
async function sameText(a, b) {
	const encoder = new TextEncoder();
	const [x, y] = await Promise.all([a, b].map((text) => crypto.subtle.digest('SHA-256', encoder.encode(text))));
	return crypto.subtle.timingSafeEqual(x, y);
}

const randomHex = (length) => toHex(crypto.getRandomValues(new Uint8Array(length)));

/** 0 以上 n 未満の整数。割り切れない端の値は引き直して、偏りをなくす */
function randomInt(n) {
	const limit = 2 ** 32 - (2 ** 32 % n);
	const box = new Uint32Array(1);
	do crypto.getRandomValues(box);
	while (box[0] >= limit);
	return box[0] % n;
}
