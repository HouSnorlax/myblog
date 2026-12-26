import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, advance, legalActions } from '../game.js';
import { countKinds, waitsOf } from '../hand.js';
import { YAKU_CHIPS, jewel, rankOf, settle, tourmalineChips } from '../jewel.js';
import {
	AMETHYST_POCCHI,
	GOLDEN_POCCHI,
	JEWEL_OPTIONS,
	NORTH_POCCHI,
	TOPAZ_POCCHI,
	doraOf,
	jewelTiles,
	kindName,
	kindOf,
	markOf,
	pocchiFor,
	sortTiles,
	tileName,
} from '../tiles.js';
import { viewFor } from '../view.js';
import { remainingOf } from '../wall.js';
import * as helpers from './helpers.js';
import { confirmAll, passAll, run, scripted, tsumogiri } from './helpers.js';

const tiles = (text, options = {}) => helpers.tiles(text, { rule: 'jewel', ...options });
const newGame = (plan) => helpers.newGame({ rule: 'jewel', ...plan });
const waits = (text) => waitsOf(countKinds(tiles(text)), [], jewel.shapes).map(kindName);
const play = helpers.play;
const discardOf = helpers.discardOf;

// テンパイから遠い手牌（宝石でない 5 は色ごとに 1 枚、北は 3 枚まで）
const IDLE = ['147m258p369s1234z', '258m369p147s1234z', '369m147p258s1234z', '147m369p28s12367z'];

/** 'pon 5z' のように書いた、鳴いた牌 */
function meldOf(text, read) {
	const [type, mark] = text.split(' ');
	const [marks, suit] = [mark.slice(0, -1), mark.at(-1)];
	const n = Number(marks[0]);
	const ids = read(marks.length > 1 ? mark : type === 'chi' ? `${n}${n + 1}${n + 2}${suit}` : `${marks.repeat(type === 'pon' ? 3 : 4)}${suit}`);
	return { type, kind: Math.min(...ids.map(kindOf)), tiles: ids, ...(type === 'ankan' ? {} : { from: 0, called: ids.at(-1) }) };
}

/**
 * 1 局の途中から、1 人のアガりを試す
 * @param {string} hand アガり牌を除いた手の内
 * @param {string} tile アガり牌
 * @param {object} [options]
 *   melds は ['pon 5z', 'chi 1m', 'minkan 1p', 'ankan 1p'] / dora・ura は表示牌 / seat はアガる人（東1局と南1局では 0 が親） / round は 4 から南場 /
 *   choose はカーネリアンの使い方。
 *   ほかの項目は、その人の状態（riichi・open・twin・ippatsu）
 */
function winWith(hand, tile, { melds = [], jewels, dora = '3z', ura = '3z', tsumo = false, seat = 1, round = 0, points, honba = 0, choose, kans = 0, ...state } = {}) {
	const used = new Set();
	const read = (text) => tiles(text, { used, jewels });
	const held = read(hand);
	const winning = read(tile);
	const meldList = melds.map((text) => meldOf(text, read));
	const { game } = newGame({ hands: IDLE, jewels });
	const { hand: h } = game;
	const [front, back] = [dora, ura].map((text) => tiles(text, { jewels }));
	front.forEach((id, i) => (h.wall[h.wall.length - (2 + i) * 2 - 2] = id));
	back.forEach((id, i) => (h.wall[h.wall.length - (2 + i) * 2 - 1] = id));
	h.kans = kans;
	h.calls = 1;
	Object.assign(game, { round, honba });
	if (points) game.points = points;
	const player = Object.assign(h.players[seat], { tiles: held, melds: meldList, drawn: null, ...state });
	const from = (seat + 3) % 4;
	h.state = 'turn';
	h.turn = tsumo ? seat : from;
	h.players[0].drawn = null;
	h.players[h.turn].drawn = winning[0];
	const before = [...game.points];
	if (tsumo) act(game, seat, 'tsumo', scripted());
	else {
		act(game, from, `discard:${winning[0]}`, scripted());
		act(game, seat, 'ron', scripted());
	}
	const choices = h.state === 'choose' ? legalActions(game, seat) : null;
	if (choose !== undefined) act(game, seat, `carnelian:${choose}`, scripted());
	if (!game.result) return { game, player, choices };
	const [win] = game.result.wins;
	return { game, choices, win, chips: Object.fromEntries(win.chips), yaku: Object.fromEntries(win.yaku), moved: game.points.map((n, i) => n - before[i]) };
}

test('牌は136枚で、宝石は選んだものが3枚ずつ、ポッチは対応するものが1枚ずつ入る', () => {
	const names = (jewels) => jewelTiles(jewels).filter((id) => markOf(id)).map(tileName);
	for (const m of JEWEL_OPTIONS.m) {
		for (const p of JEWEL_OPTIONS.p) {
			for (const s of JEWEL_OPTIONS.s) {
				const ids = jewelTiles({ m, p, s });
				assert.equal(ids.length, 136);
				assert.equal(new Set(ids).size, 136);
				assert.ok(countKinds(ids).every((n) => n === 0 || n === 4), '同じ種類は4枚ずつ');
			}
		}
	}
	assert.deepEqual(names({ m: 'lapis', p: 'amethyst', s: 'tourmaline' }), [
		...new Array(3).fill('ラピスラズリ5m'),
		...new Array(3).fill('アメジスト5p'),
		...new Array(3).fill('トルマリン5s'),
		'トパーズポッチ',
		'アメジストポッチ',
	]);
	// 対応するポッチがなければアメジストの白、2 種類あれば両方
	assert.deepEqual(pocchiFor({ m: 'lapis', p: 'pearl', s: 'tourmaline' }), [TOPAZ_POCCHI, AMETHYST_POCCHI]);
	assert.deepEqual(pocchiFor({ m: 'lapis', p: 'golden', s: 'tourmaline' }), [TOPAZ_POCCHI, GOLDEN_POCCHI]);
	assert.deepEqual(pocchiFor({ m: 'lapis', p: 'golden', s: 'garnet' }), [TOPAZ_POCCHI, GOLDEN_POCCHI, NORTH_POCCHI]);
	assert.deepEqual(pocchiFor({ m: 'lapis', p: 'amethyst', s: 'crystal' }), [TOPAZ_POCCHI, AMETHYST_POCCHI, NORTH_POCCHI]);
	assert.deepEqual(pocchiFor({ m: 'lapis', p: 'amethyst', s: 'amethyst' }), [TOPAZ_POCCHI, AMETHYST_POCCHI]);
	assert.deepEqual(sortTiles(tiles('1z5s9m1p5m')).map(kindOf), tiles('5m9m1p5s1z').map(kindOf), '萬筒索字の順に並べる');
	assert.deepEqual(['9m', '9p', '4z', '7z'].map((t) => kindName(doraOf(tiles(t)[0]))), ['一萬', '一筒', '東', '白']);
});

test('萬子の順子や、北の刻子・雀頭も使える', () => {
	assert.deepEqual(waits('123m456m78m123p11s'), ['三萬', '六萬', '九萬']);
	assert.deepEqual(waits('123m456p789s444z1z'), ['東']);
	assert.deepEqual(waits('123m456p789s11m44z'), ['一萬', '四萬', '北']);
	assert.deepEqual(waits('11m22m33p44p66s44z1z'), ['東']);
	assert.deepEqual(waits('19m19p19s1234567z').length, 13);
	assert.deepEqual(waits('1112345678999m').length, 9);
});

