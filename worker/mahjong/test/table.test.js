import assert from 'node:assert/strict';
import { test } from 'node:test';
import { legalActions } from '../game.js';
import { GAMES } from '../limits.js';
import { createTable, handle, seatOf, tableView, tidySeats } from '../table.js';
import { tiles } from './helpers.js';

const MINUTE = 60 * 1000;

/** 4 人（三人麻雀なら 1 人は観戦）がいる部屋。online に入っている人だけが接続中 */
function room() {
	const table = createTable();
	const online = new Set(['a', 'b', 'c', 'd']);
	const sent = [];
	/** 送るたびの、出来事の名前。対局していなければ null */
	const shown = [];
	const context = {
		random: (n) => Math.floor(Math.random() * n),
		now: 1000,
		isOnline: (id) => online.has(id),
		emit() {
			sent.push(table.version);
			shown.push(table.game?.events.map((e) => e.type) ?? null);
		},
	};
	const send = (id, message) => handle(table, { id, name: id.toUpperCase() }, message, context);
	const view = (id) => tableView(table, { id, name: id }, context.isOnline);
	const ready = (id) => send(id, { type: 'ready', value: true, rule: view(id).rule, jewels: view(id).jewels });
	const startGame = () => {
		const people = ['a', 'b', 'c', 'd'].slice(0, table.seats.length);
		for (const id of people) send(id, { type: 'join' });
		for (const id of people) ready(id);
		return table;
	};
	/** 接続の状態を卓に反映する。now は経過した時間 */
	const tidy = (now) => tidySeats(table, now, context.isOnline);
	return { table, online, sent, shown, send, ready, startGame, tidy, view };
}

/** 名前の人たちが席に着き、残りの席に BOT を入れて始める */
function startWithBots({ table, send, view }, ...people) {
	for (const id of people) send(id, { type: 'join' });
	for (const seat of table.seats.keys()) if (!table.seats[seat]) send(people[0], { type: 'bot', seat });
	const { rule, jewels } = view(people[0]);
	for (const id of people) send(id, { type: 'ready', value: true, rule, jewels });
	assert.ok(table.game);
}

/** 画面が次に送るもの。BOT の番なら見せ終わった知らせで、自分が選ぶところなら適当な操作 */
function answerTo({ version, botTurn, game }) {
	const { actions } = game.me;
	assert.notEqual(botTurn, actions.length > 0, 'BOT の番か、自分が選ぶところのどちらか');
	if (botTurn) return { type: 'next', version };
	return { type: 'act', version, action: actions.find((a) => ['tsumo', 'ron', 'pass'].includes(a)) ?? actions.at(-1) };
}

/** a が BOT と、until が成り立つまで打つ */
function playWithBots({ send, view }, until) {
	for (let i = 0; i < 20000 && !until(); i++) assert.equal(send('a', answerTo(view('a'))), null);
	assert.ok(until());
}

