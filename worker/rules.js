// コメントの入力ルール。
// 最終的な判定はサーバー（worker/index.js）が行う。ブラウザー（src/components/Comments.astro）は
// 送信前に案内するために同じ関数を使う。古いブラウザーでも動くよう、後読み (?<=) などの新しい正規表現は使わない。

/** 記事の URL 名（src/content/blog のファイル名）として正しい形 */
export const POST_ID_PATTERN = /^[a-z0-9_-]{1,64}$/;

export const NAME_MAX = 20;
export const BODY_MAX = 400;
export const BODY_MAX_NEWLINES = 20;
export const DEFAULT_NAME = '名無しさん';
/** 管理人としてコメントするとき（npm run comments -- post）の名前。訪問者はこれを含む名前を使えない */
export const OWNER_NAME = 'つめあり';

/** Turnstile（ロボット対策）の確認で、このフォームから来たことを示す名前 */
export const TURNSTILE_ACTION = 'comment';

const INVALID = '送信内容が正しくありません';

/** 文字数。絵文字のように 2 単位で表す文字も 1 文字と数える */
export function countChars(text) {
	return Array.from(text).length;
}

// 画面に出ない文字は取り除く。制御文字・書式文字（文字の向きを逆にする記号やゼロ幅スペースなど）・
// 私用領域・壊れた文字と、空白に見える文字（ハングルの埋め字・点字の空白）。
// ただし改行と、絵文字をつなぐゼロ幅接合子（U+200D）は残す
const HIDDEN_CHARS = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\u115F\u1160\u3164\uFFA0\u2800]/gu;

function basicClean(raw) {
	return raw
		.replace(/\r\n?|[\u2028\u2029]/g, '\n')
		.replace(/\t/g, ' ')
		.replace(HIDDEN_CHARS, (c) => (c === '\n' || c === '\u200D' ? c : ''))
		.normalize('NFC');
}

/** 空白や結合記号以外の、見える文字が 1 つでもあるか */
function hasVisible(text) {
	return /[^\s\u200D\p{M}]/u.test(text);
}

/** 文字に重ねる記号が 4 つ以上続くか（上下にはみ出して表示を壊す文字列への対策） */
function hasStackedMarks(text) {
	return /\p{M}{4,}/u.test(text);
}

// ドメイン名の末尾とみなすもの。英単語と紛らわしいもの（to, it, is, in など）や
// ファイルの拡張子と紛らわしいもの（sh, ml など）は入れていない
const TLDS = [
	'com', 'net', 'org', 'info', 'biz', 'jp', 'io', 'co', 'me', 'tv', 'cc', 'ly', 'gl', 'gd', 'be',
	'ru', 'cn', 'uk', 'de', 'fr', 'nl', 'eu', 'kr', 'tw', 'hk', 'sg', 'au', 'ca', 'br', 'ph', 'vn', 'th',
	'xyz', 'top', 'site', 'online', 'shop', 'store', 'club', 'link', 'live', 'app', 'dev', 'page', 'blog',
	'ai', 'gg', 'la', 'ws', 'vip', 'win', 'pw', 'asia', 'tokyo', 'moe', 'fun', 'icu', 'cyou', 'lol',
	'space', 'website', 'tech', 'pro', 'mobi',
];

const LINK_PATTERNS = [
	// example.com、t.co、youtu.be など
	new RegExp(`(?:^|[^a-z0-9-])[a-z0-9][a-z0-9-]*\\.(?:${TLDS.join('|')})(?![a-z0-9-])`),
	// www.example
	/(?:^|[^a-z0-9])www\.[a-z0-9]/,
	// IP アドレス
	/(?:^|[^0-9.])\d{1,3}(?:\.\d{1,3}){3}(?![0-9])/,
];

