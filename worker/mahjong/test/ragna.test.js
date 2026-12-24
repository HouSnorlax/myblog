import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, legalActions } from '../game.js';
import { countKinds, waitsOf } from '../hand.js';
import { ragna, settle } from '../ragna.js';
import { HAKU, M5, P5, S5, doraOf, kindName, kindOf, neighborsOf, tileName } from '../tiles.js';
import { viewFor } from '../view.js';
import { remainingOf } from '../wall.js';
import * as helpers from './helpers.js';

const { confirmAll, discardOf, passAll, play, run, scripted, skipFirstTurn, tsumogiri } = helpers;
const tiles = (text) => helpers.tiles(text, { rule: 'ragna' });
const scoreOf = (hand, win, options) => helpers.scoreOf(hand, win, { rule: 'ragna', ...options });

// 鳴くこともアガることもできない手
const IDLE1 = '19m147p258s12367z';
const IDLE2 = '19m258p369s12367z';
const IDLE3 = '19m258p147s12367z';
/** 五・八索待ちのテンパイ（平和・断么九） */
const READY = '234p678p234s6788s';
/** 手牌に関係のない表示牌（ドラは東） */
const PLAIN = { 6: '4z4z' };

const newGame = (plan, dice) =>
	helpers.newGame({ rule: 'ragna', hands: [READY, IDLE1, IDLE2], ...plan, stacks: { ...PLAIN, ...plan?.stacks } }, dice);
const kind = (mark) => kindOf(tiles(mark)[0]);
const names = (actions) => [...new Set(actions.map((a) => a.split(':')[0]))];
/** その操作で使う牌の名前（'chi:1,2' なら 2 枚） */
const tilesIn = (action) => action.split(':')[1].split(',').map((id) => tileName(Number(id)));
const hanOf = (score, name) => score.yaku.find(([n]) => n === name)?.[1];
const chipsOf = (win) => Object.fromEntries(win.chips);
const waits = (text) => waitsOf(countKinds(tiles(text)), [], ragna.shapes).map(kindName);
const meld = (type, text) => ({ type, kind: kind(text), tiles: tiles(text) });

/** 起家が一巡目に九筒を切ってダブルリーチし、次のツモまで進んだところ */
function afterRiichi(plan, { declare = 'riichi', setUp = () => {} } = {}) {
	const { game } = newGame({ draws: '9p 1p 1p 8s', ...plan });
	setUp(game);
	play(game, 0, discardOf(game, 0, '9p', declare));
	passAll(game);
	tsumogiri(game, 1);
	tsumogiri(game, 2);
	return game;
}

/** 起家のダブルリーチ・一発ツモ */
function tsumoAfterRiichi(plan, options) {
	const game = afterRiichi(plan, options);
	play(game, 0, 'tsumo');
	return { game, win: game.result.wins[0] };
}

/** 席 1 が、席 0 の捨てた牌でロンする */
function ronBySeat1(hand, { setUp = () => {}, discard = '8s', draws = '9p', ...plan } = {}) {
	const { game } = newGame({ ...plan, draws, hands: [IDLE1, hand, IDLE2] });
	skipFirstTurn(game, 1);
	setUp(game);
	play(game, 0, discardOf(game, 0, discard));
	play(game, 1, 'ron');
	return { game, win: game.result.wins[0] };
}

/** 山を使い切ったことにして流局させる */
function exhaust(game) {
	game.hand.pos += remainingOf(game.hand);
	game.hand.players[game.hand.turn].drawn = null;
	game.hand.state = 'draw';
	return run(game);
}

// ---------------------------------------------------------------- 牌と形

test('112枚の内訳。色付きの5・2種類のポッチ・4色の五萬は1枚ずつ', () => {
	const ids = Array.from({ length: 112 }, (_, i) => 112 + i);
	const namesOf = (k) => ids.filter((id) => kindOf(id) === k).map(tileName);
	assert.deepEqual(namesOf(M5), ['赤五萬', '青五萬', '金五萬', '虹五萬']);
	assert.deepEqual(namesOf(P5), ['ピンク五筒', 'ラグナ五筒', '五筒', '五筒']);
	assert.deepEqual(namesOf(S5), ['金五索', '紫五索', '五索', '五索']);
	assert.deepEqual(namesOf(HAKU), ['ダブルポッチ', '白ポッチ', '白', '白']);
	assert.equal(new Set(ids.map(kindOf)).size, 28);
});

