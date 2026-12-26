// 麻雀jewel だけの決まり（4 人打ち）。進行は game.js、役は yaku.js、符は fu.js、宝石の牌の選び方は tiles.js にある。
//
// 点数よりも祝儀が大きいゲームなので、手の読み方が何通りかあるときは、祝儀も点に直して一番高いものを選ぶ

import {
	GOLDEN_POCCHI,
	JEWEL_KINDS,
	JEWEL_NAMES,
	NORTH_POCCHI,
	doraOf,
	isHonor,
	isYaochu,
	jewelTiles,
	kindOf,
	markOf,
	numberOf,
	sortTiles,
	tileName,
} from './tiles.js';
import { fuOf, waitFu } from './fu.js';
import { indicatorsOf, uraIndicatorsOf } from './wall.js';
import { readings } from './yaku.js';

export const JEWEL_START_POINTS = 25000;
/** 東 4 局が終わったときに、誰もこの点に届いていなければ、南場へ進む。南場は、届いた人が出た局で終わる */
export const SOUTH_POINTS = 25500;
/** 東場でも、この点に届いた人が出たら、そこで終局する */
export const COLD_POINTS = 55000;
/** 順位の祝儀（1 着から順に） */
export const PLACE_CHIPS = [10, 4, -4, -10];
/** 飛んだ人が、飛ばした人に払う祝儀 */
const BUST_CHIPS = 1;
/** 祝儀 1 枚の値打ち。読み方を比べるのに使う */
export const CHIP_POINTS = 10000;

/** 5 の宝石牌のドラ。書いていない宝石は、ドラにならない */
const JEWEL_DORA = { amethyst: 2, diamond: 2, golden: 2, tourmaline: 2, crystal: 2, garnet: 2, lapis: 2, emerald: 1 };
/** 1 枚の祝儀が決まっている、5 の宝石牌とポッチ */
const FIVE_CHIPS = { amethyst: 1, pearl: 3, turquoise: 4, golden: 4, emerald: 3 };
const POCCHI_CHIPS = { topaz: 1, amethyst: 1, golden: 4 };
/** ゴールド 5p とゴールド發ポッチを、どちらも手牌に組み込んだとき */
const GOLDEN_PAIR_CHIPS = 10;

/** カーネリアン 1 枚の 2 つの使い方 */
const CARNELIAN = { chips: { han: -1, chips: 5 }, han: { han: 5, chips: -1 } };
/** 2 枚以上を、祝儀のほうに使ったとき */
const CARNELIAN_BONUS = 10;

/** 本役満 1 つと、数え役満の祝儀 */
const YAKUMAN_CHIPS = { ron: 20, tsumo: 10 };
const COUNTED_YAKUMAN_CHIPS = { ron: 10, tsumo: 5 };
const DOUBLE_YAKUMAN = ['国士無双十三面待ち', '四暗刻単騎', '純正九蓮宝燈', '大四喜'];

/** 全役解放。役に付く祝儀 */
export const YAKU_CHIPS = {
	混一色: 5,
	清一色: 10,
	七対子: 5,
	一気通貫: 5,
	一盃口: 5,
	二盃口: 10,
	三色同順: 5,
	三色同刻: 10,
	対々和: 5,
	三暗刻: 5,
	混全帯么九: 5,
	純全帯么九: 10,
};
/** その役を必ず含む役満。こちらが付けば、役の祝儀は付かない */
const INCLUDED_IN = {
	混一色: ['小四喜', '大四喜'],
	清一色: ['九蓮宝燈', '純正九蓮宝燈'],
	対々和: ['四暗刻', '四暗刻単騎', '大四喜', '四槓子', '清老頭'],
};
/** 愚形オープン。愚形（符の付く待ち）でアガったときの、宣言したリーチごとの祝儀 */
const AWKWARD_CHIPS = {
	open: ['愚形オープンリーチ', 5],
	double: ['愚形ダブルリーチ', 10],
	doubleOpen: ['愚形ダブルオープン', 15],
};
/** 門前で 1 翻だけのアガりと、70 符以上のアガり */
const ONE_HAN_CHIPS = 5;
const HIGH_FU = 70;
const HIGH_FU_CHIPS = 10;

const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);
const countOf = (ids, mark) => ids.filter((id) => markOf(id) === mark).length;

