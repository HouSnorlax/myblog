// 部屋との通信。入室・退室は普通の送信、対局は WebSocket で行う（worker/mahjong/api.js）
import type { State } from './types';

const API = '/api/mahjong';
/** 接続を保っていることを知らせる間隔。サーバーは、しばらく届かないと切れたものとして扱う */
const PING_MS = 20_000;
/** 返事を待つ時間。これを過ぎたら、つなぎ直す */
const REPLY_TIMEOUT_MS = 6_000;
const MAX_RETRY_MS = 8_000;

// サーバーから切られた理由（worker/mahjong/room.js）
const CLOSED_BY_LOGOUT = 4001;
const CLOSED_BY_OTHER_TAB = 4002;

export interface Session {
	open: boolean;
	/** 入室していれば名前 */
	name: string | null;
}

export async function getSession(): Promise<Session> {
	const res = await fetch(`${API}/session`, { headers: { Accept: 'application/json' } });
	const data = res.headers.get('Content-Type')?.includes('json') ? await res.json() : null;
	if (res.status === 503) return { open: false, name: null };
	if (!res.ok || typeof data?.open !== 'boolean') throw new Error(`HTTP ${res.status}`);
	return data;
}

/** 入室する。できなければ理由を返す */
export async function login(name: string, password: string): Promise<string | null> {
	return post('login', { name, password });
}

export async function logout() {
	return post('logout', {});
}

async function post(path: string, body: unknown): Promise<string | null> {
	try {
		const res = await fetch(`${API}/${path}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		});
		if (res.ok) return null;
		const data = (await res.json().catch(() => null)) as { error?: unknown } | null;
		return typeof data?.error === 'string' ? data.error : '通信に失敗しました。時間をおいてもう一度お試しください';
	} catch {
		return '通信に失敗しました。通信状況を確かめてください';
	}
}

interface Handlers {
	/** つながって最初の状態には first が付く */
	onState(state: State, first: boolean): void;
	onRefused(reason: string): void;
	/** つながっているか。切れている間は、自動でつなぎ直している */
	onStatus(connected: boolean): void;
	/** 自動ではつなぎ直さない切れ方をした */
	onEnd(reason: 'login' | 'other-tab'): void;
}

export class Connection {
	#socket: WebSocket | null = null;
	#handlers: Handlers;
	#retryMs = 0;
	#retryTimer = 0;
	#pingTimer = 0;
	#pongTimer = 0;
	#replyTimer = 0;
	#stopped = true;

	constructor(handlers: Handlers) {
		this.#handlers = handlers;
		window.addEventListener('online', () => this.#hurry());
		document.addEventListener('visibilitychange', () => {
			if (!document.hidden) this.#hurry();
		});
	}

	start() {
		this.#stopped = false;
		this.#retryMs = 0;
		this.#open();
	}

	stop() {
		this.#stopped = true;
		this.#drop();
	}

	send(message: object) {
		if (this.#socket?.readyState !== WebSocket.OPEN) return false;
		this.#socket.send(JSON.stringify(message));
		return true;
	}

	/**
	 * 対局を進める操作を送る。必ず新しい状態か断った理由が届くので、来なければ途中で失われたものとして、つなぎ直す。
	 * これがないと、つながって見えるまま対局が止まる（ping には、部屋に届く前に自動で返事が来るので、気づけない）
	 */
	request(message: object) {
		if (!this.send(message)) return false;
		window.clearTimeout(this.#replyTimer);
		this.#replyTimer = window.setTimeout(() => this.#closed(0), REPLY_TIMEOUT_MS);
		return true;
	}

	/** 画面に戻ってきたときなど。切れていればすぐつなぎ直し、つながっていれば本当に生きているか確かめる */
	#hurry() {
		if (this.#stopped) return;
		if (this.#socket?.readyState === WebSocket.OPEN) {
			this.#ping();
		} else if (this.#retryTimer) {
			this.#retryMs = 0;
			this.#open();
		}
	}

	#open() {
		this.#drop();
		const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
		const socket = new WebSocket(`${scheme}//${location.host}${API}/ws`);
		this.#socket = socket;
		let first = true;
		socket.addEventListener('message', (event) => {
			if (socket !== this.#socket) return;
			window.clearTimeout(this.#pongTimer);
			if (event.data === 'pong') return;
			window.clearTimeout(this.#replyTimer);
			const message = JSON.parse(event.data);
			if (message.type === 'refused') {
				this.#handlers.onRefused(message.reason);
				return;
			}
			if (first) {
				this.#retryMs = 0;
				this.#handlers.onStatus(true);
			}
			this.#handlers.onState(message, first);
			first = false;
		});
		socket.addEventListener('open', () => {
			if (socket === this.#socket) this.#pingTimer = window.setInterval(() => this.#ping(), PING_MS);
		});
		socket.addEventListener('close', (event) => {
			if (socket === this.#socket) void this.#closed(event.code);
		});
	}

	#ping() {
		this.#socket?.send('ping');
		window.clearTimeout(this.#pongTimer);
		// 返事がなければ、切れたことに気づいていないだけなので、つなぎ直す
		this.#pongTimer = window.setTimeout(() => this.#closed(0), REPLY_TIMEOUT_MS);
	}

	/** 今の接続を手放す（切れた知らせが後から届いても無視する） */
	#drop() {
		window.clearTimeout(this.#retryTimer);
		window.clearTimeout(this.#pongTimer);
		window.clearTimeout(this.#replyTimer);
		window.clearInterval(this.#pingTimer);
		this.#retryTimer = 0;
		const socket = this.#socket;
		this.#socket = null;
		socket?.close();
	}

	async #closed(code: number) {
		this.#drop();
		if (this.#stopped) return;
		if (code === CLOSED_BY_OTHER_TAB || code === CLOSED_BY_LOGOUT) {
			this.#end(code === CLOSED_BY_LOGOUT ? 'login' : 'other-tab');
			return;
		}
		this.#handlers.onStatus(false);
		// 続けて失敗するときは、入室が切れていないかを確かめる（WebSocket では断られた理由が分からない）
		if (this.#retryMs > 0) {
			const session = await getSession().catch(() => null);
			if (this.#stopped || this.#socket) return;
			if (session && !session.name) {
				this.#end('login');
				return;
			}
		}
		this.#retryTimer = window.setTimeout(() => this.#open(), this.#retryMs);
		this.#retryMs = Math.min(MAX_RETRY_MS, Math.max(500, this.#retryMs * 2));
	}

	#end(reason: 'login' | 'other-tab') {
		this.#stopped = true;
		this.#handlers.onEnd(reason);
	}
}
