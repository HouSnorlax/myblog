// テスト用の道具。牌を「123p rgp Pz」のような文字で書き、好きな山を並べて対局を作る

import { act, advance, createGame, legalActions } from '../game.js';
import { evaluate as evaluateGotou } from '../gotou.js';
import { countKinds } from '../hand.js';
import { evaluate as evaluateRagna } from '../ragna.js';
import { ruleOf } from '../rules.js';
import { EAST, HAKU, M1, M9, MAN1, P1, P5, POCCHI, S1, S5, isAutoPulled, kindOf, markOf, suitOf } from '../tiles.js';

/** 色や印を付けて書いた牌が、同じ種類の 4 枚のうちのどれか */
const MARKED = {
	gotou: { rp: [0, 1], gp: [2, 3], rs: [0, 1], gs: [2, 3], Pz: [0] },
	ragna: { kp: [0], np: [1], gs: [0], vs: [1], Wz: [0], Pz: [1], rm: [0], bm: [1], gm: [2], xm: [3] },
};
/** 麻雀jewel の宝石 */
const JEWEL_MARKS = {
	m: { l: 'lapis', e: 'emerald' },
	p: { a: 'amethyst', w: 'pearl', t: 'turquoise', c: 'carnelian', d: 'diamond', g: 'golden' },
	s: { t: 'tourmaline', c: 'crystal', g: 'garnet', a: 'amethyst' },
	z: { T: 'topaz', A: 'amethyst', G: 'golden', N: 'garnet' },
};
/** 宝石を書かないときに使うもの */
export const JEWELS = { m: 'lapis', p: 'amethyst', s: 'tourmaline' };

/** そのゲームで使うすべての牌 */
const setOf = (rule, jewels) => ruleOf({ rule }).tilesFor({ ...JEWELS, ...jewels });

/**
 * 牌の書き方を id の並びに直す。
 * 数字の後に m 萬子 / p 筒子 / s 索子 / z 字牌（1〜7 が東南西北白發中）/ f 季節牌（1〜4 が春夏秋冬）。
 * 色や印のある牌は、数字の代わりに次の文字で書く。同じ牌を何度書いても別の 1 枚になる
 *   五等サンマ  r 赤 5 / g 金 5（5 と書くと、赤から順に使う）/ Pz 白ポッチ
 *   ラグナ麻雀  kp ピンク五筒 / np ラグナ五筒 / gs 金五索 / vs 紫五索 / Wz ダブルポッチ / Pz 白ポッチ /
 *               rm bm gm xm 赤・青・金・虹の五萬（5p 5s 5z と書くと、色や印のないものだけを使う）
 *   麻雀jewel   lm em ラピスラズリ・エメラルドの 5m / ap wp tp cp dp gp アメジスト・パール・ターコイズ・カーネリアン・
 *               ブラックダイヤ・ゴールドの 5p / ts cs gs as トルマリン・クリスタル・ガーネット・アメジストの 5s /
 *               Tz Az Gz Nz トパーズ・アメジスト・ゴールド發・ガネクリ北のポッチ（jewels で選んだ宝石だけを使える）
 * @param {string} text
 * @param {{ used?: Set<number>, rule?: 'gotou' | 'ragna' | 'jewel', jewels?: object }} [options] used はすでに使った牌
 */
export function tiles(text, { used = new Set(), rule = 'gotou', jewels } = {}) {
	const ids = [];
	for (const [, marks, suit] of text.replace(/\s+/g, '').matchAll(/([1-9A-Zabcdegklnrtvwx]+)([mpszf])/g)) {
		for (const mark of marks) {
			const id = candidatesFor(mark, suit, rule, jewels).find((c) => !used.has(c));
			if (id === undefined) throw new Error(`${mark}${suit} はもう残っていない: ${text}`);
			used.add(id);
			ids.push(id);
		}
	}
	return ids;
}

function candidatesFor(mark, suit, rule, jewels) {
	const n = Number(mark);
	if (rule === 'jewel') {
		const jewel = JEWEL_MARKS[suit][mark];
		const kind = { m: MAN1, p: P1, s: S1, z: EAST }[suit] + n - 1;
		return setOf(rule, jewels).filter((id) =>
			jewel ? suitOf(kindOf(id)) === suit && markOf(id) === jewel : kindOf(id) === kind && markOf(id) === null,
		);
	}
	const [firstTile] = setOf(rule);
	if (suit === 'f') return [108 + n - 1];
	const copies = MARKED[rule][mark + suit];
	if (copies && suit === 'm') return copies.map((c) => firstTile + 108 + c);
	if (copies) return copies.map((c) => firstTile + { p: P5, s: S5, z: HAKU }[suit] * 4 + c);
	const kind = suit === 'm' ? { 1: M1, 9: M9 }[n] : { p: P1, s: S1, z: EAST }[suit] + n - 1;
	const ids = [0, 1, 2, 3].map((c) => firstTile + kind * 4 + c);
	return ids.filter((id) => (rule === 'gotou' ? id !== POCCHI : markOf(id) === null));
}

/**
 * 山を思いどおりに並べる。書かなかったところは残りの牌で埋める
 * （季節牌と五萬は引くと自動で抜くので、めったに使わない補充の最後に置く）
 * @param {object} plan
 * @param {string[]} plan.hands 配牌（起家から順に 13 枚ずつ）
 * @param {string} [plan.draws] ツモる順
 * @param {string} [plan.supply] 補充（抜いた牌と槓）の順
 * @param {Record<number, string>} [plan.stacks] 後ろから数えた山の中身 [上 下]。
 *   6（五等サンマでは 7 も。麻雀jewel では 2）がドラと裏ドラの表示牌
 * @param {'gotou' | 'ragna' | 'jewel'} [plan.rule]
 * @param {object} [plan.jewels]
 */
