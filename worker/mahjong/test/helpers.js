// テスト用の道具。牌を「123p rgp Pz」のような文字で書き、好きな山を並べて対局を作る

import { act, advance, createGame, legalActions } from '../game.js';
import { countKinds } from '../hand.js';
import { ruleOf } from '../rules.js';
import { EAST, HAKU, M1, M9, P1, P5, S1, S5, TILE_COUNT, isAutoPulled, isPocchi, kindOf, markOf } from '../tiles.js';

/** 色や印を付けて書いた牌が、同じ種類の 4 枚のうちのどれか */
const MARKED = {
	gotou: { rp: [0, 1], gp: [2, 3], rs: [0, 1], gs: [2, 3], Pz: [0] },
	ragna: { kp: [0], np: [1], gs: [0], vs: [1], Wz: [0], Pz: [1], rm: [0], bm: [1], gm: [2], xm: [3] },
};

/**
 * 牌の書き方を id の並びに直す。
 * 数字の後に m 萬子（1 か 9）/ p 筒子 / s 索子 / z 字牌（1〜7 が東南西北白發中）/ f 季節牌（1〜4 が春夏秋冬）。
 * 色や印のある牌は、数字の代わりに次の文字で書く。同じ牌を何度書いても別の 1 枚になる
 *   五等サンマ  r 赤 5 / g 金 5（5 と書くと、赤から順に使う）/ Pz 白ポッチ
 *   ラグナ麻雀  kp ピンク五筒 / np ラグナ五筒 / gs 金五索 / vs 紫五索 / Wz ダブルポッチ / Pz 白ポッチ /
 *               rm bm gm xm 赤・青・金・虹の五萬（5p 5s 5z と書くと、色や印のないものだけを使う）
 * @param {string} text
 * @param {{ used?: Set<number>, rule?: 'gotou' | 'ragna' }} [options] used はすでに使った牌
 */
export function tiles(text, { used = new Set(), rule = 'gotou' } = {}) {
	const ids = [];
	for (const [, marks, suit] of text.replace(/\s+/g, '').matchAll(/([1-9A-Zbgknrvx]+)([mpszf])/g)) {
		for (const mark of marks) {
			const id = candidatesFor(mark, suit, rule).find((c) => !used.has(c));
			if (id === undefined) throw new Error(`${mark}${suit} はもう残っていない: ${text}`);
			used.add(id);
			ids.push(id);
		}
	}
	return ids;
}

function candidatesFor(mark, suit, rule) {
	const { firstTile } = ruleOf({ rule });
	const n = Number(mark);
	if (suit === 'f') return [108 + n - 1];
	const copies = MARKED[rule][mark + suit];
	if (copies && suit === 'm') return copies.map((c) => firstTile + 108 + c);
	if (copies) return copies.map((c) => firstTile + { p: P5, s: S5, z: HAKU }[suit] * 4 + c);
	const kind = suit === 'm' ? { 1: M1, 9: M9 }[n] : { p: P1, s: S1, z: EAST }[suit] + n - 1;
	const ids = [0, 1, 2, 3].map((c) => firstTile + kind * 4 + c);
	return ids.filter((id) => (rule === 'gotou' ? !isPocchi(id) : markOf(id) === null));
}

const upper = (stack) => TILE_COUNT - stack * 2 - 2;

/**
 * 山を思いどおりに並べる。書かなかったところは残りの牌で埋める
 * （季節牌と五萬は引くと自動で抜くので、めったに使わない補充の最後に置く）
 * @param {object} plan
 * @param {string[]} plan.hands 配牌（起家から順に 13 枚ずつ）
 * @param {string} [plan.draws] ツモる順
 * @param {string} [plan.supply] 補充（抜いた牌と槓）の順
 * @param {Record<number, string>} [plan.stacks] 後ろから数えた山の中身 [上 下]。6（五等サンマでは 7 も）がドラと裏ドラの表示牌
 * @param {'gotou' | 'ragna'} [plan.rule]
 */
export function rig({ hands, draws = '', supply = '', stacks = {}, rule = 'gotou' }) {
	const used = new Set();
	const read = (text) => tiles(text, { used, rule });
	const wall = new Array(TILE_COUNT).fill(null);
	const put = (position, id) => {
		if (wall[position] !== null) throw new Error(`山の ${position} 番目が重なっている`);
		wall[position] = id;
	};
	hands.forEach((text, i) => {
		const ids = read(text);
		if (ids.length !== 13) throw new Error(`配牌が ${ids.length} 枚: ${text}`);
		ids.forEach((id, j) => put(i * 13 + j, id));
	});
	read(draws).forEach((id, i) => put(39 + i, id));
	read(supply).forEach((id, i) => put(upper(Math.floor(i / 2)) + (i % 2), id));
	for (const [stack, text] of Object.entries(stacks)) {
		read(text).forEach((id, i) => put(upper(Number(stack)) + i, id));
	}
	const { firstTile } = ruleOf({ rule });
	const rest = Array.from({ length: TILE_COUNT }, (_, i) => firstTile + i).filter((id) => !used.has(id));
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
	const game = createGame(random, plan.rule ?? 'gotou', rig(plan));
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
	const wanted = tiles(mark, { rule: game.rule })[0];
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
	for (const seat of [0, 1, 2]) if (legalActions(game, seat).includes('pass')) play(game, seat, 'pass');
}

/** 天和や人和などにならないよう、1 枚切ったことにする */
export function skipFirstTurn(game, ...seats) {
	const [id] = tiles('9p', { rule: game.rule });
	for (const seat of seats) game.hand.players[seat].discards.push({ id, called: false });
}

export function confirmAll(game) {
	for (const seat of [0, 1, 2]) if (!game.final) play(game, seat, 'ok');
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
	return ruleOf({ rule }).evaluate({
		counts: countKinds(held),
		melds: meldList,
		winKind: kindOf(held.at(-1)),
		tsumo: false,
		riichi: 0,
		ippatsu: false,
		lastTile: false,
		rinshan: false,
		chankan: false,
		firstTurn: false,
		dealer: false,
		seatWind: EAST + 1,
		roundWind: EAST,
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