// 空白を詰めてから調べるもの（「h t t p s : / /」のような書き方への対策）
const SQUEEZED_LINK_PATTERNS = [/h(?:tt|xx)ps?:/, /:\/\//, /\[url/, /href=/];

/** リンクの判定用に、見た目が同じ文字や「(dot)」のような書き方をそろえる */
function linkCheckText(text) {
	return (
		text
			// 全角英数字や装飾された英字（𝐡𝐭𝐭𝐩 など）を普通の英数字にそろえる
			.normalize('NFKC')
			.toLowerCase()
			// 見えない文字と、文字に重ねる記号（h̶t̶t̶p̶ など）を除く
			.replace(/[\p{Cf}\p{M}]/gu, '')
			// [.] (.) 【ドット】 などをドットに戻す
			.replace(/[\[(【「『〔<]\s*(?:\.|dot|ドット)\s*[\])】」』〕>]/g, '.')
			.replace(/\s+(?:dot|ドット)\s+/g, '.')
			// 英数字にはさまれた「。」「・」と、ドットの前後の空白
			.replace(/([a-z0-9])\s*[.。・]\s*(?=[a-z0-9])/g, '$1.')
	);
}

/** URL・ドメイン名・IP アドレスに見える文字列を含むか */
export function containsLink(text) {
	const t = linkCheckText(text);
	if (LINK_PATTERNS.some((re) => re.test(t))) return true;
	const squeezed = t.replace(/\s+/g, '');
	return SQUEEZED_LINK_PATTERNS.some((re) => re.test(squeezed));
}

/** 名前の比較用。全角半角・大文字小文字・カタカナとひらがな・空白や記号の違いを無視する */
function nameKey(text) {
	return text
		.normalize('NFKC')
		.toLowerCase()
		.replace(/[\s\p{Cf}\p{M}\p{P}\p{S}]/gu, '')
		.replace(/[\u30A1-\u30F6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

// ブログ主と紛らわしい名前。前者は名前のどこかに含まれていれば、後者は名前全体が一致すれば使えない
const RESERVED_PARTS = [OWNER_NAME, 'muho', '管理人', '管理者', 'admin', '運営', 'ブログ主', 'owner'].map(nameKey);
const RESERVED_NAMES = ['むほ', '作者', '筆者', '主', '本人'].map(nameKey);

/** ブログ主になりすませる名前か */
export function isReservedName(name) {
	const key = nameKey(name);
	return RESERVED_PARTS.some((r) => key.includes(r)) || RESERVED_NAMES.includes(key);
}

/**
 * 名前に共通の整え方。見えない文字を除いて 1 行にし、長さと文字の重なりを確かめる。見える文字がなければ空にする
 * @param {string} raw
 * @param {number} max 文字数の上限
 * @returns {{ value: string, error?: undefined } | { error: string, value?: undefined }}
 */
export function cleanLabel(raw, max) {
	const name = basicClean(raw).replace(/\s+/g, ' ').trim();
	if (!hasVisible(name)) return { value: '' };
	if (countChars(name) > max) return { error: `名前は${max}文字までです` };
	if (hasStackedMarks(name)) return { error: '名前に使えない文字の組み合わせが含まれています' };
	return { value: name };
}

/**
 * コメントの名前を整えて確かめる。空欄なら「名無しさん」にする
 * @param {unknown} raw
 * @returns {{ value: string, error?: undefined } | { error: string, value?: undefined }}
 */
export function cleanName(raw) {
	if (raw === undefined || raw === null) raw = '';
	if (typeof raw !== 'string') return { error: INVALID };
	const name = cleanLabel(raw, NAME_MAX);
	if (name.error !== undefined) return name;
	if (name.value === '') return { value: DEFAULT_NAME };
	if (containsLink(name.value)) return { error: '名前に URL やリンクは使えません' };
	if (isReservedName(name.value)) return { error: 'その名前は使えません（ブログ主と紛らわしい名前など）' };
	return name;
}

/**
 * コメント本文を整えて確かめる。
 * allowLinks は管理人のコメント（npm run comments -- post）だけで使う。URL も書けるが、リンクにはならず文字のまま表示される
 * @param {unknown} raw
 * @param {{ allowLinks?: boolean }} [options]
 * @returns {{ value: string, error?: undefined } | { error: string, value?: undefined }}
 */
export function cleanBody(raw, { allowLinks = false } = {}) {
	if (typeof raw !== 'string') return { error: INVALID };
	const body = basicClean(raw)
		.split('\n')
		.map((line) => line.trimEnd())
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
	if (!hasVisible(body)) return { error: 'コメントを入力してください' };
	const length = countChars(body);
	if (length > BODY_MAX) return { error: `コメントは${BODY_MAX}文字までです（今は${length}文字）` };
	if (body.split('\n').length - 1 > BODY_MAX_NEWLINES) {
		return { error: `改行が多すぎます（${BODY_MAX_NEWLINES}個まで）` };
	}
	if (hasStackedMarks(body)) return { error: '使えない文字の組み合わせが含まれています' };
	if (!allowLinks && containsLink(body)) return { error: 'URL やリンクは書き込めません' };
	return { value: body };
}

/** 同じ内容の連投を見分けるための文字列。空白・句読点・全角半角・大文字小文字の違いは無視する */
export function duplicateKey(body) {
	const key = body
		.normalize('NFKC')
		.toLowerCase()
		.replace(/[\s\p{Cf}\p{M}\p{P}]/gu, '');
	return key || body;
}
