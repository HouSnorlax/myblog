// 麻雀の部屋で使う牌。対局のプログラム（worker/mahjong/）と画面（src/scripts/mahjong/）の両方で使う。
//
// 牌のセットは 2 つあり、どちらも 112 枚。1 枚ごとの番号を id、種類の番号を kind と呼ぶ。
//   id    0〜111 五等サンマ   112〜223 ラグナ麻雀（番号だけで、どのセットのどの牌かが決まる）
//   kind  0 一萬   1 九萬   2〜10 一筒〜九筒   11〜19 一索〜九索
//        20〜23 東南西北   24〜26 白發中   27〜30 春夏秋冬   31 五萬
// 白發中までは同じ種類が 4 枚ずつあり、id はセットの先頭 + kind × 4 + 0〜3。
// セットの最後の 4 枚は、引いたら自動で抜く牌（五等サンマは春夏秋冬が 1 枚ずつ、ラグナ麻雀は五萬が 4 枚）

/** 1 つのセットの枚数 */
export const TILE_COUNT = 112;
/** 手牌に使う種類の数（季節牌と五萬は必ず抜くので含まない） */
export const HAND_KINDS = 27;
export const KIND_COUNT = 32;

export const M1 = 0;
export const M9 = 1;
export const P1 = 2;
export const P5 = 6;
export const P9 = 10;
export const S1 = 11;
export const S5 = 15;
export const S9 = 19;
export const EAST = 20;
export const SOUTH = 21;
export const WEST = 22;
export const NORTH = 23;
export const HAKU = 24;
export const HATSU = 25;
export const CHUN = 26;
export const SPRING = 27;
export const SUMMER = 28;
export const AUTUMN = 29;
export const WINTER = 30;
export const M5 = 31;

/** 五等サンマの白ポッチ（白 4 枚のうちの 1 枚）。リーチ後に引くと、どの牌としてもアガれる */
export const POCCHI = HAKU * 4;

// ラグナ麻雀の特殊牌。どれも 1 枚ずつしかない
const ragnaTile = (kind, copy) => TILE_COUNT + kind * 4 + copy;
export const PINK_P5 = ragnaTile(P5, 0);
export const RAGNA_P5 = ragnaTile(P5, 1);
export const GOLD_S5 = ragnaTile(S5, 0);
export const PURPLE_S5 = ragnaTile(S5, 1);
export const DOUBLE_POCCHI = ragnaTile(HAKU, 0);
export const RAGNA_POCCHI = ragnaTile(HAKU, 1);
export const RED_M5 = TILE_COUNT + 108;
export const BLUE_M5 = TILE_COUNT + 109;
export const GOLD_M5 = TILE_COUNT + 110;
export const RAINBOW_M5 = TILE_COUNT + 111;

/** @param {number} id */
const isRagnaTile = (id) => id >= TILE_COUNT;

/** @param {number} id */
export function kindOf(id) {
	const n = id % TILE_COUNT;
	if (n < 108) return n >> 2;
	return isRagnaTile(id) ? M5 : n - 108 + SPRING;
}
/** 引いたら自動で抜き、手牌には残らない牌か（季節牌と、ラグナ麻雀の五萬） @param {number} kind */
export const isAutoPulled = (kind) => kind >= SPRING;
/** @param {number} kind */
export const isSeason = (kind) => kind >= SPRING && kind <= WINTER;
/** @param {number} kind */
export const isHonor = (kind) => kind >= EAST && kind <= CHUN;
/** 手牌に使う 5（五筒と五索） @param {number} kind */
export const isFive = (kind) => kind === P5 || kind === S5;

/** @typedef {'red' | 'gold' | 'blue' | 'rainbow' | 'purple' | 'pink' | 'ragna' | 'pocchi' | 'double'} Mark */

/** 同じ種類の 4 枚（id の順）に付いている色や印。書いていない牌は普通の牌 @type {Record<number, Mark[]>} */
const GOTOU_MARKS = {
	[P5]: ['red', 'red', 'gold', 'gold'],
	[S5]: ['red', 'red', 'gold', 'gold'],
	[HAKU]: ['pocchi'],
};
/** @type {Record<number, Mark[]>} */
const RAGNA_MARKS = {
	[P5]: ['pink', 'ragna'],
	[S5]: ['gold', 'purple'],
	[HAKU]: ['double', 'pocchi'],
	[M5]: ['red', 'blue', 'gold', 'rainbow'],
};