test('萬子のドラは一萬・五萬・九萬の順に回る', () => {
	const [one, five, nine] = tiles('1m rm 9m');
	assert.deepEqual([one, five, nine].map(doraOf).map(kindName), ['五萬', '九萬', '一萬']);
	assert.equal(neighborsOf(five).length, 3);
});

test('北を手牌で使えるのは国士無双と四喜和だけ', () => {
	assert.equal(waits('19m19p19s1234567z').length, 13);
	assert.deepEqual(waits('111222333z44z23p'), ['一筒', '四筒'], '小四喜');
	assert.deepEqual(waits('1122334455667z'), [], '字一色の七対子');
	assert.deepEqual(waits('111444666777z2z'), [], '字一色');
});

test('七対子は、同じ牌4枚を使えない', () => {
	assert.deepEqual(waits('1144p2255s3377p1z'), ['東']);
	assert.deepEqual(waits('1111p2255s3377p1z'), []);
});

// ---------------------------------------------------------------- 役と翻

test('チャンタや染め手は一般的な翻数で、五等サンマだけの役はない', () => {
	assert.equal(hanOf(scoreOf('123p789p123s11z99s', '9s'), '混全帯么九'), 2);
	assert.equal(hanOf(scoreOf('123p789p11s99s', '9s', { melds: ['pon 7z'] }), '混全帯么九'), 1);
	assert.equal(hanOf(scoreOf('123p789p123s1199s', '9s'), '純全帯么九'), 3);
	assert.equal(hanOf(scoreOf('789p11s99s', '9s', { melds: ['chi 1p', 'pon 1m'] }), '純全帯么九'), 2);
	const flush = scoreOf('1133667788992p', '2p');
	assert.deepEqual([flush.yakuman, hanOf(flush, '清一色')], [[], 6]);
	const honors = scoreOf('1199m112233667z', '7z');
	assert.deepEqual([honors.yakuman, hanOf(honors, '混一色'), hanOf(honors, '混老頭')], [[], 3, 2]);
	assert.equal(hanOf(scoreOf('333p444p11s99s', '9s', { melds: ['pon 2p'] }), '三連刻'), undefined);
	assert.equal(hanOf(scoreOf('234p678p678s5p', '5p', { melds: ['ankan 2s'], tsumo: true }), '槓'), undefined);
	// 一・九・字牌だけのリーチは役満にならず、人和もない
	const riichi = scoreOf('123p678p234s99p79s', '8s', { riichi: 1 });
	assert.deepEqual([riichi.yakuman, riichi.han], [[], 1]);
	assert.equal(scoreOf('123p678p234s99p79s', '8s', { firstTurn: true }), null);
	assert.deepEqual(scoreOf('123p678p234s99p79s', '8s', { firstTurn: true, tsumo: true }).yakuman, ['地和']);
});

test('チーした順子も役に数える。平和と一盃口は付かない', () => {
	assert.equal(hanOf(scoreOf('456p789p22s34s', '2s', { melds: ['chi 1p'] }), '一気通貫'), 1);
	const simple = scoreOf('234p678p22s34s', '2s', { melds: ['chi 2p'] });
	assert.deepEqual([hanOf(simple, '断么九'), hanOf(simple, '平和'), hanOf(simple, '一盃口')], [1, undefined, undefined]);
	assert.equal(scoreOf('11z22s34s6z6z', '2s', { melds: ['chi 1p'] }), null);
	assert.equal(scoreOf('456p11s34s', '2s', { melds: ['chi 1p', 'pon 9s'] }), null, '役なし');
});

test('色付きの5と五萬は、どれも1翻', () => {
	const score = scoreOf('234p678p67s234s kpnp', 'vs', { riichi: 1, pulled: 'rm bm' });
	assert.deepEqual(
		['ピンク五筒', 'ラグナ五筒', '紫五索', '五萬', '金五索'].map((name) => hanOf(score, name)),
		[1, 1, 1, 2, undefined],
	);
	// リーチ・平和・断么九と合わせて 8 翻
	assert.equal(score.han, 8);
});

test('金五索があれば、ドラも含めた翻数が2倍', () => {
	const winWith = (five) => scoreOf('234p678p234s77s46s', five, { riichi: 1, dora: 1 });
	// リーチ・断么九・ドラ 1 で 3 翻。金五索なら 1 翻増えて、その 2 倍
	assert.deepEqual([winWith('5s').han, winWith('5s').rankName], [3, '3翻']);
	assert.deepEqual([winWith('gs').han, winWith('gs').rankName], [8, '倍満']);
	assert.equal(scoreOf('123p789p34s99s', 'gs', { melds: ['pon 1p'], dora: 5 }), null, '役がなければアガれない');
});

