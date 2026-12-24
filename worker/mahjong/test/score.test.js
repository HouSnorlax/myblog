import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gotou } from '../gotou.js';
import { countKinds, waitsOf } from '../hand.js';
import { findPatterns } from '../river.js';
import { ronPoints, tsumoPoints } from '../score.js';
import { kindName, kindOf } from '../tiles.js';
import { scoreOf, tiles } from './helpers.js';

/** その役の翻数。付いていなければ undefined */
const hanOf = (score, name) => score.yaku.find(([n]) => n === name)?.[1];
const waits = (text) => waitsOf(countKinds(tiles(text)), [], gotou.shapes).map(kindName);

test('チャンタは4翻、純チャンは8翻で、鳴くと半分', () => {
	assert.equal(hanOf(scoreOf('123p789p123s11z99s', '9s'), '混全帯么九'), 4);
	assert.equal(hanOf(scoreOf('123p789p11s99s', '9s', { melds: ['pon 7z'] }), '混全帯么九'), 2);
	assert.equal(hanOf(scoreOf('123p789p123s1199s', '9s'), '純全帯么九'), 8);
	assert.equal(hanOf(scoreOf('123p789p11s99s', '9s', { melds: ['pon 1m'] }), '純全帯么九'), 4);
	// 混老頭はそのまま 2 翻
	assert.equal(hanOf(scoreOf('111p999s11z99p', '9p', { melds: ['pon 1m'] }), '混老頭'), 2);
});

test('槓は1つにつき1翻増えるが、それだけではアガれない', () => {
	assert.equal(hanOf(scoreOf('234p678p678s5p', '5p', { melds: ['ankan 2s'], tsumo: true }), '槓'), 1);
	assert.equal(scoreOf('123p234s678s5p', '5p', { melds: ['minkan 3z'] }), null);
	assert.equal(scoreOf('123p234s678s5p', '5p', { melds: ['pon 9p'], dora: 5, nuki: 3 }), null, 'ドラだけでもアガれない');
});

test('三連刻・四連刻・三風', () => {
	assert.equal(hanOf(scoreOf('333p444p11s99s', '9s', { melds: ['pon 2p'] }), '三連刻'), 2);
	assert.deepEqual(scoreOf('333p444pr55p1s', '1s', { melds: ['pon 2p'] }).yakuman, ['四連刻']);
	// 九筒と一索は番号が隣だが、色が違うので続かない
	assert.equal(hanOf(scoreOf('888p999p234s11s22z', '1s', { riichi: 1 }), '三連刻'), undefined);
	assert.equal(hanOf(scoreOf('111z222z23p99s', '4p', { melds: ['pon 3z'] }), '三風'), 2);
});

test('4枚七対子は、4枚の数だけ4翻増える', () => {
	const one = scoreOf('1111p3366p77s99s1z', '1z');
	assert.deepEqual([hanOf(one, '七対子'), hanOf(one, '4枚使い')], [2, 4]);
	const two = scoreOf('1111p3333p77s99s1z', '1z');
	assert.deepEqual([hanOf(two, '七対子'), hanOf(two, '4枚使い×2')], [2, 8]);
});

test('この部屋だけの純正役満', () => {
	assert.deepEqual(scoreOf('111m999m11z22z', '2z', { melds: ['pon 7z'] }).yakuman, ['萬子の混一色']);
	assert.deepEqual(scoreOf('1199m112233556z', '6z').yakuman, ['萬子の混一色']);
	assert.deepEqual(scoreOf('1133667788992p', '2p').yakuman, ['清一色七対子']);
	// 二盃口とも読める形は、役満になる七対子で読む
	assert.deepEqual(scoreOf('2233446677889p', '9p').yakuman, ['清一色七対子']);
});

test('リーのみは、リーチだけでロンしたときの純正役満', () => {
	const riichi = (options) => scoreOf('123p678p234s99p79s', '8s', { riichi: 1, ...options });
	assert.deepEqual([riichi().yakuman, riichi().rank, riichi().chips], [['リーのみ'], 7, 10]);
	for (const extra of [
		{ dora: 1 },
		{ ura: 1 },
		{ nuki: 1 },
		{ ippatsu: true },
		{ tsumo: true },
		{ riichi: 2 },
		{ pulled: '3f' },
	]) {
		assert.deepEqual(riichi(extra).yakuman, [], JSON.stringify(extra));
	}
	// 5 はどれもドラなので、5 があればリーのみではない
	for (const five of ['rs', 'gs']) assert.deepEqual(scoreOf('123p678p234s99p46s', five, { riichi: 1 }).yakuman, []);
});

test('赤5と金5はドラ1つ分で、秋なら2つ分', () => {
	const score = (pulled) => scoreOf('rrgp234s678s8866p', '8p', { riichi: 1, pulled });
	assert.deepEqual([hanOf(score(''), '赤5'), hanOf(score(''), '金5'), hanOf(score(''), '秋')], [2, 1, undefined]);
	assert.equal(hanOf(score('3f'), '秋'), 3);
	assert.equal(score('3f').han, score('').han + 3);
});

