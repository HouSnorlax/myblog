import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseAction } from '../bot.js';
import { act, advance, createGame, legalActions } from '../game.js';
import { gotou } from '../gotou.js';
import { countKinds } from '../hand.js';
import { jewel } from '../jewel.js';
import { GAMES } from '../limits.js';
import { ragna } from '../ragna.js';
import { ruleOf } from '../rules.js';
import { orphansShanten, pairsShanten, standardShanten } from '../shanten.js';
import { kindOf } from '../tiles.js';
import { viewFor } from '../view.js';
import { indicatorsOf } from '../wall.js';
import { JEWELS, discardOf, newGame, passAll, play, tiles } from './helpers.js';

// 鳴くこともアガることもできない手
const IDLE1 = '19m47p258s123567z';
const IDLE2 = '19m258p369s12356z';
/** 五・八索待ちのテンパイ（平和・断么九） */
const READY = '234p678p234s6788s';
/** 手牌に関係のない表示牌（ドラは北と西） */
const PLAIN = { 6: '3z3z', 7: '2z2z' };

const counts = (text, rule) => countKinds(tiles(text, { rule }));
const kind = (mark) => kindOf(tiles(mark)[0]);
const choose = (game, seat) => chooseAction(viewFor(game, seat), ruleOf(game));
const chosenKind = (action) => kindOf(Number(action.split(':')[1]));

test('シャンテン数：0がテンパイ、-1がアガりの形', () => {
	const standard = (text, groups = 4) => standardShanten(counts(text), groups, gotou.shapes);
	assert.equal(standard('123p456p789p11s123s'), -1);
	assert.equal(standard('123p456p789p11s12s'), 0);
	assert.equal(standard('147p147s19m12356z'), 8);
	assert.equal(standard('12p11s', 1), 0, '3つ鳴いた手');
	assert.equal(standard('1112345678999p'), 0);
	assert.equal(orphansShanten(counts('19m19p19s1234567z')), 0);
	assert.equal(orphansShanten(counts('119m19p19s123456z')), 0);
	assert.equal(orphansShanten(counts('234p678p234s6788s')), 13);
	// 同じ牌 4 枚を 2 組として使えるのは、五等サンマだけ
	assert.equal(pairsShanten(counts('1111p22p33p44p55s1z'), gotou.shapes), 0);
	assert.equal(pairsShanten(counts('1111p22p33p44p55s1z'), ragna.shapes), 2);
	assert.equal(pairsShanten(counts('11p22p33p44p55s66s1z'), ragna.shapes), 0);
});

test('シャンテン数：麻雀jewelでは、萬子の順子と北も使う', () => {
	const standard = (text, limits) => standardShanten(counts(text, 'jewel'), 4, jewel.shapes, limits);
	assert.equal(standard('123m456m789m11p123s'), -1);
	assert.equal(standard('123m46m789p444z11s'), 0);
	assert.equal(standard('147m258p369s1234z'), 8);
	assert.equal(standard('123m456m789m44z77z', { suit: 'm' }), 0);
	assert.equal(pairsShanten(counts('11m22m33p44p66s44z1z', 'jewel'), jewel.shapes), 0);
	assert.equal(orphansShanten(counts('19m19p19s1234567z', 'jewel')), 0);
});

test('シャンテン数：使える牌を限ると、その役が付く形だけを数える', () => {
	const limited = (text, limits) => standardShanten(counts(text), 4, gotou.shapes, limits);
	assert.equal(limited('123p456p789p11s12s', { simples: true }), 5);
	assert.equal(limited('234p456p678p22s34s', { simples: true }), 0);
	assert.equal(limited('222p444p666s88s55z', { triplets: true }), 0);
	assert.equal(limited('123p456p789p55z77z', { suit: 'p' }), 0);
	assert.equal(limited('123p456p789p55z77z', { suit: 's' }), 9);
});

test('BOTは、アガれるときはアガり、テンパイしたら待ちの多い形でリーチする', () => {
	const { game } = newGame({ hands: [READY, IDLE1, IDLE2], draws: '9p1m1p5s', stacks: PLAIN });
	const riichi = choose(game, 0);
	assert.match(riichi, /^riichi:/);
	assert.equal(chosenKind(riichi), kind('9p'));
	play(game, 0, riichi);
	for (const seat of [1, 2]) play(game, seat, `discard:${game.hand.players[seat].drawn}`);
	assert.equal(choose(game, 0), 'tsumo');

	const ron = newGame({ hands: [READY, IDLE1, IDLE2], draws: '9p5s', stacks: PLAIN }).game;
	play(ron, 0, choose(ron, 0));
	play(ron, 1, `discard:${ron.hand.players[1].drawn}`);
	assert.equal(choose(ron, 0), 'ron');
});