test('点数：符と翻から決まる。切り上げ満貫はない', () => {
	const { ron, tsumo } = jewel.pay;
	const points = (fu, han) => {
		const win = rankOf(han, fu);
		return [ron(win, false), ron(win, true), tsumo(win, false, false), tsumo(win, false, true), tsumo(win, true, false)];
	};
	assert.deepEqual(points(30, 1), [1000, 1500, 300, 500, 500]);
	assert.deepEqual(points(30, 2), [2000, 2900, 500, 1000, 1000]);
	assert.deepEqual(points(30, 3), [3900, 5800, 1000, 2000, 2000]);
	assert.deepEqual(points(30, 4), [7700, 11600, 2000, 3900, 3900]);
	assert.deepEqual(points(40, 1), [1300, 2000, 400, 700, 700]);
	assert.deepEqual(points(40, 3), [5200, 7700, 1300, 2600, 2600]);
	assert.deepEqual(points(40, 4), [8000, 12000, 2000, 4000, 4000]);
	assert.deepEqual(points(60, 3), [7700, 11600, 2000, 3900, 3900]);
	assert.deepEqual(points(70, 3), [8000, 12000, 2000, 4000, 4000]);
	assert.deepEqual(points(110, 1), [3600, 5300, 900, 1800, 1800]);
	assert.deepEqual(points(25, 2).slice(0, 2), [1600, 2400]);
	assert.deepEqual(points(25, 3), [3200, 4800, 800, 1600, 1600]);
	assert.deepEqual(points(20, 2).slice(2), [400, 700, 700]);
	assert.deepEqual(points(20, 3).slice(2), [700, 1300, 1300]);
	const names = [5, 6, 7, 8, 10, 11, 12, 13, 20].map((han) => rankOf(han, 30).rankName);
	assert.deepEqual(names, ['満貫', '跳満', '跳満', '倍満', '倍満', '三倍満', '三倍満', '数え役満', '数え役満']);
	assert.deepEqual([5, 6, 8, 11, 13].map((han) => points(30, han)[0]), [8000, 12000, 16000, 24000, 32000]);
});

test('符：面子・雀頭・待ち・アガり方で決まる', () => {
	const fu = (...args) => winWith(...args).win.fu;
	// 平和はツモなら 20 符、ロンなら 30 符
	assert.equal(fu('234m456p678p34s99s', '5s', { riichi: 1 }), 30);
	assert.equal(fu('234m456p678p34s99s', '5s', { tsumo: true }), 20);
	assert.equal(fu('11p22p33m44m66s77s8s', '8s'), 25, '七対子');
	// 鳴いた手は、符がなくても 30 符
	assert.equal(fu('234m456p34s88s', '2s', { melds: ['chi 6p'] }), 30);
	// 嵌張 2・門前ロン 10 → 32 → 40 符
	assert.equal(fu('234m456p678p35s99s', '4s', { riichi: 1 }), 40);
	// 中張牌の暗刻 4・門前ロン 10・シャンポンの明刻 2 → 36 → 40 符
	assert.equal(fu('222m456p678p88s22p', '8s', { riichi: 1 }), 40);
	// 么九牌の暗刻 8・ツモ 2・単騎 2 → 32 → 40 符
	assert.equal(fu('111m456p678p678s3p', '3p', { tsumo: true }), 40);
	// 鳴いた手：么九牌の明槓 16・中張牌の明刻 2・単騎 2 → 40 符
	assert.equal(fu('456p678s3p', '3p', { melds: ['minkan 7z', 'pon 2m'] }), 40);
	// 么九牌の暗槓 32・么九牌の暗槓 32・門前ロン 10 → 94 → 100 符
	assert.equal(fu('456p67s33p', '5s', { melds: ['ankan 1m', 'ankan 7z'] }), 100);
	// 役牌の雀頭は 2 符、場風で自風なら 4 符（ツモ 2・么九牌の暗刻 8 と合わせて 32 / 34 → どちらも 40）
	assert.equal(fu('234m678p678s34s77z', '5s', { riichi: 1 }), 40, '20 + 10 + 2 = 32');
	assert.equal(fu('234m678p34s11z', '2s', { melds: ['pon 7z'], seat: 0 }), 30, '20 + 4 + 4 = 28');
	assert.equal(fu('234m678p35s11z', '4s', { melds: ['pon 7z'], seat: 0 }), 30, '20 + 4 + 4 + 2 = 30');
	assert.equal(fu('222m678p35s11z', '4s', { melds: ['pon 7z'], seat: 0 }), 40, '20 + 4 + 4 + 2 + 4 = 34');
});

test('東西場：東場では東と西、南場では南と北が、全員の役牌になる', () => {
	/** その風をポンした手で、付く役。役がなくてアガれなければ undefined */
	const pon = (wind, seat, round) => winWith('234m678p34s99s', '5s', { melds: [`pon ${wind}z`], dora: '6z', seat, round }).yaku;
	assert.deepEqual([1, 2, 3, 4].map((wind) => pon(wind, 1, 0)), [{ '場風（東）': 1 }, { 自風: 1 }, { '場風（西）': 1 }, undefined], '東場の南家');
	assert.deepEqual(pon(3, 2, 0), { '場風（西）': 1, 自風: 1 }, '東場の西家は、西が2翻');
	assert.deepEqual([1, 2, 3, 4].map((wind) => pon(wind, 2, 4)), [undefined, { '場風（南）': 1 }, { 自風: 1 }, { '場風（北）': 1 }], '南場の西家');
	const both = winWith('234m3p', '3p', { melds: ['pon 1z', 'pon 3z', 'pon 8s'], dora: '6z' });
	assert.deepEqual(both.yaku, { '場風（東）': 1, '場風（西）': 1 });

	// 雀頭にすると、平和にならず、符が付く
	const pair = (wind, seat) => winWith(`234m456p678p34s${wind}${wind}z`, '5s', { riichi: 1, dora: '6z', ura: '6z', seat });
	assert.deepEqual([pair(4, 1).yaku, pair(4, 1).win.fu], [{ リーチ: 1, 平和: 1 }, 30]);
	assert.deepEqual([pair(3, 1).yaku, pair(3, 1).win.fu], [{ リーチ: 1 }, 40], '20 + 10 + 2 = 32');
	const fu = (seat) => winWith('222m678p34s33z', '5s', { melds: ['pon 7z'], tsumo: true, dora: '6z', seat }).win.fu;
	assert.deepEqual([fu(1), fu(2)], [40, 40], '20 + 2 + 4 + 4 + 2 = 32、西家は 34');
});

/** 平和の形。二・五索でアガる（5p に宝石を入れる） */
const PINFU = (five) => [`234m4${five}6p678p34s99s`, '5s'];
/** 平和の形。三・六索でアガる（5s に宝石を入れる） */
const PINFU_S = (five) => `234m678p789p99s4${five}s`;

test('アメジスト：ドラ2つと祝儀1枚で、祝儀の全体が倍になる', () => {
	const one = winWith(...PINFU('a'), { riichi: 1 });
	assert.deepEqual(one.yaku, { リーチ: 1, 平和: 1, アメジスト5p: 2 });
	assert.deepEqual(one.chips, { アメジスト5p: 1 });
	assert.equal(one.win.chipTotal, 2);
	assert.deepEqual(one.moved, [-7700, 7700, 0, 0]);
	assert.deepEqual(one.game.chips, [-2, 2, 0, 0], 'ロンは放銃した人からだけ');

	// 5p と 5s とポッチで 4 倍。一発も倍になる
	const three = winWith('234m4a6p4a6s78pA5z', '9p', { jewels: { s: 'amethyst' }, riichi: 1, ippatsu: true });
	assert.deepEqual(three.chips, { 一発: 1, アメジスト5p: 1, アメジスト5s: 1, アメジストポッチ: 1 });
	assert.deepEqual(three.win.doubles, ['アメジスト5p', 'アメジスト5s', 'アメジストポッチ']);
	assert.equal(three.win.chipTotal, 16);
});

