import assert from 'node:assert/strict';
import { test } from 'node:test';
import { legalActions } from '../game.js';
import { createTable, dropReady, handle, seatOf, tableView } from '../table.js';

/** 3 人（と観戦の 1 人）がいる部屋。online に入っている人だけが接続中 */
function room() {
	const table = createTable();
	const online = new Set(['a', 'b', 'c', 'd']);
	const sent = [];
	const context = {
		random: (n) => Math.floor(Math.random() * n),
		now: 1000,
		isOnline: (id) => online.has(id),
		emit: () => sent.push(table.version),
	};
	const send = (id, message) => handle(table, { id, name: id.toUpperCase() }, message, context);
	const startGame = () => {
		for (const id of ['a', 'b', 'c']) send(id, { type: 'join' });
		for (const id of ['a', 'b', 'c']) send(id, { type: 'ready', value: true });
		return table;
	};
	return { table, online, sent, send, startGame, view: (id) => tableView(table, { id, name: id }, context.isOnline) };
}

/** 適当に打って、until が成り立つまで進める */
function playUntil(table, send, until) {
	for (let i = 0; i < 20000 && !until(); i++) {
		const seat = [0, 1, 2].find((s) => legalActions(table.game, s).length > 0);
		const actions = legalActions(table.game, seat);
		const action = actions.find((a) => ['tsumo', 'ron', 'pass'].includes(a)) ?? actions.at(-1);
		assert.equal(send(table.seats[seat].id, { type: 'act', version: table.version, action }), null);
	}
	assert.ok(until());
}

test('3人が席に着いて準備すると始まる', () => {
	const { table, send, view } = room();
	assert.equal(send('a', { type: 'ready', value: true }), '先に席に着いてください');
	for (const id of ['a', 'b', 'c']) assert.equal(send(id, { type: 'join' }), null);
	assert.equal(send('d', { type: 'join' }), '満席です');
	send('a', { type: 'ready', value: true });
	send('b', { type: 'ready', value: true });
	assert.equal(table.game, null);
	send('c', { type: 'ready', value: true });
	assert.ok(table.game);
	assert.deepEqual([...table.seats.map((m) => m.id)].sort(), ['a', 'b', 'c']);
	assert.equal(view('d').seat, null);
	assert.equal(view('d').game.me, null, '席にいない人には手牌を見せない');
});

test('接続が切れている人の準備は取り消し、席は次に来た人に譲る', () => {
	const { table, online, send } = room();
	for (const id of ['a', 'b', 'c']) send(id, { type: 'join' });
	send('a', { type: 'ready', value: true });
	online.delete('a');
	assert.equal(dropReady(table, 'a'), true);
	assert.deepEqual(table.ready, [false, false, false]);
	assert.equal(send('d', { type: 'join' }), null);
	assert.deepEqual([seatOf(table, 'a'), seatOf(table, 'd')], [null, 0]);
});

test('古い画面からの操作と、ほかの人の操作は通らない', () => {
	const { table, send, startGame } = room();
	startGame();
	const seat = table.game.hand.turn;
	const id = table.seats[seat].id;
	const other = table.seats[(seat + 1) % 3].id;
	const action = legalActions(table.game, seat).find((a) => a.startsWith('discard'));
	assert.equal(send(id, { type: 'act', version: table.version - 1, action }), '状況が変わりました');
	assert.equal(send(id, { type: 'act', action }), '状況が変わりました', '番号がない');
	assert.equal(send(other, { type: 'act', version: table.version, action }), 'その操作はできません');
	assert.equal(send('d', { type: 'act', version: table.version, action }), '席に着いていません');
	assert.equal(send(id, { type: 'act', version: table.version, action: 'wall' }), 'その操作はできません');
	const version = table.version;
	assert.equal(send(id, { type: 'act', version, action }), null);
	assert.ok(table.version > version);
});

test('ほかの人の操作で番号だけが進んだときは、前の画面からの操作も受け付ける', () => {
	const { table, send, startGame } = room();
	startGame();
	const [x, y, z] = table.seats.map((m) => m.id);
	playUntil(table, send, () => table.game.result !== null && table.game.result.rolls.length === 0);
	const { version } = table;
	assert.equal(send(x, { type: 'act', version, action: 'ok' }), null);
	assert.equal(send(y, { type: 'act', version, action: 'ok' }), null, '同時に「次へ」を押した');
	assert.notEqual(send(y, { type: 'act', version, action: 'ok' }), null, '2 回目は断る');
	assert.equal(send(z, { type: 'act', version, action: 'ok' }), null);
	assert.equal(table.game.result, null);
	const turn = table.game.hand.turn;
	const action = legalActions(table.game, turn).at(-1);
	assert.equal(send(table.seats[turn].id, { type: 'act', version, action }), '状況が変わりました');
});

test('接続が切れている席だけ、ほかの人が引き継げる', () => {
	const { table, online, send, startGame } = room();
	startGame();
	const id = table.seats[1].id;
	assert.equal(send('d', { type: 'takeover', seat: 1 }), 'その席の人は接続中です');
	online.delete(id);
	assert.equal(send('d', { type: 'takeover', seat: 1 }), null);
	assert.deepEqual([seatOf(table, 'd'), seatOf(table, id)], [1, null]);
	assert.equal(send('d', { type: 'takeover', seat: 5 }), 'すでに席に着いています');
});

test('中止は、接続している参加者の全員が賛成したときだけ', () => {
	const { table, send, startGame } = room();
	startGame();
	const [x, y, z] = table.seats.map((m) => m.id);
	send(x, { type: 'abort', value: true });
	send(y, { type: 'abort', value: true });
	assert.ok(table.game);
	send(z, { type: 'abort', value: false });
	assert.equal(table.aborting, null);
	for (const id of [x, y, z]) send(id, { type: 'abort', value: true });
	assert.deepEqual([table.game, table.history], [null, []]);
	assert.equal(send('d', { type: 'abort', value: true }), '対局は始まっていません');
});

test('対局が終わると成績を残し、部屋に戻る。1段階ずつ画面に送る', () => {
	const { table, sent, send, startGame } = room();
	startGame();
	playUntil(table, send, () => table.game === null);
	assert.equal(table.history.length, 1);
	for (const list of [table.history[0].chips, table.history[0].scores]) assert.equal(list.reduce((a, b) => a + b, 0), 0);
	assert.deepEqual(table.ready, [false, false, false]);
	assert.deepEqual([...new Set(sent)], sent, '同じ番号の状態を 2 回送らない');
	assert.equal(send('a', { type: 'clear' }), null);
	assert.deepEqual(table.history, []);
});