/**
 * 牌に付いている色や印。普通の牌なら null
 * @param {number} id
 * @returns {Mark | null}
 */
export const markOf = (id) => (isRagnaTile(id) ? RAGNA_MARKS : GOTOU_MARKS)[kindOf(id)]?.[id % 4] ?? null;

/** リーチ後に引くと、どの牌としてもアガれる白か @param {number} id */
export const isPocchi = (id) => id === POCCHI || id === DOUBLE_POCCHI || id === RAGNA_POCCHI;

/**
 * 牌の色。m 萬子 / p 筒子 / s 索子 / z 字牌 / f 季節牌
 * @param {number} kind
 */
export function suitOf(kind) {
	if (kind <= M9 || kind === M5) return 'm';
	if (kind <= P9) return 'p';
	if (kind <= S9) return 's';
	return kind <= CHUN ? 'z' : 'f';
}

/**
 * 数牌の数字（1〜9）。字牌と季節牌は 0
 * @param {number} kind
 */
export function numberOf(kind) {
	if (kind <= M9) return kind === M1 ? 1 : 9;
	if (kind <= P9) return kind - P1 + 1;
	if (kind <= S9) return kind - S1 + 1;
	return kind === M5 ? 5 : 0;
}

/**
 * 一・九・字牌か
 * @param {number} kind
 */
export function isYaochu(kind) {
	const n = numberOf(kind);
	return isHonor(kind) || n === 1 || n === 9;
}

// 同じ仲間の中での並び。ドラ表示牌の次の牌と、チューリップの前後の牌を決めるのに使う。
// 端まで行ったら先頭に戻る（九筒の次は一筒、北の次は東、中の次は白）。
// 萬子は、五等サンマなら一萬と九萬が隣どうしで、ラグナ麻雀なら一萬・五萬・九萬の順
const GOTOU_CHARACTERS = [M1, M9];
const RAGNA_CHARACTERS = [M1, M5, M9];
const CYCLES = [
	Array.from({ length: 9 }, (_, i) => P1 + i),
	Array.from({ length: 9 }, (_, i) => S1 + i),
	[EAST, SOUTH, WEST, NORTH],
	[HAKU, HATSU, CHUN],
];

/**
 * 並びの中で step だけ進んだ種類
 * @param {number} id
 * @param {number} step
 * @returns {number | null} 季節牌には並びがないので null
 */
function shift(id, step) {
	const kind = kindOf(id);
	const cycle = [isRagnaTile(id) ? RAGNA_CHARACTERS : GOTOU_CHARACTERS, ...CYCLES].find((c) => c.includes(kind));
	if (!cycle) return null;
	return cycle[(cycle.indexOf(kind) + step + cycle.length) % cycle.length];
}

/**
 * ドラ表示牌が示すドラの種類。季節牌はドラを示さないので null
 * @param {number} indicator 表示牌の id
 */
export const doraOf = (indicator) => shift(indicator, 1);

/**
 * チューリップで当たりになる種類（めくった牌と、その前後の牌）
 * @param {number} id めくった牌
 * @returns {number[]}
 */
export function neighborsOf(id) {
	const kinds = [kindOf(id), shift(id, -1), shift(id, 1)];
	return [...new Set(kinds)].filter((k) => k !== null);
}

const DIGITS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const NAMES = [
	'一萬',
	'九萬',
	...DIGITS.slice(1).map((d) => `${d}筒`),
	...DIGITS.slice(1).map((d) => `${d}索`),
	...['東', '南', '西', '北', '白', '發', '中'],
	...['春', '夏', '秋', '冬'],
	'五萬',
];
const MARK_NAMES = { red: '赤', gold: '金', blue: '青', rainbow: '虹', purple: '紫', pink: 'ピンク', ragna: 'ラグナ' };

/** @param {number} kind */
export const kindName = (kind) => NAMES[kind];

/** @param {number} id */
export function tileName(id) {
	const mark = markOf(id);
	if (mark === 'pocchi') return '白ポッチ';
	if (mark === 'double') return 'ダブルポッチ';
	return `${mark ? MARK_NAMES[mark] : ''}${NAMES[kindOf(id)]}`;
}
