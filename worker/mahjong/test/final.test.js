import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settleGame } from '../final.js';

const settle = (points, { order = [0, 1, 2], yakitori = [false, false, false], busts = [] } = {}) => {
	const { parts, scores } = settleGame({ points, order, yakitori, busts });
	for (const [name, values] of [...parts, ['合計', scores]]) {
		assert.equal(
			values.reduce((a, b) => a + b, 0),
			// 素点の足りない 15 は、オカでトップに戻る
			{ 素点: -15, オカ: 15 }[name] ?? 0,
			`${name}の合計`,
		);
	}
	return { ...Object.fromEntries(parts), scores };
};

test('2着も沈んだとき。沈みウマは15-30、沈んだ人はトップにビンタを2倍払う', () => {
	assert.deepEqual(settle([55000, 35000, 15000]), {
		素点: [15, -5, -25],
		オカ: [15, 0, 0],
		沈みウマ: [45, -15, -30],
		ビンタ: [60 + 60, 30 - 60, -30 - 60],
		scores: [195, -50, -145],
	});
});

test('2着が4万点に届いたとき。沈みウマを払わず、3着からビンタを2倍もらう', () => {
	assert.deepEqual(settle([45000, 40000, 20000]), {
		素点: [5, 0, -20],
		オカ: [15, 0, 0],
		沈みウマ: [30, 0, -30],
		ビンタ: [30 + 60, 60 - 30, -60 - 60],
		scores: [140, 30, -170],
	});
});

test('3人とも沈んだら、ビンタは2倍にならない', () => {
	const result = settle([36000, 39000, 30000], { order: [1, 0, 2] });
	assert.deepEqual([result.沈みウマ, result.ビンタ], [[-15, 45, -30], [0, 60, -60]]);
	assert.deepEqual(result.scores, [-19, 119, -100]);
});

test('飛んだ人は30を、飛ばした人に払う', () => {
	assert.deepEqual(settle([80000, 26000, -1000], { busts: [{ seat: 2, by: 1 }] }).飛び, [0, 30, -30]);
	const both = [
		{ seat: 1, by: 0 },
		{ seat: 2, by: 0 },
	];
	assert.deepEqual(settle([108000, -1000, -2000], { busts: both }).飛び, [60, -30, -30]);
});

test('焼き鳥の人は60を払い、焼き鳥でない人で分ける', () => {
	const birds = (yakitori) => settle([55000, 35000, 15000], { yakitori }).焼き鳥;
	assert.deepEqual(birds([false, false, true]), [30, 30, -60]);
	assert.deepEqual(birds([false, true, true]), [120, -60, -60]);
	assert.equal(birds([true, true, true]), undefined, '全員が焼き鳥なら動かない');
	assert.equal(birds([false, false, false]), undefined);
});
