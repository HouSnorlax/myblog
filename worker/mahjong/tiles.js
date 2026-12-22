// 五等サンマで使う牌。対局のプログラム（worker/mahjong/）と画面（src/scripts/mahjong/）の両方で使う。
//
// 牌は 112 枚。1 枚ごとの番号を id（0〜111）、種類の番号を kind（0〜30）と呼ぶ。
//   kind  0 一萬   1 九萬   2〜10 一筒〜九筒   11〜19 一索〜九索
//        20〜23 東南西北   24〜26 白發中   27〜30 春夏秋冬
// 季節牌以外は同じ種類が 4 枚ずつあり、id は kind × 4 + 0〜3。季節牌は 1 枚ずつで、id は 108〜111

export const TILE_COUNT = 112;
/** 手牌に使う種類の数（季節牌は必ず抜くので含まない） */
export const HAND_KINDS = 27;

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

/** 白 4 枚のうちの 1 枚。リーチ後に引くと、どの牌としてもアガれる */
export const POCCHI = HAKU * 4;

/** @param {number} id */
export const kindOf = (id) => (id < 108 ? id >> 2 : id - 108 + SPRING);
/** @param {number} kind */
export const isSeason = (kind) => kind >= SPRING;
/** @param {number} kind */
export const isHonor = (kind) => kind >= EAST && kind <= CHUN;
/** @param {number} kind */
export const isFive = (kind) => kind === P5 || kind === S5;

// 五筒と五索は、4 枚のうち 2 枚が赤、2 枚が金（黒はない）。どちらもドラで、祝儀の枚数が違う
/** @param {number} id */
export const isRed = (id) => isFive(kindOf(id)) && id % 4 < 2;
/** @param {number} id */
export const isGold = (id) => isFive(kindOf(id)) && id % 4 >= 2;

/**
 * 牌の色。m 萬子 / p 筒子 / s 索子 / z 字牌 / f 季節牌
 * @param {number} kind
 */
export function suitOf(kind) {
	if (kind <= M9) return 'm';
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
	return 0;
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
// 端まで行ったら先頭に戻る（九筒の次は一筒、北の次は東、中の次は白、一萬と九萬は隣どうし）
const CYCLES = [
	[M1, M9],
	Array.from({ length: 9 }, (_, i) => P1 + i),
	Array.from({ length: 9 }, (_, i) => S1 + i),
	[EAST, SOUTH, WEST, NORTH],
	[HAKU, HATSU, CHUN],
];

/**
 * @param {number} kind
 * @param {number} step
 * @returns {number | null} 季節牌には並びがないので null
 */
function shift(kind, step) {
	const cycle = CYCLES.find((c) => c.includes(kind));
	if (!cycle) return null;
	return cycle[(cycle.indexOf(kind) + step + cycle.length) % cycle.length];
}

/**
 * ドラ表示牌が示すドラ。季節牌はドラを示さないので null
 * @param {number} indicatorKind
 */
export const doraOf = (indicatorKind) => shift(indicatorKind, 1);

/**
 * チューリップで当たりになる種類（その牌と前後の牌）
 * @param {number} kind
 * @returns {number[]}
 */
export function neighborsOf(kind) {
	const kinds = [kind, shift(kind, -1), shift(kind, 1)];
	return [...new Set(kinds)].filter((k) => k !== null);
}

const DIGITS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const NAMES = [
	'一萬',
	'九萬',
	...DIGITS.slice(1).map((d) => `${d}筒`),
	...DIGITS.slice(1).map((d) => `${d}索`),
	'東',
	'南',
	'西',
	'北',
	'白',
	'發',
	'中',
	'春',
	'夏',
	'秋',
	'冬',
];

/** @param {number} kind */
export const kindName = (kind) => NAMES[kind];

/** @param {number} id */
export function tileName(id) {
	if (id === POCCHI) return '白ポッチ';
	const name = NAMES[kindOf(id)];
	if (isRed(id)) return `赤${name}`;
	if (isGold(id)) return `金${name}`;
	return name;
}
