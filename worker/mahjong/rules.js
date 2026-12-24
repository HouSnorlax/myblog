// 部屋で打てるゲームの決まり。game.js はここから、対局ごとに違う数や計算を取り出す

import { gotou } from './gotou.js';
import { ragna } from './ragna.js';

/**
 * @typedef {object} Rule
 * @property {number} firstTile 使う牌のセットの先頭の id（tiles.js）
 * @property {number} startPoints
 * @property {number} indicators 最初からめくれているドラ表示牌の数
 * @property {import('./hand.js').ShapeRules} shapes
 * @property {boolean} houseYaku
 * @property {boolean} hasChi チーができるか。できるゲームでは、喰い替えを禁止する
 * @property {number} riichiDraws リーチに必要な、残りのツモの数
 * @property {number | null} ragnaRiichiPoints ラグナ立直の供託。なければ null
 * @property {{ ron: number, tsumo: number }} honba 1 本場の点（ツモは 1 人分）
 * @property {(points: number) => boolean} isBust 飛びになる持ち点か
 * @property {boolean} tenpaiStays 流局で親がテンパイしていれば、親を続けるか（空テンでもよい）
 * @property {number} leaveFrom この局から後は、親が続けるかどうかを選べる（0 が東 1 局、5 が南 3 局）
 * @property {boolean} hasRiverPlay 河遊びがあるか
 * @property {boolean} hasYakitori 焼き鳥があるか
 * @property {(ctx: import('./yaku.js').WinContext) => import('./score.js').Score | null} evaluate 役がなければ null
 * @property {(win: object) => { chips: [string, number][], flips: object | null, doubles?: string[], seasons?: number[], allChips?: number }} chipsFor
 *   アガりの祝儀の内訳。doubles は全体を倍にするもの、seasons は働く季節牌、allChips はロンでも全員からもらう枚数
 * @property {(player: object, win: object) => [string, number][]} diceReasons
 *   アガった後にサイコロを振る理由と、目の合計を何倍にするか。理由 1 つにつき 1 回振る
 * @property {(player: object) => boolean} [isFlowing] 流局のときに、流し役満になっているか
 * @property {(hand: object, seat: number) => object} [scoreFlowing]
 * @property {(game: object) => { parts: [string, number[]][], scores: number[] }} settle 終局の精算
 */

/** @type {Record<string, Rule>} */
const RULES = { gotou, ragna };

/** その対局の決まり。名前を保存していない対局は五等サンマ */
export const ruleOf = (game) => RULES[game.rule ?? 'gotou'];
