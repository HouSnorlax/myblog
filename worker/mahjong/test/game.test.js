import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, legalActions, remainingOf } from '../game.js';
import { NORTH, SPRING, SUMMER, kindOf } from '../tiles.js';
import { viewFor } from '../view.js';
import { discardOf, newGame, play, run, scripted, tiles } from './helpers.js';

// 鳴くこともアガることもできない手
const IDLE1 = '19m47p258s123567z';
const IDLE2 = '19m258p369s12356z';
/** 五・八索待ちのテンパイ（平和・断么九） */
const READY = '234p678p234s6788s';
/** 八索の嵌張待ちで、リーチしなければ役がない */
const NO_YAKU = '123p678p234s99p79s';
/** 手牌に関係のない表示牌（ドラは北と西） */
const PLAIN = { 6: '3z3z', 7: '2z2z' };

const kind = (mark) => kindOf(tiles(mark)[0]);
const names = (actions) => [...new Set(actions.map((a) => a.split(':')[0]))];
const chipsOf = (win) => Object.fromEntries(win.chips);

/** ツモった牌をそのまま切り、鳴ける人がいれば見送らせる */
function tsumogiri(game, seat) {
	play(game, seat, `discard:${game.hand.players[seat].drawn}`);
	for (const other of [0, 1, 2]) if (legalActions(game, other).includes('pass')) play(game, other, 'pass');
}

/** 地和や人和にならないよう、1 枚切ったことにする */
function skipFirstTurn(game, ...seats) {
	for (const seat of seats) game.hand.players[seat].discards.push({ id: tiles('9p')[0], called: false });
}

function confirmAll(game) {
	for (const seat of [0, 1, 2]) if (!game.final) play(game, seat, 'ok');
}

/** 山を使い切ったことにして流局させる */
function exhaust(game) {
	game.hand.pos = 96;
	game.hand.players[game.hand.turn].drawn = null;
	game.hand.state = 'draw';
	return run(game);
}

/** 起家が一巡目にダブルリーチし、次のツモまで進んだところ */
function afterRiichi(plan, dice) {
	const { game, random } = newGame({ hands: [READY, IDLE1, IDLE2], stacks: PLAIN, ...plan }, dice);
	play(game, 0, discardOf(game, 0, '9p', 'riichi'));
	tsumogiri(game, 1);
	tsumogiri(game, 2);
	return { game, random };
}

test('配牌は13枚ずつで、残り57枚をツモり切る', () => {
	const { game } = newGame({ hands: [READY, IDLE1, IDLE2], draws: '9p' });
	assert.deepEqual(
		game.hand.players.map((p) => p.tiles.length),
		[13, 13, 13],
	);
	assert.equal(remainingOf(game.hand), 56);
	assert.deepEqual([names(legalActions(game, 0)), legalActions(game, 1)], [['riichi', 'discard'], []]);
});

test('ツモは全員が払い、供託は戻る', () => {
	const { game } = afterRiichi({ draws: '9p 1p 1p 8s' });
	assert.deepEqual([game.points, game.sticks], [[34000, 35000, 35000], 1]);
	play(game, 0, 'tsumo');
	const [win] = game.result.wins;
	// ダブルリーチ 2・一発 1・ツモ 1・平和 1・断么九 1
	assert.deepEqual([win.han, win.rankName, win.points], [6, '跳満', 18000]);
	assert.deepEqual(chipsOf(win), { 一発: 1 });
	assert.deepEqual([game.points, game.chips, game.sticks], [[53000, 26000, 26000], [2, -1, -1], 0]);
});

test('ロンは放銃者だけが払い、本場は2000点', () => {
	const { game } = newGame({ hands: [READY, IDLE1, IDLE2], draws: '9p rs', stacks: PLAIN });
	game.honba = 2;
	play(game, 0, discardOf(game, 0, '9p', 'riichi'));
	play(game, 1, discardOf(game, 1, 'rs'));
	play(game, 0, 'ron');
	const [win] = game.result.wins;
	// ダブルリーチ 2・一発 1・平和 1・断么九 1・赤 5 が 1
	assert.deepEqual([win.han, win.points], [6, 22000]);
	assert.deepEqual(chipsOf(win), { 赤5: 1, 一発: 1 });
	assert.deepEqual([game.points, game.chips], [[57000, 13000, 35000], [2, -2, 0]]);
});

