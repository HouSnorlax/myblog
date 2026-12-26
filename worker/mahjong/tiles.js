// 麻雀の部屋で使う牌。対局のプログラム（worker/mahjong/）と画面（src/scripts/mahjong/）の両方で使う。
//
// 1 枚ごとの番号を id、種類の番号を kind と呼ぶ。id だけで、どのゲームのどの牌かが決まる。
//   id    0〜111 五等サンマ   112〜223 ラグナ麻雀   224〜399 麻雀jewel
//   kind  0 一萬   1 九萬   2〜10 一筒〜九筒   11〜19 一索〜九索
//        20〜23 東南西北   24〜26 白發中   27〜30 春夏秋冬   31 五萬   32〜40 麻雀jewel の一萬〜九萬
//
// 三人麻雀の 2 つは 112 枚。白發中までは同じ種類が 4 枚ずつあり、id はセットの先頭 + kind × 4 + 0〜3。
// 最後の 4 枚は、引いたら自動で抜く牌（五等サンマは春夏秋冬が 1 枚ずつ、ラグナ麻雀は五萬が 4 枚）。
// 麻雀jewel は、萬子も一〜九がある 136 枚。普通の牌が 224〜359 で、360 からの宝石牌を、選んだ種類だけ入れ替えて使う。
// 対局の途中を保存しているので、どの番号も後から変えない

/** 三人麻雀の、1 つのセットの枚数 */
const SANMA_COUNT = 112;
export const KIND_COUNT = 41;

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
/** 麻雀jewel の一萬。ここから九萬まで続く（M1・M9・M5 は三人麻雀のもの） */
export const MAN1 = 32;
export const MAN5 = 36;
export const MAN9 = 40;

const range = (first, count) => Array.from({ length: count }, (_, i) => first + i);
/** 手牌に使う種類。必ず抜く季節牌と五萬は含まない */
export const SANMA_KINDS = range(M1, 27);
export const JEWEL_KINDS = [...range(MAN1, 9), ...range(P1, 25)];

/** 五等サンマの白ポッチ（白 4 枚のうちの 1 枚）。リーチ後に引くと、どの牌としてもアガれる */
export const POCCHI = HAKU * 4;

// ラグナ麻雀の特殊牌。どれも 1 枚ずつしかない
const ragnaTile = (kind, copy) => SANMA_COUNT + kind * 4 + copy;
export const PINK_P5 = ragnaTile(P5, 0);
export const RAGNA_P5 = ragnaTile(P5, 1);
export const GOLD_S5 = ragnaTile(S5, 0);
export const PURPLE_S5 = ragnaTile(S5, 1);
export const DOUBLE_POCCHI = ragnaTile(HAKU, 0);
export const RAGNA_POCCHI = ragnaTile(HAKU, 1);
export const RED_M5 = SANMA_COUNT + 108;
export const BLUE_M5 = SANMA_COUNT + 109;
export const GOLD_M5 = SANMA_COUNT + 110;
export const RAINBOW_M5 = SANMA_COUNT + 111;

/**
 * 牌に付いている色や印。ここから下の行は麻雀jewel の宝石
 * @typedef {'red' | 'gold' | 'blue' | 'rainbow' | 'purple' | 'pink' | 'ragna' | 'pocchi' | 'double' | Jewel} Mark
 * @typedef {'amethyst' | 'pearl' | 'turquoise' | 'carnelian' | 'diamond' | 'golden' | 'tourmaline' | 'crystal' | 'garnet' | 'lapis' | 'emerald' | 'topaz'} Jewel
 */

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
};
const RAGNA_M5_MARKS = /** @type {Mark[]} */ (['red', 'blue', 'gold', 'rainbow']);

/**
 * 麻雀jewel の 5 の宝石牌。色ごとに 1 種類を選んで、3 枚ずつ入れる。この順に id が付く
 * @type {[number, Jewel][]}
 */
const JEWEL_FIVES = [
	[P5, 'amethyst'],
	[P5, 'pearl'],
	[P5, 'turquoise'],
	[P5, 'carnelian'],
	[P5, 'diamond'],
	[P5, 'golden'],
	[S5, 'tourmaline'],
	[S5, 'crystal'],
	[S5, 'garnet'],
	[S5, 'amethyst'],
	[MAN5, 'lapis'],
	[MAN5, 'emerald'],
];
const JEWEL_COPIES = 3;
/** 宝石のポッチ。白・發・北の 1 枚と入れ替える @type {[number, Jewel][]} */
const JEWEL_POCCHI = [
	[HAKU, 'topaz'],
	[HAKU, 'amethyst'],
	[HATSU, 'golden'],
	[NORTH, 'garnet'],
];

/** @typedef {{ kind: number, mark: Mark | null }} Tile */