test('パール：祝儀3枚で翻数が倍、2枚なら3倍', () => {
	const jewels = { p: 'pearl' };
	const one = winWith(...PINFU('w'), { jewels, riichi: 1 });
	assert.deepEqual([one.win.han, one.win.note, one.chips], [4, 'パール5pで翻数が2倍', { パール5p: 3 }]);
	const two = winWith('234m678wwp34678s', '5s', { jewels, riichi: 1 });
	assert.deepEqual([two.yaku, two.win.han, two.chips], [{ リーチ: 1, 平和: 1, 断么九: 1 }, 9, { 'パール5p×2': 6 }]);
});

test('ターコイズ：鳴いても門前と同じ。鳴いた三暗刻はない', () => {
	const jewels = { p: 'turquoise' };
	const [hand, tile] = ['4t6p678p34s99s', '5s'];
	const ron = winWith(hand, tile, { jewels, melds: ['chi 2m'] });
	assert.deepEqual([ron.yaku, ron.win.fu], [{ 平和: 1 }, 30]);
	assert.deepEqual(ron.chips, { ターコイズ5p: 4, 門前1翻: 5 });
	const tsumo = winWith(hand, tile, { jewels, melds: ['chi 2m'], tsumo: true });
	assert.deepEqual([tsumo.yaku, tsumo.win.fu], [{ 門前清自摸和: 1, 平和: 1 }, 20]);
	assert.deepEqual(tsumo.moved, [-700, 1500, -400, -400]);
	assert.deepEqual(tsumo.game.chips, [-4, 12, -4, -4], 'ツモは全員から');
	// 食い下がりなし・門前ロンの符
	const flush = winWith('4t6p789p11p77z', '7z', { jewels, melds: ['chi 1p'] });
	assert.deepEqual(flush.yaku, { 一気通貫: 2, 混一色: 3, 中: 1 });
	assert.deepEqual(flush.chips, { ターコイズ5p: 4, 一気通貫: 5, 混一色: 5 });
	// 使わなければ、役がなくてアガれない
	assert.equal(winWith('456p678p34s99s', '5s', { melds: ['chi 2m'] }).win, undefined);
	const closed = winWith('222m333m88p99s', '9s', { jewels, melds: ['chi 4t6p'], tsumo: true });
	assert.deepEqual(closed.yaku, { 門前清自摸和: 1, 三暗刻: 2 });
	const pon = winWith('222m333m4t6p9s', '9s', { jewels, melds: ['pon 8p'], tsumo: true });
	assert.deepEqual(pon.yaku, { 門前清自摸和: 1 }, '鳴いた刻子は暗刻に数えない');
});

test('カーネリアン：アガった人が、翻と祝儀のどちらを取るかを選ぶ', () => {
	const jewels = { p: 'carnelian' };
	const asked = winWith(...PINFU('c'), { jewels, riichi: 1 });
	assert.deepEqual(asked.choices, ['carnelian:0', 'carnelian:1']);
	assert.equal(asked.win, undefined, '選ぶまで、点は動かない');
	const han = winWith(...PINFU('c'), { jewels, riichi: 1, choose: 0 });
	assert.deepEqual([han.win.han, han.win.points, han.chips], [7, 12000, { 'カーネリアン5p（+5翻）': -1 }]);
	assert.deepEqual(han.game.chips, [1, -1, 0, 0], '祝儀が足りない分は、アガった人が払う');
	const chips = winWith(...PINFU('c'), { jewels, riichi: 1, choose: 1 });
	assert.deepEqual([chips.win.han, chips.win.points], [1, 1000]);
	assert.deepEqual(chips.chips, { 'カーネリアン5p（−1翻）': 5, 門前1翻: 5 });

	// 2 枚とも祝儀にすると、さらに 10 枚。1 翻より低くなる使い方は選べない
	const pair = ['234m678ccp34678s', '5s'];
	assert.deepEqual(winWith(...pair, { jewels, riichi: 1, tsumo: true }).choices, ['carnelian:0', 'carnelian:1', 'carnelian:2']);
	const both = winWith(...pair, { jewels, riichi: 1, choose: 2 });
	assert.deepEqual([both.win.han, both.win.chipTotal], [1, 5 * 2 + 10 + 5]);
	assert.deepEqual(winWith(...pair, { jewels }).choices, ['carnelian:0', 'carnelian:1']);
	// 13 翻の数え役満なら、1 枚ずつ分けるより点も祝儀も多いので、分ける使い方は出さない
	assert.deepEqual(winWith(...pair, { jewels, riichi: 1 }).choices, ['carnelian:0', 'carnelian:2']);
	const three = ['234m678cccp3488s', '5s', { jewels, riichi: 1, ippatsu: true, tsumo: true }];
	assert.deepEqual(winWith(...three).choices, ['carnelian:1', 'carnelian:2', 'carnelian:3']);
	three[2].choose = 3;
	assert.deepEqual(winWith(...three).chips, {
		一発: 1,
		'カーネリアン5p×3（−1翻）': 15,
		カーネリアン5pを3枚とも祝儀に: 10,
		門前1翻: 5,
	});

	// 役満なら、翻を増やしても点は変わらないので、聞かずに祝儀を取る
	const yakuman = winWith('c5p222m888s33z', '3z', { jewels, melds: ['ankan 1m'], tsumo: true });
	assert.deepEqual([yakuman.choices, yakuman.win.yakuman], [null, ['四暗刻']]);
	assert.deepEqual(yakuman.chips, { 'カーネリアン5p（−1翻）': 5, 本役満: 10 });
});

test('ブラックダイヤ：么九牌の枚数の祝儀。暗刻は+5枚、暗槓は+10枚、断么九は5枚', () => {
	const jewels = { p: 'diamond' };
	const hand = ['123m4d6p789p99s11z', '1z'];
	const ron = winWith(...hand, { jewels });
	assert.deepEqual([ron.yaku, ron.win.fu, ron.chips], [{ '場風（東）': 1, ブラックダイヤ5p: 2 }, 40, { ブラックダイヤ5p: 7 }]);
	assert.deepEqual(winWith(...hand, { jewels, tsumo: true }).chips, { ブラックダイヤ5p: 12 }, 'ツモなら東も暗刻');
	assert.deepEqual(winWith('234m4d6p678p34s88s', '5s', { jewels }).chips, { ブラックダイヤ5p: 5 });
	const kan = winWith('4d6p678p34s88s', '5s', { jewels, melds: ['ankan 1m'], riichi: 1 });
	assert.equal(kan.chips.ブラックダイヤ5p, 4 + 10);
	const two = winWith('123m789ddp12s111z', '3s', { jewels });
	assert.equal(two.chips['ブラックダイヤ5p×2'], (1 + 1 + 1 + 3 + 5) * 2);
});

test('ゴールド：ドラ2つと祝儀4枚。發ポッチと一緒に組み込むと+10枚', () => {
	const jewels = { p: 'golden' };
	const both = winWith('234m4g6p678p34sG6z', '5s', { jewels, riichi: 1 });
	assert.deepEqual(both.chips, { ゴールド5p: 4, ゴールド發ポッチ: 4, 'ゴールド5p＋發ポッチ': 10 });
	// リーチしていなくても、テンパイしていればどの牌としてもアガれる。見立てたときは +10 枚がない
	const wild = winWith('234m4g6p678p34s99s', 'Gz', { jewels, tsumo: true });
	assert.deepEqual(wild.chips, { ゴールド5p: 4, ゴールド發ポッチ: 4 });
	assert.equal(kindName(wild.win.pocchiAs), '二索', '平和の付く、一番高い読み方');
	assert.deepEqual(wild.yaku, { 門前清自摸和: 1, 平和: 1, ゴールド5p: 2 });
	assert.equal(winWith('234m4g6p678p34s99s', 'Gz', { jewels }).win, undefined, 'ロンには使えない');
	assert.equal(winWith('4g6p678p34s99s', 'Gz', { jewels, melds: ['chi 2m'], tsumo: true }).win, undefined, '役がなければアガれない');
});

