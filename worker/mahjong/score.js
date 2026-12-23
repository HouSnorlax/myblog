// 役と点数。符計算はなく、翻数だけで点数が決まる。
// 祝儀のうち、翻数や役満で決まるもの（三倍満・数え役満・5 倍満・純正役満）もここで求める

import {
	AUTUMN,
	CHUN,
	EAST,
	HAKU,
	HATSU,
	M1,
	M9,
	NORTH,
	P1,
	P9,
	S1,
	S9,
	SUMMER,
	isHonor,
	isYaochu,
	numberOf,
	suitOf,
} from './tiles.js';
import { decompose, isSevenPairs, isThirteenOrphans, northAllowed } from './hand.js';

/** @typedef {import('./hand.js').Meld} Meld */
/** @typedef {import('./hand.js').Group} Group */

// 点数の段。夏は 1 つ上の段に上げる
export const RANK_NAMES = ['1翻', '2翻', '3翻', '満貫', '跳満', '倍満', '三倍満', '数え役満', '5倍満'];
const MANGAN = 3;
const SANBAIMAN = 6;
const YAKUMAN = 7;
const GOBAIMAN = 8;

/** 段ごとの祝儀 */
const RANK_CHIPS = { [SANBAIMAN]: 3, [YAKUMAN]: 5, [GOBAIMAN]: 8 };
/** 純正役満 1 つあたりの祝儀。夏で 5 倍満になったら 15 枚 */
const YAKUMAN_CHIPS = 10;
const YAKUMAN_SUMMER_CHIPS = 15;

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
function rankOfHan(han) {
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
 * アガりを評価するための材料
 * @typedef {object} WinContext
 * @property {number[]} counts 手の内の枚数（アガり牌を含む。白ポッチは見立てた牌として数える）
 * @property {Meld[]} melds
 * @property {number} winKind アガり牌の種類
 * @property {boolean} tsumo
 * @property {0 | 1 | 2} riichi 1 リーチ、2 ダブルリーチ
 * @property {boolean} ippatsu
 * @property {boolean} lastTile 山の最後の牌か
 * @property {boolean} rinshan
 * @property {boolean} chankan
 * @property {boolean} firstTurn 誰も鳴かないうちの、最初のツモか、それより前のロンか
 * @property {boolean} dealer
 * @property {number} seatWind
 * @property {number} roundWind
 * @property {number} dora 表ドラの枚数
 * @property {number} ura 裏ドラの枚数
 * @property {number} reds 赤 5 の枚数
 * @property {number} golds 金 5 の枚数
 * @property {number} fives 5 の枚数（赤と金に、5 に見立てた白ポッチを加えたもの）
 * @property {number} nuki 抜いた北の枚数
 * @property {number[]} seasons 効果が働く季節牌（抜いたものと、表示牌に出たもの）
 */

/**
 * @typedef {object} Score
 * @property {[string, number][]} yaku 役と翻数（ドラなどを含む）。純正役満のときは空
 * @property {string[]} yakuman 純正役満の名前
 * @property {number} han
 * @property {number} rank RANK_NAMES の番号
 * @property {string} rankName
 * @property {number} chips 段・純正役満の祝儀
 * @property {string} chipLabel
 */

/**
 * 一番高くなる読み方で評価する。役がなければ null
 * @param {WinContext} ctx
 * @returns {Score | null}
 */
export function evaluate(ctx) {
	/** @type {Score | null} */
	let best = null;
	for (const reading of readings(ctx)) {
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

/** 読み方ごとの役を、ドラや夏を足して点数の段にする */
function toScore({ yaku, yakuman }, ctx) {
	const summer = ctx.seasons.includes(SUMMER);
	if (yakuman.length === 0) {
		// 役が 1 つもなければ、ドラや槓があってもアガれない
		if (yaku.length === 0) return null;
		const extras = extraHan(ctx);
		const han = [...yaku, ...extras].reduce((sum, [, n]) => sum + n, 0);
		if (!isRiichiOnly(han, ctx)) {
			const base = rankOfHan(han);
			const rank = summer ? base + 1 : base;
			return {
				yaku: [...yaku, ...extras],
				yakuman: [],
				han,
				rank,
				rankName: RANK_NAMES[rank],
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
const isRiichiOnly = (han, ctx) => han === 1 && ctx.riichi === 1 && !ctx.tsumo && ctx.seasons.length === 0;

/** 役ではない翻（これだけではアガれない） */
function extraHan(ctx) {
	const kans = ctx.melds.filter((m) => m.type !== 'pon').length;
	/** @type {[string, number][]} */
	const extras = [
		['槓', kans],
		['ドラ', ctx.dora],
		['赤5', ctx.reds],
		['金5', ctx.golds],
		// 秋は 5 がドラ 2 つ分になる（祝儀は変わらない）
		['秋', ctx.seasons.includes(AUTUMN) ? ctx.fives : 0],
		// 4 枚そろえば、ドラ 8 つ分になる
		ctx.nuki === 4 ? ['四北', 8] : ['北', ctx.nuki],
		['裏ドラ', ctx.ura],
	];
	return extras.filter(([, n]) => n > 0);
}

/**
 * 考えられるすべての読み方と、それぞれの役
 * @param {WinContext} ctx
 * @returns {{ yaku: [string, number][], yakuman: string[] }[]}
 */
export function readings(ctx) {
	const { counts, melds, winKind } = ctx;
	const usesNorth = counts[NORTH] > 0;
	const found = [];
	if (melds.length === 0) {
		if (isThirteenOrphans(counts)) found.push({ yaku: [], yakuman: ['国士無双', ...firstTurnYakuman(ctx)] });
		if (isSevenPairs(counts)) {
			const reading = sevenPairs(ctx);
			if (!usesNorth || reading.yakuman.includes('字一色')) found.push(reading);
		}
	}
	for (const shape of decompose(counts, melds.length)) {
		if (usesNorth && !northAllowed(shape, melds)) continue;
		// アガり牌がどの面子（または雀頭）に入るかで、平和や三暗刻が変わる
		const places = new Map();
		if (shape.pair === winKind) places.set('pair', null);
		for (const group of shape.groups) {
			const has =
				group.type === 'tri' ? group.kind === winKind : winKind >= group.kind && winKind <= group.kind + 2;
			if (has) places.set(`${group.type}${group.kind}`, group);
		}
		for (const winGroup of places.values()) found.push(standard(ctx, shape, winGroup));
	}
	return found;
}

function firstTurnYakuman(ctx) {
	if (!ctx.firstTurn) return [];
	if (!ctx.tsumo) return ['人和'];
	return [ctx.dealer ? '天和' : '地和'];
}

/** 形に関係なく付く役 */
function commonYaku(ctx, menzen) {
	/** @type {[string, number][]} */
	const yaku = [];
	if (ctx.riichi === 1) yaku.push(['リーチ', 1]);
	if (ctx.riichi === 2) yaku.push(['ダブルリーチ', 2]);
	if (ctx.ippatsu) yaku.push(['一発', 1]);
	if (ctx.tsumo && menzen) yaku.push(['門前清自摸和', 1]);
	if (ctx.rinshan) yaku.push(['嶺上開花', 1]);
	if (ctx.chankan) yaku.push(['槍槓', 1]);
	if (ctx.lastTile) yaku.push([ctx.tsumo ? '海底摸月' : '河底撈魚', 1]);
	return yaku;
}

/** 使っている牌の種類の集まり方。混一色・清一色・萬子の混一色 */
function suitsUsed(kinds) {
	const suits = new Set(kinds.map(suitOf));
	const honors = suits.delete('z');
	return { suit: suits.size === 1 ? [...suits][0] : null, honors, allHonors: suits.size === 0 };
}

function sevenPairs(ctx) {
	const kinds = ctx.counts.flatMap((n, kind) => (n > 0 ? [kind] : []));
	const { suit, honors, allHonors } = suitsUsed(kinds);
	const yakuman = firstTurnYakuman(ctx);
	if (allHonors) yakuman.push('字一色');
	if (suit === 'm') yakuman.push('萬子の混一色');
	if (suit && suit !== 'm' && !honors) yakuman.push('清一色七対子');

	const yaku = commonYaku(ctx, true);
	yaku.push(['七対子', 2]);
	const fours = ctx.counts.filter((n) => n === 4).length;
	if (fours > 0) yaku.push([fours > 1 ? `4枚使い×${fours}` : '4枚使い', fours * 4]);
	if (kinds.every((k) => !isYaochu(k))) yaku.push(['断么九', 1]);
	if (kinds.every(isYaochu)) yaku.push(['混老頭', 2]);
	if (suit && suit !== 'm' && honors) yaku.push(['混一色', 3]);
	return { yaku, yakuman };
}

/** 緑一色に使える牌（二三四六八索と發） */
const GREEN = new Set([S1 + 1, S1 + 2, S1 + 3, S1 + 5, S1 + 7, HATSU]);

/**
 * 4 面子 1 雀頭の読み方
 * @param {WinContext} ctx
 * @param {{ pair: number, groups: Group[] }} shape
 * @param {Group | null} winGroup アガり牌が入った面子。雀頭なら null
 */
function standard(ctx, shape, winGroup) {
	const { melds, tsumo } = ctx;
	const { pair } = shape;
	const menzen = melds.every((m) => m.type === 'ankan');
	const sequences = shape.groups.filter((g) => g.type === 'seq').map((g) => g.kind);
	const handTriplets = shape.groups.filter((g) => g.type === 'tri');
	const triplets = [...handTriplets, ...melds].map((g) => g.kind);
	const kans = melds.filter((m) => m.type !== 'pon').length;
	// ロンした牌で完成した刻子は、鳴いた刻子と同じ扱い（三暗刻・四暗刻に数えない）
	const concealed =
		handTriplets.filter((g) => tsumo || g !== winGroup).length + melds.filter((m) => m.type === 'ankan').length;

	const kinds = [pair, ...triplets, ...sequences.flatMap((k) => [k, k + 1, k + 2])];
	const { suit, honors, allHonors } = suitsUsed(kinds);
	const winds = triplets.filter((k) => k >= EAST && k <= NORTH).length;
	const dragons = triplets.filter((k) => k >= HAKU && k <= CHUN).length;
	const run = longestTripletRun(triplets);
	const allTriplets = sequences.length === 0;

	const yakuman = firstTurnYakuman(ctx);
	if (concealed === 4) yakuman.push('四暗刻');
	if (dragons === 3) yakuman.push('大三元');
	if (allHonors) yakuman.push('字一色');
	if (winds === 4) yakuman.push('大四喜');
	if (winds === 3 && pair >= EAST && pair <= NORTH) yakuman.push('小四喜');
	if (kinds.every((k) => GREEN.has(k))) yakuman.push('緑一色');
	if (allTriplets && kinds.every((k) => isYaochu(k) && !isHonor(k))) yakuman.push('清老頭');
	if (kans === 4) yakuman.push('四槓子');
	if (melds.length === 0 && suit && suit !== 'm' && !honors && isNineGates(ctx.counts, suit)) yakuman.push('九蓮宝燈');
	if (run >= 4) yakuman.push('四連刻');
	if (suit === 'm') yakuman.push('萬子の混一色');

	const yaku = commonYaku(ctx, menzen);
	const isValuePair = pair >= HAKU || pair === ctx.seatWind || pair === ctx.roundWind;
	if (menzen && melds.length === 0 && sequences.length === 4 && !isValuePair && isTwoSided(winGroup, ctx.winKind)) {
		yaku.push(['平和', 1]);
	}
	if (kinds.every((k) => !isYaochu(k))) yaku.push(['断么九', 1]);
	if (menzen) {
		const sames = new Map();
		for (const k of sequences) sames.set(k, (sames.get(k) ?? 0) + 1);
		const doubles = [...sames.values()].reduce((sum, n) => sum + Math.floor(n / 2), 0);
		if (doubles === 1) yaku.push(['一盃口', 1]);
		if (doubles === 2) yaku.push(['二盃口', 3]);
	}
	if (triplets.includes(HAKU)) yaku.push(['白', 1]);
	if (triplets.includes(HATSU)) yaku.push(['發', 1]);
	if (triplets.includes(CHUN)) yaku.push(['中', 1]);
	if (triplets.includes(ctx.roundWind)) yaku.push(['場風', 1]);
	if (triplets.includes(ctx.seatWind)) yaku.push(['自風', 1]);
	if (
		[
			[M1, P1, S1],
			[M9, P9, S9],
		].some((same) => same.every((k) => triplets.includes(k)))
	) {
		yaku.push(['三色同刻', 2]);
	}
	if ([P1, S1].some((k) => [k, k + 3, k + 6].every((start) => sequences.includes(start)))) {
		yaku.push(['一気通貫', menzen ? 2 : 1]);
	}
	if (allTriplets) yaku.push(['対々和', 2]);
	if (concealed === 3) yaku.push(['三暗刻', 2]);
	if (kans === 3) yaku.push(['三槓子', 2]);
	if (run === 3) yaku.push(['三連刻', 2]);
	if (winds === 3) yaku.push(['三風', 2]);
	if (dragons === 2 && pair >= HAKU) yaku.push(['小三元', 2]);
	if (kinds.every(isYaochu)) yaku.push(['混老頭', 2]);
	// チャンタ系は翻数が高く、鳴くと半分になる（順子を含むものだけ。順子がなければ混老頭か清老頭）
	const allOutside =
		!allTriplets &&
		isYaochu(pair) &&
		triplets.every(isYaochu) &&
		sequences.every((k) => numberOf(k) === 1 || numberOf(k) === 7);
	if (allOutside && honors) yaku.push(['混全帯么九', menzen ? 4 : 2]);
	if (allOutside && !honors) yaku.push(['純全帯么九', menzen ? 8 : 4]);
	if (suit && suit !== 'm') {
		if (honors) yaku.push(['混一色', menzen ? 3 : 2]);
		else yaku.push(['清一色', menzen ? 6 : 5]);
	}
	return { yaku, yakuman };
}

/** 両面待ちで順子が完成したか（平和の条件） */
function isTwoSided(winGroup, winKind) {
	if (!winGroup || winGroup.type !== 'seq') return false;
	const n = numberOf(winGroup.kind);
	// 789 の 7 と 123 の 3 は辺張、真ん中の牌は嵌張
	return (winKind === winGroup.kind && n !== 7) || (winKind === winGroup.kind + 2 && n !== 1);
}

/** 同じ色で数字が続いている刻子の、一番長い並び（三連刻・四連刻） */
function longestTripletRun(triplets) {
	let longest = 0;
	for (const start of triplets) {
		if (suitOf(start) !== 'p' && suitOf(start) !== 's') continue;
		let length = 1;
		while (triplets.includes(start + length) && suitOf(start + length) === suitOf(start)) length++;
		longest = Math.max(longest, length);
	}
	return longest;
}

/** 1112345678999 に、同じ色のどれか 1 枚を足した形 */
function isNineGates(counts, suit) {
	const first = suit === 'p' ? P1 : S1;
	return Array.from({ length: 9 }, (_, i) => counts[first + i]).every((n, i) => n >= (i === 0 || i === 8 ? 3 : 1));
}
