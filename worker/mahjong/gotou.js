// 五等サンマだけの決まり。進行は game.js、共通の役は yaku.js、終局の精算は final.js にある

import {
	AUTUMN,
	GOTOU_TILES,
	SANMA_KINDS,
	SPRING,
	SUMMER,
	WINTER,
	isFive,
	isSeason,
	isYaochu,
	kindOf,
	markOf,
} from './tiles.js';
import { isKan, isOpen } from './hand.js';
import { GOBAIMAN, RANK_NAMES, SANBAIMAN, SANMA, YAKUMAN, bestOutcome, bestScore, rankOfHan } from './score.js';
import { flipTiles, indicatorsOf } from './wall.js';
import { START_POINTS, settleGame } from './final.js';

/** 段ごとの祝儀 */
const RANK_CHIPS = { [SANBAIMAN]: 3, [YAKUMAN]: 5, [GOBAIMAN]: 8 };
/** 純正役満 1 つあたりの祝儀。夏で 5 倍満になったら 15 枚 */
const YAKUMAN_CHIPS = 10;
const YAKUMAN_SUMMER_CHIPS = 15;
const GOLD_CHIPS = 2;
/** アリスとチューリップの、当たり 1 枚の祝儀 */
const ALICE_CHIPS = 2;
const TULIP_CHIPS = 1;
/** 四北四華。ロンでも全員からもらう */
const FOUR_NORTHS_FOUR_SEASONS_CHIPS = 100;

/** @typedef {import('./yaku.js').WinContext} WinContext */

/** @param {WinContext} ctx */
export const evaluate = (ctx) => bestScore(ctx, gotou, toScore);

/** @type {import('./rules.js').Rule} */
export const gotou = {
	...SANMA,
	tilesFor: () => GOTOU_TILES,
	startPoints: START_POINTS,
	indicators: 2,
	shapes: { kinds: SANMA_KINDS, foursInPairs: true, north: 'honors' },
	houseYaku: true,
	hasChi: false,
	// 次のツモが残っていること
	riichiDraws: 3,
	riichiKinds: { riichi: { points: 1000 } },
	honba: { ron: 2000, tsumo: 1000 },
	isBust: (points) => points <= 0,
	// 連荘は親がアガったときだけ
	tenpaiStays: false,
	countsEmptyTenpai: false,
	// 東南戦
	isLastRound: ({ round }) => round >= 5,
	hasRiverPlay: true,
	hasYakitori: true,
	outcomes: (win) => [bestOutcome({ evaluate, chipsFor }, win)],
	diceReasons,
	isFlowing: (player) =>
		player.discards.length > 0 &&
		!player.melds.some(isOpen) &&
		player.discards.every((d) => !d.called && isYaochu(kindOf(d.id))),
	scoreFlowing,
	settle: settleGame,
};

/** 効果が働く季節牌の種類。抜いたものに加えて、アガった人には表示牌（裏ドラ表示牌を含む）に出たものも働く */
const activeSeasons = (pulled, shown) => [...pulled, ...shown].map(kindOf).filter(isSeason);

const countMark = (ids, mark) => ids.filter((id) => markOf(id) === mark).length;

/** 読み方ごとの役を、ドラや夏を足して点数の段にする */
function toScore({ yaku, yakuman }, ctx) {
	const seasons = activeSeasons(ctx.pulled, ctx.shown);
	const summer = seasons.includes(SUMMER);
	if (yakuman.length === 0) {
		// 役が 1 つもなければ、ドラや槓があってもアガれない
		if (yaku.length === 0) return null;
		const extras = extraHan(ctx, seasons);
		const han = [...yaku, ...extras].reduce((sum, [, n]) => sum + n, 0);
		if (!isRiichiOnly(han, ctx, seasons)) {
			const base = rankOfHan(han);
			const rank = summer ? base + 1 : base;
			return {
				yaku: [...yaku, ...extras],
				yakuman: [],
				han,
				rank,
				rankName: RANK_NAMES[rank],
				note: summer ? '夏で1つ上の段' : '',
				chips: RANK_CHIPS[rank] ?? 0,
				chipLabel: RANK_NAMES[rank],
			};
		}
		yakuman = ['リーのみ'];
	}
	const each = summer ? YAKUMAN_SUMMER_CHIPS : YAKUMAN_CHIPS;
	const rank = summer ? GOBAIMAN : YAKUMAN;
	return {
		yaku: [],
		yakuman,
		han: 0,
		rank,
		// 役満が重なっても点数は 1 つ分で、祝儀だけが重なった数の倍になる
		rankName: `${yakuman.length > 1 ? `${yakuman.length}倍` : ''}役満${summer ? '（夏で5倍満）' : ''}`,
		chips: each * yakuman.length,
		chipLabel: yakuman.length > 1 ? `純正役満 ×${yakuman.length}` : '純正役満',
	};
}