test('トルマリン：持ち点の各位で一番大きい数字。2枚なら各位の合計', () => {
	assert.deepEqual([1, 2, 3].map((n) => tourmalineChips(29900, n)), [9, 20, 29]);
	assert.deepEqual([tourmalineChips(25000, 1), tourmalineChips(0, 1), tourmalineChips(1000, 2)], [5, 0, 1]);
	const one = winWith(PINFU_S('t'), '6s', { riichi: 1, points: [25000, 18300, 31700, 25000] });
	assert.deepEqual(one.chips, { トルマリン5s: 8 }, 'アガった人の持ち点（18,300点）で数える');
});

test('クリスタルとガーネットと北ポッチ：アガリ牌の数字、ドラの数字、その大きいほう', () => {
	const crystal = { s: 'crystal' };
	assert.equal(winWith(PINFU_S('c'), '3s', { jewels: crystal, riichi: 1 }).chips.クリスタル5s, 3);
	assert.equal(winWith('234m678p4c6s99p11z', '1z', { jewels: crystal }).chips.クリスタル5s, undefined, '字牌は 0 枚');
	// ポッチでツモったら、見立てた牌の数字（裏ドラも見て、一番高くなるもの）
	const wild = winWith(PINFU_S('c'), 'Tz', { jewels: crystal, riichi: 1, tsumo: true });
	assert.deepEqual([kindName(wild.win.pocchiAs), wild.chips.クリスタル5s, wild.chips.トパーズポッチ], ['六索', 6, 1]);

	const garnet = { s: 'garnet' };
	const chips = (options) => winWith(PINFU_S('g'), '6s', { jewels: garnet, ...options });
	assert.equal(chips({ riichi: 1, dora: '6m' }).chips.ガーネット5s, 7, 'ドラ表示牌の次の牌の数字');
	assert.equal(chips({ riichi: 1, dora: '6m8s', ura: '3z3z', kans: 1 }).chips.ガーネット5s, 7 + 9, '槓ドラも足す');
	// 表ドラが字牌だけなら、裏ドラを見る（リーチしていなくても、画面に出す）
	const back = chips({ ura: '1p' });
	assert.deepEqual([back.chips.ガーネット5s, back.win.ura.map(tileName)], [2, ['一筒']]);
	assert.equal(back.yaku.裏ドラ, undefined, 'リーチしていなければ、裏ドラは付かない');

	const north = (tile, options) => winWith('234m678p789p78sN4z', tile, { jewels: garnet, riichi: 1, ...options });
	assert.equal(north('9s', { dora: '6m' }).chips.ガネクリ北ポッチ, 9);
	assert.equal(north('6s', { dora: '6m' }).chips.ガネクリ北ポッチ, 7);
});

test('ラピスラズリ：和了したときの翻数。役満は13翻、ダブル役満は26翻', () => {
	const one = winWith('2344l6m678p34s99s', '5s', { riichi: 1 });
	assert.deepEqual([one.win.han, one.chips.ラピスラズリ5m], [4, 4]);
	const yakuman = winWith('4l6m66z777z11p', '6z', { melds: ['pon T55z'] });
	assert.deepEqual([yakuman.win.yakuman, yakuman.win.points], [['大三元'], 32000]);
	assert.deepEqual(yakuman.chips, { 'ラピスラズリ5m（13翻）': 13, トパーズポッチ: 1, 本役満: 20 });
	// パールがあれば 26 翻
	const pearl = winWith('4l6m66z777zw5p', '6z', { jewels: { p: 'pearl' }, melds: ['pon T55z'] });
	assert.equal(pearl.chips['ラピスラズリ5m（26翻）'], 26);
	const winds = winWith('l5m11z222z444z', '1z', { melds: ['pon 3z'] });
	assert.deepEqual([winds.win.yakuman, winds.win.rankName, winds.win.points], [['大四喜'], '2倍役満', 64000]);
	assert.equal(winds.chips['ラピスラズリ5m（26翻）'], 26);
	assert.equal(winds.chips['本役満×2'], 40);
});

test('エメラルドは、ドラ1つと祝儀3枚', () => {
	const one = winWith('2344e6m678p34s99s', '5s', { jewels: { m: 'emerald' }, riichi: 1 });
	assert.deepEqual([one.yaku, one.chips], [{ リーチ: 1, 平和: 1, エメラルド5m: 1 }, { エメラルド5m: 3 }]);
});

test('Jewel：宝石が3種類あれば、それだけでアガれる。ポッチは何枚でも1種類で、見立てたものは数えない', () => {
	const jewel = winWith('4a6p4t6s78p99s', '9p', { melds: ['chi 4l6m'] });
	assert.deepEqual(jewel.yaku, { 三色同順: 1, Jewel: 1, ラピスラズリ5m: 2, アメジスト5p: 2, トルマリン5s: 2 });
	assert.deepEqual(jewel.chips, { ラピスラズリ5m: 8, アメジスト5p: 1, トルマリン5s: 5, 三色同順: 5 });
	assert.equal(jewel.win.chipTotal, (8 + 1 + 5 + 5) * 2);
	const alone = winWith('4a6p4t6s78p99s', '9p', { melds: ['chi l67m'] });
	assert.deepEqual(Object.keys(alone.yaku), ['Jewel', 'ラピスラズリ5m', 'アメジスト5p', 'トルマリン5s']);
	// 2 種類では、役にならない
	assert.equal(winWith('4a6p456s78p99s', '9p', { melds: ['chi l67m'] }).win, undefined);
	const pocchi = winWith('4a6p78pTA5z11s', '9p', { melds: ['chi 4l6m'] });
	assert.deepEqual(Object.keys(pocchi.yaku), ['白', 'Jewel', 'ラピスラズリ5m', 'アメジスト5p']);
	const wild = winWith('4a6p34s99s678p', 'Tz', { melds: ['chi l67m'], tsumo: true });
	assert.equal(wild.win, undefined, 'トパーズポッチが見立てに使えるのは、リーチした後');
	assert.equal(winWith('l67m4a6p34s99s678p', 'Tz', { riichi: 1, tsumo: true }).yaku.Jewel, undefined);
});

test('Full Jewel：数牌の宝石3種類とポッチで本役満', () => {
	const win = winWith('4l6m4a6p4t6s123pTz', '5z');
	assert.deepEqual([win.win.yakuman, win.win.points], [['Full Jewel'], 32000]);
	assert.deepEqual(win.chips, {
		'ラピスラズリ5m（13翻）': 13,
		アメジスト5p: 1,
		トルマリン5s: 5,
		トパーズポッチ: 1,
		三色同順: 5,
		本役満: 20,
	});
	assert.equal(win.win.chipTotal, 45 * 2);
	// ポッチを違う牌に見立てたら、Jewel だけ
	const wild = winWith('4l6m4a6p4t6s12p99s', 'Tz', { riichi: 1, tsumo: true });
	assert.deepEqual([wild.yaku.Jewel, wild.win.yakuman], [1, []]);
	// 白のままでもアガれるなら、組み込んだほうが高い
	const own = winWith('4l6m4a6p4t6s11p55z', 'Tz', { riichi: 1, tsumo: true });
	assert.deepEqual([own.win.yakuman, own.win.pocchiAs], [['Full Jewel'], null]);
});