test('リーチの宣言牌でロンされたら、リーチは成立しない', () => {
	const { game } = newGame({ hands: ['111p999p345s78s11z', READY, IDLE2], draws: '5s', stacks: PLAIN });
	skipFirstTurn(game, 1);
	play(game, 0, discardOf(game, 0, '5s', 'riichi'));
	play(game, 1, 'ron');
	// 平和・断么九・赤 5 で 3 翻
	assert.deepEqual([game.points, game.sticks, game.hand.players[0].riichi], [[31000, 39000, 35000], 0, 0]);
});

test('ダブロン。2人の返事を待ち、本場と供託は放銃者の次に近い人だけがもらう', () => {
	const { game } = newGame({ hands: [IDLE1, READY, '777z999p345s46s11z'], draws: '9s', stacks: PLAIN });
	Object.assign(game, { honba: 1, sticks: 2, points: [33000, 35000, 35000] });
	skipFirstTurn(game, 1, 2);
	play(game, 0, discardOf(game, 0, '5s'));
	play(game, 2, 'ron');
	assert.equal(game.result, null, 'もう 1 人もロンできるので、まだ決まらない');
	play(game, 1, 'ron');
	assert.deepEqual(
		game.result.wins.map((w) => [w.seat, w.han, w.points]),
		[
			// 平和・断么九・5 のドラ 1。1 本場の 2000 点を足す
			[1, 3, 6000],
			// 中・5 のドラ 2
			[2, 3, 4000],
		],
	);
	assert.deepEqual([game.points, game.sticks], [[23000, 43000, 39000], 0]);
});

test('春は抜いた時点の季節牌の数だけ、全員からもらう。ほかの季節牌を先に抜く', () => {
	const { game } = newGame({ hands: ['234p678p234s67s1f2f', IDLE1, IDLE2], draws: '9p', supply: '8s8s' });
	assert.deepEqual(game.hand.players[0].seasons.map(kindOf), [SUMMER, SPRING]);
	assert.deepEqual([game.chips, game.hand.players[0].tiles.length], [[4, -2, -2], 13]);
});

test('春を抜いた後に引いた季節牌は、1枚につき全員から1枚ずつもらう', () => {
	const hands = ['234p678p234s67s1f2f', '19m47p258s12356z4f', IDLE2];
	const { game } = newGame({ hands, draws: '9p 1p 1p 3f', supply: '8s8s 9m9m 9p' });
	assert.deepEqual(game.chips, [4, -2, -2], '春を持っていない人が抜いても動かない');
	for (const seat of [0, 1, 2]) tsumogiri(game, seat);
	assert.deepEqual([game.hand.players[0].seasons.length, game.chips], [3, [6, -3, -3]]);
});

test('アガった人には、表示牌に出た季節牌も働く', () => {
	// 春が表ドラ、夏が裏ドラの表示牌
	const { game } = afterRiichi({ draws: '9p 1p 1p 8s', stacks: { 6: '1f3z', 7: '2z2f' } });
	play(game, 0, 'tsumo');
	const [win] = game.result.wins;
	assert.equal(win.rankName, '倍満', '跳満が夏で 1 つ上がる');
	assert.deepEqual(chipsOf(win), { 一発: 1, '春（表示牌）': 2 });
});

test('冬は上下2枚ずつめくるアリスで、両方外れるまで続く。当たり1枚につき2枚', () => {
	const { game } = afterRiichi({
		hands: ['234p678p234s788s4f', IDLE1, IDLE2],
		draws: '9p 1p 1p 8s',
		supply: '6s',
		stacks: { ...PLAIN, 8: '7s2p', 9: '9m3p', 10: '1m9m' },
	});
	play(game, 0, 'tsumo');
	const [win] = game.result.wins;
	assert.deepEqual(
		win.flips.steps.map((step) => step.map((s) => s.hits)),
		[
			[1, 1],
			[0, 1],
			[0, 0],
		],
	);
	assert.deepEqual([chipsOf(win), game.chips], [{ 一発: 1, アリス: 6 }, [14, -7, -7]]);
});

test('赤5の祝儀は1枚、金5は2枚。秋でも枚数は変わらない', () => {
	const win = (last, supply) => {
		const hands = ['19m47p289s123567z', `234p678prrgs88p6s${last}`, IDLE2];
		const { game } = newGame({ hands, draws: '9p 8s', supply, stacks: PLAIN });
		skipFirstTurn(game, 1);
		tsumogiri(game, 0);
		play(game, 1, 'tsumo');
		return game.result.wins[0];
	};
	const [normal, autumn] = [win('7s', ''), win('3f', '7s')];
	assert.deepEqual([chipsOf(normal), chipsOf(autumn)], [{ 赤5: 2, 金5: 2 }, { 赤5: 2, 金5: 2 }]);
	assert.equal(autumn.han, normal.han + 3);
});

