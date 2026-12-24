// 手牌の形の判定。枚数の表（counts: 種類ごとの枚数、長さ 27）で考える。
// 鳴いた面子と槓（melds）は 1 つで 1 面子なので、手の内は「4 − 面子の数」の面子と雀頭 1 つになればアガり

import { CHUN, EAST, HAND_KINDS, NORTH, P1, S1, isHonor, isYaochu, kindOf } from './tiles.js';

/** @typedef {{ type: 'chi' | 'pon' | 'minkan' | 'kakan' | 'ankan', kind: number, tiles: number[], from?: number, called?: number }} Meld チーは一番小さい牌の種類で表す */
/** @typedef {{ type: 'seq' | 'tri', kind: number }} Group 順子は一番小さい牌、刻子はその牌の種類で表す */

/**
 * ゲームによって違う、形の決まり
 * @typedef {object} ShapeRules
 * @property {boolean} foursInPairs 七対子で、同じ牌 4 枚を 2 組として使えるか
 * @property {boolean} northInHonors 北を字一色にも使えるか（国士無双と四喜和には、いつでも使える）
 */

/** @param {Meld} meld */
export const isOpen = (meld) => meld.type !== 'ankan';
/** @param {Meld} meld */
export const isKan = (meld) => meld.type !== 'pon' && meld.type !== 'chi';

/** 順子（123 など）の先頭になれるか。萬子は続きの牌がないので順子はない */
export const startsSequence = (kind) => (kind >= P1 && kind <= P1 + 6) || (kind >= S1 && kind <= S1 + 6);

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

/**
 * 七対子
 * @param {number[]} counts
 * @param {ShapeRules} rules
 */
export const isSevenPairs = (counts, { foursInPairs }) =>
	counts.every((n) => n === 0 || n === 2 || (foursInPairs && n === 4)) && counts.reduce((a, b) => a + b, 0) === 14;

/** 国士無双 */
export const isThirteenOrphans = (counts) =>
	counts.reduce((a, b) => a + b, 0) === 14 && counts.every((n, kind) => (isYaochu(kind) ? n >= 1 : n === 0));

/**
 * 北を手牌で使えるのは、国士無双・四喜和（と、五等サンマでは字一色）だけ。4 面子 1 雀頭の形がそのどれかになっているか
 * （国士無双はこの形にならないので、ほかの 2 つを見る）
 * @param {{ pair: number, groups: Group[] }} shape
 * @param {Meld[]} melds
 * @param {ShapeRules} rules
 */
export function northAllowed(shape, melds, { northInHonors }) {
	const triplets = [...shape.groups, ...melds].filter((g) => g.type !== 'seq' && g.type !== 'chi').map((g) => g.kind);
	if (northInHonors && triplets.length === 4 && isHonor(shape.pair) && triplets.every(isHonor)) return true;
	const isWind = (kind) => kind >= EAST && kind <= NORTH;
	const winds = triplets.filter(isWind).length;
	return winds === 4 || (winds === 3 && isWind(shape.pair));
}

/**
 * アガりの形か（役があるかどうかは見ない）
 * @param {number[]} counts アガり牌を含めた手の内
 * @param {Meld[]} melds
 * @param {ShapeRules} rules
 */
export function isWinningShape(counts, melds, rules) {
	const usesNorth = counts[NORTH] > 0;
	if (melds.length === 0) {
		if (isThirteenOrphans(counts)) return true;
		const allHonors = () => counts.every((n, kind) => n === 0 || (kind >= EAST && kind <= CHUN));
		if (isSevenPairs(counts, rules) && (!usesNorth || (rules.northInHonors && allHonors()))) return true;
	}
	const shapes = decompose(counts, melds.length);
	return usesNorth ? shapes.some((shape) => northAllowed(shape, melds, rules)) : shapes.length > 0;
}

/**
 * 待ちの種類。空ならノーテン。自分で 4 枚とも使っている牌は待ちに数えない
 * @param {number[]} counts アガり牌を除いた手の内（13 − 面子の数 × 3 枚）
 * @param {Meld[]} melds
 * @param {ShapeRules} rules
 * @param {{ countEmpty?: boolean }} [options] countEmpty なら、自分で 4 枚とも使っている牌も待ちに数える
 * @returns {number[]}
 */
export function waitsOf(counts, melds, rules, { countEmpty = false } = {}) {
	const work = counts.slice();
	const called = melds.flatMap((m) => m.tiles).map(kindOf);
	const waits = [];
	for (let kind = 0; kind < HAND_KINDS; kind++) {
		const used = work[kind] + called.filter((k) => k === kind).length;
		if (used >= 4 && !countEmpty) continue;
		work[kind]++;
		if (isWinningShape(work, melds, rules)) waits.push(kind);
		work[kind]--;
	}
	return waits;
}
