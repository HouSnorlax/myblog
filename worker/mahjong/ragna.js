// ラグナ麻雀だけの決まり（横浜の三人麻雀店 RAGNA のルール）。進行は game.js、役は yaku.js にある

import {
	BLUE_M5,
	DOUBLE_POCCHI,
	GOLD_M5,
	GOLD_S5,
	PINK_P5,
	PURPLE_S5,
	RAGNA_P5,
	RAGNA_POCCHI,
	RAGNA_TILES,
	RAINBOW_M5,
	RED_M5,
	SANMA_KINDS,
	markOf,
	tileName,
} from './tiles.js';
import { isOpen } from './hand.js';
import { RANK_NAMES, SANMA, YAKUMAN, bestOutcome, bestScore, rankOfHan } from './score.js';
import { flipTiles } from './wall.js';

export const RAGNA_START_POINTS = 45000;
/** ラグナ立直の供託 */
export const RAGNA_RIICHI_POINTS = 10000;

/** 本役満 1 つの祝儀 */
const YAKUMAN_CHIPS = 50;
const COUNTED_YAKUMAN_CHIPS = 10;
/** 北か五萬を 4 枚とも抜いてアガったとき */
const FOUR_PULLED_CHIPS = 20;
/** 金五萬の祝儀の上限。虹五萬があれば、翻数にかかわらずこの枚数になる */
const GOLD_M5_CHIPS = 13;

/** 2 着の持ち点がこれに届いていれば「クビあり」 */
export const NECK_POINTS = 50000;
/** 順位点（1 着から順に） */
export const PLACE_PT = { withNeck: [5000, 0, -5000], withoutNeck: [6000, -2000, -4000] };
/** 祝儀 1 枚の点 */
export const CHIP_PT = 50;

/** 手牌に使う色付きの 5。どれもドラ */
const COLORED_FIVES = [GOLD_S5, PURPLE_S5, PINK_P5, RAGNA_P5];

/** @param {import('./yaku.js').WinContext} ctx */
export const evaluate = (ctx) => bestScore(ctx, ragna, toScore);

/** @type {import('./rules.js').Rule} */
export const ragna = {
	...SANMA,
	tilesFor: () => RAGNA_TILES,
	startPoints: RAGNA_START_POINTS,
	indicators: 1,
	shapes: { kinds: SANMA_KINDS, foursInPairs: false, north: 'winds' },
	houseYaku: false,
	hasChi: true,
	// ツモ番がなくてもリーチできる
	riichiDraws: 0,
	riichiKinds: { riichi: { points: 1000 }, ragna: { points: RAGNA_RIICHI_POINTS } },
	honba: { ron: 1000, tsumo: 500 },
	isBust: (points) => points < 0,
	// 親はテンパイしていれば続ける。待ちの牌を自分で使い切っていてもよい
	tenpaiStays: true,
	countsEmptyTenpai: true,
	// 東風戦。変える前に南場へ進んでいた対局も、その局で終わる
	isLastRound: ({ round }) => round >= 2,
	hasRiverPlay: false,
	hasYakitori: false,
	outcomes: (win) => [bestOutcome({ evaluate, chipsFor }, win)],
	diceReasons,
	settle,
};

/** 読み方ごとの役に、ドラと金五索の分を足して、点数の段にする */
function toScore({ yaku, yakuman }, ctx) {
	if (yakuman.length > 0) {
		const count = yakuman.length;
		return {
			yaku: [],
			yakuman,
			han: 0,
			rank: YAKUMAN,
			// 役満が重なっても点数は 1 つ分で、祝儀だけが重なった数の倍になる
			rankName: `${count > 1 ? `${count}倍` : ''}役満`,
			chips: YAKUMAN_CHIPS * count,
			chipLabel: count > 1 ? `本役満 ×${count}` : '本役満',
		};
	}
	if (yaku.length === 0) return null;
	const all = [...yaku, ...extraHan(ctx)];
	const doubled = ctx.ids.includes(GOLD_S5);
	const han = all.reduce((sum, [, n]) => sum + n, 0) * (doubled ? 2 : 1);
	const rank = rankOfHan(han);
	return {
		yaku: all,
		yakuman: [],
		han,
		rank,
		rankName: RANK_NAMES[rank],
		note: doubled ? `${tileName(GOLD_S5)}で翻数が2倍` : '',
		chips: rank === YAKUMAN ? COUNTED_YAKUMAN_CHIPS : 0,
		chipLabel: RANK_NAMES[rank],
	};
}