test('四北四華は、ロンでも100枚ずつ全員からもらい、出目金は1回で2倍', () => {
	const winWith = (nuki, seasons, dice) => {
		const plan = { hands: [IDLE1, READY, IDLE2], draws: '9p', stacks: { ...PLAIN, 8: '1m1m' } };
		const { game, random } = newGame(plan, dice);
		Object.assign(game.hand.players[1], { nuki: tiles(nuki), seasons: tiles(seasons) });
		skipFirstTurn(game, 1);
		play(game, 0, discardOf(game, 0, '8s'));
		play(game, 1, 'ron');
		const { chipDeltas, rolls, wins } = structuredClone(game.result);
		play(game, 1, 'roll', random);
		return { win: wins[0], chipDeltas, rolls: rolls.map((r) => [r.reason, r.times]), rolled: game.result.rolls[0].chips };
	};
	// 目は 3 と 4。平和・断么九・四北 8・ドラ 4（表示牌が西なので北もドラ）の数え役満が、夏で 5 倍満になる
	const both = winWith('4444z', '1234f', [2, 3]);
	assert.deepEqual([both.win.han, chipsOf(both.win), both.win.allChips], [14, { 北: 4, '5倍満': 8 }, 100]);
	assert.deepEqual([both.chipDeltas, both.rolls, both.rolled], [[-112, 212, -100], [['四北四華', 2]], 14]);
	const norths = winWith('4444z', '134f', [2, 3]);
	assert.deepEqual([chipsOf(norths.win), norths.win.allChips], [{ 北: 4, 数え役満: 5 }, 0]);
	assert.deepEqual([norths.chipDeltas, norths.rolls, norths.rolled], [[-9, 9, 0], [['四北', 1]], 7]);
	const seasons = winWith('4z', '1234f', [2, 3]);
	assert.deepEqual([seasons.chipDeltas, seasons.rolls, seasons.rolled], [[-1, 1, 0], [['四華', 1]], 7]);
});

test('白ポッチは一番高く読む。一発なら出目金、めくった牌の前後も当たるチューリップ', () => {
	const { game, random } = afterRiichi(
		// 七索をめくると、六・七・八索が当たり
		{ draws: '9p 1p 1p Pz', stacks: { ...PLAIN, 8: '7s1m', 9: '9m9m' } },
		[2, 2, 0, 0, 3, 4],
	);
	play(game, 0, 'tsumo');
	const [win] = game.result.wins;
	assert.equal(win.pocchiAs, kind('8s'), '五索でも同じ跳満だが、八索の方がチューリップの当たりが 1 枚多い');
	assert.deepEqual(
		win.flips.steps.map((step) => step.map((s) => s.hits)),
		[[5], [0]],
	);
	assert.deepEqual(
		game.result.rolls.map((r) => r.reason),
		['即白ポッチ'],
	);
	const before = game.chips[0];
	// 3・3 のゾロ目で 6 枚、振り直して 1・1 は 20 枚、もう一度振って 4・5 で 9 枚
	for (let i = 0; i < 3; i++) {
		assert.deepEqual([legalActions(game, 0), legalActions(game, 1)], [['roll'], []]);
		play(game, 0, 'roll', random);
	}
	assert.deepEqual([game.result.rolls[0].chips, game.chips[0] - before], [35, 70]);
	assert.deepEqual(legalActions(game, 0), ['ok']);
});

test('リーチ前の白ポッチはただの白', () => {
	const { game } = newGame({ hands: [READY, IDLE1, IDLE2], draws: 'Pz' });
	assert.equal(legalActions(game, 0).includes('tsumo'), false);
});

test('北は切れず、抜くと1枚補充する。国士無双は抜いた北でロンできる', () => {
	const { game } = newGame({ hands: [IDLE1, '19m19p19s1235677z', IDLE2], draws: '4z', supply: '9p' });
	skipFirstTurn(game, 1);
	const discards = legalActions(game, 0).filter((a) => a.startsWith('discard:'));
	assert.equal(
		discards.some((a) => kindOf(Number(a.slice(8))) === NORTH),
		false,
	);
	const passed = structuredClone(game);
	play(game, 0, 'nuki');
	assert.deepEqual([legalActions(game, 1), legalActions(game, 2)], [['ron', 'pass'], []]);
	play(game, 1, 'ron');
	assert.deepEqual(game.result.wins[0].yakuman, ['国士無双']);
	assert.deepEqual([game.points, game.chips], [[3000, 67000, 35000], [-10, 10, 0]]);

	play(passed, 0, 'nuki');
	play(passed, 1, 'pass');
	assert.equal(kindOf(passed.hand.players[0].drawn), kind('9p'));
});

