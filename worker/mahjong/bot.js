// BOT の打ち方。人と同じように、その席から見えるもの（view.js の viewFor）だけで決める。
//
// 手を進める  テンパイに近く、受け入れの多い形を残す。ドラや色付きの牌は残しやすくする
// 鳴く        役が付く形でテンパイに近づき、早いか高いときだけ
// 守る        リーチした人がいて、自分の手が遠ければ、当たりにくい牌から切る

import {
	CHUN,
	HAKU,
	HATSU,
	M1,
	M9,
	MAN1,
	NORTH,
	doraOf,
	isHonor,
	isSeason,
	isYaochu,
	kindOf,
	markOf,
	numberOf,
	suitOf,
} from './tiles.js';
import { bannedAfterCall, roundWindsOf } from './game.js';
import { countKinds, isOpen } from './hand.js';
import { CHIP_POINTS } from './jewel.js';
import { orphansShanten, pairsShanten, standardShanten } from './shanten.js';

/** 色や印のある牌の、ドラ何枚分として大事にするか @type {Record<import('./tiles.js').Mark, number>} */
const MARK_VALUES = {
	red: 1,
	gold: 2,
	blue: 1,
	rainbow: 1,
	purple: 2,
	pink: 2,
	ragna: 2,
	pocchi: 0.5,
	double: 1,
	// 麻雀jewel の宝石。ドラと、祝儀の多さ
	amethyst: 4,
	pearl: 3,
	turquoise: 3,
	carnelian: 3,
	diamond: 3,
	golden: 3,
	tourmaline: 4,
	crystal: 3,
	garnet: 3,
	lapis: 4,
	emerald: 2,
	topaz: 1,
};

/**
 * 1 つの席から見える状況
 * @typedef {object} Situation
 * @property {any} view viewFor の結果
 * @property {import('./rules.js').Rule} rule
 * @property {any} own 自分の席の、ほかの人にも見えるもの
 * @property {number[]} hand 手の内の牌（ツモった牌を含む）
 * @property {number[]} left 種類ごとの、どこにも見えていない枚数
 * @property {number[]} dora ドラの種類（重なっていれば同じ種類が並ぶ）
 * @property {number[]} valueKinds 刻子にすれば役になる種類
 * @property {Set<number>[]} threats リーチした人ごとの、その人には当たらない種類。
 *   オープン立直の人は入れない（当たり牌は、選べる操作に入っていない）
 */

/**
 * @param {any} view viewFor の結果。選べる操作（me.actions）があること
 * @param {import('./rules.js').Rule} rule
 * @returns {string} 選んだ操作
 */
export function chooseAction(view, rule) {
	const { actions } = view.me;
	for (const action of ['roll', 'tsumo', 'ron']) if (actions.includes(action)) return action;
	if (actions.includes('ok')) return actions.includes('stop') && wantsToStop(view) ? 'stop' : 'ok';
	if (view.me.choices.length > 0) return `carnelian:${bestChoice(view.me, rule)}`;
	const situation = lookAround(view, rule);
	return actions.includes('pass') ? chooseCall(situation) : chooseTurn(situation);
}

/** 最後の局で続けられるときは、トップなら終わりにする */
const wantsToStop = ({ points, result, me }) =>
	result.stopEnds && points.every((n, seat) => seat === me.seat || n < points[me.seat]);

/** カーネリアンの使い方。祝儀を点に直して、多いほうを選ぶ */
function bestChoice({ choices, drawn }, { players }) {
	const payers = drawn === null ? 1 : players - 1;
	const worth = ({ points, chipTotal }) => points + chipTotal * CHIP_POINTS * payers;
	return choices.reduce((best, choice) => (worth(choice) > worth(best) ? choice : best)).carnelian;
}

/** @returns {Situation} */
function lookAround(view, rule) {
	const { me, players, indicators, round } = view;
	const own = players[me.seat];
	const hand = me.drawn === null ? me.tiles : [...me.tiles, me.drawn];
	const seen = countKinds([
		...hand,
		...indicators,
		...players.flatMap((p, seat) => [
			...p.river.map((t) => t.id),
			...p.melds.flatMap((m) => m.tiles),
			...p.nuki,
			// オープン立直の手牌
			...(p.open && seat !== me.seat ? (p.tiles ?? []) : []),
		]),
	]);
	return {
		view,
		rule,
		own,
		hand,
		left: seen.map((n) => 4 - n),
		dora: indicators.map(doraOf),
		valueKinds: [...new Set([HAKU, HATSU, CHUN, own.wind, ...roundWindsOf(rule, round)])],
		threats: players.flatMap((p, seat) => (p.riichi && !p.open && seat !== me.seat ? [safeKinds(players, seat)] : [])),
	};
}