/** 適当に打って、until が成り立つまで進める */
function playUntil(table, send, until) {
	for (let i = 0; i < 20000 && !until(); i++) {
		const seat = [...table.seats.keys()].find((s) => legalActions(table.game, s).length > 0);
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

test('BOTを入れると、1人でも始められる', () => {
	const { table, send, view } = room();
	send('a', { type: 'join' });
	for (const seat of [1, 2]) assert.equal(send('a', { type: 'bot', seat }), null);
	assert.deepEqual(view('a').seats.slice(1), [
		{ name: 'BOT 1', bot: true, online: true, away: false, ready: true },
		{ name: 'BOT 2', bot: true, online: true, away: false, ready: true },
	]);
	send('a', { type: 'ready', value: true });
	assert.ok(table.game);
	assert.deepEqual(table.seats.map((m) => m.id).sort(), ['a', 'bot-1', 'bot-2']);
});

test('BOTを入れられるのは、席に着いている人が、対局前の空席にだけ', () => {
	const { table, send, view } = room();
	assert.equal(send('d', { type: 'bot', seat: 0 }), '先に席に着いてください');
	for (const id of ['a', 'b']) send(id, { type: 'join' });
	for (const seat of [undefined, null, -1, 3, 0.5, '2']) {
		assert.equal(send('a', { type: 'bot', seat }), 'その席はありません');
	}
	assert.equal(send('a', { type: 'bot', seat: 1 }), null, '先に人が座っていたら、何もしない');
	assert.deepEqual(table.seats.map((m) => m?.id ?? null), ['a', 'b', null]);
	startWithBots({ table, send, view }, 'a', 'b');
	assert.equal(send('a', { type: 'bot', seat: 0 }), '対局中です');
});

test('BOTを入れると、ほかの人だけが準備し直す。全員の準備ができていれば、そのまま始まる', () => {
	const { table, send } = room();
	for (const id of ['a', 'b']) {
		send(id, { type: 'join' });
		send(id, { type: 'ready', value: true });
	}
	send('b', { type: 'bot', seat: 2 });
	assert.deepEqual([table.game, table.ready], [null, [false, true, true]]);
	send('a', { type: 'rule', rule: 'ragna' });
	assert.deepEqual(table.ready, [false, false, true], 'ゲームを変えても、BOT は準備できている');

	const solo = room();
	solo.send('a', { type: 'join' });
	solo.send('a', { type: 'ready', value: true });
	solo.send('a', { type: 'bot', seat: 1 });
	assert.equal(solo.table.game, null);
	solo.send('a', { type: 'bot', seat: 2 });
	assert.ok(solo.table.game);
});

test('BOTは、画面から知らせが届くたびに1手だけ打つ', () => {
	const own = room();
	const { table, send, view } = own;
	startWithBots(own, 'a');
	const moves = (seat) => {
		const { discards, nuki, melds } = table.game.hand.players[seat];
		return discards.length + nuki.length + melds.filter((m) => m.type !== 'pon').length;
	};
	for (let count = 0; count < 15; ) {
		const state = view('a');
		const { version, botTurn, game } = state;
		// 見ているだけの人からのものと、番号の違うもの、自分が選ぶところで送ったものでは進まない
		send('d', { type: 'next', version });
		for (const old of [version - 1, undefined]) send('a', { type: 'next', version: old });
		if (!botTurn) send('a', { type: 'next', version });
		assert.equal(table.version, version);

		const before = moves(game.turn);
		send('a', answerTo(state));
		if (!botTurn) continue;
		count++;
		if (!table.game.result) assert.equal(moves(game.turn), before + 1);
	}
});

for (const [rule, name] of Object.entries(GAMES)) {
	test(`BOTが入った対局も最後まで打てて、成績には残らない。続けてもう一度打てる（${name}）`, () => {
		const own = room();
		const { table, send, ready, shown } = own;
		send('a', { type: 'rule', rule });
		startWithBots(own, 'a');
		playWithBots(own, () => table.game === null);
		assert.deepEqual(shown.at(-2), ['final'], '終局の成績は、部屋に戻る前に見せる');
		assert.deepEqual(table.history, []);
		assert.deepEqual(table.seats.map((m, i) => [m.id, table.ready[i]]).sort(), [
			['a', false],
			...['bot-1', 'bot-2', 'bot-3'].slice(0, table.seats.length - 1).map((id) => [id, true]),
		]);
		ready('a');
		assert.ok(table.game);
	});
}

test('BOTが鳴けるのに鳴かなかったことは、画面に伝えない', () => {
	const own = room();
	const { table, send, shown } = own;
	send('a', { type: 'rule', rule: 'ragna' });
	startWithBots(own, 'a');
	let start = shown.length;
	playWithBots(own, () => {
		const isPlaying = table.game && !table.game.result;
		// 何も起きていないのに送るのは、a が自分で「パス」を選んだときだけ
		if (isPlaying) assert.ok(shown.slice(start).filter((events) => events?.length === 0).length <= 1);
		start = shown.length;
		return table.game === null;
	});
});

test('人が誰もいなくなると、BOTも席を立つ。対局中は、戻ってきた人が続きを打てるように残る', () => {
	const { table, online, send, tidy } = room();
	const seated = () => table.seats.map((m) => m?.id ?? null);
	const joinWithBots = () => {
		send('a', { type: 'join' });
		for (const seat of [1, 2]) send('a', { type: 'bot', seat });
		assert.deepEqual(seated(), ['a', 'bot-1', 'bot-2']);
	};
	joinWithBots();
	send('a', { type: 'leave' });
	assert.deepEqual([seated(), table.ready], [[null, null, null], [false, false, false]]);

	joinWithBots();
	online.delete('a');
	assert.equal(tidy(0), true);
	assert.deepEqual(seated(), ['a', 'bot-1', 'bot-2']);
	tidy(5 * MINUTE);
	assert.deepEqual(seated(), [null, null, null]);

	online.add('a');
	joinWithBots();
	send('a', { type: 'ready', value: true });
	online.delete('a');
	tidy(6 * MINUTE);
	tidy(66 * MINUTE);
	assert.deepEqual(seated().sort(), ['a', 'bot-1', 'bot-2']);
	assert.equal(send('d', { type: 'abort', value: true }), null, 'つながっている人がいないので、見ている人が終わらせられる');
	assert.deepEqual([table.game, seated(), table.ready], [null, [null, null, null], [false, false, false]]);
});

test('BOTの席には、対局の前なら後から来た人が座れる。BOTは誰でも外せる', () => {
	const { table, online, send, view } = room();
	const seated = () => table.seats.map((m) => m?.id ?? null);
	for (const id of ['a', 'b']) send(id, { type: 'join' });
	send('a', { type: 'bot', seat: 2 });
	online.delete('a');
	send('c', { type: 'join' });
	assert.deepEqual([seated(), table.ready], [['a', 'b', 'c'], [false, false, false]], '切断中の人より先に、BOT と代わる');
	send('c', { type: 'leave' });
	send('b', { type: 'bot', seat: 2 });
	assert.equal(send('d', { type: 'remove', seat: 2 }), null);
	assert.deepEqual(seated(), ['a', 'b', null]);

	online.add('a');
	startWithBots({ table, send, view }, 'a', 'b');
	const bot = table.seats.findIndex((m) => m.bot);
	assert.notEqual(send('d', { type: 'takeover', seat: bot }), null);
	assert.equal(send('d', { type: 'remove', seat: bot }), '対局中です');
});

test('BOTとの対局は、人が全員賛成すれば中止できる', () => {
	const { table, send, view } = room();
	startWithBots({ table, send, view }, 'a', 'b');
	send('a', { type: 'abort', value: true });
	assert.ok(table.game);
	send('b', { type: 'abort', value: true });
	assert.deepEqual([table.game, table.history], [null, []]);
	assert.equal(table.seats.filter((m) => m?.bot).length, 1);
});

// ---------------------------------------------------------------- 麻雀jewel（4 人）

const JEWELS = { m: 'emerald', p: 'golden', s: 'garnet' };

test('麻雀jewelを選ぶと席が4つになり、ほかのゲームに戻すと3つになる', () => {
	const { table, send, ready, view } = room();
	for (const id of ['a', 'b', 'c']) send(id, { type: 'join' });
	assert.equal(send('d', { type: 'join' }), '満席です');
	assert.equal(send('d', { type: 'rule', rule: 'jewel' }), null);
	assert.deepEqual([table.seats.length, table.ready.length, table.offers.length], [4, 4, 4]);
	assert.equal(send('d', { type: 'join' }), null);
	for (const id of ['a', 'b', 'c']) ready(id);
	assert.equal(table.game, null, '4人そろうまで始まらない');
	// 4 人いると、三人麻雀には変えられない。1 人が席を立てば変えられる
	assert.equal(send('a', { type: 'rule', rule: 'gotou' }), '五等サンマは3人で打ちます。誰かが席を立ってから選んでください');
	assert.equal(table.rule, 'jewel');
	assert.deepEqual(table.ready, [true, true, true, false], '断ったときは、準備もそのまま');
	send('b', { type: 'leave' });
	assert.equal(send('a', { type: 'rule', rule: 'gotou' }), null);
	assert.deepEqual(table.seats.map((m) => m.id), ['a', 'c', 'd']);
	assert.deepEqual([table.ready, table.offers.length], [[false, false, false], 3]);
	assert.equal(view('a').jewels, undefined);
});

test('席を減らすときは、空席、BOTの順になくなり、人は残る', () => {
	const { table, send } = room();
	send('a', { type: 'rule', rule: 'jewel' });
	send('a', { type: 'join' });
	send('b', { type: 'join' });
	for (const seat of [2, 3]) send('a', { type: 'bot', seat });
	assert.deepEqual(table.seats.map((m) => m.id), ['a', 'b', 'bot-1', 'bot-2']);
	send('b', { type: 'rule', rule: 'ragna' });
	assert.deepEqual(table.seats.map((m) => m.id), ['a', 'b', 'bot-1']);
	send('b', { type: 'rule', rule: 'jewel' });
	assert.deepEqual(table.seats.map((m) => m?.id), ['a', 'b', 'bot-1', undefined]);
	send('b', { type: 'rule', rule: 'gotou' });
	assert.deepEqual(table.seats.map((m) => m.id), ['a', 'b', 'bot-1'], '空席が先になくなる');
});

test('宝石は誰でも選べて、変えると全員が準備し直す。違う宝石の画面からの準備は断る', () => {
	const { table, send, ready, view } = room();
	send('a', { type: 'rule', rule: 'jewel' });
	for (const id of ['a', 'b', 'c', 'd']) send(id, { type: 'join' });
	const before = view('a').jewels;
	assert.deepEqual(before, { m: 'lapis', p: 'amethyst', s: 'tourmaline' });
	ready('a');
	assert.equal(send('b', { type: 'jewels', jewels: before }), null);
	assert.equal(table.ready[0], true, '同じ宝石なら、準備はそのまま');
	assert.equal(send('b', { type: 'jewels', jewels: JEWELS }), null);
	assert.deepEqual([view('a').jewels, table.ready], [JEWELS, [false, false, false, false]]);
	const stale = '使う宝石が変わりました。確かめてから、もう一度準備してください';
	assert.equal(send('a', { type: 'ready', value: true, rule: 'jewel', jewels: before }), stale);
	assert.match(send('a', { type: 'ready', value: true, rule: 'jewel' }), /^打つゲームは麻雀jewelです。.*読み込み直し/, '古い画面');
	for (const jewels of [undefined, null, {}, { ...JEWELS, p: 'garnet' }, { ...JEWELS, s: 'toString' }, { m: 'lapis' }]) {
		assert.equal(send('a', { type: 'jewels', jewels }), 'その宝石はありません');
	}
	for (const id of ['a', 'b', 'c', 'd']) assert.equal(ready(id), null);
	assert.deepEqual(table.game.jewels, JEWELS);
	assert.equal(send('a', { type: 'jewels', jewels: before }), '対局中です');
	assert.deepEqual(view('a').game.jewels, JEWELS);
	assert.equal(view('a').game.players.length, 4);
});

test('4人の対局が最後まで進み、成績が残る。見ている人には、誰の手牌も見せない', () => {
	const { table, online, send, startGame, view } = room();
	online.add('e');
	send('a', { type: 'rule', rule: 'jewel' });
	send('a', { type: 'jewels', jewels: JEWELS });
	startGame();
	assert.ok(table.game);
	assert.deepEqual(view('e').game.players.map((p) => p.tiles), [undefined, undefined, undefined, undefined]);
	assert.equal(view('e').game.me, null);
	playUntil(table, send, () => table.game === null);
	assert.equal(table.history.length, 1);
	const [{ rule, names, points, scores }] = table.history;
	assert.deepEqual([rule, names.length, points.length], ['jewel', 4, 4]);
	assert.equal(points.reduce((a, b) => a + b), 100000);
	assert.equal(scores.reduce((a, b) => a + b), 0);
	assert.deepEqual([table.seats.length, table.rule], [4, 'jewel'], '終わった後も、同じゲームを続けて打てる');
});

/** 席 turn の人が、カーネリアンの入った手でツモアガれる局面にする */
function drawWithCarnelian(table, turn) {
	const { game } = table;
	const [drawn, ...held] = tiles('5s234m4c6p678p34s99s', { rule: 'jewel', jewels: game.jewels });
	Object.assign(game.hand, { turn, calls: 1 });
	for (const player of game.hand.players) player.drawn = null;
	Object.assign(game.hand.players[turn], { tiles: held, drawn });
	table.version++;
}

test('カーネリアンの使い方は、アガった人だけが選べる。選び方ごとの点数と祝儀を、その人にだけ送る', () => {
	const { table, send, startGame, view } = room();
	send('a', { type: 'rule', rule: 'jewel' });
	send('a', { type: 'jewels', jewels: { ...JEWELS, p: 'carnelian' } });
	startGame();
	drawWithCarnelian(table, 2);
	const [me, other] = [table.seats[2].id, table.seats[3].id];
	assert.equal(send(me, { type: 'act', version: table.version, action: 'tsumo' }), null);
	assert.deepEqual(view(other).game.choosing, [2]);
	assert.equal(view(other).game.players[2].tiles.length, 13, 'アガったので、手牌を見せる');
	const { choices } = view(me).game.me;
	assert.deepEqual(choices.map((c) => [c.carnelian, c.carnelians]), [[0, 1], [1, 1]]);
	assert.ok(choices[0].points > choices[1].points && choices[0].chipTotal < choices[1].chipTotal);
	assert.deepEqual([view(other).game.me.actions, view(other).game.me.choices], [[], []]);
	assert.equal(send(other, { type: 'act', version: table.version, action: 'carnelian:1' }), 'その操作はできません');
	assert.equal(send(me, { type: 'act', version: table.version, action: 'carnelian:1' }), null);
	const [win] = table.game.result.wins;
	assert.deepEqual([win.carnelian, win.points, win.chipTotal], [1, choices[1].points, choices[1].chipTotal]);
});

test('BOTは、カーネリアンの使い方もすぐに選ぶ', () => {
	const { table, send, view } = room();
	send('a', { type: 'rule', rule: 'jewel' });
	send('a', { type: 'jewels', jewels: { ...JEWELS, p: 'carnelian' } });
	startWithBots({ table, send, view }, 'a');
	drawWithCarnelian(
		table,
		table.seats.findIndex((m) => m.bot),
	);
	assert.equal(send('a', { type: 'next', version: table.version }), null);
	assert.equal(table.game.result.type, 'win');
});
