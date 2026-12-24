// シャンテン数（テンパイまでに、あと何枚の入れ替えが要るか）。BOT が手を進めるのに使う。
// 0 がテンパイ、-1 がアガりの形。北は抜くので、国士無双のほかには使わない
//
// 色ごとに「面子 m 個と雀頭 p 個を作るのに、あと何枚足りないか」を出して、足し合わせる。
// 1 色分の答えは覚えておくので、1 枚だけ違う手を続けて調べても速い

import { CHUN, EAST, HAKU, HATSU, M1, M9, NORTH, P1, S1, SOUTH, WEST, isYaochu } from './tiles.js';

/** 作れないことを表す枚数 */
const NEVER = 50;
/** 1 枚ずつが独立した種類（順子にならない牌） */
const SINGLES = [M1, M9, EAST, SOUTH, WEST, HAKU, HATSU, CHUN];

/**
 * 考える形の範囲
 * @typedef {object} Limits
 * @property {boolean} [simples] 二〜八だけ（断么九）
 * @property {boolean} [triplets] 刻子だけ（対々和）
 * @property {'p' | 's'} [suit] この色と字牌だけ（混一色）
 */

const MEMO_LIMIT = 20000;
/** @type {Map<number, Uint8Array>} */
const memo = new Map();

/** 足りない枚数の表。[面子の数 × 2 + 雀頭の数] で引く。何も作らないなら 0 */
const NOTHING = Uint8Array.from({ length: 10 }, (_, i) => (i === 0 ? 0 : NEVER));

// 1 色分は、一から順に見て、そこまでに作りかけた形ごとに、足りない枚数の最小を残していく。
// a は 3 枚目を、b は 2 枚目を待っている順子の数（同じ順子 3 つは刻子 3 つと同じなので、2 つまででよい）、
// m は面子の数、p は雀頭の数
const SHAPES = 3 * 3 * 5 * 2;
const shapeOf = (a, b, m, p) => ((a * 3 + b) * 5 + m) * 2 + p;

/**
 * 1 種類の牌の使い方。[前の形, 後の形, 使う枚数] をつなげて並べる
 * @param {number} maxStarts その牌から始められる順子の数
 * @param {number} maxUse 使える枚数
 */
function stepsWith(maxStarts, maxUse) {
	const steps = [];
	for (let a = 0; a < 3; a++) {
		for (let b = 0; b < 3; b++) {
			for (let m = a + b; m < 5; m++) {
				for (const [p, pair] of [[0, 0], [0, 1], [1, 0]]) {
					for (const triplet of [0, 1]) {
						for (let starts = 0; starts <= maxStarts; starts++) {
							const use = a + b + starts + triplet * 3 + pair * 2;
							const groups = m + triplet + starts;
							if (use <= maxUse && groups < 5) steps.push(shapeOf(a, b, m, p), shapeOf(b, starts, groups, p + pair), use);
						}
					}
				}
			}
		}
	}
	return Uint8Array.from(steps);
}
const ANY_STEPS = stepsWith(2, 4);
const NO_START_STEPS = stepsWith(0, 4);
const UNUSED_STEPS = stepsWith(0, 0);
/** 計算の途中で使い回す入れ物 */
const buffers = [new Uint8Array(SHAPES), new Uint8Array(SHAPES)];

/**
 * @param {number[]} counts
 * @param {number} first その色の一
 * @param {Limits} limits
 */
function needsOfSuit(counts, first, { simples = false, triplets = false }) {
	let key = (simples ? 1 : 0) + (triplets ? 2 : 0);
	for (let i = 0; i < 9; i++) key = key * 5 + counts[first + i];
	const known = memo.get(key);
	if (known) return known;

	let [now, next] = buffers;
	now.fill(NEVER);
	now[0] = 0;
	for (let i = 0; i < 9; i++) {
		next.fill(NEVER);
		const have = counts[first + i];
		const isUnused = simples && (i === 0 || i === 8);
		const steps = isUnused ? UNUSED_STEPS : triplets || i > 6 ? NO_START_STEPS : ANY_STEPS;
		for (let at = 0; at < steps.length; at += 3) {
			const cost = now[steps[at]];
			if (cost >= NEVER) continue;
			const total = cost + Math.max(0, steps[at + 2] - have);
			if (total < next[steps[at + 1]]) next[steps[at + 1]] = total;
		}
		[now, next] = [next, now];
	}
	// 作りかけの順子が残っていない形だけを使う
	const needs = now.slice(0, 10);
	if (memo.size >= MEMO_LIMIT) memo.clear();
	memo.set(key, needs);
	return needs;
}

/** 順子にならない牌の分 */
function needsOfSingles(counts, { simples, suit }) {
	if (simples) return NOTHING;
	let now = NOTHING;
	for (const kind of SINGLES) {
		if (suit && (kind === M1 || kind === M9)) continue;
		const next = now.slice();
		for (let m = 0; m < 5; m++) {
			for (let p = 0; p < 2; p++) {
				const cost = now[m * 2 + p];
				if (cost >= NEVER) continue;
				const pair = m * 2 + 1;
				const triplet = (m + 1) * 2 + p;
				if (p === 0) next[pair] = Math.min(next[pair], cost + Math.max(0, 2 - counts[kind]));
				if (m < 4) next[triplet] = Math.min(next[triplet], cost + Math.max(0, 3 - counts[kind]));
			}
		}
		now = next;
	}
	return now;
}

/**
 * 面子と雀頭の形のシャンテン数
 * @param {number[]} counts 手の内の種類ごとの枚数（hand.js の countKinds）
 * @param {number} groups 手の内で作る面子の数（4 − 鳴いた面子の数）
 * @param {Limits} [limits]
 */
export function standardShanten(counts, groups, limits = {}) {
	const { suit } = limits;
	const p = suit === 's' ? NOTHING : needsOfSuit(counts, P1, limits);
	const s = suit === 'p' ? NOTHING : needsOfSuit(counts, S1, limits);
	const z = needsOfSingles(counts, limits);
	let best = NEVER;
	for (let i = 0; i <= groups; i++) {
		for (let j = 0; i + j <= groups; j++) {
			const k = groups - i - j;
			const base = [p[i * 2], s[j * 2], z[k * 2]];
			const withPair = [p[i * 2 + 1], s[j * 2 + 1], z[k * 2 + 1]];
			best = Math.min(
				best,
				withPair[0] + base[1] + base[2],
				base[0] + withPair[1] + base[2],
				base[0] + base[1] + withPair[2],
			);
		}
	}
	return best - 1;
}

/**
 * 七対子のシャンテン数
 * @param {number[]} counts
 * @param {boolean} foursInPairs 同じ牌 4 枚を 2 組として使えるか
 */
export function pairsShanten(counts, foursInPairs) {
	let pairs = 0;
	let kinds = 0;
	counts.forEach((n, kind) => {
		if (n === 0 || kind === NORTH) return;
		kinds++;
		pairs += foursInPairs ? n >> 1 : Math.min(1, n >> 1);
	});
	// 4 枚使いができなければ、7 種類そろっていないと対子を増やせない
	return 6 - pairs + (foursInPairs ? 0 : Math.max(0, 7 - kinds));
}

/** 国士無双のシャンテン数 @param {number[]} counts */
export function orphansShanten(counts) {
	const orphans = counts.filter((n, kind) => n > 0 && isYaochu(kind));
	return 13 - orphans.length - (orphans.some((n) => n > 1) ? 1 : 0);
}