test('国士無双だけは暗槓でロンできる', () => {
	const { game } = newGame({ hands: ['1111p234s678s9m58p', '19m9p19s12345677z', IDLE2], draws: '9m' });
	play(game, 0, `ankan:${kind('1p')}`);
	assert.deepEqual([legalActions(game, 1), legalActions(game, 2)], [['ron', 'pass'], []]);
});

test('槓をするとドラ表示牌が増えて1枚補充する。表示牌の並びも河遊びになる', () => {
	const { game } = newGame({
		hands: ['1111p234s678s9m58p', IDLE1, IDLE2],
		draws: '9m',
		supply: '9p',
		stacks: { 6: '3z2z', 7: '2z1z', 8: '3z9s' },
	});
	const before = remainingOf(game.hand);
	play(game, 0, `ankan:${kind('1p')}`);
	assert.equal(remainingOf(game.hand), before - 2);
	assert.deepEqual(viewFor(game, 0).indicators.map(kindOf), tiles('3z2z3z').map(kindOf));
	assert.equal(kindOf(game.hand.players[0].drawn), kind('9p'));
	assert.deepEqual(game.chips, [2, -1, -1], '西・南・西のトマト');
});

test('リーチ後のツモ切りで河遊び。リーチ前の牌も並びに含める', () => {
	const { game } = afterRiichi({ draws: '9p 1p 1p 9s 1p 1z 9p' });
	assert.deepEqual(game.chips, [0, 0, 0]);
	tsumogiri(game, 1);
	tsumogiri(game, 2);
	assert.deepEqual(
		game.hand.players[0].river.map((t) => kindOf(t.id)),
		tiles('9p9s9p').map(kindOf),
	);
	assert.deepEqual(game.chips, [2, -1, -1]);
});

test('リーチ後の暗槓は、待ちが変わらないときだけできる', () => {
	const same = afterRiichi({ hands: ['234p678p111s6788s', IDLE1, IDLE2], draws: '9p 1p 1p 1s' }).game;
	assert.deepEqual(names(legalActions(same, 0)), ['ankan', 'discard']);
	// 七七七八索は六・八・九索待ち。七索で槓をすると八索だけの待ちに変わるので、自動でツモ切りして次へ進む
	const changes = afterRiichi({ hands: ['111234678p7778s', IDLE1, IDLE2], draws: '9p 4p 4p 7s' }).game;
	assert.deepEqual([changes.hand.turn, changes.hand.players[0].river.length], [1, 2]);
});

test('見逃すと次のツモまでロンできず、リーチ後は最後までできない', () => {
	const plan = { hands: [READY, IDLE1, IDLE2], draws: '9p 5s 8s 1p', stacks: PLAIN };
	const { game } = newGame(plan);
	play(game, 0, discardOf(game, 0, '9p'));
	play(game, 1, discardOf(game, 1, '5s'));
	assert.deepEqual(legalActions(game, 0), ['ron', 'pass']);
	play(game, 0, 'pass');
	play(game, 2, discardOf(game, 2, '8s'));
	assert.deepEqual(names(legalActions(game, 0)), ['pon', 'pass'], '同じ巡目はロンできない');
	play(game, 0, 'pass');
	assert.deepEqual([game.hand.turn, viewFor(game, 0).me.furiten], [0, false]);

	const riichi = newGame(plan).game;
	play(riichi, 0, discardOf(riichi, 0, '9p', 'riichi'));
	play(riichi, 1, discardOf(riichi, 1, '5s'));
	play(riichi, 0, 'pass');
	play(riichi, 2, discardOf(riichi, 2, '8s'));
	assert.deepEqual([riichi.hand.players[0].river.length, viewFor(riichi, 0).me.furiten], [2, true]);
});