test('数え役満は10枚、本役満は50枚。重なれば祝儀だけが増える', () => {
	const counted = scoreOf('234p678p234s77s46s', 'gs', { riichi: 1, dora: 4 });
	assert.deepEqual([counted.han, counted.rankName, counted.chips], [14, '数え役満', 10]);
	const one = scoreOf('19m19p19s1234567z', '1z');
	assert.deepEqual([one.yakuman, one.chips, one.rankName], [['国士無双'], 50, '役満']);
	const two = scoreOf('111z222z333z66z77z', '7z', { tsumo: true });
	assert.deepEqual([two.yakuman, two.chips, two.rank], [['四暗刻', '字一色'], 100, one.rank]);
});

// ---------------------------------------------------------------- 進み方

test('45,000点持ち。表示牌は1枚で、五萬は自動で抜いて補充する', () => {
	const { game } = newGame({ hands: ['234p678p234s78srmbm', IDLE1, IDLE2], draws: 'gm', supply: '8s9m 9p' });
	const [player] = game.hand.players;
	assert.deepEqual([player.seasons.map(tileName), player.tiles.length], [['赤五萬', '青五萬', '金五萬'], 13]);
	assert.equal(kindOf(player.drawn), kind('9p'));
	assert.deepEqual([game.points, game.chips], [[45000, 45000, 45000], [0, 0, 0]], '抜いただけでは祝儀は動かない');
	const view = viewFor(game, 0);
	assert.deepEqual([view.indicators.length, view.remaining, view.players[0].yakitori], [1, 58, false]);
});

test('チーは次の人だけができ、使う牌の色を選べる', () => {
	const hands = [IDLE1, '3p5pkpnp6p19m9s12367z', '35p19m258s12367z1s'];
	const { game } = newGame({ hands, draws: '9s' });
	play(game, 0, discardOf(game, 0, '4p'));
	const chis = legalActions(game, 1).filter((a) => a.startsWith('chi:'));
	assert.deepEqual(chis.map(tilesIn), [
		['三筒', 'ピンク五筒'],
		['三筒', 'ラグナ五筒'],
		['三筒', '五筒'],
		['ピンク五筒', '六筒'],
		['ラグナ五筒', '六筒'],
		['五筒', '六筒'],
	]);
	assert.deepEqual(legalActions(game, 2), [], '次の次の人はチーできない');
	play(game, 1, chis[0]);
	const [called] = game.hand.players[1].melds;
	assert.deepEqual([called.type, called.kind, called.from, tileName(called.called)], ['chi', kind('3p'), 0, '四筒']);
	assert.deepEqual([game.hand.turn, game.hand.players[0].river.length], [1, 0]);
	assert.deepEqual(names(legalActions(game, 1)), ['discard']);
});

test('ポンとカンはチーより先。先にチーと答えても、ポンできる人の返事を待つ', () => {
	const setUp = () => {
		const { game } = newGame({ hands: [IDLE1, '35p19m258s12367z1s', '449p19m369s12367z'], draws: '9s' });
		play(game, 0, discardOf(game, 0, '4p'));
		return game;
	};
	const choice = (game, seat, name) => legalActions(game, seat).find((a) => a.startsWith(name));

	const beaten = setUp();
	play(beaten, 1, choice(beaten, 1, 'chi:'));
	assert.equal(beaten.hand.state, 'call', 'まだ決まらない');
	play(beaten, 2, choice(beaten, 2, 'pon:'));
	assert.deepEqual([beaten.hand.turn, beaten.hand.players[2].melds[0].type], [2, 'pon']);

	const passed = setUp();
	play(passed, 1, choice(passed, 1, 'chi:'));
	play(passed, 2, 'pass');
	assert.deepEqual([passed.hand.turn, passed.hand.players[1].melds[0].type], [1, 'chi']);

	const fast = setUp();
	play(fast, 2, choice(fast, 2, 'pon:'));
	assert.deepEqual([fast.hand.turn, legalActions(fast, 1)], [2, []], 'ポンが決まれば、チーの返事は待たない');
});