/** @type {import('./rules.js').Rule} */
export const jewel = {
	players: 4,
	tilesFor: jewelTiles,
	startPoints: JEWEL_START_POINTS,
	indicators: 1,
	// 槓の補充が 4 枚と、表と裏のドラ表示牌が 5 枚ずつの 14 枚を、王牌として残す
	wall: { supplyStacks: 2, deadTiles: 14 },
	shapes: { kinds: JEWEL_KINDS, foursInPairs: false, north: 'any' },
	houseYaku: false,
	doubleYakuman: true,
	hasNuki: false,
	hasChi: true,
	hasAborts: true,
	hasPao: true,
	hasTwoRoundWinds: true,
	// 自分のツモがもう 1 回あること
	riichiDraws: 4,
	riichiKinds: {
		riichi: { points: 1000 },
		open: { points: 2000 },
		// ダブルターコイズ立直
		twin: { points: 1000, needs: (ids) => countOf(ids, 'turquoise') >= 2 },
	},
	keepsMenzen: (ids) => countOf(ids, 'turquoise') > 0,
	notenPoints: 3000,
	honba: { ron: 1500, tsumo: 500 },
	// ちょうど 0 点なら続ける
	isBust: (points) => points < 0,
	isCold: (points, round) => points >= (round >= 4 ? SOUTH_POINTS : COLD_POINTS),
	tenpaiStays: true,
	countsEmptyTenpai: false,
	dealerMayPass: true,
	isLastRound: ({ round, points }) => round >= 7 || (round === 3 && points.some((n) => n >= SOUTH_POINTS)),
	hasRiverPlay: false,
	hasYakitori: false,
	hasTileYaku: (ctx) => jewelKinds(ctx) >= 3,
	outcomes,
	pay: {
		ron: ({ base }, dealerWins) => roundUp(base * (dealerWins ? 6 : 4)),
		tsumo: ({ base }, dealerWins, payerIsDealer) => roundUp(base * (dealerWins || payerIsDealer ? 2 : 1)),
	},
	diceReasons: () => [],
	isFlowing: ({ discards }) => discards.length > 0 && discards.every((d) => !d.called && isYaochu(kindOf(d.id))),
	scoreFlowing: (_, seat) => ({ ...FLOWING, seat }),
	settle,
};

const roundUp = (points) => Math.ceil(points / 100) * 100;

// ---------------------------------------------------------------- 点数

/** 点数の段。rank は三人麻雀の表（score.js の RANK_NAMES）と同じ番号 */
const RANKS = [
	{ from: 13, base: 8000, rank: 7, rankName: '数え役満' },
	{ from: 11, base: 6000, rank: 6, rankName: '三倍満' },
	{ from: 8, base: 4000, rank: 5, rankName: '倍満' },
	{ from: 6, base: 3000, rank: 4, rankName: '跳満' },
	{ from: 5, base: 2000, rank: 3, rankName: '満貫' },
];
const [{ base: YAKUMAN_BASE, rank: YAKUMAN_RANK }] = RANKS;
const MANGAN = RANKS.at(-1);

/** 点数のもとになる点（子のツモで、子 1 人が払う点）と段。切り上げ満貫はない @param {number} han @param {number} fu */
export function rankOf(han, fu) {
	const base = fu * 2 ** (han + 2);
	const { from: _, ...rank } = RANKS.find(({ from }) => han >= from) ?? MANGAN;
	return han >= MANGAN.from || base > MANGAN.base ? rank : { base, rank: Math.min(han, 3) - 1, rankName: '' };
}

/** 流し満貫。ツモアガりと同じに扱う */
const FLOWING = {
	from: null,
	id: null,
	by: 'nagashi',
	pocchiAs: null,
	ippatsu: false,
	ura: [],
	yaku: [],
	yakuman: [],
	han: 0,
	rank: MANGAN.rank,
	rankName: MANGAN.rankName,
	note: '',
	base: MANGAN.base,
	chips: [],
	doubles: [],
	chipTotal: 0,
	allChips: 0,
	flips: null,
};

// ---------------------------------------------------------------- 宝石

/** 手牌の宝石牌を、5 とポッチに分ける（重なっていれば、同じものが並ぶ） @param {number[]} ids */
const jewelsIn = (ids) => {
	const marked = sortTiles(ids.filter((id) => markOf(id) !== null));
	return { fives: marked.filter((id) => !isHonor(kindOf(id))), pocchis: marked.filter((id) => isHonor(kindOf(id))) };
};