test('全役解放：役に祝儀が付く。その役を必ず含む役満があれば、付かない', () => {
	const chips = (hand, tile, options = {}) =>
		Object.fromEntries(winWith(hand, tile, options).win.chips.filter(([name]) => name in YAKU_CHIPS));
	assert.deepEqual(chips('234m678m99m11z', '1z', { melds: ['pon 7z'] }), { 混一色: 5 });
	assert.deepEqual(chips('1122334567899m', '9m'), { 一盃口: 5, 一気通貫: 5, 清一色: 10 });
	assert.deepEqual(chips('2346778899m', '9m', { melds: ['chi 1m'] }), {}, '鳴いた清一色');
	assert.deepEqual(chips('11p22p33m44m66s77s8s', '8s'), { 七対子: 5 });
	assert.deepEqual(chips('112233m778899p4s', '4s'), { 二盃口: 10 });
	assert.deepEqual(chips('234p234s678p9s', '9s', { melds: ['chi 2m'] }), { 三色同順: 5 });
	assert.deepEqual(chips('222s88p99p', '8p', { melds: ['pon 2m', 'pon 2p'] }), { 三色同刻: 10, 対々和: 5 });
	assert.deepEqual(chips('222m444p888s67p99s', '8p'), { 三暗刻: 5 });
	assert.deepEqual(chips('123m789p12s999m11z', '3s'), { 混全帯么九: 5 });
	assert.deepEqual(chips('123m789p12s999m11p', '3s'), { 純全帯么九: 10 });
	assert.deepEqual(chips('111z99s77z', '9s', { melds: ['pon 1m', 'pon 9p'] }), { 対々和: 5 }, '混老頭はチャンタに数えない');
	assert.deepEqual(chips('222m444p666s88s11z', '8s', { tsumo: true }), {}, '四暗刻は対々和と三暗刻を含む');
	assert.deepEqual(chips('234s234s666s88s66z', '6z'), { 一盃口: 5, 混一色: 5 }, '緑一色は、發がなければ清一色になる');
	assert.deepEqual(chips('1112345678999m', '2m'), {}, '九蓮宝燈は清一色を含む');
	assert.deepEqual(chips('44z88p', '4z', { melds: ['pon 1z', 'pon 2z', 'pon 3z'] }), {}, '大四喜は対々和と混一色を含む');
});

test('愚形オープン：符の付く待ちでアガると祝儀。ただし、一番高い役で読んだとき', () => {
	// オープン立直の当たり牌は、リーチしていない人が切れないので、ツモで試す
	const chipsOf = (hand, tile, options) => winWith(hand, tile, { riichi: 1, open: true, tsumo: true, ...options }).chips;
	const awkward = (...win) => Object.entries(chipsOf(...win)).find(([name]) => name.startsWith('愚形'))?.[1];
	assert.equal(awkward('222m456p99p56789s', '7s'), 5, '辺張にも取れる両面');
	assert.equal(awkward('222m456p99p56789s', '4s'), undefined, '両面だけ');
	assert.equal(awkward('222m456p99p23445s', '3s'), 5, '嵌張にも取れる両面');
	assert.equal(awkward('222m456p789p6678s', '6s'), 5, '単騎にも取れる両面');
	assert.equal(awkward('234m456p99p56789s', '7s'), undefined, '平和が付くので、両面で読む');
	assert.equal(awkward('222m456p99p24s678s', '3s'), 5, '嵌張');
	assert.equal(awkward('222m456p678s99p11z', '1z'), undefined, 'シャンポン');
	assert.equal(awkward('11p22p33m44m66s77s8s', '8s'), undefined, '七対子の単騎');
	const kanchan = ['222m456p99p24s678s', '3s'];
	assert.equal(awkward(...kanchan, { open: false }), undefined);
	assert.equal(awkward(...kanchan, { open: false, riichi: 2 }), 10);
	assert.equal(awkward(...kanchan, { riichi: 2 }), 15);
	assert.deepEqual(chipsOf(...kanchan), { 愚形オープンリーチ: 5 });
	assert.deepEqual(winWith(...kanchan, { riichi: 2, open: true, tsumo: true }).yaku, { ダブルリーチ: 2, オープン: 1, 門前清自摸和: 1 });
});

test('門前で1翻だけのアガりは5枚、70符以上は10枚。数え役満と本役満の祝儀は、ロンならツモの2倍', () => {
	assert.deepEqual(winWith('222m456p678p34s99s', '5s', { riichi: 1 }).chips, { 門前1翻: 5 });
	assert.deepEqual(winWith('234m456p34s99s', '5s', { melds: ['pon 7z'] }).chips, {}, '鳴いた1翻');
	const kans = winWith('456p67s33p', '5s', { melds: ['ankan 1m', 'ankan 7z'] });
	assert.deepEqual([kans.win.fu, kans.chips], [100, { 門前1翻: 5, '70符以上': 10 }]);
	const counted = ['1122334567899m', '9m', { riichi: 1, dora: '8m' }];
	assert.equal(winWith(...counted).chips.数え役満, 10);
	assert.equal(winWith(counted[0], counted[1], { ...counted[2], tsumo: true }).chips.数え役満, 5);
	const orphans = ['19m19p19s1234567z', '1z'];
	assert.deepEqual(winWith(...orphans).win.yakuman, ['国士無双十三面待ち']);
	assert.equal(winWith(...orphans).chips['本役満×2'], 40);
	assert.equal(winWith(...orphans, { tsumo: true }).chips['本役満×2'], 20);
	assert.deepEqual(winWith('119m19p19s123456z', '7z').chips, { 本役満: 20 });
	assert.deepEqual(winWith('222m444p666s888s1z', '1z').win.yakuman, ['四暗刻単騎']);
	assert.deepEqual(winWith('1112345678999m', '9m').win.yakuman, ['純正九蓮宝燈']);
});

test('ダブルターコイズ立直：一発と裏ドラの祝儀が2枚ずつ', () => {
	const jewels = { p: 'turquoise' };
	const twin = winWith('234m678ttp34678s', '5s', { jewels, riichi: 1, twin: true, ippatsu: true, ura: '7s' });
	assert.deepEqual(twin.yaku, { リーチ: 1, ダブルターコイズ: 1, 一発: 1, 平和: 1, 断么九: 1, 裏ドラ: 1 });
	assert.deepEqual(twin.chips, { 一発: 2, 裏ドラ: 2, 'ターコイズ5p×2': 8 });
});

// ---------------------------------------------------------------- 対局の流れ

/** 途中の局面を作る。hands は席ごとの手の内（書かなければテンパイから遠い手）、drawn は席 turn がツモった牌 */
function midway({ hands = {}, turn = 0, drawn = '9m', next = '', jewels, ...state } = {}) {
	const { game } = newGame({ hands: IDLE, jewels });
	const { hand } = game;
	const used = new Set();
	const read = (text) => tiles(text, { used, jewels });
	for (const [seat, text] of Object.entries(hands)) Object.assign(hand.players[seat], { tiles: sortTiles(read(text)) });
	hand.players[0].drawn = null;
	hand.players[turn].drawn = read(drawn)[0];
	read(next).forEach((id, i) => (hand.wall[hand.pos + i] = id));
	// ドラは北にして、点数に関わらないようにする
	const [west] = tiles('3z');
	for (const back of [0, 1]) hand.wall[hand.wall.length - 6 + back] = west;
	Object.assign(hand, { turn, calls: 1 });
	Object.assign(game, state);
	return game;
}
/** 流局まで飛ばす */
function toDraw(game) {
	const { hand } = game;
	hand.players[hand.turn].drawn = null;
	hand.pos = hand.wall.length - 14;
	hand.state = 'draw';
	return run(game);
}
const TENPAI = '123m456p789s1122z';
const optionsOf = (game, seat) => legalActions(game, seat).map((a) => a.split(':')[0]);

test('チーは次の人だけ。ポンは誰からでもでき、チーより先', () => {
	const hands = ['147m258p369s1234z', '34p258m147s1234z9s', '34p369m258s12377z', '22p147m69p28s1267z'];
	const { game } = newGame({ hands });
	play(game, 0, discardOf(game, 0, '2p'));
	assert.deepEqual([1, 2, 3].map((seat) => optionsOf(game, seat)), [['chi', 'pass'], [], ['pon', 'pass']]);
	play(game, 1, legalActions(game, 1)[0]);
	assert.equal(game.hand.state, 'call', 'ポンできる人がまだ決めていないので、チーは待つ');
	play(game, 3, legalActions(game, 3)[0]);
	assert.equal(game.hand.turn, 3);
	assert.deepEqual([game.hand.players[3].melds[0].type, game.hand.players[3].melds[0].from], ['pon', 0]);
	assert.deepEqual(game.hand.players[1].melds, []);
});