test('北は1枚でドラ1つ分、4枚そろうと8つ分', () => {
	const norths = (nuki) => scoreOf('234p678p234s22p88s', '2p', { riichi: 1, nuki }).yaku.at(-1);
	assert.deepEqual([norths(1), norths(3), norths(4)], [['北', 1], ['北', 3], ['四北', 8]]);
});

test('夏は1つ上の段に上げる', () => {
	// リーチ・ツモ・断么九で 3 翻
	const rank = (dora, pulled = '') => {
		const score = scoreOf('234p678p234s22p88s', '2p', { riichi: 1, tsumo: true, dora, pulled });
		return [score.rankName, score.chips];
	};
	assert.deepEqual([rank(0), rank(0, '2f')], [['3翻', 0], ['満貫', 0]]);
	assert.deepEqual([rank(5), rank(5, '2f')], [['倍満', 0], ['三倍満', 3]]);
	assert.deepEqual([rank(8), rank(8, '2f')], [['三倍満', 3], ['数え役満', 5]]);
	assert.deepEqual([rank(10), rank(10, '2f')], [['数え役満', 5], ['5倍満', 8]]);
	const yakuman = scoreOf('19m19p19s1234567z', '1z', { pulled: '2f' });
	assert.deepEqual([yakuman.rank, yakuman.chips], [8, 15]);
});

test('役満が重なったら、点数は1つ分で祝儀だけ倍', () => {
	const score = scoreOf('111z222z333z66z77z', '7z', { tsumo: true });
	assert.deepEqual([score.yakuman, score.rank, score.chips], [['四暗刻', '字一色'], 7, 20]);
});

test('北を手牌で使えるのは国士無双・字一色・四喜和だけ', () => {
	assert.equal(waits('19m19p19s1234567z').length, 13);
	assert.deepEqual(waits('111222333z44z23p'), ['一筒', '四筒'], '小四喜');
	assert.deepEqual(waits('1122334455667z'), ['中'], '字一色の七対子');
	assert.deepEqual(waits('444z111p222p333p5s'), [], '普通の手の北の刻子');
	assert.deepEqual(waits('1122p334466s44z7s'), [], '普通の七対子の北の対子');
});

test('点数表（ツモ損なし）', () => {
	const child = (rank) => [ronPoints(rank, false), tsumoPoints(rank, false, false), tsumoPoints(rank, false, true)];
	assert.deepEqual(child(0), [1000, 1000, 1000]);
	assert.deepEqual(child(2), [4000, 1000, 3000]);
	assert.deepEqual(child(3), [8000, 3000, 5000]);
	assert.deepEqual(child(4), [12000, 4000, 8000]);
	assert.deepEqual(child(8), [40000, 15000, 25000]);
	assert.deepEqual([ronPoints(3, true), tsumoPoints(3, true, false)], [12000, 6000]);
	assert.deepEqual([ronPoints(8, true), tsumoPoints(8, true, false)], [60000, 30000]);
	// 満貫以上は、ツモでもロンでも合計が同じ
	for (let rank = 3; rank <= 8; rank++) {
		assert.equal(tsumoPoints(rank, false, false) + tsumoPoints(rank, false, true), ronPoints(rank, false));
		assert.equal(tsumoPoints(rank, true, false) * 2, ronPoints(rank, true));
	}
});

test('河遊び', () => {
	const found = (text) => {
		const patterns = findPatterns(tiles(text).map(kindOf));
		return patterns.map((p) => `${p.name}${p.chips}`).sort();
	};
	assert.deepEqual(found('1p2s1p'), ['トマト1']);
	assert.deepEqual(found('1p1p1p'), ['トマト1', 'ビンゴ3']);
	assert.deepEqual(found('1p2s2s1p'), ['キツツキ2']);
	assert.deepEqual(found('1p2s3s2s1p'), ['シンブンシ4']);
	assert.deepEqual(found('9m3333p'), ['キツツキ2', 'トマト1', 'ビンゴ3'], '同じ牌が 4 つ並ぶと合わせて 6 枚');
	assert.deepEqual(found('rp1sgp'), ['トマト1'], '赤 5 と金 5 は同じ牌');
	// 1 段 6 枚。縦
	assert.deepEqual(found('7z12346s 2z12346p 7z'), ['トマト1']);
	assert.deepEqual(found('7z12346s 7z12346p 7z'), ['トマト1', 'ビンゴ3']);
	// 斜め（左上から右下、右上から左下）
	assert.deepEqual(found('7z12346s 12p346p7p 1z2z7z'), ['トマト1']);
	assert.deepEqual(found('12s7z346s 12346p7p 7z'), ['トマト1']);
	// 段をまたぐ並びは数えない
	assert.deepEqual(found('12346s1p 2z1p'), []);
});
