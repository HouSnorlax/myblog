// 麻雀jewel の宝石の牌の効果。部屋で宝石を選ぶところ（lobby.ts）と、ルールの説明（JewelRules.astro）に出す。
// 計算は worker/mahjong/jewel.js がする（変えるときは両方を直す）
import {
	AMETHYST_POCCHI,
	GOLDEN_POCCHI,
	JEWEL_OPTIONS,
	NORTH_POCCHI,
	TOPAZ_POCCHI,
	jewelTile,
} from '../../../worker/mahjong/tiles.js';

export const SUITS = ['p', 's', 'm'] as const;
export type Suit = (typeof SUITS)[number];

/** 5 の牌の効果（1 枚につき） */
export const JEWEL_EFFECTS: Record<string, string> = {
	amethyst: 'ドラ2と祝儀1枚。さらに、祝儀の全体が2倍になります。',
	pearl: '祝儀3枚。翻数が2倍になります（ドラにはなりません）。',
	turquoise: '祝儀4枚。鳴いていても、門前と同じに扱います。',
	carnelian: 'アガったときに「5翻増えて祝儀−1枚」か「1翻減って祝儀5枚」を選びます。',
	diamond: 'ドラ2。祝儀は、手牌の一九字牌の枚数です。',
	golden: 'ドラ2と祝儀4枚。',
	tourmaline: 'ドラ2。祝儀は、自分の持ち点の各位で一番大きい数字です。',
	crystal: 'ドラ2。祝儀は、アガり牌の数字です（字牌なら0枚）。',
	garnet: 'ドラ2。祝儀は、ドラの数字です（字牌なら0枚）。',
	lapis: 'ドラ2。祝儀は、アガったときの翻数です。',
	emerald: 'ドラ1と祝儀3枚。',
};

/** ポッチの効果 */
export const POCCHI_EFFECTS: Record<number, string> = {
	[TOPAZ_POCCHI]: '祝儀1枚。リーチした後にツモると、どの待ちとしてもアガれます。',
	[AMETHYST_POCCHI]: '祝儀1枚で、祝儀の全体が2倍。リーチした後にツモると、どの待ちとしてもアガれます。',
	[GOLDEN_POCCHI]: '祝儀4枚。テンパイしていれば、リーチしていなくても、ツモるとどの待ちとしてもアガれます。',
	[NORTH_POCCHI]: '祝儀は、アガり牌とドラの数字の大きいほう。リーチした後にツモると、どの待ちとしてもアガれます。',
};

/** 色ごとの、選べる宝石と牌の絵 */
export const optionsOf = (suit: Suit) => JEWEL_OPTIONS[suit].map((jewel) => ({ jewel, id: jewelTile(suit, jewel) }));
