// 河遊び。リーチ後のツモ切りで、河（1 段 6 枚）に決まった並びができたら祝儀がもらえる。
// 槓でめくれたドラ表示牌の並びも、同じ見方で横だけを調べる

export const RIVER_COLUMNS = 6;

/** @typedef {{ name: string, chips: number, cells: number[] }} Pattern cells は並びに使った牌の位置（河の何枚目か） */

// 調べる向き（最後の牌から見た、1 つ手前の牌の位置）。横・縦・斜め 2 方向
const LINES = [
	[0, -1],
	[-1, 0],
	[-1, -1],
	[-1, 1],
];

/**
 * 最後の 1 枚で完成した並び。それより前の牌はリーチ前のものも含める
 * @param {number[]} kinds 河の牌の種類（捨てた順）
 * @param {number} [columns] 1 段の枚数
 * @returns {Pattern[]}
 */
export function findPatterns(kinds, columns = RIVER_COLUMNS) {
	const index = kinds.length - 1;
	if (index < 2) return [];
	const row = Math.floor(index / columns);
	const col = index % columns;
	/** 位置の番号。河の外なら -1 */
	const cellAt = (r, c) => (r >= 0 && c >= 0 && c < columns ? r * columns + c : -1);
	const same = (a, b) => a !== -1 && b !== -1 && kinds[a] === kinds[b];

	/** @type {Pattern[]} */
	const found = [];
	for (const [dr, dc] of LINES) {
		const middle = cellAt(row + dr, col + dc);
		const far = cellAt(row + dr * 2, col + dc * 2);
		if (!same(far, index)) continue;
		// ABA。3 枚とも同じなら、トマトとビンゴの両方になる
		found.push({ name: 'トマト', chips: 1, cells: [far, middle, index] });
		if (same(middle, index)) found.push({ name: 'ビンゴ', chips: 3, cells: [far, middle, index] });
	}
	// ここから下は横の並びだけ
	const back = (n) => cellAt(row, col - n);
	if (same(back(3), index) && same(back(2), back(1))) {
		found.push({ name: 'キツツキ', chips: 2, cells: [back(3), back(2), back(1), index] });
	}
	if (same(back(4), index) && same(back(3), back(1))) {
		found.push({ name: 'シンブンシ', chips: 4, cells: [back(4), back(3), back(2), back(1), index] });
	}
	return found;
}