/** 手牌に組み込んだポッチ。違う牌に見立てたものは数えない @param {import('./yaku.js').WinContext} ctx */
const builtInPocchis = ({ ids, standsIn }) => jewelsIn(standsIn ? ids.slice(0, -1) : ids).pocchis;

/** 使っている宝石牌の種類。ポッチは何枚あっても 1 種類 */
const jewelKinds = (ctx) =>
	new Set(jewelsIn(ctx.ids).fives.map(kindOf)).size + (builtInPocchis(ctx).length > 0 ? 1 : 0);

/** 同じ宝石をまとめて、[宝石, 牌の名前, 枚数] にする */
function grouped(ids) {
	/** @type {Map<string, [string, string, number]>} */
	const groups = new Map();
	for (const id of ids) {
		const name = tileName(id);
		const count = groups.get(name)?.[2] ?? 0;
		groups.set(name, [markOf(id), name, count + 1]);
	}
	return [...groups.values()];
}
const labelOf = (name, count) => (count > 1 ? `${name}×${count}` : name);

/** ガーネットの祝儀になる、ドラの数字。槓ドラがあれば足す。表ドラがすべて字牌のときだけ、裏ドラを見る */
function doraNumber(hand) {
	const numbersOf = (indicators) => indicators.map((id) => numberOf(doraOf(id)));
	const front = numbersOf(indicatorsOf(hand));
	const usesUra = front.every((n) => n === 0);
	const ura = uraIndicatorsOf(hand);
	return { usesUra, ura, number: sum(usesUra ? numbersOf(ura) : front) };
}

/** トルマリンの祝儀。1 枚なら持ち点の各位で一番大きい数字、2 枚なら各位の合計、3 枚ならその両方 */
export function tourmalineChips(points, count) {
	const digits = [...String(Math.max(0, points))].map(Number);
	return Math.floor(count / 2) * sum(digits) + (count % 2) * Math.max(...digits);
}

/** ブラックダイヤ 1 枚の祝儀。么九牌の枚数と、么九牌の暗刻・暗槓。么九牌がなければ（断么九）5 枚 */
function diamondChips({ kinds, melds, tsumo }, { shape, winGroup }) {
	const yaochu = kinds.filter(isYaochu).length;
	if (yaochu === 0) return 5;
	const triplets = (shape?.groups ?? []).filter((g) => g.type === 'tri' && isYaochu(g.kind) && (tsumo || g !== winGroup));
	const kans = melds.filter((m) => m.type === 'ankan' && isYaochu(m.kind));
	return yaochu + triplets.length * 5 + kans.length * 10;
}

// ---------------------------------------------------------------- アガり

/**
 * アガりの内容。カーネリアンがあれば、使い方ごとに一番高い読み方を 1 つずつ返す。
 * 点数も祝儀もほかの使い方に及ばないものは、選ぶ意味がないので入れない
 * @param {import('./rules.js').WinMaterial} win
 */
function outcomes(win) {
	const dora = doraNumber(win.hand);
	/** @type {Map<number, any>} */
	const best = new Map();
	for (const ctx of win.contexts) {
		for (const outcome of candidates(ctx, win, dora)) {
			const known = best.get(outcome.carnelian);
			if (!known || outcome.value > known.value || (outcome.value === known.value && outcome.han > known.han)) {
				best.set(outcome.carnelian, outcome);
			}
		}
	}
	const found = [...best.values()].sort((a, b) => a.carnelian - b.carnelian).map(({ value: _, ...outcome }) => outcome);
	if (found.length === 0) throw new Error('win without yaku');
	const isAsGood = (a, b) => a.base >= b.base && a.chipTotal >= b.chipTotal;
	return found.filter((o, i) => !found.some((other, j) => i !== j && isAsGood(other, o) && (!isAsGood(o, other) || j < i)));
}