test('喰い替えはできない。次の番からは切れる', () => {
	const afterCall = (hand, name) => {
		const { game } = newGame({ hands: [IDLE1, hand, IDLE2], draws: '9s' });
		play(game, 0, discardOf(game, 0, '4p'));
		play(game, 1, legalActions(game, 1).find((a) => a.startsWith(name)));
		return game;
	};
	const discards = (game) => legalActions(game, 1).filter((a) => a.startsWith('discard:')).flatMap(tilesIn);
	// 二・三筒で四筒をチーしたら、四筒も一筒も切れない
	const chi = afterCall('123447p19m258s12z', 'chi:');
	assert.deepEqual(discards(chi), ['一萬', '九萬', '七筒', '二索', '五索', '八索', '東', '南']);
	play(chi, 1, discardOf(chi, 1, '1m'));
	passAll(chi);
	for (const seat of [2, 0]) tsumogiri(chi, seat);
	assert.equal(discards(chi).includes('四筒'), true);

	const pon = afterCall('4447p19m258s1237z', 'pon:');
	assert.deepEqual([discards(pon).includes('四筒'), discards(pon).length], [false, 10]);
});

test('切る牌がなくなる鳴きは選べない。北が残るなら、抜いてから切る', () => {
	const optionsWith = (text) => {
		const { game } = newGame({ hands: [IDLE1, IDLE2, IDLE3], draws: '9s', supply: '5z' });
		const player = game.hand.players[1];
		player.melds = [meld('pon', '111s'), meld('pon', '777s'), meld('pon', '999p')];
		player.tiles = tiles(text);
		play(game, 0, discardOf(game, 0, '4p'));
		return game;
	};
	const stuck = optionsWith('2344p');
	assert.deepEqual(names(legalActions(stuck, 1)), ['pon', 'pass'], 'チーすると四筒しか残らない');
	const north = optionsWith('234p4z');
	play(north, 1, legalActions(north, 1).find((a) => a.startsWith('chi:')));
	assert.deepEqual(legalActions(north, 1), ['nuki']);
	play(north, 1, 'nuki');
	assert.deepEqual(names(legalActions(north, 1)), ['discard']);
	assert.equal(legalActions(north, 1).length, 2, '抜いた後は、四筒も切れる');
});

test('ラグナ立直は1万点を供託し、祝儀が2倍になる', () => {
	const game = afterRiichi({}, { declare: 'ragna' });
	assert.deepEqual([game.points[0], game.sticks], [35000, 10]);
	const { riichi, ragna: isRagna } = viewFor(game, 1).players[0];
	assert.deepEqual([riichi, isRagna], [true, true]);
	play(game, 0, 'tsumo');
	const [win] = game.result.wins;
	assert.deepEqual([win.doubles, chipsOf(win), win.chipTotal], [['ラグナ立直'], { 一発: 1 }, 2]);
	// ダブルリーチ 2・一発 1・ツモ 1・平和 1・断么九 1 で、親の跳満
	assert.deepEqual([game.points, game.chips, game.sticks], [[63000, 36000, 36000], [4, -2, -2], 0]);
});

test('リーチは1000点から、ラグナ立直は1万点からできる', () => {
	const choices = (points) => {
		const { game } = newGame({ draws: '9p' });
		game.points[0] = points;
		return names(legalActions(game, 0));
	};
	assert.deepEqual(choices(10000), ['riichi', 'ragna', 'discard']);
	assert.deepEqual(choices(9500), ['riichi', 'discard']);
	assert.deepEqual(choices(1000), ['riichi', 'discard']);
	assert.deepEqual(choices(500), ['discard']);
});

test('ツモ番がなくてもリーチできる', () => {
	const { game } = newGame({ draws: '9p' });
	game.hand.pos += remainingOf(game.hand);
	play(game, 0, discardOf(game, 0, '9p', 'riichi'));
	assert.deepEqual([game.result.type, game.sticks, game.points], ['draw', 1, [46000, 44000, 44000]]);
});

// ---------------------------------------------------------------- 祝儀

test('一発・裏ドラ・北は1枚ずつ。ツモは2人から、ロンは放銃した人だけからもらう', () => {
	const setUp = (game) => (game.hand.players[0].nuki = tiles('444z'));
	const tsumo = tsumoAfterRiichi({ stacks: { 6: '4z1s' } }, { setUp });
	assert.deepEqual([chipsOf(tsumo.win), tsumo.game.chips], [{ 一発: 1, 裏ドラ: 1, 北: 3 }, [10, -5, -5]]);
	const ron = ronBySeat1(READY, { setUp: (game) => (game.hand.players[1].nuki = tiles('4z')) });
	assert.deepEqual([chipsOf(ron.win), ron.game.chips], [{ 北: 1 }, [-1, 1, 0]]);
});

