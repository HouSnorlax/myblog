// 手牌の形から付く役。ドラや祝儀、点数は見ない（score.js と、ゲームごとの gotou.js・ragna.js・jewel.js が扱う）

import {
	CHUN,
	EAST,
	HAKU,
	HATSU,
	M1,
	M9,
	MAN1,
	NORTH,
	P1,
	P9,
	S1,
	S9,
	isHonor,
	isYaochu,
	kindName,
	numberOf,
	suitOf,
} from './tiles.js';
import { decompose, isKan, isSevenPairs, isThirteenOrphans, northAllowed, northAllowedInPairs } from './hand.js';

/** @typedef {import('./hand.js').Meld} Meld */
/** @typedef {import('./hand.js').Group} Group */

/**
 * アガりを評価するための材料
 * @typedef {object} WinContext
 * @property {number[]} counts 手の内の枚数（アガり牌を含む。白ポッチは見立てた牌として数える）
 * @property {Meld[]} melds
 * @property {boolean} menzen 門前か（鳴いても門前と同じに扱う牌があるときも、true）
 * @property {number} winKind アガり牌の種類
 * @property {boolean} standsIn 白ポッチなどを、違う種類の牌に見立てているか
 * @property {boolean} tsumo
 * @property {0 | 1 | 2} riichi 1 リーチ、2 ダブルリーチ
 * @property {boolean} [open] オープン立直か
 * @property {boolean} [twin] ダブルターコイズ立直か
 * @property {boolean} ippatsu
 * @property {boolean} lastTile 山の最後の牌か
 * @property {boolean} rinshan
 * @property {boolean} chankan
 * @property {boolean} firstTurn 誰も鳴かないうちの、最初のツモか、それより前のロンか
 * @property {boolean} dealer
 * @property {number} seatWind
 * @property {number[]} roundWinds
 * @property {number} dora 表ドラの枚数
 * @property {number} ura 裏ドラの枚数
 * @property {number[]} ids 手の内と鳴いた面子の牌（アガり牌を含む）
 * @property {number[]} kinds その種類（白ポッチは見立てた牌の種類）
 * @property {number} nuki 抜いた北の枚数
 * @property {number[]} pulled 自動で抜いた牌（季節牌か五萬）
 * @property {number[]} shown めくれている表示牌（アガった人がリーチしていれば、裏ドラ表示牌も）
 */

/**
 * 役の決まりのうち、ゲームによって違うもの
 * @typedef {object} YakuRules
 * @property {import('./hand.js').ShapeRules} shapes
 * @property {boolean} houseYaku 五等サンマの役（4 翻のチャンタ、三連刻、人和など）を使うか。使わなければ一般的な役だけ
 * @property {boolean} doubleYakuman ダブル役満になる待ち（四暗刻単騎など）を、名前で分けるか
 */

/**
 * 1 つの読み方。役満の名前があれば、ほかの役の翻は数えない
 * @typedef {object} Reading
 * @property {[string, number][]} yaku
 * @property {string[]} yakuman
 * @property {{ pair: number, groups: Group[] }} [shape] 4 面子 1 雀頭の分け方。七対子と国士無双にはない
 * @property {Group | null} [winGroup] アガり牌が入った面子。雀頭なら null
 */

/**
 * 考えられるすべての読み方と、それぞれの役
 * @param {WinContext} ctx
 * @param {YakuRules} rules
 * @returns {Reading[]}
 */
export function readings(ctx, rules) {
	const { counts, melds, winKind } = ctx;
	const { shapes, houseYaku, doubleYakuman } = rules;
	/** @type {Reading[]} */
	const found = [];
	if (melds.length === 0) {
		if (isThirteenOrphans(counts, shapes)) {
			const name = doubleYakuman && counts[winKind] === 2 ? '国士無双十三面待ち' : '国士無双';
			found.push({ yaku: [], yakuman: [name, ...firstTurnYakuman(ctx, houseYaku)] });
		}
		if (isSevenPairs(counts, shapes) && northAllowedInPairs(counts, shapes)) found.push(sevenPairs(ctx, houseYaku));
	}
	for (const shape of decompose(counts, melds.length)) {
		if (counts[NORTH] > 0 && !northAllowed(shape, melds, shapes)) continue;
		// アガり牌がどの面子（または雀頭）に入るかで、平和や三暗刻が変わる
		const places = new Map();
		if (shape.pair === winKind) places.set('pair', null);
		for (const group of shape.groups) {
			const has =
				group.type === 'tri' ? group.kind === winKind : winKind >= group.kind && winKind <= group.kind + 2;
			if (has) places.set(`${group.type}${group.kind}`, group);
		}
		for (const winGroup of places.values()) found.push(standard(ctx, shape, winGroup, rules));
	}
	return found;
}

