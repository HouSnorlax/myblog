// 手牌の形の判定。枚数の表（counts: 種類ごとの枚数、長さ 27）で考える。
// 鳴いた面子と槓（melds）は 1 つで 1 面子なので、手の内は「4 − 面子の数」の面子と雀頭 1 つになればアガり

import { CHUN, EAST, HAND_KINDS, NORTH, P1, S1, isHonor, isYaochu, kindOf } from './tiles.js';

/** @typedef {{ type: 'pon' | 'minkan' | 'kakan' | 'ankan', kind: number, tiles: number[], from?: number, called?: number }} Meld */
/** @typedef {{ type: 'seq' | 'tri', kind: number }} Group 順子は一番小さい牌、刻子はその牌の種類で表す */

/** 順子（123 など）の先頭になれるか。萬子は一と九しかないので順子はない */
const startsSequence = (kind) => (kind >= P1 && kind <= P1 + 6) || (kind >= S1 && kind <= S1 + 6);

/**
 * @param {number[]} ids
 * @returns {number[]}
 */
export function countKinds(ids) {
	const counts = new Array(HAND_KINDS).fill(0);
	for (const id of ids) counts[kindOf(id)]++;
	return counts;
}

/**
 * 牌を need 個の面子に分ける、すべての分け方
 * @param {number[]} counts
 * @param {number} need
 * @returns {Group[][]}
 */
function splitGroups(counts, need) {
	const first = counts.findIndex((n) => n > 0);
	if (need === 0) return first === -1 ? [[]] : [];
	if (first === -1) return [];
	/** @type {Group[][]} */
	const found = [];
	// 一番小さい牌は、刻子に入るか順子の先頭になるかのどちらかしかない
	if (counts[first] >= 3) {
		counts[first] -= 3;
		for (const rest of splitGroups(counts, need - 1)) found.push([{ type: 'tri', kind: first }, ...rest]);
		counts[first] += 3;
	}
	if (startsSequence(first) && counts[first + 1] > 0 && counts[first + 2] > 0) {
		for (const k of [first, first + 1, first + 2]) counts[k]--;
		for (const rest of splitGroups(counts, need - 1)) found.push([{ type: 'seq', kind: first }, ...rest]);
		for (const k of [first, first + 1, first + 2]) counts[k]++;
	}
	return found;
}

/**
 * 4 面子 1 雀頭としての、すべての分け方（手の内の部分だけ）
 * @param {number[]} counts
 * @param {number} meldCount
 * @returns {{ pair: number, groups: Group[] }[]}
 */
export function decompose(counts, meldCount) {
	const work = counts.slice();
	const found = [];
	for (let pair = 0; pair < HAND_KINDS; pair++) {
		if (work[pair] < 2) continue;
		work[pair] -= 2;
		for (const groups of splitGroups(work, 4 - meldCount)) found.push({ pair, groups });
		work[pair] += 2;
	}
	return found;
}

/** 七対子。同じ牌 4 枚を 2 組として使える（4 枚七対子） */
export const isSevenPairs = (counts) => counts.every((n) => n % 2 === 0) && counts.reduce((a, b) => a + b, 0) === 14;

/** 国士無双 */
export const isThirteenOrphans = (counts) =>
	counts.reduce((a, b) => a + b, 0) === 14 && counts.every((n, kind) => (isYaochu(kind) ? n >= 1 : n === 0));

/**
 * 北を手牌で使えるのは、国士無双・字一色・四喜和だけ。4 面子 1 雀頭の形がそのどれかになっているか
 * （国士無双はこの形にならないので、字一色と四喜和を見る）
 * @param {{ pair: number, groups: Group[] }} shape
 * @param {Meld[]} melds
 */
export function northAllowed(shape, melds) {
	const triplets = [...shape.groups, ...melds].filter((g) => g.type !== 'seq').map((g) => g.kind);
	if (triplets.length === 4 && isHonor(shape.pair) && triplets.every(isHonor)) return true;
	const isWind = (kind) => kind >= EAST && kind <= NORTH;
	const winds = triplets.filter(isWind).length;
	return winds === 4 || (winds === 3 && isWind(shape.pair));
}

/**
 * アガりの形か（役があるかどうかは見ない）
 * @param {number[]} counts アガり牌を含めた手の内
 * @param {Meld[]} melds
 */
export function isWinningShape(counts, melds) {
	const usesNorth = counts[NORTH] > 0;
	if (melds.length === 0) {
		if (isThirteenOrphans(counts)) return true;
		if (isSevenPairs(counts) && (!usesNorth || counts.every((n, kind) => n === 0 || (kind >= EAST && kind <= CHUN)))) {
			return true;
		}
	}
	const shapes = decompose(counts, melds.length);
	return usesNorth ? shapes.some((shape) => northAllowed(shape, melds)) : shapes.length > 0;
}

/**
 * 待ちの種類。空ならノーテン。自分で 4 枚とも使っている牌は待ちに数えない
 * @param {number[]} counts アガり牌を除いた手の内（13 − 面子の数 × 3 枚）
 * @param {Meld[]} melds
 * @returns {number[]}
 */
export function waitsOf(counts, melds) {
	const work = counts.slice();
	const waits = [];
	for (let kind = 0; kind < HAND_KINDS; kind++) {
		const inMelds = melds.reduce((n, m) => n + (m.kind === kind ? m.tiles.length : 0), 0);
		if (work[kind] + inMelds >= 4) continue;
		work[kind]++;
		if (isWinningShape(work, melds)) waits.push(kind);
		work[kind]--;
	}
	return waits;
}