test('4人の支払い：親は子の2倍。1本場は1,500点で、ツモなら500点ずつ', () => {
	const pinfu = PINFU('5');
	assert.deepEqual(winWith(...pinfu, { riichi: 1, honba: 2 }).moved, [-5000, 5000, 0, 0]);
	assert.deepEqual(winWith(...pinfu, { riichi: 1, honba: 2, tsumo: true }).moved, [-2300, 5700, -1700, -1700]);
	assert.deepEqual(winWith(...pinfu, { riichi: 1, tsumo: true, seat: 0 }).moved, [3900, -1300, -1300, -1300]);
	assert.deepEqual(winWith(...pinfu, { riichi: 1, seat: 0 }).moved, [2900, 0, 0, -2900]);
	assert.deepEqual(winWith(...pinfu, { riichi: 1, tsumo: true, seat: 3 }).moved, [-1300, -700, -700, 2700]);
});

test('流局：テンパイの人が、ノーテンの人から合わせて3,000点をもらう', () => {
	const deltas = (...seats) => {
		const game = midway();
		// 牌の数は数えないので、同じ手を何人が持っていてもよい
		for (const seat of seats) game.hand.players[seat].tiles = tiles(TENPAI);
		return toDraw(game).result.pointDeltas;
	};
	assert.deepEqual(deltas(), [0, 0, 0, 0]);
	assert.deepEqual(deltas(2), [-1000, -1000, 3000, -1000]);
	assert.deepEqual(deltas(0, 3), [1500, -1500, -1500, 1500]);
	assert.deepEqual(deltas(0, 1, 2), [1000, 1000, 1000, -3000]);
	assert.deepEqual(deltas(0, 1, 2, 3), [0, 0, 0, 0]);
});

test('流局：待っている牌を自分で4枚とも使っている形は、ノーテンになる', () => {
	/** 席 0（親）がその手で流局したときの、テンパイしていた人と、続けられる親 */
	const draw = (hand, melds = []) => {
		const game = midway();
		const used = new Set();
		const read = (text) => tiles(text, { used });
		Object.assign(game.hand.players[0], { tiles: read(hand), melds: melds.map((text) => meldOf(text, read)) });
		const { tenpai, canStop, pointDeltas } = toDraw(game).result;
		assert.equal(Boolean(viewFor(game, 1).players[0].tiles), tenpai[0], 'ノーテンの手牌は見せない');
		return [tenpai[0], canStop, pointDeltas[0]];
	};
	assert.deepEqual(draw('1111m234678p789s'), [false, null, 0], '一萬を 4 枚とも使っている、一萬の単騎');
	assert.deepEqual(draw('1m234678p789s', ['pon 1m']), [false, null, 0], '鳴いた牌も、自分で使った牌に数える');
	// 待ちが 1 種類でも残っていれば、役がなくてもテンパイ
	assert.deepEqual(draw('1112m678p789s', ['pon 3z']), [true, 0, 3000]);
	assert.deepEqual(draw('9m234678p789s', ['pon 3z']), [true, 0, 3000]);
});

test('トリプルロン：3人ともアガる。本場と供託は、放銃した人の次に近い人だけ', () => {
	const hands = { 0: '234m123p678p34s99s', 1: '678m123p678p46s11z', 3: '123m789m234p67s88s' };
	const game = midway({ hands, turn: 2, drawn: '5s', honba: 1, sticks: 2 });
	for (const seat of [0, 1, 3]) game.hand.players[seat].riichi = 1;
	play(game, 2, discardOf(game, 2, '5s'));
	for (const seat of [0, 1, 3]) play(game, seat, 'ron');
	assert.deepEqual(game.result.wins.map((w) => [w.seat, w.points]), [[3, 2000 + 1500], [0, 2900], [1, 1300]]);
	assert.deepEqual(game.result.pointDeltas, [2900, 1300, -(3500 + 2900 + 1300), 3500 + 2000]);
	assert.equal(game.sticks, 0);
	// 役が1つで1翻の人には5枚
	assert.deepEqual(game.result.chipDeltas, [0, 5, -5, 0]);
	assert.equal(game.result.canStop, 0, '親もアガったので、続けるかを選べる');
});

test('責任払い：大三元と大四喜の最後の1つを鳴かせた人が払う', () => {
	const ponOf = (text) => {
		const ids = tiles(text);
		return { type: 'pon', kind: kindOf(ids[0]), tiles: ids, from: 0, called: ids[2] };
	};
	const dragons = (next) => {
		const game = midway({ hands: { 1: '77z23m88p3s' }, turn: 3, drawn: '7z', next, honba: 1 });
		game.hand.players[1].melds = [ponOf('T55z'), ponOf('666z')];
		play(game, 3, discardOf(game, 3, '7z'));
		play(game, 1, legalActions(game, 1)[0]);
		assert.deepEqual(game.hand.players[1].pao, { yakuman: '大三元', seat: 3 });
		play(game, 1, discardOf(game, 1, '3s'));
		return game;
	};
	// 席 2 がツモった一萬を切って、放銃する。点は半分ずつで、本場と祝儀は放銃した人
	const ron = dragons('1m');
	play(ron, 2, discardOf(ron, 2, '1m'));
	play(ron, 1, 'ron');
	const { chipTotal } = ron.result.wins[0];
	assert.equal(chipTotal, 1 + 20);
	assert.deepEqual(ron.result.pointDeltas, [0, 33500, -17500, -16000]);
	assert.deepEqual(ron.result.chipDeltas, [0, chipTotal, -chipTotal, 0]);
	assert.equal(ron.result.wins[0].pao, 3);
	// ツモなら、全員分を 1 人で払う
	const tsumo = dragons('9s9s9s1m');
	for (const seat of [2, 3, 0]) tsumogiri(tsumo, seat);
	play(tsumo, 1, 'tsumo');
	assert.deepEqual(tsumo.result.pointDeltas, [0, 33500, 0, -33500]);
	assert.deepEqual(tsumo.result.chipDeltas, [0, 33, 0, -33]);

	const winds = midway({ hands: { 1: '44z8p3s' }, turn: 0, drawn: '4z', next: '9s9s9s8p' });
	winds.hand.players[1].melds = [ponOf('111z'), ponOf('222z'), ponOf('333z')];
	play(winds, 0, discardOf(winds, 0, '4z'));
	play(winds, 1, legalActions(winds, 1)[0]);
	play(winds, 1, discardOf(winds, 1, '3s'));
	for (const seat of [2, 3, 0]) tsumogiri(winds, seat);
	play(winds, 1, 'tsumo');
	assert.deepEqual(winds.result.wins[0].yakuman, ['大四喜']);
	assert.deepEqual(winds.result.pointDeltas, [-64000, 64000, 0, 0]);
	assert.deepEqual(winds.result.chipDeltas, [-60, 60, 0, 0]);
	// チーでは、責任払いにならない
	assert.equal(winds.hand.players[2].pao, undefined);
});