test('ポンは切った人の河から牌を取る。赤と金の選び方を分ける', () => {
	const hands = [IDLE1, 'rrgp19m147s12356z', '19m147p369s12356z'];
	const { game } = newGame({ hands, draws: '5p' });
	play(game, 0, discardOf(game, 0, '5p'));
	const pons = legalActions(game, 1).filter((a) => a.startsWith('pon:'));
	assert.equal(pons.length, 2, '赤と赤・赤と金');
	play(game, 1, pons[0]);
	assert.deepEqual([game.hand.players[0].river.length, game.hand.turn], [0, 1]);
	assert.deepEqual(names(legalActions(game, 1)), ['discard']);
});

test('流局。ノーテン罰符は場に2000点、親は流れて本場が増える', () => {
	const { game } = newGame({ hands: [READY, IDLE1, IDLE2], draws: '9p' });
	exhaust(game);
	assert.deepEqual([game.result.type, game.result.tenpai], ['draw', [true, false, false]]);
	assert.deepEqual(game.points, [37000, 34000, 34000]);
	confirmAll(game);
	assert.deepEqual([game.round, game.honba], [1, 1]);
});

test('流し役満は、捨て牌がすべて一・九・字牌で、1枚も鳴かれていないとき', () => {
	const finish = (called) => {
		const { game } = newGame({ hands: [READY, IDLE1, IDLE2], draws: '9p' });
		game.hand.players[1].discards = tiles('1m9p7z').map((id, i) => ({ id, called: called && i === 1 }));
		return exhaust(game).result;
	};
	const result = finish(false);
	assert.deepEqual(
		result.wins.map((w) => [w.seat, w.yakuman]),
		[[1, ['流し役満']]],
	);
	assert.deepEqual([result.pointDeltas, result.chipDeltas], [[-20000, 32000, -12000], [-10, 20, -10]]);
	assert.equal(finish(true).type, 'draw');
});

test('親がアガれば連荘で本場が増え、子がアガれば親が移って本場は0', () => {
	const dealer = newGame({ hands: [READY, IDLE1, IDLE2], draws: '5s', stacks: PLAIN }).game;
	play(dealer, 0, 'tsumo');
	assert.deepEqual(dealer.result.wins[0].yakuman, ['天和']);
	play(dealer, 0, 'roll', scripted([0, 1]));
	confirmAll(dealer);
	assert.deepEqual([dealer.round, dealer.honba, dealer.points], [0, 1, [83000, 11000, 11000]]);

	const child = newGame({ hands: [IDLE1, READY, IDLE2], draws: '9p 5s', stacks: PLAIN }).game;
	child.honba = 3;
	tsumogiri(child, 0);
	play(child, 1, 'tsumo');
	assert.deepEqual(child.result.wins[0].yakuman, ['地和']);
	play(child, 1, 'roll', scripted([0, 1]));
	confirmAll(child);
	assert.deepEqual([child.round, child.honba], [1, 0]);
});

test('人和は、自分の最初のツモより前にロンしたときの純正役満で、ほかに役がなくてもアガれる', () => {
	const first = newGame({ hands: [IDLE1, NO_YAKU, IDLE2], draws: '9p', stacks: PLAIN }).game;
	play(first, 0, discardOf(first, 0, '8s'));
	play(first, 1, 'ron');
	const [win] = first.result.wins;
	assert.deepEqual([win.yakuman, win.points, chipsOf(win)], [['人和'], 32000, { 純正役満: 10 }]);
	assert.deepEqual([first.points, first.chips], [[3000, 67000, 35000], [-10, 10, 0]]);
	assert.deepEqual(
		first.result.rolls.map((r) => r.reason),
		['純正役満'],
	);

	// 2 人目の子は、1 人目の子の最初の捨て牌でもアガれる。先に誰かが北を抜いていても消えない
	const second = newGame({ hands: [IDLE2, IDLE1, NO_YAKU], draws: '4z 1p', supply: '1p', stacks: PLAIN }).game;
	play(second, 0, 'nuki');
	tsumogiri(second, 0);
	play(second, 1, discardOf(second, 1, '8s'));
	play(second, 2, 'ron');
	assert.deepEqual(second.result.wins[0].yakuman, ['人和']);
});

test('人和は、自分が一度ツモった後や、誰かが鳴いた後には付かない', () => {
	const drew = newGame({ hands: [IDLE2, NO_YAKU, IDLE1], draws: '1p 1p 1p', stacks: PLAIN }).game;
	tsumogiri(drew, 0);
	tsumogiri(drew, 1);
	play(drew, 2, discardOf(drew, 2, '8s'));
	assert.deepEqual(legalActions(drew, 1), [], '役がないのでロンできない');

	const called = newGame({ hands: [IDLE2, NO_YAKU, '19m47p258s112567z'], draws: '1z', stacks: PLAIN }).game;
	play(called, 0, discardOf(called, 0, '1z'));
	const pon = legalActions(called, 2).find((a) => a.startsWith('pon:'));
	play(called, 2, pon);
	play(called, 2, discardOf(called, 2, '8s'));
	assert.deepEqual([called.hand.players[1].discards.length, legalActions(called, 1)], [0, []]);
});

