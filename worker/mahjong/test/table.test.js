import assert from 'node:assert/strict';
import { test } from 'node:test';
import { legalActions } from '../game.js';
import { GAMES } from '../limits.js';
import { createTable, handle, seatOf, tableView, tidySeats } from '../table.js';

const MINUTE = 60 * 1000;

/** 3 人（と観戦の 1 人）がいる部屋。online に入っている人だけが接続中 */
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
	const startGame = () => {
		for (const id of ['a', 'b', 'c']) send(id, { type: 'join' });
		for (const id of ['a', 'b', 'c']) send(id, { type: 'ready', value: true, rule: table.rule });
		return table;
	};
	/** 接続の状態を卓に反映する。now は経過した時間 */
	const tidy = (now) => tidySeats(table, now, context.isOnline);
	const view = (id) => tableView(table, { id, name: id }, context.isOnline);
	return { table, online, sent, shown, send, startGame, tidy, view };
}

/** 名前の人たちが席に着き、残りの席に BOT を入れて始める */
function startWithBots({ table, send }, ...people) {
	for (const id of people) send(id, { type: 'join' });
	for (const seat of [0, 1, 2]) if (!table.seats[seat]) send(people[0], { type: 'bot', seat });
	for (const id of people) send(id, { type: 'ready', value: true, rule: table.rule });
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
	const { table, send } = room();
	assert.equal(send('d', { type: 'bot', seat: 0 }), '先に席に着いてください');
	for (const id of ['a', 'b']) send(id, { type: 'join' });
	for (const seat of [undefined, null, -1, 3, 0.5, '2']) {
		assert.equal(send('a', { type: 'bot', seat }), 'その席はありません');
	}
	assert.equal(send('a', { type: 'bot', seat: 1 }), null, '先に人が座っていたら、何もしない');
	assert.deepEqual(table.seats.map((m) => m?.id ?? null), ['a', 'b', null]);
	startWithBots({ table, send }, 'a', 'b');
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
		const { table, send, shown } = own;
		send('a', { type: 'rule', rule });
		startWithBots(own, 'a');
		playWithBots(own, () => table.game === null);
		assert.deepEqual(shown.at(-2), ['final'], '終局の成績は、部屋に戻る前に見せる');
		assert.deepEqual(table.history, []);
		assert.deepEqual(table.seats.map((m, i) => [m.id, table.ready[i]]).sort(), [
			['a', false],
			['bot-1', true],
			['bot-2', true],
		]);
		send('a', { type: 'ready', value: true, rule });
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
	const { table, online, send } = room();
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
	startWithBots({ table, send }, 'a', 'b');
	const bot = table.seats.findIndex((m) => m.bot);
	assert.notEqual(send('d', { type: 'takeover', seat: bot }), null);
	assert.equal(send('d', { type: 'remove', seat: bot }), '対局中です');
});

test('BOTとの対局は、人が全員賛成すれば中止できる', () => {
	const { table, send } = room();
	startWithBots({ table, send }, 'a', 'b');
	send('a', { type: 'abort', value: true });
	assert.ok(table.game);
	send('b', { type: 'abort', value: true });
	assert.deepEqual([table.game, table.history], [null, []]);
	assert.equal(table.seats.filter((m) => m?.bot).length, 1);
});
