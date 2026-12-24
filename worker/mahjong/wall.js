// 山の並びと、そこからめくる牌（ドラ表示牌・裏ドラ表示牌・補充・アリスとチューリップ）。
//
// 2 枚ずつ重ねた「山」を、後ろ（配牌を取り始めた側の反対）から 0・1・2… と数える。
//   0〜5  抜いた牌と槓の補充（12 枚）
//   6〜   ドラ表示牌（上）と裏ドラ表示牌（下）。最初から 1〜2 つめくれていて、槓をするたびに 1 つずつ増える
// 残りは全部ツモる。槓が入ると、ツモれるのはその分手前まで

import { TILE_COUNT, isSeason, kindOf, neighborsOf } from './tiles.js';

const FIRST_DORA_STACK = 6;
const upperOf = (stack) => TILE_COUNT - stack * 2 - 2;
const lowerOf = (stack) => TILE_COUNT - stack * 2 - 1;

/** めくれているドラ表示牌の数。最初の数を保存していない対局は、五等サンマ（2 つ） */
const openCount = (hand) => (hand.firstIndicators ?? 2) + hand.kans;

/** 表示牌の隣の山 */
const stackAfterIndicators = (hand) => FIRST_DORA_STACK + openCount(hand);

/** まだツモれる牌の数 */
export const remainingOf = (hand) => upperOf(stackAfterIndicators(hand)) + 2 - hand.pos;

/** めくれているドラ表示牌 */
export const indicatorsOf = (hand) =>
	Array.from({ length: openCount(hand) }, (_, i) => hand.wall[upperOf(FIRST_DORA_STACK + i)]);

/** リーチした人がアガったときにめくる裏ドラ表示牌。表と同じ数だけある */
export const uraIndicatorsOf = (hand) =>
	Array.from({ length: openCount(hand) }, (_, i) => hand.wall[lowerOf(FIRST_DORA_STACK + i)]);

/** 補充の牌を 1 枚取る（牌を抜いたときと、槓をしたとき） */
export function supply(hand) {
	const stack = Math.floor(hand.supplied / 2);
	const position = hand.supplied % 2 === 0 ? upperOf(stack) : lowerOf(stack);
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
	for (let stack = stackAfterIndicators(hand); upperOf(stack) >= hand.pos; stack++) {
		const ids = both ? [hand.wall[upperOf(stack)], hand.wall[lowerOf(stack)]] : [hand.wall[upperOf(stack)]];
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