/** その人が捨てた牌の種類（鳴かれた牌も含む）。フリテンになるので、その人には当たらない */
function safeKinds(players, seat) {
	const called = players.flatMap((p) => p.melds).filter((m) => m.from === seat);
	return new Set([...players[seat].river.map((t) => t.id), ...called.map((m) => m.called)].map(kindOf));
}

// ---------------------------------------------------------------- テンパイまでの遠さ

/** 考えられないほど遠いことを表すシャンテン数 */
const HOPELESS = 20;

/** 二〜八だけの面子か */
const isSimpleMeld = ({ type, kind }) => !isYaochu(kind) && (type !== 'chi' || numberOf(kind) <= 6);

/**
 * 鳴いた手で狙える役ごとの、シャンテン数と翻数。鳴くと役がなければアガれないので、役の付く形だけを考える
 * @param {Situation} situation
 * @param {number[]} counts
 * @param {import('./hand.js').Meld[]} melds
 * @param {boolean} [hasTileYaku] 牌だけで役が付いているか（麻雀jewel の「Jewel」）
 */
function openRoutes({ valueKinds, left, rule: { shapes } }, counts, melds, hasTileYaku = false) {
	const groups = 4 - melds.length;
	const near = (limits, tiles = counts, need = groups) => standardShanten(tiles, need, shapes, limits);
	const triplets = melds.filter((m) => m.type !== 'chi').map((m) => m.kind);
	const values = triplets.filter((kind) => valueKinds.includes(kind)).length;
	const sure = values + (hasTileYaku ? 1 : 0);
	const routes = sure > 0 ? [{ shanten: near(), han: sure }] : [];
	for (const kind of valueKinds) {
		const missing = Math.max(0, 3 - counts[kind]);
		if (groups === 0 || counts[kind] < 2 || left[kind] < missing) continue;
		const rest = counts.slice();
		rest[kind] = 0;
		routes.push({ shanten: near({}, rest, groups - 1) + missing, han: sure + 1 });
	}
	if (melds.every(isSimpleMeld)) routes.push({ shanten: near({ simples: true }), han: 1 });
	if (triplets.length === melds.length) routes.push({ shanten: near({ triplets: true }), han: sure + 2 });
	// 三人麻雀の萬子は少なすぎるので、混一色を狙わない
	for (const suit of shapes.kinds.includes(MAN1) ? ['p', 's', 'm'] : ['p', 's']) {
		if (melds.every((m) => isHonor(m.kind) || suitOf(m.kind) === suit)) {
			routes.push({ shanten: near({ suit }), han: sure + 2 });
		}
	}
	return routes;
}

/**
 * @param {Situation} situation
 * @param {number[]} counts
 * @param {import('./hand.js').Meld[]} melds
 * @param {boolean} [hasTileYaku]
 */
function shantenOf(situation, counts, melds, hasTileYaku) {
	const { shapes } = situation.rule;
	if (melds.some(isOpen)) {
		return Math.min(HOPELESS, ...openRoutes(situation, counts, melds, hasTileYaku).map((r) => r.shanten));
	}
	const standard = standardShanten(counts, 4 - melds.length, shapes);
	if (melds.length > 0) return standard;
	return Math.min(standard, pairsShanten(counts, shapes), orphansShanten(counts));
}

/** 牌だけで役が付くか @param {Situation} situation @param {number[]} ids @param {import('./hand.js').Meld[]} melds */
const hasTileYaku = ({ rule }, ids, melds) =>
	Boolean(rule.hasTileYaku?.({ ids: [...ids, ...melds.flatMap((m) => m.tiles)], standsIn: false }));

// ---------------------------------------------------------------- 切る牌

/** ドラや色付きの牌としての大事さ */
const valueOf = ({ dora }, id) =>
	dora.filter((kind) => kind === kindOf(id)).length + (MARK_VALUES[markOf(id)] ?? 0);

/**
 * 切る牌の候補を、手を進めるのに良い順に並べる
 * @param {Situation} situation
 * @param {number[]} hand 切る前の手の内
 * @param {import('./hand.js').Meld[]} melds
 * @param {number[]} candidates
 * @param {number} [limit] どれを切ってもこのシャンテン数より遠ければ、細かく調べずに空の並びを返す
 */