test('九種九牌と四風連打は、点が動かずに親が移り、1本場増える', () => {
	const nine = newGame({ hands: ['19m19p19s1237z258p', ...IDLE.slice(1)], draws: '8m' }).game;
	assert.ok(legalActions(nine, 0).includes('nine'));
	play(nine, 0, 'nine');
	assert.deepEqual([nine.result.type, nine.result.reason, nine.result.by], ['abort', '九種九牌', 0]);
	const shown = viewFor(nine, 2).players.map((p) => p.tiles);
	assert.deepEqual(shown.map(Boolean), [true, false, false, false], '宣言した人の手牌だけを見せる');
	assert.equal(shown[0].map(kindOf).map(kindName).join(''), '一萬八萬九萬一筒二筒五筒八筒九筒一索九索東南西中', 'ツモった牌も見せる');
	confirmAll(nine);
	assert.deepEqual([nine.round, nine.honba, nine.points], [1, 1, [25000, 25000, 25000, 25000]]);

	const { game } = newGame({ hands: IDLE, draws: '9m8m7m6m' });
	for (const seat of [0, 1, 2, 3]) {
		assert.ok(!legalActions(game, seat).includes('nine'));
		play(game, seat, discardOf(game, seat, '3z'));
	}
	assert.equal(game.result.reason, '四風連打');
	confirmAll(game);
	assert.deepEqual([game.round, game.honba], [1, 1]);

	// 1 枚でも切った後や、誰かが鳴いた後は、九種九牌はない
	const late = newGame({ hands: ['19m19p19s1237z258p', ...IDLE.slice(1)], draws: '8m' }).game;
	late.hand.calls = 1;
	assert.ok(!legalActions(late, 0).includes('nine'));
	// 違う風が混ざれば、四風連打にならない
	const mixed = newGame({ hands: IDLE, draws: '9m8m7m6m' }).game;
	for (const [seat, mark] of ['3z', '3z', '2z', '3z'].entries()) {
		play(mixed, seat, discardOf(mixed, seat, mark));
		passAll(mixed);
	}
	assert.equal(mixed.result, null);
});

test('オープン立直：供託は2,000点で、手牌を全員に見せる。リーチしていない人は、当たり牌を切れない', () => {
	const game = midway({ hands: { 0: '234m678p123p34s99s', 1: '12m25s258p123456z' }, drawn: '1z', next: '8s2s9p' });
	assert.ok(optionsOf(game, 0).includes('open'));
	const before = viewFor(game, 1);
	assert.equal(before.players[0].tiles, undefined);
	play(game, 0, discardOf(game, 0, '1z', 'open'));
	passAll(game);
	assert.deepEqual([game.points[0], game.sticks], [23000, 2]);
	const view = viewFor(game, 1);
	assert.deepEqual([view.players[0].open, view.players[0].tiles.length], [true, 13]);
	assert.equal(viewFor(game, null).players[0].tiles.length, 13, '見ている人にも見せる');
	const discards = legalActions(game, 1).filter((a) => a.startsWith('discard:')).map((a) => kindName(kindOf(Number(a.slice(8)))));
	assert.ok(!discards.includes('二索') && !discards.includes('五索') && discards.includes('八索'));
	// 当たり牌しかなければ、切るしかない
	game.hand.players[1].tiles = tiles('25s');
	game.hand.players[1].drawn = tiles('2s')[0];
	assert.equal(legalActions(game, 1).filter((a) => a.startsWith('discard:')).length, 3);
	// オープンした人がフリテンなら、ロンできないので切れる
	game.hand.players[1].tiles = tiles('258s');
	game.hand.players[0].missed = true;
	assert.equal(legalActions(game, 1).filter((a) => a.startsWith('discard:')).length, 4);
	// 供託の 2,000 点がなければ、オープンだけできない
	const poor = midway({ hands: { 0: '234m678p123p34s99s' }, drawn: '1z', points: [1900, 30000, 30000, 38100] });
	assert.deepEqual([...new Set(optionsOf(poor, 0))], ['riichi', 'discard']);
	const none = midway({ hands: { 0: '234m678p123p34s99s' }, drawn: '1z', points: [900, 30000, 30000, 39100] });
	assert.deepEqual([...new Set(optionsOf(none, 0))], ['discard'], '1,000点なければリーチできない');
});

test('ダブルターコイズ立直：次の番から2回ずつツモる。一発は、次の番の2回とも', () => {
	const jewels = { p: 'turquoise' };
	const setup = (next) => {
		const game = midway({ hands: { 0: '234m678ttp123p34s' }, drawn: '1z', next, jewels });
		play(game, 0, discardOf(game, 0, '1z', 'twin'));
		passAll(game);
		return game;
	};
	const game = setup('9m9s9m8m8p7m1m1m1m');
	assert.equal(game.hand.turn, 1, '宣言した番は1回だけツモる');
	for (const seat of [1, 2, 3]) tsumogiri(game, seat);
	// 席 0 は八萬と八筒を続けて自動で切り、席 1 の番になる
	passAll(game);
	assert.equal(game.hand.turn, 1);
	assert.equal(game.hand.players[0].river.length, 3);
	assert.equal(game.hand.players[0].ippatsu, false, '一巡したので、一発は消える');
	assert.equal(game.points[0], 24000);
	// 2 回目のツモでアガっても一発
	const second = setup('9m9s9m8m2s');
	for (const seat of [1, 2, 3]) tsumogiri(second, seat);
	passAll(second);
	assert.deepEqual(optionsOf(second, 0), ['tsumo', 'discard']);
	play(second, 0, 'tsumo');
	assert.deepEqual(second.result.wins[0].yaku.map(([name]) => name).slice(0, 4), ['リーチ', 'ダブルターコイズ', '一発', '門前清自摸和']);
	// ターコイズが 1 枚なら、宣言できない
	const one = midway({ hands: { 0: '234m678t5p123p34s' }, drawn: '1z', jewels });
	assert.ok(!optionsOf(one, 0).includes('twin') && optionsOf(one, 0).includes('riichi'));
});

test('ターコイズがあれば、鳴いていてもリーチできる。切って手牌からなくなるなら、できない', () => {
	const jewels = { p: 'turquoise' };
	const setup = (hand) => {
		const game = midway({ hands: { 0: hand }, drawn: '1z', jewels });
		const ids = tiles('123m');
		game.hand.players[0].melds = [{ type: 'chi', kind: kindOf(ids[0]), tiles: ids, from: 3, called: ids[2] }];
		return game;
	};
	const riichi = legalActions(setup('4t6p678p34s99s'), 0).filter((a) => a.startsWith('riichi:'));
	assert.deepEqual(riichi.map((a) => tileName(Number(a.slice(7)))), ['東']);
	assert.ok(!optionsOf(setup('456p678p34s99s'), 0).includes('riichi'));
	// 最後の 1 枚を切ると、門前と同じ扱いがなくなる
	const lone = setup('123p678p34s99s');
	lone.hand.players[0].drawn = tiles('tp', { jewels })[0];
	const kept = legalActions(lone, 0).filter((a) => a.startsWith('riichi:'));
	assert.deepEqual(kept.map((a) => tileName(Number(a.slice(7)))), ['八筒']);
});

test('ツモれるのは70枚。槓をすると1枚減り、王牌は14枚のまま。槓は4回まで', () => {
	const { game } = newGame({ hands: IDLE, draws: '9m' });
	assert.equal(remainingOf(game.hand), 69, '親が1枚ツモった後');
	const kan = midway({ hands: { 0: '1111m2222m3333m4m' }, drawn: '4m' });
	const before = remainingOf(kan.hand);
	const [first] = tiles('1m').map(kindOf);
	for (const n of [0, 1, 2]) {
		play(kan, 0, `ankan:${first + n}`);
		assert.equal(remainingOf(kan.hand), before - n - 1);
		assert.equal(viewFor(kan, 0).indicators.length, n + 2, '槓ドラはすぐにめくる');
	}
	kan.hand.kans = 4;
	kan.hand.players[0].tiles = tiles('4444m');
	assert.ok(!optionsOf(kan, 0).includes('ankan'));
	// 最後の牌では、槓も鳴きもできない
	const last = midway({ hands: { 0: '1111m258p369s123z', 1: '99m268p147s12345z' }, drawn: '9m' });
	last.hand.pos = last.hand.wall.length - 14;
	last.hand.players[0].discards.push({ id: tiles('6s')[0], called: false });
	assert.ok(!optionsOf(last, 0).includes('ankan'));
	play(last, 0, discardOf(last, 0, '9m'));
	assert.equal(last.result.type, 'draw');
	// リーチは、残りが 4 枚以上のとき（もう 1 回ツモれるとき）
	const riichi = (left) => {
		const g = midway({ hands: { 0: '234m678p123p34s99s' }, drawn: '1z' });
		g.hand.pos = g.hand.wall.length - 14 - left;
		return optionsOf(g, 0).includes('riichi');
	};
	assert.deepEqual([4, 3].map(riichi), [true, false]);
});

