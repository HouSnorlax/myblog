// API（コメント欄と麻雀の部屋）で共通に使う、リクエストの確認と応答の組み立て

export const INVALID = '送信内容が正しくありません';

const API_HEADERS = {
	'Content-Type': 'application/json; charset=utf-8',
	'Cache-Control': 'no-store',
	'X-Content-Type-Options': 'nosniff',
	'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
	'Cross-Origin-Resource-Policy': 'same-origin',
	'Referrer-Policy': 'no-referrer',
};

export function json(data, status = 200, extraHeaders = {}) {
	return new Response(JSON.stringify(data), { status, headers: { ...API_HEADERS, ...extraHeaders } });
}

/** このサイトのページからの送信か。ほかのサイトのページからの操作を断るために使う */
export function isFromThisSite(request, env) {
	if (request.headers.get('Origin') !== new URL(env.SITE_ORIGIN).origin) return false;
	const fetchSite = request.headers.get('Sec-Fetch-Site');
	return fetchSite === null || fetchSite === 'same-origin';
}

/**
 * JSON で送られたオブジェクトを読む
 * @param {Request} request
 * @param {number} limit 大きさの上限（バイト）
 * @returns {Promise<{ data: Record<string, unknown>, refusal?: undefined } | { refusal: Response, data?: undefined }>}
 */
export async function readJson(request, limit) {
	const contentType = (request.headers.get('Content-Type') ?? '').trim();
	if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(contentType)) return { refusal: json({ error: INVALID }, 415) };

	const text = await readBody(request, limit);
	if (text === null) return { refusal: json({ error: '送信内容が大きすぎます' }, 413) };
	try {
		const data = JSON.parse(text);
		if (data !== null && typeof data === 'object' && !Array.isArray(data)) return { data };
	} catch {
		// 下でまとめて断る
	}
	return { refusal: json({ error: INVALID }, 400) };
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

/** 送信元の IP アドレスをまとめる単位。IPv6 は末尾を利用者が自由に変えられるので、先頭 64 ビットごとにする */
export function networkOf(ip) {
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

const encoder = new TextEncoder();

/** @param {Uint8Array} bytes */
export const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * 鍵付きハッシュ（HMAC-SHA-256）
 * @param {string} secret
 * @param {string} text
 */
export async function hmac(secret, text) {
	const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
		'sign',
	]);
	return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text)));
}
