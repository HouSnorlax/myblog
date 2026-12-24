// 五等サンマの終局の精算（ラグナ麻雀は ragna.js）。1,000 点を 1 として、持ち点・順位・浮き沈みから 3 人の得点を出す。
// どの項目も 3 人の合計は 0 になる。祝儀は枚数のまま別に数え、ここには入れない

export const START_POINTS = 35000;
/** 返し点。沈みウマとビンタでは、これに届いていない人を「沈み」とする */
export const RETURN_POINTS = 40000;

/** 沈みウマ。2 着は沈んだときだけ払う */
const UMA_SECOND = 15;
const UMA_THIRD = 30;
/** 順位が下の人から上の人へ。沈んだ人が、沈んでいない人に払うときは 2 倍 */
const BINTA = 30;
const BUST = 30;
/** 焼き鳥の人が 1 人ずつ払い、焼き鳥でない人で分ける */
const YAKITORI = 60;

/**
 * @param {object} game
 * @param {number[]} game.points 席ごとの持ち点
 * @param {number[]} game.order 1 着から順の席
 * @param {boolean[]} game.yakitori 一度もアガっていないか
 * @param {{ seat: number, by: number }[]} game.busts 飛んだ人と、飛ばした人
 * @returns {{ parts: [string, number[]][], scores: number[] }} parts は項目ごとの内訳（誰も動かない項目は省く）
 */
export function settleGame({ points, order, yakitori, busts }) {
	const [first, second, third] = order;
	const sunk = points.map((n) => n < RETURN_POINTS);
	/** 払う人・もらう人・点の組を、席ごとの増減にまとめる */
	const total = (moves) => {
		const sums = points.map(() => 0);
		for (const [from, to, n] of moves) {
			sums[from] -= n;
			sums[to] += n;
		}
		return sums;
	};

	const raw = points.map((n) => (n - RETURN_POINTS) / 1000);
	// 返し点が配給の点より高い分（15）は、トップがもらう
	const oka = points.map((_, seat) => (seat === first ? -raw.reduce((a, b) => a + b, 0) : 0));
	const pairs = [
		[second, first],
		[third, first],
		[third, second],
	];
	const birds = points.map((_, seat) => seat).filter((seat) => yakitori[seat]);
	const others = points.map((_, seat) => seat).filter((seat) => !yakitori[seat]);

	/** @type {[string, number[]][]} */
	const parts = [
		['素点', raw],
		['オカ', oka],
		[
			'沈みウマ',
			total([
				[second, first, sunk[second] ? UMA_SECOND : 0],
				[third, first, UMA_THIRD],
			]),
		],
		['ビンタ', total(pairs.map(([from, to]) => [from, to, sunk[from] && !sunk[to] ? BINTA * 2 : BINTA]))],
		['飛び', total(busts.map(({ seat, by }) => [seat, by, BUST]))],
		['焼き鳥', total(birds.flatMap((from) => others.map((to) => [from, to, YAKITORI / others.length])))],
	];
	return {
		parts: parts.filter(([, values]) => values.some((n) => n !== 0)),
		scores: points.map((_, seat) => parts.reduce((sum, [, values]) => sum + values[seat], 0)),
	};
}