/** 三人麻雀の 1 セット。last は、引いたら自動で抜く 4 枚 @returns {Tile[]} */
const sanmaSet = (marks, last) => [
	...SANMA_KINDS.flatMap((kind) => [0, 1, 2, 3].map((copy) => ({ kind, mark: marks[kind]?.[copy] ?? null }))),
	...last,
];
const plainOf = (kinds) => kinds.map((kind) => ({ kind, mark: null }));

/** id の順に並べた、すべての牌 @type {Tile[]} */
const TILES = [
	...sanmaSet(GOTOU_MARKS, plainOf([SPRING, SUMMER, AUTUMN, WINTER])),
	...sanmaSet(
		RAGNA_MARKS,
		RAGNA_M5_MARKS.map((mark) => ({ kind: M5, mark })),
	),
	...plainOf(JEWEL_KINDS.flatMap((kind) => [kind, kind, kind, kind])),
	...JEWEL_FIVES.flatMap(([kind, mark]) => Array.from({ length: JEWEL_COPIES }, () => ({ kind, mark }))),
	...JEWEL_POCCHI.map(([kind, mark]) => ({ kind, mark })),
];
export const TILE_COUNT = TILES.length;
const JEWEL_FIRST = SANMA_COUNT * 2;

export const GOTOU_TILES = range(0, SANMA_COUNT);
export const RAGNA_TILES = range(SANMA_COUNT, SANMA_COUNT);

/** @param {number} id */
export const kindOf = (id) => TILES[id].kind;
/**
 * 牌に付いている色や印。普通の牌なら null
 * @param {number} id
 */
export const markOf = (id) => TILES[id].mark;

/** 引いたら自動で抜き、手牌には残らない牌か（季節牌と、ラグナ麻雀の五萬） @param {number} kind */
export const isAutoPulled = (kind) => kind >= SPRING && kind <= M5;
/** @param {number} kind */
export const isSeason = (kind) => kind >= SPRING && kind <= WINTER;
/** @param {number} kind */
export const isHonor = (kind) => kind >= EAST && kind <= CHUN;
/** 手牌に使う 5（五筒と五索） @param {number} kind */
export const isFive = (kind) => kind === P5 || kind === S5;

// ---------------------------------------------------------------- 麻雀jewel の牌の選び方

/** @typedef {{ m: Jewel, p: Jewel, s: Jewel }} JewelChoice 萬子・筒子・索子の 5 に入れる宝石 */

/** 色ごとに選べる宝石。先頭が、最初に選んである宝石 */
export const JEWEL_OPTIONS = /** @type {const} */ ({
	p: ['amethyst', 'pearl', 'turquoise', 'carnelian', 'diamond', 'golden'],
	s: ['tourmaline', 'crystal', 'garnet', 'amethyst'],
	m: ['lapis', 'emerald'],
});
const FIVE_OF = { m: MAN5, p: P5, s: S5 };

/** 5 の宝石牌の、最初の 1 枚の id @param {number} kind @param {string} mark */
const jewelFive = (kind, mark) =>
	JEWEL_FIRST + JEWEL_KINDS.length * 4 + JEWEL_FIVES.findIndex(([k, m]) => k === kind && m === mark) * JEWEL_COPIES;
const jewelPocchi = (kind, mark) =>
	TILE_COUNT - JEWEL_POCCHI.length + JEWEL_POCCHI.findIndex(([k, m]) => k === kind && m === mark);

export const TOPAZ_POCCHI = jewelPocchi(HAKU, 'topaz');
export const AMETHYST_POCCHI = jewelPocchi(HAKU, 'amethyst');
export const GOLDEN_POCCHI = jewelPocchi(HATSU, 'golden');
/** ガーネットとクリスタルに共通の、北のポッチ */
export const NORTH_POCCHI = jewelPocchi(NORTH, 'garnet');

/** 宝石に対応するポッチ */
const POCCHI_FOR = { amethyst: AMETHYST_POCCHI, golden: GOLDEN_POCCHI, garnet: NORTH_POCCHI, crystal: NORTH_POCCHI };

/**
 * 入れるポッチ。トパーズの白 1 枚と、選んだ宝石に対応するもの（2 種類あれば両方、なければアメジスト）
 * @param {JewelChoice} jewels
 */
export function pocchiFor(jewels) {
	const matching = [jewels.p, jewels.s, jewels.m].map((jewel) => POCCHI_FOR[jewel]).filter((id) => id !== undefined);
	return [TOPAZ_POCCHI, ...new Set(matching.length > 0 ? matching : [AMETHYST_POCCHI])];
}

/** 選んだ宝石を入れた 136 枚 @param {JewelChoice} jewels */
export function jewelTiles(jewels) {
	const special = [
		.../** @type {const} */ (['m', 'p', 's']).flatMap((suit) => range(jewelFive(FIVE_OF[suit], jewels[suit]), JEWEL_COPIES)),
		...pocchiFor(jewels),
	];
	/** 種類ごとの、宝石と入れ替える枚数 */
	const replaced = special.reduce((counts, id) => {
		counts[kindOf(id)] = (counts[kindOf(id)] ?? 0) + 1;
		return counts;
	}, {});
	const plain = range(JEWEL_FIRST, JEWEL_KINDS.length * 4).filter((id) => (id - JEWEL_FIRST) % 4 >= (replaced[kindOf(id)] ?? 0));
	return [...plain, ...special];
}