test('人和がほかの役満と重なると、点数は1つ分で祝儀が倍になる', () => {
	const { game } = newGame({ hands: [IDLE1, '19m19p19s1235677z', IDLE2], draws: '4z', supply: '9p' });
	play(game, 0, 'nuki');
	play(game, 1, 'ron');
	const [win] = game.result.wins;
	assert.deepEqual([win.yakuman, win.rankName, win.points], [['国士無双', '人和'], '2倍役満', 32000]);
	assert.deepEqual([chipsOf(win), game.chips], [{ '純正役満 ×2': 20 }, [-20, 20, 0]]);
});

test('0点以下で終わり、飛んだ人と飛ばした人の30は終局の精算に入る', () => {
	const { game } = afterRiichi({ draws: '9p 1p 1p 8s' });
	game.points = [59000, 9000, 36000];
	play(game, 0, 'tsumo');
	assert.deepEqual([game.result.busted, game.result.chipDeltas], [[1], [2, -1, -1]]);
	confirmAll(game);
	const { order, parts } = game.final;
	assert.deepEqual([order, Object.fromEntries(parts).飛び], [[0, 2, 1], [30, -30, 0]]);
});

test('アガった人は焼き鳥でなくなる', () => {
	const { game } = afterRiichi({ draws: '9p 1p 1p 8s' });
	const birds = () => viewFor(game, null).players.map((p) => p.yakitori);
	assert.deepEqual(birds(), [true, true, true]);
	play(game, 0, 'tsumo');
	confirmAll(game);
	assert.deepEqual([game.honba, birds()], [1, [false, true, true]], '次の局でもそのまま');
});

test('最後の局で親がアガったら、続けるか終わるかを親が選べる', () => {
	const { game } = newGame({ hands: [IDLE1, IDLE2, READY], draws: '9p 1p 5s', stacks: PLAIN });
	// 南 3 局の親は席 2
	game.round = 5;
	tsumogiri(game, 0);
	tsumogiri(game, 1);
	play(game, 2, 'tsumo');
	play(game, 2, 'roll', scripted([0, 1]));
	assert.deepEqual([legalActions(game, 0), legalActions(game, 2)], [['ok'], ['ok', 'stop']]);
	const stopped = structuredClone(game);
	confirmAll(game);
	assert.deepEqual([game.final, game.round, game.honba], [null, 5, 1]);
	play(stopped, 2, 'stop');
	confirmAll(stopped);
	assert.ok(stopped.final);
});

test('終局の順位と得点。供託は1着がもらい、祝儀は対局中のまま変わらない', () => {
	const finish = (points, sticks = 0) => {
		const { game } = newGame({ hands: [IDLE1, IDLE2, '19m147p147s12357z'], draws: '9p' });
		Object.assign(game, { round: 5, points, sticks, chips: [3, -1, -2] });
		exhaust(game);
		confirmAll(game);
		return game.final;
	};
	const { order, points, scores, chips } = finish([49000, 30000, 25000], 1);
	assert.deepEqual([order, points, chips], [[0, 1, 2], [50000, 30000, 25000], [3, -1, -2]]);
	// 素点とオカで 25、沈みウマ 45、ビンタ 120。誰もアガっていないので焼き鳥は動かない
	assert.deepEqual(scores, [190, -10 - 15 - 30, -15 - 30 - 90]);
	assert.deepEqual(finish([25000, 40000, 40000]).order, [1, 2, 0], '同じ点数なら起家に近い方が上');
});

test('ほかの人の手牌と山は、画面に送る内容に入らない', () => {
	const { game } = newGame({ hands: [READY, IDLE1, IDLE2], draws: '9p' });
	const view = viewFor(game, 1);
	assert.equal(JSON.stringify(view).includes('wall'), false);
	assert.deepEqual([view.players[0].tiles, view.players[0].count], [undefined, 13]);
	assert.equal(viewFor(game, null).me, null);
	assert.equal(act(game, 1, 'tsumo', scripted()), false, '自分の番でない操作は通らない');
});
