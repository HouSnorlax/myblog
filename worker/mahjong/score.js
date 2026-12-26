// 三人麻雀の 2 つ（五等サンマとラグナ麻雀）に共通する、点数とアガりのまとめ方。
// 符計算はなく、翻数だけで点数が決まる。どちらも同じ表を使う（ツモ損なしの 30 符）。麻雀jewel は jewel.js にある

import { readings } from './yaku.js';

// 点数の段。5 倍満は五等サンマだけにある（夏は 1 つ上の段に上げる）
export const RANK_NAMES = ['1翻', '2翻', '3翻', '満貫', '跳満', '倍満', '三倍満', '数え役満', '5倍満'];
const MANGAN = 3;
export const SANBAIMAN = 6;
export const YAKUMAN = 7;
export const GOBAIMAN = 8;

const RON_POINTS = {
	child: [1000, 2000, 4000, 8000, 12000, 16000, 24000, 32000, 40000],
	dealer: [2000, 3000, 6000, 12000, 18000, 24000, 36000, 48000, 60000],
};
// ツモ損なし。子のツモは [子が払う点, 親が払う点]、親のツモは 1 人が払う点
const TSUMO_POINTS = {
	child: [
		[1000, 1000],
		[1000, 1000],
		[1000, 3000],
		[3000, 5000],
		[4000, 8000],
		[6000, 10000],
		[8000, 16000],
		[12000, 20000],
		[15000, 25000],
	],
	dealer: [1000, 2000, 3000, 6000, 9000, 12000, 18000, 24000, 30000],
};

/** @param {number} han */
export function rankOfHan(han) {
	if (han >= 13) return YAKUMAN;
	if (han >= 11) return SANBAIMAN;
	if (han >= 8) return 5;
	if (han >= 6) return 4;
	return han >= 4 ? MANGAN : han - 1;
}

/**
 * ロンで払う点
 * @param {number} rank
 * @param {boolean} dealerWins
 */
export const ronPoints = (rank, dealerWins) => RON_POINTS[dealerWins ? 'dealer' : 'child'][rank];

/**
 * ツモで 1 人が払う点
 * @param {number} rank
 * @param {boolean} dealerWins
 * @param {boolean} payerIsDealer
 */
export function tsumoPoints(rank, dealerWins, payerIsDealer) {
	if (dealerWins) return TSUMO_POINTS.dealer[rank];
	return TSUMO_POINTS.child[rank][payerIsDealer ? 1 : 0];
}

/**
 * @typedef {object} Score
 * @property {[string, number][]} yaku 役と翻数（ドラなどを含む）。役満のときは空
 * @property {string[]} yakuman 役満の名前
 * @property {number} han
 * @property {number} rank RANK_NAMES の番号
 * @property {string} rankName
 * @property {string} [note] 段の名前に添える説明
 * @property {number} chips 段や役満の祝儀
 * @property {string} chipLabel
 */

/**
 * 一番高くなる読み方で評価する。役がなければ null
 * @param {import('./yaku.js').WinContext} ctx
 * @param {import('./yaku.js').YakuRules} rules
 * @param {(reading: import('./yaku.js').Reading, ctx: import('./yaku.js').WinContext) => Score | null} toScore
 *   ドラなどを足して、点数の段と祝儀を決める
 * @returns {Score | null}
 */
export function bestScore(ctx, rules, toScore) {
	/** @type {Score | null} */
	let best = null;
	for (const reading of readings(ctx, rules)) {
		const score = toScore(reading, ctx);
		if (score && (!best || isBetter(score, best))) best = score;
	}
	return best;
}

function isBetter(a, b) {
	if (a.rank !== b.rank) return a.rank > b.rank;
	if (a.chips !== b.chips) return a.chips > b.chips;
	return a.han > b.han;
}

/**
 * アガりの内容を 1 つにまとめる。白ポッチを何に見立てるかが選べるときは、一番高くなるものにする
 * @param {{ evaluate: Function, chipsFor: Function }} rule
 *   evaluate は役と点数（役がなければ null）、chipsFor は祝儀の内訳。chipsFor の返す doubles は全体を倍にするもの、
 *   seasons は働く季節牌、allChips はロンでも全員からもらう枚数
 * @param {import('./rules.js').WinMaterial} win
 * @returns {import('./rules.js').Outcome}
 */
export function bestOutcome({ evaluate, chipsFor }, win) {
	let best = null;
	for (const ctx of win.contexts) {
		const score = evaluate(ctx);
		if (!score) continue;
		const bonus = chipsFor({ ...win, ctx, score });
		const { doubles = [] } = bonus;
		// 倍になるものが重なったら、2 つで 3 倍、3 つで 4 倍
		const total = bonus.chips.reduce((sum, [, n]) => sum + n, 0) * (1 + doubles.length);
		if (!best || score.rank > best.score.rank || (score.rank === best.score.rank && total > best.total)) {
			best = { kind: ctx.winKind, score, bonus, doubles, total };
		}
	}
	if (!best) throw new Error('win without yaku');
	const { score, bonus, doubles, total } = best;
	return {
		pocchiAs: win.asPocchi ? best.kind : null,
		/** 効果のあった季節牌の種類 */
		seasons: bonus.seasons ?? [],
		yaku: score.yaku,
		yakuman: score.yakuman,
		han: score.han,
		rank: score.rank,
		rankName: score.rankName,
		note: score.note ?? '',
		chips: bonus.chips.filter(([, n]) => n > 0),
		doubles,
		chipTotal: total,
		allChips: bonus.allChips ?? 0,
		flips: bonus.flips,
	};
}

/** 三人麻雀の 2 つに共通する決まり @satisfies {Partial<import('./rules.js').Rule>} */
export const SANMA = {
	players: 3,
	doubleYakuman: false,
	hasNuki: true,
	hasAborts: false,
	hasPao: false,
	hasTwoRoundWinds: false,
	notenPoints: 2000,
	// 続けるかどうかを選べるのは、最後の局だけ
	dealerMayPass: false,
	pay: {
		ron: (win, dealerWins) => ronPoints(win.rank, dealerWins),
		tsumo: (win, dealerWins, payerIsDealer) => tsumoPoints(win.rank, dealerWins, payerIsDealer),
	},
};