/** アガり牌を ctx のように見たときの、読み方とカーネリアンの使い方ごとの内容 */
function candidates(ctx, win, dora) {
	const kinds = jewelKinds(ctx);
	const pearls = countOf(ctx.ids, 'pearl');
	const carnelians = countOf(ctx.ids, 'carnelian');
	const extras = [
		['ドラ', ctx.dora],
		...grouped(jewelsIn(ctx.ids).fives).map(([mark, name, n]) => [labelOf(name, n), (JEWEL_DORA[mark] ?? 0) * n]),
		['裏ドラ', ctx.ura],
	].filter(([, han]) => han > 0);

	const hands = readings(ctx, jewel)
		.map((reading) => {
			// 数牌の宝石 3 種類とポッチがそろえば本役満。ポッチが見立てなら、ただの 3 種類
			const yakuman = kinds === 4 ? [...reading.yakuman, 'Full Jewel'] : reading.yakuman;
			const yaku = kinds === 3 ? [...reading.yaku, ['Jewel', 1]] : reading.yaku;
			const times = sum(yakuman.map((name) => (DOUBLE_YAKUMAN.includes(name) ? 2 : 1)));
			// 役満は 1 つで 13 翻と数える（ラピスラズリの祝儀のため）
			const han = times > 0 ? times * 13 : sum([...yaku, ...extras].map(([, n]) => n));
			return { reading: { ...reading, yaku, yakuman }, times, han: han * (1 + pearls) };
		})
		// 役が 1 つもなければ、ドラがあってもアガれない
		.filter(({ reading, times }) => times > 0 || reading.yaku.length > 0);

	/** 翻の一番高い読み方。愚形かどうかは、これで決める */
	const power = ({ times, han }) => times * 1000 + han;
	const highest = Math.max(...hands.map(power));
	return hands.flatMap((hand) => {
		const isAwkward = power(hand) === highest && waitFu(ctx, hand.reading) > 0;
		return Array.from({ length: carnelians + 1 }, (_, used) =>
			toOutcome(ctx, win, { ...hand, isAwkward, extras, pearls, dora, carnelian: { used, left: carnelians - used } }),
		).filter((outcome) => outcome !== null);
	});
}

/** @returns {any} カーネリアンで 1 翻より低くなるなら null */
function toOutcome(ctx, { game, seat }, { reading, times, han: before, isAwkward, extras, pearls, dora, carnelian }) {
	const { yaku, yakuman } = reading;
	const { used, left } = carnelian;
	const byCarnelian = used * CARNELIAN.chips.han + left * CARNELIAN.han.han;
	const han = before + byCarnelian;
	if (han < 1) return null;
	const isYakuman = times > 0;
	const fu = isYakuman ? 0 : fuOf(ctx, reading);
	const { base, rank, rankName } = isYakuman
		? { base: YAKUMAN_BASE * times, rank: YAKUMAN_RANK, rankName: times > 1 ? `${times}倍役満` : '役満' }
		: rankOf(han, fu);

	const chips = chipsOf(ctx, { points: game.points[seat], reading, times, han, fu, isAwkward, dora, carnelian });
	const doubles = ctx.ids.filter((id) => markOf(id) === 'amethyst').map(tileName);
	const chipTotal = sum(chips.map(([, n]) => n)) * (1 + doubles.length);
	const carnelianHan = byCarnelian === 0 ? [] : [[labelOf(`${JEWEL_NAMES.carnelian}5p`, used + left), byCarnelian]];
	const outcome = {
		pocchiAs: ctx.standsIn ? ctx.winKind : null,
		yaku: isYakuman ? [] : [...yaku, ...extras, ...carnelianHan],
		yakuman,
		han,
		fu,
		rank,
		rankName,
		note: pearls > 0 && !isYakuman ? `${labelOf(`${JEWEL_NAMES.pearl}5p`, pearls)}で翻数が${1 + pearls}倍` : '',
		base,
		chips,
		doubles,
		chipTotal,
		allChips: 0,
		flips: null,
		carnelian: used,
		carnelians: used + left,
		// 裏ドラの数字を使ったときは、リーチしていなくても見せる
		...(dora.usesUra && usesDoraNumber(ctx.ids) ? { ura: dora.ura } : {}),
	};
	return { ...outcome, value: valueOf(ctx, outcome) };
}

const usesDoraNumber = (ids) => ids.some((id) => markOf(id) === 'garnet');

/** 点数と祝儀を合わせた値打ち */
function valueOf({ tsumo, dealer }, outcome) {
	const { ron, tsumo: perPayer } = jewel.pay;
	const chips = outcome.chipTotal * CHIP_POINTS;
	if (!tsumo) return ron(outcome, dealer) + chips;
	return perPayer(outcome, dealer, !dealer) + perPayer(outcome, dealer, false) * 2 + chips * 3;
}