function firstTurnYakuman(ctx, houseYaku) {
	if (!ctx.firstTurn) return [];
	if (!ctx.tsumo) return houseYaku ? ['人和'] : [];
	return [ctx.dealer ? '天和' : '地和'];
}

/** 形に関係なく付く役 */
function commonYaku(ctx) {
	/** @type {[string, number][]} */
	const yaku = [];
	if (ctx.riichi === 1) yaku.push(['リーチ', 1]);
	if (ctx.riichi === 2) yaku.push(['ダブルリーチ', 2]);
	if (ctx.open) yaku.push(['オープン', 1]);
	if (ctx.twin) yaku.push(['ダブルターコイズ', 1]);
	if (ctx.ippatsu) yaku.push(['一発', 1]);
	if (ctx.tsumo && ctx.menzen) yaku.push(['門前清自摸和', 1]);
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

function sevenPairs(ctx, houseYaku) {
	const kinds = ctx.counts.flatMap((n, kind) => (n > 0 ? [kind] : []));
	const { suit, honors, allHonors } = suitsUsed(kinds);
	const yakuman = firstTurnYakuman(ctx, houseYaku);
	if (allHonors) yakuman.push('字一色');
	if (houseYaku && suit === 'm') yakuman.push('萬子の混一色');
	if (houseYaku && suit && suit !== 'm' && !honors) yakuman.push('清一色七対子');

	const yaku = commonYaku(ctx);
	yaku.push(['七対子', 2]);
	const fours = ctx.counts.filter((n) => n === 4).length;
	if (fours > 0) yaku.push([fours > 1 ? `4枚使い×${fours}` : '4枚使い', fours * 4]);
	if (kinds.every((k) => !isYaochu(k))) yaku.push(['断么九', 1]);
	if (kinds.every(isYaochu)) yaku.push(['混老頭', 2]);
	if (suit) yaku.push(honors ? ['混一色', 3] : ['清一色', 6]);
	return { yaku, yakuman };
}

/** 緑一色に使える牌（二三四六八索と發） */
const GREEN = new Set([S1 + 1, S1 + 2, S1 + 3, S1 + 5, S1 + 7, HATSU]);

/** 色ごとの一。続けて九まで並ぶ（三人麻雀の萬子には続きがないので、麻雀jewel の萬子だけ） */
const SUIT_STARTS = { m: MAN1, p: P1, s: S1 };
/** 同じ数字の三色 */
const SAME_NUMBERS = [
	[M1, P1, S1],
	[M9, P9, S9],
	...Array.from({ length: 9 }, (_, i) => Object.values(SUIT_STARTS).map((first) => first + i)),
];

const isDragon = (kind) => kind >= HAKU && kind <= CHUN;

/**
 * 4 面子 1 雀頭の読み方
 * @param {WinContext} ctx
 * @param {{ pair: number, groups: Group[] }} shape
 * @param {Group | null} winGroup アガり牌が入った面子。雀頭なら null
 * @param {YakuRules} rules
 * @returns {Reading}
 */
function standard(ctx, shape, winGroup, { houseYaku, doubleYakuman }) {
	const { melds, tsumo, menzen } = ctx;
	const { pair } = shape;
	const kindsOf = (groups) => groups.map((g) => g.kind);
	const handTriplets = shape.groups.filter((g) => g.type === 'tri');
	const sequences = kindsOf([...shape.groups.filter((g) => g.type === 'seq'), ...melds.filter((m) => m.type === 'chi')]);
	const triplets = kindsOf([...handTriplets, ...melds.filter((m) => m.type !== 'chi')]);
	const kans = melds.filter(isKan).length;
	// ロンした牌で完成した刻子は、鳴いた刻子と同じ扱い（三暗刻・四暗刻に数えない）
	const concealed =
		handTriplets.filter((g) => tsumo || g !== winGroup).length + melds.filter((m) => m.type === 'ankan').length;

	const kinds = [pair, ...triplets, ...sequences.flatMap((k) => [k, k + 1, k + 2])];
	const { suit, honors, allHonors } = suitsUsed(kinds);
	const winds = triplets.filter((k) => k >= EAST && k <= NORTH).length;
	const dragons = triplets.filter(isDragon).length;
	const run = houseYaku ? longestTripletRun(triplets) : 0;
	const allTriplets = sequences.length === 0;

	const yakuman = firstTurnYakuman(ctx, houseYaku);
	if (concealed === 4) yakuman.push(doubleYakuman && winGroup === null ? '四暗刻単騎' : '四暗刻');
	if (dragons === 3) yakuman.push('大三元');
	if (allHonors) yakuman.push('字一色');
	if (winds === 4) yakuman.push('大四喜');
	if (winds === 3 && pair >= EAST && pair <= NORTH) yakuman.push('小四喜');
	if (kinds.every((k) => GREEN.has(k))) yakuman.push('緑一色');
	if (allTriplets && kinds.every((k) => isYaochu(k) && !isHonor(k))) yakuman.push('清老頭');
	if (kans === 4) yakuman.push('四槓子');
	if (melds.length === 0 && suit && !honors && isNineGates(ctx.counts, suit)) {
		yakuman.push(doubleYakuman && isPureNineGates(ctx, suit) ? '純正九蓮宝燈' : '九蓮宝燈');
	}
	if (run >= 4) yakuman.push('四連刻');
	if (houseYaku && suit === 'm') yakuman.push('萬子の混一色');

	const yaku = commonYaku(ctx);
	const isValuePair = isDragon(pair) || pair === ctx.seatWind || ctx.roundWinds.includes(pair);
	if (menzen && sequences.length === 4 && !isValuePair && isTwoSided(winGroup, ctx.winKind)) {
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
	for (const wind of ctx.roundWinds) {
		// 場風が 2 つあるときは、どちらのことか分かるように書く
		if (triplets.includes(wind)) yaku.push([ctx.roundWinds.length > 1 ? `場風（${kindName(wind)}）` : '場風', 1]);
	}
	if (triplets.includes(ctx.seatWind)) yaku.push(['自風', 1]);
	if (SAME_NUMBERS.some((same) => same.every((k) => triplets.includes(k)))) yaku.push(['三色同刻', 2]);
	if (SAME_NUMBERS.some((same) => same.every((k) => sequences.includes(k)))) yaku.push(['三色同順', menzen ? 2 : 1]);
	if (Object.values(SUIT_STARTS).some((k) => [k, k + 3, k + 6].every((start) => sequences.includes(start)))) {
		yaku.push(['一気通貫', menzen ? 2 : 1]);
	}
	if (allTriplets) yaku.push(['対々和', 2]);
	if (concealed === 3) yaku.push(['三暗刻', 2]);
	if (kans === 3) yaku.push(['三槓子', 2]);
	if (run === 3) yaku.push(['三連刻', 2]);
	if (houseYaku && winds === 3) yaku.push(['三風', 2]);
	if (dragons === 2 && isDragon(pair)) yaku.push(['小三元', 2]);
	if (kinds.every(isYaochu)) yaku.push(['混老頭', 2]);
	// 順子を含むものだけ（順子がなければ混老頭か清老頭）。五等サンマでは翻数が高い
	const allOutside =
		!allTriplets &&
		isYaochu(pair) &&
		triplets.every(isYaochu) &&
		sequences.every((k) => numberOf(k) === 1 || numberOf(k) === 7);
	if (allOutside) {
		const [name, closed, open] = honors
			? ['混全帯么九', ...(houseYaku ? [4, 2] : [2, 1])]
			: ['純全帯么九', ...(houseYaku ? [8, 4] : [3, 2])];
		yaku.push([name, menzen ? closed : open]);
	}
	if (suit) yaku.push(honors ? ['混一色', menzen ? 3 : 2] : ['清一色', menzen ? 6 : 5]);
	return { yaku, yakuman, shape, winGroup };
}

/** 両面待ちで順子が完成したか（平和の条件） */
export function isTwoSided(winGroup, winKind) {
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

/** 1112345678999 の枚数 */
const NINE_GATES = [3, 1, 1, 1, 1, 1, 1, 1, 3];

/** 1112345678999 に、同じ色のどれか 1 枚を足した形 */
const isNineGates = (counts, suit) => NINE_GATES.every((n, i) => counts[SUIT_STARTS[suit] + i] >= n);

/** どの牌でもアガれる、九面待ちの九蓮宝燈か */
const isPureNineGates = ({ counts, winKind }, suit) =>
	counts[winKind] === NINE_GATES[winKind - SUIT_STARTS[suit]] + 1;