/** 役ではない翻（これだけではアガれない） */
function extraHan(ctx) {
	/** @type {[string, number][]} */
	const extras = [
		['ドラ', ctx.dora],
		...COLORED_FIVES.map((id) => /** @type {[string, number]} */ ([tileName(id), ctx.ids.includes(id) ? 1 : 0])),
		['五萬', ctx.pulled.length],
		['北', ctx.nuki],
		['裏ドラ', ctx.ura],
	];
	return extras.filter(([, n]) => n > 0);
}

/** アガりの祝儀。doubles は、全体を倍にするものの名前 */
function chipsFor({ game, hand, player, ctx, score, from, id }) {
	const has = (tile) => ctx.ids.includes(tile);
	const pulled = (tile) => ctx.pulled.includes(tile);
	const rainbow = pulled(RAINBOW_M5);
	const flips =
		pulled(RED_M5) && !player.melds.some(isOpen)
			? flipTiles(hand, player, ctx.kinds, { both: rainbow, tulip: true, rate: 1 })
			: null;
	const river = (rainbow ? hand.players : [player]).reduce((sum, p) => sum + p.river.length, 0);
	const goldChips = rainbow || score.yakuman.length > 0 ? GOLD_M5_CHIPS : Math.min(score.han, GOLD_M5_CHIPS);
	const doubles = [
		player.ragna && 'ラグナ立直',
		has(RAGNA_P5) && tileName(RAGNA_P5),
		// 手牌にあれば倍になる。ほかの人が捨てたダブルポッチでロンしたときは、倍にならない
		has(DOUBLE_POCCHI) && !(from !== null && id === DOUBLE_POCCHI) && tileName(DOUBLE_POCCHI),
	].filter(Boolean);
	return {
		flips,
		doubles,
		chips: [
			['一発', ctx.ippatsu ? 1 : 0],
			['裏ドラ', ctx.ura],
			['北', ctx.nuki],
			[tileName(RAGNA_POCCHI), has(RAGNA_POCCHI) ? 1 : 0],
			[tileName(DOUBLE_POCCHI), has(DOUBLE_POCCHI) ? 1 : 0],
			[tileName(RAGNA_P5), has(RAGNA_P5) ? 1 : 0],
			[`${tileName(PINK_P5)}（副露と抜き牌）`, has(PINK_P5) ? exposedTiles(hand) : 0],
			[`${tileName(PURPLE_S5)}（供託）`, has(PURPLE_S5) ? game.sticks : 0],
			[`${tileName(RED_M5)}（チューリップ）`, flips?.total ?? 0],
			[`${tileName(BLUE_M5)}（${rainbow ? '全員の河' : '河'}）`, pulled(BLUE_M5) ? river : 0],
			[`${tileName(GOLD_M5)}${rainbow ? '（虹五萬で13枚）' : '（翻数）'}`, pulled(GOLD_M5) ? goldChips : 0],
			[score.chipLabel, score.chips],
			['北4枚', player.nuki.length === 4 ? FOUR_PULLED_CHIPS : 0],
			['五萬4枚', player.seasons.length === 4 ? FOUR_PULLED_CHIPS : 0],
		],
	};
}

/** 全員の、鳴いた牌と抜いた牌（北と五萬）の枚数。暗槓は数えない */
const exposedTiles = (hand) =>
	hand.players.reduce(
		(sum, p) => sum + p.nuki.length + p.seasons.length + p.melds.filter(isOpen).flatMap((m) => m.tiles).length,
		0,
	);

/** サイコロチャンスの理由と、目の合計を何倍にするか */
function diceReasons(player, win) {
	const times = win.doubles.length + 1;
	const reasons = [
		win.yakuman.length > 0 && '本役満',
		player.nuki.length === 4 && '北4枚',
		player.seasons.length === 4 && '五萬4枚',
		// 色付きの 5 かポッチを、リーチの一発でツモったとき
		win.from === null && win.ippatsu && markOf(win.id) !== null && `一発の${tileName(win.id)}`,
	];
	return reasons.filter(Boolean).map((reason) => [reason, times]);
}

/**
 * 終局の精算。順位点と祝儀を足す（持ち点は順位を決めるだけ）
 * @param {{ points: number[], order: number[], chips: number[] }} game
 */
export function settle({ points, order, chips }) {
	const hasNeck = points[order[1]] >= NECK_POINTS;
	const placePt = hasNeck ? PLACE_PT.withNeck : PLACE_PT.withoutNeck;
	/** @type {[string, number[]][]} */
	const parts = [
		[hasNeck ? '順位点（クビあり）' : '順位点（クビなし）', points.map((_, seat) => placePt[order.indexOf(seat)])],
		[`祝儀（1枚${CHIP_PT}pt）`, chips.map((n) => n * CHIP_PT)],
	];
	return { parts, scores: points.map((_, seat) => parts.reduce((sum, [, values]) => sum + values[seat], 0)) };
}