test('ポッチは、リーチ後のツモでどの牌にもなる。手牌にあれば1枚', () => {
	const { win } = tsumoAfterRiichi({ draws: '9p 1p 1p Pz' });
	assert.deepEqual([['五索', '八索'].includes(kindName(win.pocchiAs)), chipsOf(win)], [true, { 一発: 1, 白ポッチ: 1 }]);
	const { game } = newGame({ draws: 'Wz' });
	assert.equal(legalActions(game, 0).includes('tsumo'), false, 'リーチ前はただの白');
	const held = ronBySeat1('234p678p3488s55zPz', { discard: '2s' }).win;
	assert.deepEqual([held.yaku, chipsOf(held), held.doubles], [[['白', 1]], { 白ポッチ: 1 }, []]);
});

test('ダブルポッチは、手牌にあればロンでも全体が2倍。捨てられたものでロンしたときだけ、倍にならない', () => {
	const held = ronBySeat1('234p678p3488s55zWz', { discard: '2s' }).win;
	assert.deepEqual([held.doubles, chipsOf(held), held.chipTotal], [['ダブルポッチ'], { ダブルポッチ: 1 }, 2]);
	const discarded = ronBySeat1('234p678p345s88s55z', { draws: 'Wz', discard: 'Wz' }).win;
	assert.deepEqual([discarded.doubles, chipsOf(discarded), discarded.chipTotal], [[], { ダブルポッチ: 1 }, 1]);
	const drawn = tsumoAfterRiichi({ draws: '9p 1p 1p Wz' }).win;
	assert.deepEqual([drawn.doubles, drawn.chipTotal], [['ダブルポッチ'], 4]);
});

test('倍になるものが重なったら、2つで3倍、3つで4倍', () => {
	const winWith = (hand) => tsumoAfterRiichi({ hands: [hand, IDLE1, IDLE2] }, { declare: 'ragna' }).win;
	const two = winWith('4pnp6p678p234s6788s');
	assert.deepEqual([two.doubles, chipsOf(two), two.chipTotal], [['ラグナ立直', 'ラグナ五筒'], { 一発: 1, ラグナ五筒: 1 }, 6]);
	const three = winWith('4pnp6p678p55zWz6788s');
	assert.deepEqual([three.doubles.length, three.chipTotal], [3, 12]);
});

test('紫五索は、場に出ている供託1000点につき1枚。この局で出した分も数える', () => {
	const hands = ['234p678p34svs6788s', IDLE1, IDLE2];
	const { win, game } = tsumoAfterRiichi({ hands }, { declare: 'ragna', setUp: (g) => (g.sticks = 2) });
	assert.equal(chipsOf(win)['紫五索（供託）'], 12);
	assert.equal(game.sticks, 0);
});

test('ピンク五筒は、全員の鳴いた牌と抜いた牌の枚数。暗槓は数えない', () => {
	const setUp = (game) => {
		const [a, b, c] = game.hand.players;
		a.melds = [meld('pon', '111z')];
		a.nuki = tiles('4z');
		b.seasons = tiles('bm gm');
		c.melds = [meld('minkan', '2222z'), meld('ankan', '3333z')];
	};
	const { win } = ronBySeat1('4pkp6p678p234s6788s', { setUp });
	assert.equal(chipsOf(win)['ピンク五筒（副露と抜き牌）'], 3 + 1 + 2 + 4);
});

test('青五萬は自分の河の枚数、金五萬は翻数。虹五萬があれば、全員の河と13枚になる', () => {
	const winWith = (pulled) => {
		const setUp = (game) => {
			const river = (n) => Array.from({ length: n }, () => ({ id: tiles('9p')[0], tsumogiri: true, riichi: false }));
			game.hand.players.forEach((player, seat) => (player.river = river([5, 4, 6][seat])));
			game.hand.players[1].seasons = tiles(pulled);
		};
		return ronBySeat1(READY, { setUp }).win;
	};
	const plain = winWith('bm gm');
	// 平和・断么九・五萬 2
	assert.deepEqual([plain.han, chipsOf(plain)], [4, { '青五萬（河）': 4, '金五萬（翻数）': 4 }]);
	assert.deepEqual(chipsOf(winWith('bm gm xm')), { '青五萬（全員の河）': 15, '金五萬（虹五萬で13枚）': 13 });
});

