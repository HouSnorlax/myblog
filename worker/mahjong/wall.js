// 山の並びと、そこからめくる牌（ドラ表示牌・裏ドラ表示牌・補充・アリスとチューリップ）。
//
// 2 枚ずつ重ねた「山」を、後ろ（配牌を取り始めた側の反対）から 0・1・2… と数える。
//   三人麻雀     0〜5  抜いた牌と槓の補充（12 枚）
//                6〜   ドラ表示牌（上）と裏ドラ表示牌（下）。最初から 1〜2 つめくれていて、槓をするたびに 1 つずつ増える
//                残りは全部ツモる。槓が入ると、ツモれるのはその分手前まで
//   麻雀jewel    0〜1  槓の補充（4 枚）
//                2〜6  ドラ表示牌と裏ドラ表示牌
//                この 14 枚を王牌として残す。槓をして補充を取ると、ツモれる牌が最後の 1 枚から王牌に回る

import { isSeason, kindOf, neighborsOf } from './tiles.js';

const upperOf = (hand, stack) => hand.wall.length - stack * 2 - 2;
const lowerOf = (hand, stack) => hand.wall.length - stack * 2 - 1;

/** ドラ表示牌の最初の山。数を保存していない対局は、三人麻雀 */
const firstDoraStack = (hand) => hand.supplyStacks ?? 6;

/** めくれているドラ表示牌の数。最初の数を保存していない対局は、五等サンマ（2 つ） */
const openCount = (hand) => (hand.firstIndicators ?? 2) + hand.kans;

/** 表示牌の隣の山 */
const stackAfterIndicators = (hand) => firstDoraStack(hand) + openCount(hand);

/** まだツモれる牌の数 */
export const remainingOf = (hand) =>
	hand.deadTiles
		? hand.wall.length - hand.deadTiles - hand.kans - hand.pos
		: upperOf(hand, stackAfterIndicators(hand)) + 2 - hand.pos;

/** 槓をした後も、残りの牌の数が合うか（三人麻雀では、表示牌の山が増えて 2 枚減る） */
export const hasRoomForKan = (hand) => remainingOf(hand) >= (hand.deadTiles ? 1 : 2);

/** めくれているドラ表示牌 */
export const indicatorsOf = (hand) =>
	Array.from({ length: openCount(hand) }, (_, i) => hand.wall[upperOf(hand, firstDoraStack(hand) + i)]);

/** リーチした人がアガったときにめくる裏ドラ表示牌。表と同じ数だけある */
export const uraIndicatorsOf = (hand) =>
	Array.from({ length: openCount(hand) }, (_, i) => hand.wall[lowerOf(hand, firstDoraStack(hand) + i)]);

/** 補充の牌を 1 枚取る（牌を抜いたときと、槓をしたとき） */
export function supply(hand) {
	const stack = Math.floor(hand.supplied / 2);
	const position = hand.supplied % 2 === 0 ? upperOf(hand, stack) : lowerOf(hand, stack);
	hand.supplied++;
	return hand.wall[position];
}

/**
 * アリスとチューリップ。ドラ表示牌の隣から山をめくり、当たりが出る間は続ける
 * @param {object} hand
 * @param {object} player アガった人
 * @param {number[]} kinds 手牌と鳴いた牌の種類（アガり牌を含む）
 * @param {{ both: boolean, tulip: boolean, rate: number }} options
 *   both 上下 2 枚ずつめくる / tulip 前後の牌も当たり（チューリップ） / rate 当たり 1 枚の祝儀
 */
export function flipTiles(hand, player, kinds, { both, tulip, rate }) {
	const steps = [];
	let total = 0;
	for (let stack = stackAfterIndicators(hand); upperOf(hand, stack) >= hand.pos; stack++) {
		const upper = hand.wall[upperOf(hand, stack)];
		const ids = both ? [upper, hand.wall[lowerOf(hand, stack)]] : [upper];
		const step = ids.map((id) => ({ id, hits: countHits(player, kinds, id, tulip) }));
		steps.push(step);
		const hits = step.reduce((sum, s) => sum + s.hits, 0);
		total += hits * rate;
		if (hits === 0) break;
	}
	return { both, tulip, steps, rate, total };
}

function countHits(player, kinds, id, tulip) {
	// 季節牌がめくれたら、抜いている季節牌がすべて当たり
	if (isSeason(kindOf(id))) return player.seasons.length;
	const targets = tulip ? neighborsOf(id) : [kindOf(id)];
	const own = [...kinds, ...[...player.nuki, ...player.seasons].map(kindOf)];
	return own.filter((k) => targets.includes(k)).length;
}
