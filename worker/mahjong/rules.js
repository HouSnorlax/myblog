// 部屋で打てるゲームの決まり。game.js はここから、対局ごとに違う数や計算を取り出す

import { gotou } from './gotou.js';
import { jewel } from './jewel.js';
import { ragna } from './ragna.js';

/**
 * @typedef {object} Rule
 * @property {number} players 打つ人数
 * @property {(jewels?: import('./tiles.js').JewelChoice) => number[]} tilesFor 使う牌。麻雀jewel では、選んだ宝石で変わる
 * @property {number} startPoints
 * @property {number} indicators 最初からめくれているドラ表示牌の数
 * @property {{ supplyStacks: number, deadTiles: number }} [wall] 三人麻雀と違う、山の分け方（wall.js）
 * @property {import('./hand.js').ShapeRules} shapes
 * @property {boolean} houseYaku
 * @property {boolean} doubleYakuman
 * @property {boolean} hasNuki 北を抜くか。抜くゲームでは、北を切れない
 * @property {boolean} hasChi チーができるか。できるゲームでは、喰い替えを禁止する
 * @property {boolean} hasAborts 九種九牌と四風連打で流局するか
 * @property {boolean} hasPao 大三元と大四喜を確定させた人が、責任払いをするか
 * @property {boolean} hasTwoRoundWinds 東西場か（東場では東と西、南場では南と北が場風になる）
 * @property {number} riichiDraws リーチに必要な、残りのツモの数
 * @property {Record<string, { points: number, needs?: (ids: number[]) => boolean }>} riichiKinds
 *   宣言できるリーチ（操作の名前）と供託。needs は、宣言した後の手牌に必要なもの
 * @property {(ids: number[]) => boolean} [keepsMenzen] 鳴いていても門前と同じに扱う牌を持っているか
 * @property {number} notenPoints ノーテン罰符の合計
 * @property {{ ron: number, tsumo: number }} honba 1 本場の点（ツモは 1 人分）
 * @property {(points: number) => boolean} isBust 飛びになる持ち点か
 * @property {(points: number, round: number) => boolean} [isCold] その持ち点になったら、そこで終局するか（round は 0 が東 1 局）
 * @property {boolean} tenpaiStays 流局で親がテンパイしていれば、親を続けるか
 * @property {boolean} countsEmptyTenpai 流局のとき、自分で 4 枚とも使っている牌だけを待つ形（空テン）も、テンパイに数えるか
 * @property {boolean} dealerMayPass 親を続けられるとき、いつでも流せるか。流せるゲームでは、最後の局でトップなら終局する
 * @property {(game: { round: number, points: number[] }) => boolean} isLastRound 最後の局か（round は 0 が東 1 局）
 * @property {boolean} hasRiverPlay 河遊びがあるか
 * @property {boolean} hasYakitori 焼き鳥があるか
 * @property {(ctx: import('./yaku.js').WinContext) => boolean} [hasTileYaku] 手の形によらず、牌だけで役が付くか
 * @property {(win: WinMaterial) => Outcome[]} outcomes アガりの内容。アガった人が選べるときは、選び方ごとに 1 つずつ
 * @property {{ ron: (win: Outcome, dealerWins: boolean) => number, tsumo: (win: Outcome, dealerWins: boolean, payerIsDealer: boolean) => number }} pay
 *   ロンで払う点と、ツモで 1 人が払う点
 * @property {(player: object, win: object) => [string, number][]} diceReasons
 *   アガった後にサイコロを振る理由と、目の合計を何倍にするか。理由 1 つにつき 1 回振る
 * @property {(player: object) => boolean} [isFlowing] 流局のときに、流し役満（流し満貫）になっているか
 * @property {(hand: object, seat: number) => object} [scoreFlowing]
 * @property {(game: object) => { parts: [string, number[]][], scores: number[] }} settle 終局の精算
 */

/**
 * アガりをまとめる材料
 * @typedef {object} WinMaterial
 * @property {any} game
 * @property {any} hand
 * @property {any} player アガった人
 * @property {number} seat
 * @property {number | null} from 放銃した席。ツモなら null
 * @property {number} id アガり牌
 * @property {boolean} asPocchi どの牌としてもアガれるポッチのツモか
 * @property {import('./yaku.js').WinContext[]} contexts アガり牌の見立て方ごとの、役の材料
 */

/**
 * アガりの内容。そのまま画面にも送る
 * @typedef {object} Outcome
 * @property {number | null} pocchiAs ポッチを何の牌に見立てたか
 * @property {number[]} [seasons]
 * @property {[string, number][]} yaku
 * @property {string[]} yakuman
 * @property {number} han
 * @property {number} [fu]
 * @property {number} rank
 * @property {string} rankName
 * @property {string} note
 * @property {number} [base] 点数のもとになる点（麻雀jewel）
 * @property {[string, number][]} chips 祝儀の内訳
 * @property {string[]} doubles 祝儀の全体を倍にするもの
 * @property {number} chipTotal
 * @property {number} allChips
 * @property {any} flips
 * @property {number} [carnelian] 「翻を減らして祝儀をもらう」ほうに使った、カーネリアンの枚数
 * @property {number} [carnelians] 手牌にあるカーネリアンの枚数
 */

/** @type {Record<string, Rule>} */
const RULES = { gotou, ragna, jewel };

/** その対局の決まり。名前を保存していない対局は五等サンマ */
export const ruleOf = (game) => RULES[game.rule ?? 'gotou'];