test('赤五萬は、門前のアガりでチューリップ。虹五萬があれば上下2枚ずつめくる', () => {
	const winWith = (pulled, { hand = READY, melds = [] } = {}) => {
		const setUp = (game) => Object.assign(game.hand.players[1], { seasons: tiles(pulled), melds });
		return ronBySeat1(hand, { setUp, stacks: { 7: '7s2z', 8: '1z3p' } }).win;
	};
	const hitsOf = (win) => win.flips.steps.map((step) => step.map((s) => s.hits));
	const single = winWith('rm');
	// 七索をめくると六・七・八・八・八索が当たり。東は外れ
	assert.deepEqual([hitsOf(single), chipsOf(single)], [[[5], [0]], { '赤五萬（チューリップ）': 5 }]);
	// 上下 2 枚。三筒の前後は二・四筒
	assert.deepEqual(hitsOf(winWith('rm xm')).slice(0, 2), [[5, 0], [0, 3]]);

	const { game } = newGame({ hands: [IDLE1, READY, IDLE2], draws: '9p' });
	const player = game.hand.players[1];
	Object.assign(player, { tiles: tiles('678p234s6788s'), melds: [meld('pon', '777z')], seasons: tiles('rm') });
	play(game, 0, discardOf(game, 0, '8s'));
	play(game, 1, 'ron');
	assert.equal(game.result.wins[0].flips, null, '鳴いていたらめくらない');
});

test('本役満は50枚とサイコロチャンス。ゾロ目なら振り直し、ピンゾロは20枚', () => {
	const hands = [IDLE1, '19m19p19s1235677z', IDLE2];
	const { game, random } = newGame({ hands, draws: '4z', supply: '9p' }, [0, 0, 3, 4]);
	play(game, 0, 'nuki');
	play(game, 1, 'ron');
	const [win] = game.result.wins;
	assert.deepEqual([win.yakuman, chipsOf(win), game.chips], [['国士無双'], { 本役満: 50 }, [-50, 50, 0]]);
	assert.deepEqual(game.result.rolls.map((r) => [r.reason, r.times]), [['本役満', 1]]);
	play(game, 1, 'roll', random);
	play(game, 1, 'roll', random);
	// 1・1 で 20 枚、振り直して 4・5 で 9 枚
	assert.deepEqual([game.result.rolls[0].chips, game.chips], [29, [-79, 79, 0]]);
	assert.equal(act(game, 1, 'roll', random), false);
});

test('北か五萬を4枚とも抜いてアガったら、20枚とサイコロチャンスが1回ずつ', () => {
	const setUp = (game) => Object.assign(game.hand.players[1], { nuki: tiles('4444z'), seasons: tiles('rm bm gm xm') });
	const { win, game } = ronBySeat1(READY, { setUp });
	const chips = chipsOf(win);
	assert.deepEqual([chips['北'], chips['北4枚'], chips['五萬4枚']], [4, 20, 20]);
	assert.deepEqual(game.result.rolls.map((r) => r.reason), ['北4枚', '五萬4枚']);
	assert.equal(win.han, 10, '平和・断么九・北 4・五萬 4');
});

test('リーチの一発で特殊牌をツモったときも、サイコロチャンス', () => {
	const rolls = (draw, declare) => {
		const { game } = tsumoAfterRiichi({ draws: `9p 1p 1p ${draw}` }, { declare });
		return game.result.rolls.map((r) => [r.reason, r.times]);
	};
	assert.deepEqual(rolls('gs'), [['一発の金五索', 1]]);
	assert.deepEqual(rolls('Pz'), [['一発の白ポッチ', 1]]);
	assert.deepEqual(rolls('vs', 'ragna'), [['一発の紫五索', 2]], '倍になるときは、サイコロの分も倍');
	assert.deepEqual(rolls('5s'), [], '色のない 5 では振らない');
	const late = afterRiichi({ draws: '9p 1p 1p 1m 9m 9m gs' });
	for (const seat of [1, 2]) tsumogiri(late, seat);
	play(late, 0, 'tsumo');
	assert.deepEqual(late.result.rolls, [], '一発でなければ振らない');
});

// ---------------------------------------------------------------- 局の終わり