function rankDiscards(situation, hand, melds, candidates, limit = HOPELESS) {
	const { left, rule } = situation;
	const counts = countKinds(hand);
	const total = hand.reduce((sum, id) => sum + valueOf(situation, id), 0);
	/** 見た目の同じ牌は、どれを切っても同じ */
	const looks = new Map(candidates.map((id) => [`${kindOf(id)} ${markOf(id)}`, id]));
	const options = [...looks.values()].map((id) => {
		counts[kindOf(id)]--;
		const tileYaku = hasTileYaku(situation, hand.filter((t) => t !== id), melds);
		const shanten = shantenOf(situation, counts, melds, tileYaku);
		counts[kindOf(id)]++;
		return { id, shanten, tileYaku, useful: 0, score: 0 };
	});
	const nearest = Math.min(...options.map((o) => o.shanten));
	if (nearest > limit) return [];
	for (const option of options) {
		if (option.shanten > nearest) continue;
		const kind = kindOf(option.id);
		counts[kind]--;
		for (const k of rule.shapes.kinds) {
			if (left[k] === 0) continue;
			counts[k]++;
			if (shantenOf(situation, counts, melds, option.tileYaku) < nearest) option.useful += left[k];
			counts[k]--;
		}
		counts[kind]++;
		option.score = option.useful * (1 + 0.3 * (total - valueOf(situation, option.id)));
	}
	return options.sort((a, b) => a.shanten - b.shanten || b.score - a.score || loneliness(b.id) - loneliness(a.id));
}

/** 同じくらいなら先に切る牌ほど大きい。字牌、端の牌、真ん中の牌の順 */
const loneliness = (id) => Math.abs(numberOf(kindOf(id)) - 5);

/**
 * その牌で放銃しそうな度合い（およそ %）。リーチした人の分を足す
 * @param {Situation} situation
 * @param {number} id
 */
function dangerOf({ threats, left }, id) {
	const kind = kindOf(id);
	return threats.reduce((sum, safe) => sum + (safe.has(kind) ? 0 : riskOf(kind, safe, left)), 0);
}

function riskOf(kind, safe, left) {
	// 順子にならない牌に当たるのは、単騎とシャンポンだけ
	if (isHonor(kind) || kind === M1 || kind === M9) return [0.3, 1.5, 3.5, 5.5][left[kind]] ?? 5.5;
	const n = numberOf(kind);
	let risk = Math.min(n, 10 - n, 3) + 0.5;
	for (const step of [1, -1]) {
		const other = n + step * 3;
		if (other < 1 || other > 9) continue;
		// 両面待ちは、反対側の待ちが現物（スジ）か、間の牌が残っていない（壁）ならありえない
		if (safe.has(kind + step * 3) || left[kind + step] === 0 || left[kind + step * 2] === 0) continue;
		risk += 4.5;
	}
	return risk;
}

/** リーチした人がいるときに切る牌。手が近ければ少し危なくても進め、遠ければ一番安全な牌を切る */
function pickSafely(situation, ranked) {
	const [best] = ranked;
	const value = situation.own.nuki.length + situation.hand.reduce((sum, id) => sum + valueOf(situation, id), 0);
	const limit = best.shanten <= 0 ? 100 : best.shanten === 1 ? (value >= 4 ? 9 : 5) : 2;
	const danger = new Map(ranked.map((o) => [o, dangerOf(situation, o.id)]));
	const forward = ranked.find((o) => o.shanten === best.shanten && danger.get(o) <= limit);
	return forward ?? [...ranked].sort((a, b) => danger.get(a) - danger.get(b))[0];
}

// ---------------------------------------------------------------- 自分の番

/** @param {Situation} situation */
function chooseTurn(situation) {
	const { view, own, hand, threats } = situation;
	const { actions } = view.me;
	if (actions.includes('nuki') && !needsNorth(situation)) return 'nuki';
	// 国士無双が近くなければ、九種九牌で流す
	if (actions.includes('nine') && orphansShanten(countKinds(hand)) > 2) return 'nine';
	const candidates = actions.filter((a) => a.startsWith('discard:')).map((a) => Number(a.slice('discard:'.length)));
	const ranked = rankDiscards(situation, hand, own.melds, candidates);
	const kan = chooseKan(situation, ranked[0].shanten);
	if (kan) return kan;
	const choice = threats.length > 0 ? pickSafely(situation, ranked) : ranked[0];
	return declare(situation, choice) ?? `discard:${choice.id}`;
}

/** 国士無双に一番近い手で、1 枚だけの北なら抜かない */
function needsNorth({ hand, own, rule }) {
	const counts = countKinds(hand);
	if (counts[NORTH] !== 1 || own.melds.length > 0) return false;
	const others = Math.min(standardShanten(counts, 4, rule.shapes), pairsShanten(counts, rule.shapes));
	return orphansShanten(counts) < others;
}

