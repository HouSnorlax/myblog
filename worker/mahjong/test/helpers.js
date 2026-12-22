// テスト用の道具。牌を「123p rgp Pz」のような文字で書き、好きな山を並べて対局を作る

import { act, advance, createGame, legalActions } from '../game.js';
import { countKinds } from '../hand.js';
import { EAST, HAKU, M1, M9, P1, S1, isFive, isGold, isRed, kindOf } from '../tiles.js';
import { evaluate } from '../score.js';

/**
 * 牌の書き方を id の並びに直す。
 * 数字の後に m 萬子（1 か 9）/ p 筒子 / s 索子 / z 字牌（1〜7 が東南西北白發中）/ f 季節牌（1〜4 が春夏秋冬）。
 * r は赤 5、g は金 5（5 と書くと、赤が残っていれば赤）、P は白ポッチ。同じ牌を何度書いても別の 1 枚になる
 * @param {string} text
 * @param {Set<number>} [used] すでに使った牌
 */
export function tiles(text, used = new Set()) {
	const ids = [];
	for (const [, marks, suit] of text.replace(/\s+/g, '').matchAll(/([1-9rgP]+)([mpszf])/g)) {
		for (const mark of marks) {
			const n = 'rg'.includes(mark) ? 5 : Number(mark);
			let candidates;
			if (suit === 'f') candidates = [108 + n - 1];
			else {
				const kind =
					mark === 'P' ? HAKU : suit === 'm' ? (n === 1 ? M1 : M9) : { p: P1, s: S1, z: EAST }[suit] + n - 1;
				const copies = { r: [0, 1], g: [2, 3], P: [0] }[mark] ?? [0, 1, 2, 3];
				candidates = copies.map((c) => kind * 4 + c).filter((id) => mark === 'P' || id !== HAKU * 4);
			}
			const id = candidates.find((c) => !used.has(c));
			if (id === undefined) throw new Error(`${mark}${suit} はもう残っていない: ${text}`);
			used.add(id);
			ids.push(id);
		}
	}
	return ids;
}

const upper = (stack) => 112 - stack * 2 - 2;

/**
 * 山を思いどおりに並べる。書かなかったところは残りの牌で埋める（季節牌は、めったに使わない補充の最後に置く）
 * @param {object} plan
 * @param {string[]} plan.hands 配牌（起家から順に 13 枚ずつ）
 * @param {string} [plan.draws] ツモる順
 * @param {string} [plan.supply] 補充（北・季節牌・槓）の順
 * @param {Record<number, string>} [plan.stacks] 後ろから数えた山の中身 [上 下]。6 と 7 がドラと裏ドラの表示牌
 */
export function rig({ hands, draws = '', supply = '', stacks = {} }) {
	const used = new Set();
	const wall = new Array(112).fill(null);
	const put = (position, id) => {
		if (wall[position] !== null) throw new Error(`山の ${position} 番目が重なっている`);
		wall[position] = id;
	};
	hands.forEach((text, i) => {
		const ids = tiles(text, used);
		if (ids.length !== 13) throw new Error(`配牌が ${ids.length} 枚: ${text}`);
		ids.forEach((id, j) => put(i * 13 + j, id));
	});
	tiles(draws, used).forEach((id, i) => put(39 + i, id));
	tiles(supply, used).forEach((id, i) => put(upper(Math.floor(i / 2)) + (i % 2), id));
	for (const [stack, text] of Object.entries(stacks)) {
		tiles(text, used).forEach((id, i) => put(upper(Number(stack)) + i, id));
	}
	const rest = Array.from({ length: 112 }, (_, id) => id).filter((id) => !used.has(id));
	for (const position of [101, 100, 103, 102]) {
		if (wall[position] === null && rest.length > 0 && rest.at(-1) >= 108) wall[position] = rest.pop();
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

export const newGame = (plan, dice = []) => {
	const random = scripted(dice);
	const game = createGame(random, rig(plan));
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
	const wanted = tiles(mark)[0];
	const id = held.find((t) => t === wanted) ?? held.find((t) => kindOf(t) === kindOf(wanted));
	if (id === undefined) throw new Error(`席 ${seat} は ${mark} を持っていない`);
	return `${name}:${id}`;
}

/**
 * 役の判定だけを試す
 * @param {string} hand アガり牌を除いた手の内
 * @param {string} win アガり牌
 * @param {object} [options] melds は ['pon 5z', 'ankan 1p'] のように書く。seasons は効果が働く季節牌（'2f' など）
 */
export function scoreOf(hand, win, { melds = [], seasons = '', ...options } = {}) {
	const used = new Set();
	const held = [...tiles(hand, used), ...tiles(win, used)];
	const meldList = melds.map((text) => {
		const [type, mark] = text.split(' ');
		const kind = kindOf(tiles(mark)[0]);
		return { type, kind, tiles: Array.from({ length: type === 'pon' ? 3 : 4 }, (_, i) => kind * 4 + i) };
	});
	const all = [...held, ...meldList.flatMap((m) => m.tiles)];
	return evaluate({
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
		reds: all.filter(isRed).length,
		golds: all.filter(isGold).length,
		fives: all.map(kindOf).filter(isFive).length,
		nuki: 0,
		seasons: tiles(seasons).map(kindOf),
		...options,
	});
}