test('流局では、テンパイしている親が続ける', () => {
	const { game } = newGame({ draws: '9p' });
	exhaust(game);
	assert.deepEqual([game.result.tenpai, game.points], [[true, false, false], [47000, 44000, 44000]]);
	confirmAll(game);
	assert.deepEqual([game.round, game.honba], [0, 1]);
	const noten = newGame({ hands: [IDLE1, READY, IDLE2], draws: '9p' }).game;
	exhaust(noten);
	confirmAll(noten);
	assert.deepEqual([noten.round, noten.honba], [1, 1]);
	// 一筒を 4 枚とも自分で使っている、一筒待ち
	const empty = newGame({ hands: ['1111p789p234s888s', IDLE2, IDLE3], draws: '9p' }).game;
	exhaust(empty);
	assert.equal(empty.result.tenpai[0], true, '空テンでもよい');
});

test('1本場は、ロンなら1000点、ツモなら500点ずつ', () => {
	const setUp = (game) => (game.honba = 3);
	assert.equal(tsumoAfterRiichi({}, { setUp }).win.points, (9000 + 1500) * 2);
	assert.equal(ronBySeat1(READY, { setUp }).win.points, 2000 + 3000);
});

test('南場の親は、続けずに親を流せる。次の局は0本場になる', () => {
	const winIn = (round) => tsumoAfterRiichi({}, { setUp: (game) => Object.assign(game, { round, honba: 2 }) }).game;
	const game = winIn(3);
	assert.deepEqual([legalActions(game, 0), legalActions(game, 1)], [['ok', 'stop'], ['ok']]);
	const stay = structuredClone(game);
	play(game, 0, 'stop');
	for (const seat of [1, 2]) play(game, seat, 'ok');
	assert.deepEqual([game.round, game.honba, game.final], [4, 0, null]);
	confirmAll(stay);
	assert.deepEqual([stay.round, stay.honba], [3, 3]);
	assert.deepEqual(legalActions(winIn(0), 0), ['ok'], '東場では流せない');
});

test('最後の局では、親はテンパイで流局しても終わりにできる', () => {
	const finish = (action) => {
		const { game } = newGame({ hands: [IDLE1, IDLE2, READY], draws: '9p' });
		game.round = 5;
		exhaust(game);
		for (const seat of [0, 1]) play(game, seat, 'ok');
		return play(game, 2, action);
	};
	assert.ok(finish('stop').final);
	const next = finish('ok');
	assert.deepEqual([next.final, next.round, next.honba], [null, 5, 1]);
});

test('0点は続行し、0点を下回ったら終わる', () => {
	const drawWith = (points) => {
		const { game } = newGame({ draws: '9p' });
		game.points = points;
		exhaust(game);
		confirmAll(game);
		return game;
	};
	assert.equal(drawWith([67000, 1000, 67000]).final, null);
	assert.ok(drawWith([67500, 500, 67000]).final);
});

test('終局は順位点と祝儀（1枚50pt）。2着が5万点に届いていればクビあり', () => {
	assert.deepEqual(settle({ points: [60000, 40000, 35000], order: [0, 1, 2], chips: [10, -4, -6] }), {
		parts: [
			['順位点（クビなし）', [6000, -2000, -4000]],
			['祝儀（1枚50pt）', [500, -200, -300]],
		],
		scores: [6500, -2200, -4300],
	});
	assert.deepEqual(settle({ points: [30000, 55000, 50000], order: [1, 2, 0], chips: [0, 0, 0] }).scores, [-5000, 5000, 0]);

	// 残った供託は 1 着がもらう
	const { game } = newGame({ hands: [IDLE1, IDLE2, '19m147p147s12367z'], draws: '9p' });
	Object.assign(game, { round: 5, points: [60000, 40000, 25000], sticks: 10, chips: [3, -1, -2] });
	exhaust(game);
	confirmAll(game);
	assert.deepEqual([game.final.points, game.final.scores], [[70000, 40000, 25000], [6150, -2050, -4100]]);
});

test('ほかの人の手牌と山は、画面に送る内容に入らない', () => {
	const { game } = newGame({ draws: '9p' });
	const view = viewFor(game, 1);
	assert.equal(JSON.stringify(view).includes('wall'), false);
	assert.deepEqual([view.players[0].tiles, view.players[0].count, viewFor(game, null).me], [undefined, 13, null]);
	assert.equal(act(game, 1, 'tsumo', scripted()), false);
});