/** 手が遅くならない槓だけをする。リーチした人がいれば、テンパイのときだけ */
function chooseKan(situation, shanten) {
	const { view, own, hand, threats } = situation;
	if (threats.length > 0 && shanten > 0) return null;
	return view.me.actions.find((action) => {
		const [name, value] = action.split(':');
		if (name !== 'ankan' && name !== 'kakan') return false;
		// リーチ後に選べる暗槓は、待ちの変わらないものだけ
		if (own.riichi) return true;
		const kind = Number(value);
		const rest = countKinds(hand.filter((id) => kindOf(id) !== kind));
		const melds = name === 'kakan' ? own.melds : [...own.melds, { type: 'ankan', kind, tiles: [] }];
		return shantenOf(situation, rest, melds, hasTileYaku(situation, hand, own.melds)) <= shanten;
	});
}

/** その牌を切ってテンパイするなら、リーチする。待ちの牌がほとんど残っていなければ、しない */
function declare({ view, threats }, { id, shanten, useful }) {
	const { actions, seat } = view.me;
	if (shanten !== 0 || useful < 2 || view.remaining < 4) return null;
	const isEarly = threats.length === 0 && view.remaining >= 18;
	const kinds = [
		// 1 回の番で 2 回ツモれるほうが、いつでも得
		'twin',
		useful >= 5 && isEarly && view.points[seat] >= 20000 && 'ragna',
		// 待ちが悪ければ、ほかの人からは出にくいので、手牌を見せて祝儀を狙う
		useful <= 4 && isEarly && 'open',
		'riichi',
	];
	const kind = kinds.find((name) => name && actions.includes(`${name}:${id}`));
	return kind ? `${kind}:${id}` : null;
}

// ---------------------------------------------------------------- 鳴き

/** @param {Situation} situation */
function chooseCall(situation) {
	const { view, own, hand, threats } = situation;
	const { hasNuki } = situation.rule;
	const wasOpen = own.melds.some(isOpen);
	const now = shantenOf(situation, countKinds(hand), own.melds, hasTileYaku(situation, hand, own.melds));
	// 手が進まない鳴きはしない。守る場面では、テンパイするときだけ。門前を崩すのは、アガりが遠くないときだけ
	const limit = Math.min(now - 1, threats.length > 0 ? 0 : wasOpen ? HOPELESS : 2);
	let best = null;
	for (const action of view.me.actions) {
		const [name, value] = action.split(':');
		// 大明槓はしない
		if (name !== 'pon' && name !== 'chi') continue;
		const used = value.split(',').map(Number);
		const called = view.me.target.id;
		const kinds = [...used, called].map(kindOf);
		const melds = [...own.melds, { type: name, kind: Math.min(...kinds), tiles: [...used, called] }];
		const rest = hand.filter((id) => !used.includes(id));
		const banned = bannedAfterCall(name, used, kindOf(called));
		const candidates = rest.filter((id) => !(hasNuki && kindOf(id) === NORTH) && !banned.includes(kindOf(id)));
		if (candidates.length === 0) continue;
		const [choice] = rankDiscards(situation, rest, melds, candidates, limit);
		if (!choice) continue;
		if (!best || choice.shanten < best.shanten || (choice.shanten === best.shanten && choice.score > best.score)) {
			best = { action, melds, rest: rest.filter((id) => id !== choice.id), ...choice };
		}
	}
	if (!best) return 'pass';
	// 一度鳴いた手は、早くアガるだけ
	if (wasOpen) return best.action;
	const han = openHan(situation, best);
	const isWorth = [han >= 2 && best.useful >= 3, han >= 2, han >= 3][best.shanten] ?? false;
	return isWorth ? best.action : 'pass';
}

/** 鳴いた手でアガったときの、およその翻数 */
function openHan(situation, { rest, melds, shanten }) {
	const { own } = situation;
	const yaku = openRoutes(situation, countKinds(rest), melds, hasTileYaku(situation, rest, melds))
		.filter((route) => route.shanten === shanten)
		.map((route) => route.han);
	const tiles = [...rest, ...melds.flatMap((m) => m.tiles)];
	const dora = tiles.reduce((sum, id) => sum + Math.min(1, valueOf(situation, id)), 0);
	// 自動で抜いた牌のうち、五萬は 1 枚で 1 翻になる。季節牌そのものに翻はない
	const pulled = own.seasons.filter((id) => !isSeason(kindOf(id))).length;
	return Math.max(0, ...yaku) + dora + own.nuki.length + pulled;
}
