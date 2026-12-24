import assert from 'node:assert/strict';
import { test } from 'node:test';
import { legalActions } from '../game.js';
import { createTable, handle, seatOf, tableView, tidySeats } from '../table.js';

const MINUTE = 60 * 1000;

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
		for (const id of ['a', 'b', 'c']) send(id, { type: 'ready', value: true, rule: table.rule });
		return table;
	};
	/** 接続の状態を卓に反映する。now は経過した時間 */
	const tidy = (now) => tidySeats(table, now, context.isOnline);
	const view = (id) => tableView(table, { id, name: id }, context.isOnline);
	return { table, online, sent, send, startGame, tidy, view };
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
	const { table, online, send, tidy } = room();
	for (const id of ['a', 'b', 'c']) send(id, { type: 'join' });
	send('a', { type: 'ready', value: true });
	online.delete('a');
	assert.equal(tidy(0), true);
	assert.deepEqual(table.ready, [false, false, false]);
	assert.equal(send('d', { type: 'join' }), null);
	assert.deepEqual([seatOf(table, 'a'), seatOf(table, 'd')], [null, 0]);
});

test('対局前に接続が切れた人の席は、5分戻らなければ空く', () => {
	const { table, online, send, tidy } = room();
	const seated = () => table.seats.map((m) => m?.id ?? null);
	for (const id of ['a', 'b']) send(id, { type: 'join' });
	assert.equal(tidy(0), false, '全員つながっていれば、何も変わらない');
	online.delete('a');
	online.delete('b');
	assert.equal(tidy(0), true);
	online.add('b');
	tidy(MINUTE);
	online.delete('b');
	tidy(2 * MINUTE);
	assert.equal(tidy(5 * MINUTE - 1), false);
	assert.deepEqual(seated(), ['a', 'b', null]);
	assert.equal(tidy(5 * MINUTE), true);
	assert.deepEqual(seated(), [null, 'b', null], '一度戻った人は、切れ直したときから数える');
	tidy(7 * MINUTE);
	assert.deepEqual(seated(), [null, null, null]);
});

test('切断中の人は、部屋にいる人なら誰でも席から外せる。外された人も座り直せる', () => {
	const { table, online, send, startGame } = room();
	for (const id of ['a', 'b']) send(id, { type: 'join' });
	assert.equal(send('d', { type: 'remove', seat: 0 }), 'その席の人は接続中です');
	online.delete('a');
	for (const seat of [undefined, null, -1, 3, 0.5, '0']) {
		assert.equal(send('d', { type: 'remove', seat }), 'その席はありません');
	}
	assert.equal(send('d', { type: 'remove', seat: 0 }), null);
	assert.deepEqual([seatOf(table, 'a'), seatOf(table, 'b')], [null, 1]);
	assert.equal(send('d', { type: 'remove', seat: 0 }), null, 'もう空いていれば何もしない');
	online.add('a');
	startGame();
	online.delete('a');
	assert.equal(send('d', { type: 'remove', seat: seatOf(table, 'a') }), '対局中です');
});