/** リーチだけの手でのロン。ドラ・北・槓が 1 つもなく（合計 1 翻）、季節牌もないとき */
const isRiichiOnly = (han, ctx, seasons) => han === 1 && ctx.riichi === 1 && !ctx.tsumo && seasons.length === 0;

/** 役ではない翻（これだけではアガれない） */
function extraHan(ctx, seasons) {
	/** @type {[string, number][]} */
	const extras = [
		['槓', ctx.melds.filter(isKan).length],
		['ドラ', ctx.dora],
		['赤5', countMark(ctx.ids, 'red')],
		['金5', countMark(ctx.ids, 'gold')],
		// 秋は 5 がドラ 2 つ分になる（祝儀は変わらない）。白ポッチを 5 に見立てたときも数える
		['秋', seasons.includes(AUTUMN) ? ctx.kinds.filter(isFive).length : 0],
		// 4 枚そろえば、ドラ 8 つ分になる
		ctx.nuki === 4 ? ['四北', 8] : ['北', ctx.nuki],
		['裏ドラ', ctx.ura],
	];
	return extras.filter(([, n]) => n > 0);
}

/** アガりの祝儀。冬が働けばアリス、白ポッチでのアガりならチューリップをめくる */
function chipsFor({ hand, player, ctx, score, asPocchi }) {
	const seasons = activeSeasons(ctx.pulled, ctx.shown);
	const winter = seasons.includes(WINTER);
	const flips =
		winter || asPocchi
			? flipTiles(hand, player, ctx.kinds, {
					both: winter,
					tulip: asPocchi,
					rate: winter ? ALICE_CHIPS : TULIP_CHIPS,
				})
			: null;
	const pulledSpring = ctx.pulled.some((id) => kindOf(id) === SPRING);
	return {
		seasons,
		flips,
		allChips: isFourNorths(player) && isFourSeasons(seasons) ? FOUR_NORTHS_FOUR_SEASONS_CHIPS : 0,
		chips: [
			['赤5', countMark(ctx.ids, 'red')],
			['金5', countMark(ctx.ids, 'gold') * GOLD_CHIPS],
			['一発', ctx.ippatsu ? 1 : 0],
			['裏ドラ', ctx.ura],
			['北', ctx.nuki],
			[score.chipLabel, score.chips],
			// 表示牌に出た春は、抜いている季節牌と表示牌の季節牌の数だけもらえる
			['春（表示牌）', seasons.includes(SPRING) && !pulledSpring ? seasons.length : 0],
			[asPocchi ? 'チューリップ' : 'アリス', flips?.total ?? 0],
		],
	};
}

const isFourSeasons = (seasons) => new Set(seasons).size === 4;
const isFourNorths = (player) => player.nuki.length === 4;

/** 出目金を振る理由と、目の合計を何倍にするか */
function diceReasons(player, win) {
	const norths = isFourNorths(player);
	const seasons = isFourSeasons(win.seasons);
	/** @type {[string, number][]} */
	const reasons = [];
	if (win.yakuman.length > 0) reasons.push(['純正役満', 1]);
	if (norths && seasons) reasons.push(['四北四華', 2]);
	else if (norths) reasons.push(['四北', 1]);
	else if (seasons) reasons.push(['四華', 1]);
	if (win.pocchiAs !== null && win.ippatsu) reasons.push(['即白ポッチ', 1]);
	return reasons;
}

/** 流し役満。アガりと同じ形にまとめる */
function scoreFlowing(hand, seat) {
	const player = hand.players[seat];
	const seasons = activeSeasons(player.seasons, indicatorsOf(hand));
	const summer = seasons.includes(SUMMER);
	/** @type {[string, number][]} */
	const chips = [
		['純正役満', summer ? YAKUMAN_SUMMER_CHIPS : YAKUMAN_CHIPS],
		['北', player.nuki.length],
	];
	return {
		seat,
		from: null,
		id: null,
		by: 'nagashi',
		pocchiAs: null,
		ippatsu: false,
		seasons,
		ura: [],
		yaku: [],
		yakuman: ['流し役満'],
		han: 0,
		rank: summer ? GOBAIMAN : YAKUMAN,
		rankName: `役満${summer ? '（夏で5倍満）' : ''}`,
		note: '',
		chips: chips.filter(([, n]) => n > 0),
		doubles: [],
		chipTotal: chips.reduce((sum, [, n]) => sum + n, 0),
		allChips: isFourNorths(player) && isFourSeasons(seasons) ? FOUR_NORTHS_FOUR_SEASONS_CHIPS : 0,
		flips: null,
	};
}