/** 選んだ宝石の、5 の牌（説明や選ぶ画面に、絵を出すため） @param {'m' | 'p' | 's'} suit @param {string} jewel */
export const jewelTile = (suit, jewel) => jewelFive(FIVE_OF[suit], jewel);

/** 知っている宝石の組み合わせか（画面から届いた値を確かめる） @param {any} jewels */
export const isJewelChoice = (jewels) =>
	Boolean(jewels) && Object.entries(JEWEL_OPTIONS).every(([suit, options]) => options.includes(jewels[suit]));

/**
 * 引くと、待っているどの牌としてもアガれる牌か。riichi ならリーチした後、tenpai ならテンパイしているとき
 * @param {number} id
 * @returns {'riichi' | 'tenpai' | null}
 */
export function wildOf(id) {
	if (id === GOLDEN_POCCHI) return 'tenpai';
	const isWild = [POCCHI, DOUBLE_POCCHI, RAGNA_POCCHI, TOPAZ_POCCHI, AMETHYST_POCCHI, NORTH_POCCHI].includes(id);
	return isWild ? 'riichi' : null;
}

/** 手牌に並べる順。萬子・筒子・索子・字牌の順で、同じ種類では普通の牌が先 */
const ORDERS = TILES.map(({ kind }, id) => (id < JEWEL_FIRST ? id : JEWEL_KINDS.indexOf(kind) * TILE_COUNT + id));
/** @param {number[]} ids */
export const sortTiles = (ids) => [...ids].sort((a, b) => ORDERS[a] - ORDERS[b]);

// ---------------------------------------------------------------- 種類の性質

/**
 * 牌の色。m 萬子 / p 筒子 / s 索子 / z 字牌 / f 季節牌
 * @param {number} kind
 */
export function suitOf(kind) {
	if (kind <= M9 || kind >= M5) return 'm';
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
	if (kind >= MAN1) return kind - MAN1 + 1;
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
// 三人麻雀の萬子は、五等サンマなら一萬と九萬が隣どうしで、ラグナ麻雀なら一萬・五萬・九萬の順
const GOTOU_CHARACTERS = [M1, M9];
const RAGNA_CHARACTERS = [M1, M5, M9];
const CYCLES = [range(MAN1, 9), range(P1, 9), range(S1, 9), [EAST, SOUTH, WEST, NORTH], [HAKU, HATSU, CHUN]];

/**
 * 並びの中で step だけ進んだ種類
 * @param {number} id
 * @param {number} step
 * @returns {number | null} 季節牌には並びがないので null
 */
function shift(id, step) {
	const kind = kindOf(id);
	const characters = id < SANMA_COUNT ? GOTOU_CHARACTERS : RAGNA_CHARACTERS;
	const cycle = [characters, ...CYCLES].find((c) => c.includes(kind));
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
	...DIGITS.slice(1).map((d) => `${d}萬`),
];
const MARK_NAMES = { red: '赤', gold: '金', blue: '青', rainbow: '虹', purple: '紫', pink: 'ピンク', ragna: 'ラグナ' };
/** 宝石の名前。牌の名前は、お店の書き方に合わせて「アメジスト5p」のようにする @type {Record<Jewel, string>} */
export const JEWEL_NAMES = {
	amethyst: 'アメジスト',
	pearl: 'パール',
	turquoise: 'ターコイズ',
	carnelian: 'カーネリアン',
	diamond: 'ブラックダイヤ',
	golden: 'ゴールド',
	tourmaline: 'トルマリン',
	crystal: 'クリスタル',
	garnet: 'ガーネット',
	lapis: 'ラピスラズリ',
	emerald: 'エメラルド',
	topaz: 'トパーズ',
};
const POCCHI_NAMES = {
	[TOPAZ_POCCHI]: 'トパーズポッチ',
	[AMETHYST_POCCHI]: 'アメジストポッチ',
	[GOLDEN_POCCHI]: 'ゴールド發ポッチ',
	[NORTH_POCCHI]: 'ガネクリ北ポッチ',
};

/** @param {number} kind */
export const kindName = (kind) => NAMES[kind];

/** @param {number} id */
export function tileName(id) {
	const mark = markOf(id);
	if (mark === 'pocchi') return '白ポッチ';
	if (mark === 'double') return 'ダブルポッチ';
	if (id >= JEWEL_FIRST && mark) {
		return POCCHI_NAMES[id] ?? `${JEWEL_NAMES[mark]}${numberOf(kindOf(id))}${suitOf(kindOf(id))}`;
	}
	return `${mark ? MARK_NAMES[mark] : ''}${NAMES[kindOf(id)]}`;
}