/** 祝儀の内訳（倍にする前） */
function chipsOf(ctx, { points, reading, times, han, fu, isAwkward, dora, carnelian }) {
	const { ids, menzen, open, riichi, tsumo, twin, winKind } = ctx;
	const { fives, pocchis } = jewelsIn(ids);
	const by = tsumo ? 'tsumo' : 'ron';
	const each = twin ? 2 : 1;
	const winNumber = numberOf(winKind);

	/** 1 枚ごとに決まる宝石の祝儀 */
	const perTile = {
		...FIVE_CHIPS,
		diamond: diamondChips(ctx, reading),
		crystal: winNumber,
		garnet: dora.number,
		lapis: han,
	};
	const jewels = grouped(fives).flatMap(([mark, name, n]) => {
		if (mark === 'carnelian') return carnelianChips(name, carnelian);
		// 役満では、何翻と数えたかを添える
		const label = mark === 'lapis' && times > 0 ? `${labelOf(name, n)}（${han}翻）` : labelOf(name, n);
		return [[label, mark === 'tourmaline' ? tourmalineChips(points, n) : perTile[mark] * n]];
	});
	const hasGoldenPair = fives.some((id) => markOf(id) === 'golden') && builtInPocchis(ctx).includes(GOLDEN_POCCHI);

	const awkward = riichi === 2 ? (open ? 'doubleOpen' : 'double') : open ? 'open' : null;
	const yakuChips = reading.yaku.map(([name]) => {
		const isIncluded = INCLUDED_IN[name]?.some((yakuman) => reading.yakuman.includes(yakuman));
		// 鳴いた清一色には付かない
		return [name, isIncluded || (name === '清一色' && !menzen) ? 0 : (YAKU_CHIPS[name] ?? 0)];
	});
	return [
		['一発', ctx.ippatsu ? each : 0],
		['裏ドラ', ctx.ura * each],
		...jewels,
		...pocchis.map((id) => [tileName(id), id === NORTH_POCCHI ? Math.max(winNumber, dora.number) : POCCHI_CHIPS[markOf(id)]]),
		['ゴールド5p＋發ポッチ', hasGoldenPair ? GOLDEN_PAIR_CHIPS : 0],
		...yakuChips,
		...(isAwkward && awkward ? [AWKWARD_CHIPS[awkward]] : []),
		['門前1翻', times === 0 && menzen && han === 1 ? ONE_HAN_CHIPS : 0],
		[`${HIGH_FU}符以上`, fu >= HIGH_FU ? HIGH_FU_CHIPS : 0],
		['数え役満', times === 0 && han >= RANKS[0].from ? COUNTED_YAKUMAN_CHIPS[by] : 0],
		[times > 1 ? `本役満×${times}` : '本役満', YAKUMAN_CHIPS[by] * times],
	].filter(([, n]) => n !== 0);
}

function carnelianChips(name, { used, left }) {
	return [
		[labelOf(name, used) + '（−1翻）', used * CARNELIAN.chips.chips],
		[`${name}を${used}枚とも祝儀に`, used >= 2 ? CARNELIAN_BONUS : 0],
		[labelOf(name, left) + '（+5翻）', left * CARNELIAN.han.chips],
	];
}

/**
 * 終局の精算。順位と祝儀と飛びを、祝儀の枚数で足す（持ち点は順位を決めるだけ）
 * @param {{ points: number[], order: number[], chips: number[], busts: { seat: number, by: number }[] }} game
 */
export function settle({ points, order, chips, busts }) {
	const bust = points.map(() => 0);
	for (const { seat, by } of busts) {
		bust[seat] -= BUST_CHIPS;
		bust[by] += BUST_CHIPS;
	}
	/** @type {[string, number[]][]} */
	const parts = [
		['順位', points.map((_, seat) => PLACE_CHIPS[order.indexOf(seat)])],
		['祝儀', [...chips]],
		...(busts.length > 0 ? [/** @type {[string, number[]]} */ (['飛び', bust])] : []),
	];
	return { parts, scores: points.map((_, seat) => sum(parts.map(([, values]) => values[seat]))) };
}