test('BOTは、役の付く鳴きだけをする', () => {
	const near = (hand, draw) => {
		const { game } = newGame({ hands: [IDLE1, hand, IDLE2], draws: draw, stacks: PLAIN });
		play(game, 0, discardOf(game, 0, draw));
		return choose(game, 1);
	};
	assert.match(near('234p678p234s5s77z1m', '7z'), /^pon:/, '中を鳴いてテンパイ');
	assert.equal(near('234p678p234s5s99p1m', '9p'), 'pass', '鳴くと役がなくなる');
	assert.equal(near('147p147s19m1z77z36s', '7z'), 'pass', 'まだ遠い手');
});

test('BOTは、東西場の東場では、西も役牌として鳴く', () => {
	const hands = ['147m258p369s1267z', '4a6p678p234s5s33z1m', '258m369p147s1246z', '369m147p28s11246z'];
	const near = (round) => {
		const { game } = newGame({ rule: 'jewel', hands, draws: '3z' });
		game.round = round;
		play(game, 0, discardOf(game, 0, '3z'));
		return choose(game, 1);
	};
	assert.match(near(0), /^pon:/);
	assert.equal(near(4), 'pass', '南場では、役がなくなる');
});

test('BOTは、リーチした人がいて手が遠ければ、その人の捨てた牌を切る', () => {
	const { game } = newGame({ hands: [READY, '9p147p147s19m1235z', IDLE2], draws: '9p6p', stacks: PLAIN });
	play(game, 0, discardOf(game, 0, '9p', 'riichi'));
	passAll(game);
	assert.equal(chosenKind(choose(game, 1)), kind('9p'));
});

test('BOTは北を抜く。国士無双に近いときだけ、1枚残す', () => {
	const stacks = { 6: '3z3z', 7: '3p3p' };
	const north = (hand) => choose(newGame({ hands: [hand, IDLE1, IDLE2], draws: '4z', stacks }).game, 0);
	assert.equal(north('123p456p147s1266z'), 'nuki');
	assert.notEqual(north('19m19p19s125677z5p'), 'nuki');
});

/** 決まった順の乱数 */
function seeded(seed) {
	let state = seed;
	return (n) => {
		state = (Math.imul(state, 1103515245) + 12345) >>> 0;
		return (state >>> 8) % n;
	};
}

/** 麻雀jewel の対局ごとに変える宝石。どの宝石も 1 度は使う */
const JEWEL_SETS = [
	JEWELS,
	{ m: 'emerald', p: 'golden', s: 'garnet' },
	{ m: 'lapis', p: 'carnelian', s: 'crystal' },
	{ m: 'lapis', p: 'turquoise', s: 'amethyst' },
	{ m: 'emerald', p: 'pearl', s: 'tourmaline' },
	{ m: 'lapis', p: 'diamond', s: 'garnet' },
];

/** BOT だけで 1 対局を打つ。1 手ごとに、打つ前の対局と選んだ操作を look に渡す */
function playAll(rule, seed, look = () => {}) {
	const random = seeded(seed);
	const game = createGame(random, rule, { jewels: JEWEL_SETS[seed % JEWEL_SETS.length] });
	for (let i = 0; !game.final; i++) {
		assert.ok(i < 20000, '対局が終わらない');
		if (advance(game)) continue;
		const seat = [...game.points.keys()].find((s) => legalActions(game, s).length > 0);
		const action = choose(game, seat);
		look(game, seat, action);
		assert.ok(act(game, seat, action, random), `できない操作: ${action}`);
	}
	return game;
}

for (const [rule, name] of Object.entries(GAMES)) {
	test(`BOTどうしで、できる操作だけを選んで最後まで打てる（${name}）`, () => {
		for (const seed of [1, 2, 3]) {
			const { final } = playAll(rule, seed);
			assert.equal(final.chips.reduce((a, b) => a + b, 0), 0);
		}
	});

	test(`BOTの選ぶ操作は、見えていない牌（山とほかの人の手牌）では変わらない（${name}）`, () => {
		let count = 0;
		for (const seed of [7, 8, 9]) {
			playAll(rule, seed, (game, seat, action) => {
				if (game.result || ++count % 5 > 0) return;
				assert.equal(choose(shuffleHidden(game, seat, seeded(count)), seat), action);
			});
		}
		assert.ok(count > 200);
	});
}

/** その席から見えない牌だけを、混ぜて並べ直した対局 */
function shuffleHidden(original, seat, random) {
	const game = structuredClone(original);
	const { hand } = game;
	const shown = new Set(indicatorsOf(hand));
	/** 山の残りと、ほかの人の手の内の、入れ替えてよい場所 */
	const places = hand.wall.flatMap((id, i) => (i >= hand.pos && !shown.has(id) ? [[hand.wall, i]] : []));
	hand.players.forEach((player, s) => {
		// オープン立直の手牌は、見えている
		if (s !== seat && !(player.open && player.riichi)) places.push(...player.tiles.map((_, i) => [player.tiles, i]));
	});
	for (let i = places.length - 1; i > 0; i--) {
		const [a, x] = places[i];
		const [b, y] = places[random(i + 1)];
		[a[x], b[y]] = [b[y], a[x]];
	}
	return game;
}