test('東風戦：東4局が終わって全員が25,500点未満なら南場へ進む。南場は、届いた人が出た局か南4局で終わる', () => {
	const after = ({ round, points, tenpai = [], honba = 0 }) => {
		const game = midway({ round, points, honba });
		for (const seat of tenpai) game.hand.players[seat].tiles = tiles(TENPAI);
		return toDraw(game);
	};
	const south = after({ round: 3, points: [25400, 24800, 25000, 24800] });
	confirmAll(south);
	assert.deepEqual([south.final, south.round, south.honba], [null, 4, 1]);
	assert.equal(viewFor(south, 0).dealer, 0);
	const over = after({ round: 3, points: [25500, 24700, 25000, 24800] });
	confirmAll(over);
	assert.deepEqual(over.final.order, [0, 2, 3, 1]);
	// ノーテン罰符で 25,500 点に届いたときも終わる
	const reached = after({ round: 3, points: [25000, 25000, 25000, 25000], tenpai: [1] });
	confirmAll(reached);
	assert.deepEqual(reached.final.order, [1, 0, 2, 3]);
	// 東場の途中なら、届いた人がいても続ける
	const early = after({ round: 2, points: [30000, 24000, 23000, 23000] });
	confirmAll(early);
	assert.deepEqual([early.final, early.round], [null, 3]);
	// 南場は、誰も届いていなければ次の局へ進み、ちょうど 25,500 点でも届いた人が出たら終わる
	const middle = after({ round: 5, points: [25400, 24800, 25000, 24800] });
	confirmAll(middle);
	assert.deepEqual([middle.final, middle.round], [null, 6]);
	for (const round of [4, 5, 6, 7]) {
		const sudden = after({ round, points: [25400, 22500, 25100, 25000], tenpai: [1] });
		assert.deepEqual([sudden.points[1], sudden.result.canStop], [25500, null]);
		confirmAll(sudden);
		assert.equal(sudden.final.order[0], 1);
	}
	// 親がテンパイで続けられるときも、ほかの人が届いていれば終わる
	const dealer = after({ round: 4, points: [20000, 25000, 25000, 25000], tenpai: [0, 1] });
	assert.deepEqual([dealer.points, dealer.result.canStop], [[21500, 26500, 23500, 23500], null]);
	confirmAll(dealer);
	assert.deepEqual(dealer.final.order, [1, 2, 3, 0]);
	// 誰も届いていなければ、親はいつもどおり続けられる
	const stays = after({ round: 4, points: [20000, 25000, 25000, 25000], tenpai: [0] });
	assert.deepEqual([stays.points[0], stays.result.canStop, stays.result.stopEnds], [23000, 0, false]);
	confirmAll(stays);
	assert.deepEqual([stays.final, stays.round, stays.honba], [null, 4, 1]);
	const last = after({ round: 7, points: [25400, 24800, 25000, 24800] });
	confirmAll(last);
	assert.ok(last.final);
});

test('親は、アガるかテンパイなら、続けるか流すかを選べる。流すと本場は0に戻る', () => {
	const stays = () => {
		const game = midway({ round: 1, honba: 2 });
		game.hand.players[1].tiles = tiles(TENPAI);
		return toDraw(game);
	};
	const keep = stays();
	assert.deepEqual([keep.result.canStop, keep.result.stopEnds], [1, false]);
	assert.deepEqual([0, 1].map((seat) => legalActions(keep, seat)), [['ok'], ['ok', 'stop']]);
	confirmAll(keep);
	assert.deepEqual([keep.round, keep.honba], [1, 3]);
	const pass = stays();
	play(pass, 1, 'stop');
	for (const seat of [0, 2, 3]) play(pass, seat, 'ok');
	assert.deepEqual([pass.final, pass.round, pass.honba], [null, 2, 0]);

	// 最後の局の親は、トップなら必ず終わり、そうでなければ選べる
	const lastHand = (points) => {
		const game = midway({ round: 3, points });
		game.hand.players[3].tiles = tiles(TENPAI);
		return toDraw(game);
	};
	const top = lastHand([20000, 25000, 25000, 30000]);
	assert.equal(top.result.canStop, null);
	confirmAll(top);
	assert.ok(top.final);
	const second = lastHand([40000, 20000, 20000, 20000]);
	assert.deepEqual([second.result.canStop, second.result.stopEnds], [3, true]);
	play(second, 3, 'stop');
	for (const seat of [0, 1, 2]) play(second, seat, 'ok');
	assert.ok(second.final);
	const more = lastHand([40000, 20000, 20000, 20000]);
	confirmAll(more);
	assert.deepEqual([more.final, more.round, more.honba], [null, 3, 1]);
});

test('コールドと飛び：55,000点に届くか、0点を下回ったら終局。0点ちょうどなら続く', () => {
	const cold = midway({ points: [54000, 16000, 15000, 15000] });
	cold.hand.players[0].tiles = tiles(TENPAI);
	toDraw(cold);
	assert.deepEqual([cold.points, cold.result.canStop], [[57000, 15000, 14000, 14000], null]);
	confirmAll(cold);
	assert.ok(cold.final);

	const bust = (points) => {
		const hands = { 1: PINFU('5')[0] };
		const game = midway({ hands, drawn: '5s', points });
		game.hand.players[1].riichi = 1;
		play(game, 0, discardOf(game, 0, '5s'));
		play(game, 1, 'ron');
		return game;
	};
	const zero = bust([2000, 33000, 33000, 32000]);
	assert.deepEqual([zero.points[0], zero.result.busted], [0, []]);
	confirmAll(zero);
	assert.equal(zero.final, null);
	const out = bust([1900, 33000, 33000, 32100]);
	assert.deepEqual(out.result.busted, [0]);
	confirmAll(out);
	assert.deepEqual(out.final.order, [1, 2, 3, 0]);
	assert.deepEqual(out.final.parts, [
		['順位', [-10, 10, 4, -4]],
		['祝儀', [0, 0, 0, 0]],
		['飛び', [-1, 1, 0, 0]],
	]);
	assert.deepEqual(out.final.scores, [-11, 11, 4, -4]);
});

test('流し満貫：自分の捨て牌がすべて一九字牌で、1枚も鳴かれていないとき。ツモアガりと同じ', () => {
	const flowing = (seat, called = false) => {
		const game = midway();
		game.hand.players[seat].discards = tiles('19m19p1234567z').map((id) => ({ id, called }));
		return toDraw(game);
	};
	const child = flowing(2);
	assert.deepEqual([child.result.type, child.result.pointDeltas], ['nagashi', [-4000, -2000, 8000, -2000]]);
	assert.equal(child.result.canStop, null);
	const dealer = flowing(0);
	assert.deepEqual(dealer.result.pointDeltas, [12000, -4000, -4000, -4000]);
	assert.equal(dealer.result.canStop, 0);
	assert.equal(flowing(2, true).result.type, 'draw');
});

test('終局の精算：順位の祝儀と、対局中の祝儀を足す', () => {
	const order = [2, 0, 3, 1];
	const { parts, scores } = settle({ points: [26000, 10000, 40000, 24000], order, chips: [12, -30, 8, 10], busts: [] });
	assert.deepEqual(parts, [
		['順位', [4, -10, 10, -4]],
		['祝儀', [12, -30, 8, 10]],
	]);
	assert.deepEqual(scores, [16, -40, 18, 6]);
	assert.equal(scores.reduce((a, b) => a + b), 0);
});