test('対局中に切れた人の席は残し、戻らないことだけを知らせる。対局が終わったら空ける', () => {
	const { table, online, send, startGame, tidy, view } = room();
	startGame();
	const [x, y, z] = table.seats.map((m) => m.id);
	const third = () => view(x).seats[2];
	online.delete(z);
	tidy(0);
	assert.deepEqual([third().online, third().away], [false, false]);
	tidy(MINUTE);
	assert.equal(third().away, true);
	tidy(60 * MINUTE);
	assert.equal(seatOf(table, z), 2);
	online.add(z);
	tidy(61 * MINUTE);
	assert.deepEqual([third().online, third().away], [true, false]);

	online.delete(z);
	for (const id of [x, y]) send(id, { type: 'abort', value: true });
	assert.equal(table.game, null);
	assert.deepEqual([seatOf(table, x), seatOf(table, y), seatOf(table, z)], [0, 1, null]);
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

test('返事を待っている間に相手の接続が切れたら、もう一度送れば中止できる', () => {
	const { table, online, send, startGame } = room();
	startGame();
	const [x, y, z] = table.seats.map((m) => m.id);
	send(x, { type: 'abort', value: true });
	online.delete(y);
	online.delete(z);
	assert.ok(table.game);
	send(x, { type: 'abort', value: true });
	assert.equal(table.game, null);
});

test('見ている人が対局を終わらせられるのは、参加者が誰もつながっていないときだけ', () => {
	const { table, online, send, startGame } = room();
	startGame();
	const [x, y, z] = table.seats.map((m) => m.id);
	online.delete(x);
	online.delete(y);
	assert.equal(send('d', { type: 'abort', value: true }), '席に着いていません');
	online.delete(z);
	assert.equal(send('d', { type: 'abort', value: true }), null);
	assert.deepEqual([table.game, table.seats, table.history], [null, [null, null, null], []]);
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

test('打つゲームは誰でも選べて、変えると全員が準備し直す。対局中は変えられない', () => {
	const { table, online, send, startGame, view } = room();
	assert.equal(view('a').rule, 'gotou');
	for (const id of ['a', 'b', 'c']) send(id, { type: 'join' });
	for (const id of ['a', 'b']) send(id, { type: 'ready', value: true });
	assert.equal(send('a', { type: 'rule', rule: 'gotou' }), null);
	assert.deepEqual(table.ready, [true, true, false], '同じゲームなら何も変わらない');
	for (const rule of [undefined, null, 1, '', 'toString', '__proto__', ['ragna']]) {
		assert.equal(send('a', { type: 'rule', rule }), 'そのゲームはありません');
	}
	assert.equal(send('d', { type: 'rule', rule: 'ragna' }), null);
	assert.deepEqual([table.ready, view('b').rule], [[false, false, false], 'ragna']);

	// 変わったことに気づかずに押した準備と、ゲームを選べなかった頃の画面からの準備は断る
	for (const rule of ['gotou', undefined]) {
		assert.match(send('a', { type: 'ready', value: true, rule }), /^打つゲームはラグナ麻雀です/);
	}
	assert.deepEqual(table.ready, [false, false, false]);

	startGame();
	assert.deepEqual([table.game.rule, table.game.points], ['ragna', [45000, 45000, 45000]]);
	assert.equal(send('a', { type: 'rule', rule: 'gotou' }), '対局中です');
	online.clear();
	send('d', { type: 'abort', value: true });
	assert.equal(view('d').rule, 'ragna', '次も同じゲームになる');
});

test('成績はゲームごとに50件まで残し、消すのもゲームごと', () => {
	const { table, send, startGame, view } = room();
	const entry = { at: 1, names: ['あ', 'い', 'う'], order: [0, 1, 2], points: [1, 2, 3], scores: [1, 0, -1], chips: [0, 0, 0] };
	table.history = [...Array.from({ length: 50 }, (_, at) => ({ ...entry, at })), { ...entry, rule: 'ragna' }];
	const count = (rule) => view('a').history.filter((h) => h.rule === rule).length;
	assert.deepEqual([count('gotou'), count('ragna')], [50, 1], 'ゲームの名前がない成績は、五等サンマのもの');

	send('a', { type: 'rule', rule: 'ragna' });
	startGame();
	playUntil(table, send, () => table.game === null);
	assert.deepEqual([count('gotou'), count('ragna')], [50, 2]);
	assert.equal(table.history.at(-1).scores.reduce((a, b) => a + b, 0), 0);

	send('a', { type: 'rule', rule: 'gotou' });
	startGame();
	playUntil(table, send, () => table.game === null);
	assert.deepEqual([count('gotou'), count('ragna'), view('a').history[0].at], [50, 2, 1], '一番古いものから消える');

	assert.equal(send('a', { type: 'clear', rule: 'ragna' }), null);
	assert.deepEqual([count('gotou'), count('ragna')], [50, 0]);
});

test('ゲームを選べるようになる前に保存した卓も、五等サンマとして続けられる', () => {
	const { table, send, startGame, view } = room();
	startGame();
	delete table.rule;
	delete table.game.rule;
	delete table.game.hand.firstIndicators;
	delete table.game.hand.banned;
	for (const player of table.game.hand.players) delete player.ragna;
	assert.deepEqual([view('a').rule, view('a').game.indicators.length], ['gotou', 2]);
	playUntil(table, send, () => table.game === null);
	assert.deepEqual([view('a').rule, view('a').history[0].rule], ['gotou', 'gotou']);
});