export function rig({ hands, draws = '', supply = '', stacks = {}, rule = 'gotou', jewels }) {
	const used = new Set();
	const read = (text) => tiles(text, { used, rule, jewels });
	const all = setOf(rule, jewels);
	const upper = (stack) => all.length - stack * 2 - 2;
	const wall = new Array(all.length).fill(null);
	const put = (position, id) => {
		if (wall[position] !== null) throw new Error(`山の ${position} 番目が重なっている`);
		wall[position] = id;
	};
	hands.forEach((text, i) => {
		const ids = read(text);
		if (ids.length !== 13) throw new Error(`配牌が ${ids.length} 枚: ${text}`);
		ids.forEach((id, j) => put(i * 13 + j, id));
	});
	read(draws).forEach((id, i) => put(hands.length * 13 + i, id));
	read(supply).forEach((id, i) => put(upper(Math.floor(i / 2)) + (i % 2), id));
	for (const [stack, text] of Object.entries(stacks)) {
		read(text).forEach((id, i) => put(upper(Number(stack)) + i, id));
	}
	const rest = all.filter((id) => !used.has(id));
	for (const position of [101, 100, 103, 102]) {
		if (wall[position] === null && rest.length > 0 && isAutoPulled(kindOf(rest.at(-1)))) wall[position] = rest.pop();
	}
	return wall.map((id) => id ?? rest.shift());
}

/** 決めた順に値を返す乱数（サイコロの目は 1 小さい値で書く） */
export const scripted = (values = []) => {
	const queue = [...values];
	return (n) => {
		const value = queue.shift() ?? 0;
		if (value >= n) throw new Error(`乱数 ${value} は ${n} 未満でない`);
		return value;
	};
};

/** @param {object} plan rig と同じ */
export const newGame = (plan, dice = []) => {
	const random = scripted(dice);
	const jewels = plan.rule === 'jewel' ? { ...JEWELS, ...plan.jewels } : undefined;
	const game = createGame(random, plan.rule ?? 'gotou', { jewels, wall: rig(plan) });
	run(game);
	return { game, random };
};

/** 人の操作を待つところまで進める */
export function run(game) {
	while (advance(game));
	return game;
}

/** 操作を 1 つ実行して、次に人の操作が要るところまで進める */
export function play(game, seat, action, random = scripted()) {
	if (!act(game, seat, action, random)) {
		throw new Error(`席 ${seat} は ${action} をできない（できるのは ${legalActions(game, seat).join(' ')}）`);
	}
	return run(game);
}

/** 手の内にある牌を 1 枚選んで切る操作の名前。mark は牌の書き方（'5p' など） */
export function discardOf(game, seat, mark, name = 'discard') {
	const player = game.hand.players[seat];
	const held = [...(player.drawn === null ? [] : [player.drawn]), ...player.tiles];
	const wanted = tiles(mark, { rule: game.rule, jewels: game.jewels })[0];
	const id = held.find((t) => t === wanted) ?? held.find((t) => kindOf(t) === kindOf(wanted));
	if (id === undefined) throw new Error(`席 ${seat} は ${mark} を持っていない`);
	return `${name}:${id}`;
}

/** ツモった牌をそのまま切り、鳴ける人がいれば見送らせる */
export function tsumogiri(game, seat) {
	play(game, seat, `discard:${game.hand.players[seat].drawn}`);
	passAll(game);
}

/** 鳴きやロンを、全員に見送らせる */
export function passAll(game) {
	for (const seat of game.points.keys()) if (legalActions(game, seat).includes('pass')) play(game, seat, 'pass');
}

/** 天和や人和などにならないよう、1 枚切ったことにする */
export function skipFirstTurn(game, ...seats) {
	const [id] = tiles('9p', { rule: game.rule });
	for (const seat of seats) game.hand.players[seat].discards.push({ id, called: false });
}

export function confirmAll(game) {
	for (const seat of game.points.keys()) if (!game.final) play(game, seat, 'ok');
}

/**
 * 役の判定だけを試す
 * @param {string} hand アガり牌を除いた手の内
 * @param {string} win アガり牌
 * @param {object} [options] melds は ['pon 5z', 'chi 1p', 'ankan 1p'] のように書く。pulled は自動で抜いた牌（'2f' や 'rm' など）
 */
export function scoreOf(hand, win, { melds = [], pulled = '', rule = 'gotou', ...options } = {}) {
	const used = new Set();
	const read = (text) => tiles(text, { used, rule });
	const held = [...read(hand), ...read(win)];
	const meldList = melds.map((text) => {
		const [type, mark] = text.split(' ');
		const [n, suit] = mark;
		const ids = read(type === 'chi' ? `${n}${Number(n) + 1}${Number(n) + 2}${suit}` : `${n.repeat(type === 'pon' ? 3 : 4)}${suit}`);
		return { type, kind: Math.min(...ids.map(kindOf)), tiles: ids };
	});
	const ids = [...held, ...meldList.flatMap((m) => m.tiles)];
	return { gotou: evaluateGotou, ragna: evaluateRagna }[rule]({
		counts: countKinds(held),
		melds: meldList,
		menzen: meldList.every((m) => m.type === 'ankan'),
		winKind: kindOf(held.at(-1)),
		standsIn: false,
		tsumo: false,
		riichi: 0,
		ippatsu: false,
		lastTile: false,
		rinshan: false,
		chankan: false,
		firstTurn: false,
		dealer: false,
		seatWind: EAST + 1,
		roundWinds: [EAST],
		dora: 0,
		ura: 0,
		ids,
		kinds: ids.map(kindOf),
		nuki: 0,
		pulled: tiles(pulled, { rule }),
		shown: [],
		...options,
	});
}
