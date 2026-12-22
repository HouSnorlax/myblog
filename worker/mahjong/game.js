// 五等サンマの対局の進行。
//
// 対局の状態は JSON にできる 1 つのオブジェクト（game）で、ここにある関数がそれを書き換える。
// 通信や保存、時刻は扱わない（worker/mahjong/table.js と room.js の仕事）。乱数は random(n)（0 以上 n 未満の整数）を受け取る。
//
// 流れ
//   createGame → (legalActions で選べる操作を出し、act で 1 つ実行する。続きが自動で決まる間は advance を呼ぶ) → game.final
// 席は 0・1・2 で、0 が起家。東場と南場で合わせて 6 局

import {
	EAST,
	NORTH,
	POCCHI,
	SOUTH,
	SPRING,
	SUMMER,
	TILE_COUNT,
	WINTER,
	doraOf,
	isFive,
	isGold,
	isRed,
	isSeason,
	isYaochu,
	kindOf,
	neighborsOf,
} from './tiles.js';
import { countKinds, isThirteenOrphans, isWinningShape, waitsOf } from './hand.js';
import { evaluate, ronPoints, tsumoPoints } from './score.js';
import { findPatterns } from './river.js';
import { START_POINTS, settleGame } from './final.js';

export const SEATS = [0, 1, 2];
const RIICHI_POINTS = 1000;
const LAST_ROUND = 5;
const NOTEN_POINTS = 2000;
const HONBA_RON = 2000;
const HONBA_TSUMO = 1000;
const GOLD_CHIPS = 2;
/** 四北四華。ロンでも全員からもらう */
const FOUR_NORTHS_FOUR_SEASONS_CHIPS = 100;
/** アリスとチューリップの、当たり 1 枚の祝儀 */
const ALICE_CHIPS = 2;
const TULIP_CHIPS = 1;
const MAX_KANS = 4;

// 山の並び。2 枚ずつ重ねた「山」を、後ろ（配牌を取り始めた側の反対）から 0・1・2… と数える。
//   0〜5   抜いた牌と槓の補充（12 枚）
//   6・7   最初からめくるドラ表示牌（上）と裏ドラ表示牌（下）
//   8〜11  槓をするたびに、ここへドラ表示牌が 1 つずつ増える
// 残りは全部ツモる。槓が入ると、ツモれるのはその分手前まで
const FIRST_DORA_STACK = 6;
const FIRST_KAN_STACK = 8;
const upperOf = (stack) => TILE_COUNT - stack * 2 - 2;
const lowerOf = (stack) => TILE_COUNT - stack * 2 - 1;

const next = (seat) => (seat + 1) % 3;

export const dealerOf = (game) => game.round % 3;
export const roundWindOf = (game) => (game.round < 3 ? EAST : SOUTH);
/** 自風。東・南・西（北家はいない） */
export const seatWindOf = (game, seat) => EAST + ((seat - dealerOf(game) + 3) % 3);

/** まだツモれる牌の数 */
export const remainingOf = (hand) => upperOf(FIRST_KAN_STACK + hand.kans) + 2 - hand.pos;

/** めくれているドラ表示牌 */
export const indicatorsOf = (hand) =>
	Array.from({ length: 2 + hand.kans }, (_, i) => hand.wall[upperOf(FIRST_DORA_STACK + i)]);

const removeOne = (list, value) => {
	const index = list.indexOf(value);
	if (index === -1) throw new Error(`tile ${value} is not here`);
	list.splice(index, 1);
};

/** 手の内のすべて（ツモった牌を含む） */
const heldBy = (player) => (player.drawn === null ? player.tiles : [...player.tiles, player.drawn]);
const isOpen = (meld) => meld.type !== 'ankan';
/** 今の待ち（ツモった牌は含めない） */
export const currentWaits = (player) => waitsOf(countKinds(player.tiles), player.melds);

/**
 * @param {(n: number) => number} random
 * @returns {number[]}
 */
function shuffledWall(random) {
	const wall = Array.from({ length: TILE_COUNT }, (_, id) => id);
	for (let i = wall.length - 1; i > 0; i--) {
		const j = random(i + 1);
		[wall[i], wall[j]] = [wall[j], wall[i]];
	}
	return wall;
}

/**
 * 新しい対局を始める
 * @param {(n: number) => number} random
 * @param {number[]} [wall] テスト用に山を決めるとき
 */
export function createGame(random, wall) {
	const game = {
		round: 0,
		honba: 0,
		sticks: 0,
		points: SEATS.map(() => START_POINTS),
		chips: SEATS.map(() => 0),
		/** まだ一度もアガっていないか */
		yakitori: SEATS.map(() => true),
		hand: null,
		result: null,
		final: null,
		/** 画面に知らせる出来事。送ったら空にする */
		events: [],
	};
	deal(game, random, wall);
	return game;
}

function deal(game, random, wall = shuffledWall(random)) {
	const dealer = dealerOf(game);
	game.result = null;
	const hand = {
		wall,
		pos: 0,
		kans: 0,
		/** 補充に使った枚数 */
		supplied: 0,
		turn: dealer,
		/** 'draw' 次の人がツモる / 'turn' ツモった（鳴いた）人の番 / 'call' 鳴きやロンの返事待ち */
		state: 'draw',
		/** 鳴きと槓の回数。0 のうちは天和・地和・ダブルリーチがある */
		calls: 0,
		/** 直前の補充が槓によるものか（嶺上開花） */
		rinshan: false,
		call: null,
		/** リーチを宣言して、その牌が通るのを待っている席 */
		declaring: null,
		/** 一番新しい捨て牌（画面で目立たせる） */
		last: null,
		players: SEATS.map(() => ({
			tiles: [],
			drawn: null,
			melds: [],
			nuki: [],
			seasons: [],
			/** 河に見えている牌（鳴かれた牌は除く） */
			river: [],
			/** 捨てたすべての牌（フリテンと流し役満の判定用） */
			discards: [],
			riichi: 0,
			ippatsu: false,
			/** 見逃しによるフリテン。次のツモまで（リーチ後はその局の最後まで） */
			missed: false,
			/** リーチを宣言した牌が鳴かれたので、次の捨て牌を横に向ける */
			markNext: false,
		})),
	};
	game.hand = hand;
	for (let i = 0; i < 3; i++) {
		const player = hand.players[(dealer + i) % 3];
		player.tiles = sortTiles(hand.wall.slice(hand.pos, hand.pos + 13));
		hand.pos += 13;
	}
	// 配られた季節牌は、親から順に、最初のツモの前に抜く
	for (let i = 0; i < 3; i++) pullSeasons(game, (dealer + i) % 3);
}

const sortTiles = (ids) => [...ids].sort((a, b) => a - b);

/** 補充の牌を 1 枚取る（北・季節牌を抜いたときと、槓をしたとき） */
function supply(hand) {
	const stack = Math.floor(hand.supplied / 2);
	const position = hand.supplied % 2 === 0 ? upperOf(stack) : lowerOf(stack);
	hand.supplied++;
	return hand.wall[position];
}

/**
 * 季節牌を抜いて補充する。続けて引いたときも抜く。
 * 春を抜くと、抜いている季節牌の数だけ祝儀がもらえる。その後に抜いた季節牌も 1 枚ずつもらえるので、
 * 順番で合計は変わらないが、1 度にまとめて見せられるように春を最後に抜く
 */
function pullSeasons(game, seat) {
	const { hand } = game;
	const player = hand.players[seat];
	for (;;) {
		const seasons = heldBy(player)
			.filter((id) => isSeason(kindOf(id)))
			.sort((a, b) => (kindOf(a) === SPRING ? 1 : 0) - (kindOf(b) === SPRING ? 1 : 0) || a - b);
		if (seasons.length === 0) return;
		const id = seasons[0];
		const replacement = supply(hand);
		if (id === player.drawn) {
			player.drawn = replacement;
		} else {
			removeOne(player.tiles, id);
			player.tiles = sortTiles([...player.tiles, replacement]);
		}
		const hadSpring = player.seasons.some((s) => kindOf(s) === SPRING);
		player.seasons.push(id);
		const chips = kindOf(id) === SPRING ? player.seasons.length : hadSpring ? 1 : 0;
		if (chips > 0) payChips(game.chips, seat, chips, null);
		game.events.push({ type: 'season', seat, id, chips });
	}
}

/**
 * 祝儀を動かす。from が null なら全員から（ツモなど）、席の番号ならその人だけから（ロン）
 */
function payChips(chips, seat, count, from) {
	for (const other of SEATS) {
		if (other === seat || (from !== null && other !== from)) continue;
		chips[other] -= count;
		chips[seat] += count;
	}
}

// ---------------------------------------------------------------- 選べる操作

/**
 * その席が今できる操作。空なら待つだけ。
 * 'discard:<id>' 'riichi:<id>' 'tsumo' 'nuki' 'ankan:<kind>' 'kakan:<kind>'
 * 'ron' 'pon:<id>,<id>' 'kan' 'pass' 'roll' 'ok' 'stop'
 * @returns {string[]}
 */
export function legalActions(game, seat) {
	if (game.final || !SEATS.includes(seat)) return [];
	if (game.result) return resultActions(game, seat);
	const { hand } = game;
	if (hand.state === 'call') return hand.call.replies[seat] === undefined ? (hand.call.options[seat] ?? []) : [];
	if (hand.state !== 'turn' || hand.turn !== seat) return [];
	return turnActions(game, seat);
}

function resultActions(game, seat) {
	const { result } = game;
	const roll = result.rolls.find((r) => !r.done);
	if (roll) return roll.seat === seat ? ['roll'] : [];
	if (result.ok[seat]) return [];
	return result.canStop === seat ? ['ok', 'stop'] : ['ok'];
}

const canKan = (hand) => hand.kans < MAX_KANS && remainingOf(hand) >= 2;

function turnActions(game, seat) {
	const { hand } = game;
	const player = hand.players[seat];
	const held = heldBy(player);
	const actions = [];
	const drew = player.drawn !== null;
	if (drew && tsumoReadings(game, seat).length > 0) actions.push('tsumo');

	if (player.riichi) {
		// リーチ後に選べるのは、引いた牌のことだけ
		const kind = kindOf(player.drawn);
		if (kind === NORTH) return [...actions, 'nuki'];
		if (canKan(hand) && keepsWaitsWithAnkan(player, kind)) actions.push(`ankan:${kind}`);
		return [...actions, `discard:${player.drawn}`];
	}

	if (drew) {
		if (held.some((id) => kindOf(id) === NORTH)) actions.push('nuki');
		if (canKan(hand)) {
			const counts = countKinds(held);
			counts.forEach((n, kind) => {
				if (n === 4 && kind !== NORTH) actions.push(`ankan:${kind}`);
			});
			for (const meld of player.melds) {
				if (meld.type === 'pon' && counts[meld.kind] > 0) actions.push(`kakan:${meld.kind}`);
			}
		}
	}
	// 北は切れない（抜くだけ）
	const discardable = held.filter((id) => kindOf(id) !== NORTH);
	// 鳴いた後に手の内が北だけになったら、切る牌がないので抜けるようにする
	if (!drew && discardable.length === 0) actions.push('nuki');
	if (canRiichi(game, seat)) {
		for (const id of discardable) {
			const rest = held.filter((t) => t !== id);
			if (waitsOf(countKinds(rest), player.melds).length > 0) actions.push(`riichi:${id}`);
		}
	}
	for (const id of discardable) actions.push(`discard:${id}`);
	return actions;
}

/** 門前で、供託の 1000 点があり、次のツモが残っていること */
function canRiichi(game, seat) {
	const { hand } = game;
	const player = hand.players[seat];
	return (
		player.drawn !== null &&
		!player.melds.some(isOpen) &&
		game.points[seat] >= RIICHI_POINTS &&
		remainingOf(hand) >= SEATS.length
	);
}

/** リーチ後の暗槓。引いた牌でする槓で、待ちが変わらないときだけできる */
function keepsWaitsWithAnkan(player, kind) {
	const same = player.tiles.filter((id) => kindOf(id) === kind);
	if (same.length !== 3) return false;
	const rest = player.tiles.filter((id) => kindOf(id) !== kind);
	const after = waitsOf(countKinds(rest), [...player.melds, { type: 'ankan', kind, tiles: [...same, player.drawn] }]);
	const before = currentWaits(player);
	return after.length === before.length && after.every((k, i) => k === before[i]);
}

/** 捨て牌に対して、ほかの人ができること。何もできない人は含まない */
function discardOptions(game, from, id) {
	const { hand } = game;
	const kind = kindOf(id);
	const canCall = remainingOf(hand) > 0;
	const options = {};
	for (let seat = next(from); seat !== from; seat = next(seat)) {
		const player = hand.players[seat];
		const own = [];
		if (canRon(game, seat, id)) own.push('ron');
		if (canCall && !player.riichi) {
			const same = player.tiles.filter((t) => kindOf(t) === kind);
			if (same.length >= 2) own.push(...ponChoices(same));
			if (same.length === 3 && canKan(hand)) own.push('kan');
		}
		if (own.length > 0) options[seat] = [...own, 'pass'];
	}
	return options;
}

/** ポンに使う 2 枚の選び方。5 は、赤と金の組み合わせが違うものだけを分ける */
function ponChoices(same) {
	const color = (id) => (isRed(id) ? 'r' : isGold(id) ? 'g' : '-');
	const choices = new Map();
	for (let i = 0; i < same.length; i++) {
		for (let j = i + 1; j < same.length; j++) {
			const key = [color(same[i]), color(same[j])].sort().join('');
			if (!choices.has(key)) choices.set(key, `pon:${same[i]},${same[j]}`);
		}
	}
	return [...choices.values()];
}

export function isFuriten(player, waits) {
	return player.missed || player.discards.some((d) => waits.includes(kindOf(d.id)));
}

/** @param {'discard' | 'kakan' | 'ankan' | 'nuki'} [by] 牌が出た理由 */
function canRon(game, seat, id, by = 'discard') {
	const player = game.hand.players[seat];
	const kind = kindOf(id);
	const counts = countKinds([...player.tiles, id]);
	if (!isWinningShape(counts, player.melds)) return false;
	// 暗槓の牌でアガれるのは国士無双だけ
	if (by === 'ankan' && !(player.melds.length === 0 && isThirteenOrphans(counts))) return false;
	const waits = currentWaits(player);
	if (!waits.includes(kind) || isFuriten(player, waits)) return false;
	return evaluate(winContext(game, seat, { kind, id, from: game.hand.turn, by, ura: [] })) !== null;
}

/** ツモった牌の読み方。白ポッチはリーチ後ならどの待ちとしても読める。空ならアガれない */
function tsumoReadings(game, seat) {
	const player = game.hand.players[seat];
	const waits = currentWaits(player);
	if (waits.length === 0) return [];
	const kind = kindOf(player.drawn);
	const kinds = player.riichi && player.drawn === POCCHI ? waits : waits.filter((k) => k === kind);
	return kinds.filter(
		(k) => evaluate(winContext(game, seat, { kind: k, id: player.drawn, from: null, by: 'tsumo', ura: [] })) !== null,
	);
}

// ---------------------------------------------------------------- 操作を実行する

/**
 * 操作を 1 つ実行する。できない操作なら何もせず false
 * @param {(n: number) => number} random
 */
export function act(game, seat, action, random) {
	if (!legalActions(game, seat).includes(action)) return false;
	const [name, value] = action.split(':');
	if (game.result) actOnResult(game, seat, name, random);
	else if (game.hand.state === 'call') reply(game, seat, action);
	else actOnTurn(game, seat, name, value);
	return true;
}

/**
 * 人の操作を待たずに決まる続きを 1 つだけ進める。進めたら true。
 * 1 つずつ画面に見せられるように、呼ぶ側で繰り返す
 */
export function advance(game) {
	if (game.final || game.result) return false;
	const { hand } = game;
	if (hand.state === 'draw') {
		if (remainingOf(hand) === 0) endInDraw(game);
		else draw(game, hand.turn);
		return true;
	}
	// リーチした人は、アガリや槓を選べるとき以外は自動で切る（北は自動で抜く）
	if (hand.state === 'turn' && hand.players[hand.turn].riichi) {
		const actions = turnActions(game, hand.turn);
		if (actions.length === 1) {
			const [name, value] = actions[0].split(':');
			actOnTurn(game, hand.turn, name, value);
			return true;
		}
	}
	return false;
}

function draw(game, seat) {
	const { hand } = game;
	const player = hand.players[seat];
	player.drawn = hand.wall[hand.pos];
	hand.pos++;
	hand.turn = seat;
	hand.state = 'turn';
	hand.rinshan = false;
	if (!player.riichi) player.missed = false;
	game.events.push({ type: 'draw', seat });
	pullSeasons(game, seat);
}

function actOnTurn(game, seat, name, value) {
	const { hand } = game;
	const player = hand.players[seat];
	switch (name) {
		case 'tsumo':
			endInWin(game, [{ seat, from: null, id: player.drawn, by: 'tsumo' }]);
			return;
		case 'nuki': {
			const drew = player.drawn !== null && kindOf(player.drawn) === NORTH;
			const id = drew ? player.drawn : player.tiles.find((t) => kindOf(t) === NORTH);
			takeFromHand(player, [id]);
			player.nuki.push(id);
			game.events.push({ type: 'nuki', seat, id });
			askRon(game, seat, id, 'nuki');
			return;
		}
		case 'ankan': {
			const kind = Number(value);
			const tiles = heldBy(player).filter((id) => kindOf(id) === kind);
			takeFromHand(player, tiles);
			player.melds.push({ type: 'ankan', kind, tiles: sortTiles(tiles) });
			game.events.push({ type: 'kan', seat, id: tiles[0] });
			askRon(game, seat, tiles[0], 'ankan');
			return;
		}
		case 'kakan': {
			const kind = Number(value);
			const id = heldBy(player).find((t) => kindOf(t) === kind);
			takeFromHand(player, [id]);
			const meld = player.melds.find((m) => m.type === 'pon' && m.kind === kind);
			meld.type = 'kakan';
			meld.tiles.push(id);
			game.events.push({ type: 'kan', seat, id });
			askRon(game, seat, id, 'kakan');
			return;
		}
		case 'riichi':
			hand.declaring = seat;
			discard(game, seat, Number(value));
			return;
		default:
			discard(game, seat, Number(value));
	}
}

/** 手の内から牌を取り出す。残ったツモ牌は手の内に入れる */
function takeFromHand(player, ids) {
	const rest = heldBy(player);
	for (const id of ids) removeOne(rest, id);
	player.tiles = sortTiles(rest);
	player.drawn = null;
}

function discard(game, seat, id) {
	const { hand } = game;
	const player = hand.players[seat];
	const tsumogiri = id === player.drawn;
	const afterRiichi = player.riichi > 0;
	const declares = hand.declaring === seat;
	takeFromHand(player, [id]);
	player.ippatsu = false;
	player.river.push({ id, tsumogiri, riichi: declares || player.markNext });
	player.markNext = false;
	player.discards.push({ id, called: false });
	hand.last = id;
	game.events.push({ type: 'discard', seat, id, riichi: declares });

	if (afterRiichi) {
		const patterns = findPatterns(player.river.map((t) => kindOf(t.id)));
		payPatterns(game, seat, patterns, 'river');
	}

	const options = discardOptions(game, seat, id);
	if (Object.keys(options).length > 0) {
		hand.state = 'call';
		hand.call = { by: 'discard', seat, id, options, replies: {} };
	} else {
		passed(game, seat, id);
	}
}

/** 河遊びの祝儀は、その場で全員からもらう */
function payPatterns(game, seat, patterns, place) {
	for (const { name, chips, cells } of patterns) {
		payChips(game.chips, seat, chips, null);
		game.events.push({ type: 'pattern', seat, name, chips, cells, place });
	}
}

/** 槓や北抜きに、ロンできる人がいれば返事を待つ。いなければそのまま続ける */
function askRon(game, seat, id, by) {
	const { hand } = game;
	const options = {};
	for (let other = next(seat); other !== seat; other = next(other)) {
		if (canRon(game, other, id, by)) options[other] = ['ron', 'pass'];
	}
	if (Object.keys(options).length > 0) {
		hand.state = 'call';
		hand.call = { by, seat, id, options, replies: {} };
	} else {
		continueAfterCall(game, { by, seat, id });
	}
}

function reply(game, seat, action) {
	const { hand } = game;
	const { call } = hand;
	call.replies[seat] = action;
	const waiting = Object.keys(call.options).filter((s) => call.replies[s] === undefined);
	// ロンできる人がまだ決めていなければ待つ（2 人ともロンならダブロン）
	if (waiting.some((s) => call.options[s].includes('ron'))) return;
	const order = [next(call.seat), next(next(call.seat))];
	const winners = order.filter((s) => call.replies[s] === 'ron');
	if (winners.length > 0) {
		hand.state = 'done';
		if (call.by === 'discard') {
			hand.players[call.seat].river.pop();
			hand.declaring = null;
		}
		endInWin(
			game,
			winners.map((s) => ({ seat: s, from: call.seat, id: call.id, by: call.by })),
		);
		return;
	}
	if (waiting.length > 0) return;
	const caller = order.find((s) => call.replies[s] !== undefined && call.replies[s] !== 'pass');
	hand.call = null;
	if (caller === undefined) continueAfterCall(game, call);
	else takeDiscard(game, caller, call);
}

function continueAfterCall(game, { by, seat, id }) {
	if (by === 'discard') {
		passed(game, seat, id);
		return;
	}
	markMissed(game, seat, id, by);
	const player = game.hand.players[seat];
	if (by === 'nuki') {
		// 北を抜いても一発は消えず、補充した牌は普通のツモと同じに扱う
		player.drawn = supply(game.hand);
		game.hand.state = 'turn';
		pullSeasons(game, seat);
	} else {
		finishKan(game, seat);
	}
}

/** 捨て牌が誰にも取られなかった。リーチが成立し、次の人がツモる */
function passed(game, seat, id) {
	const { hand } = game;
	acceptRiichi(game);
	markMissed(game, seat, id, 'discard');
	hand.turn = next(seat);
	hand.state = 'draw';
}

function acceptRiichi(game) {
	const { hand } = game;
	const seat = hand.declaring;
	if (seat === null) return;
	hand.declaring = null;
	const player = hand.players[seat];
	// 誰も鳴かないうちの、最初の捨て牌でのリーチはダブルリーチ
	player.riichi = player.discards.length === 1 && hand.calls === 0 ? 2 : 1;
	player.ippatsu = true;
	game.points[seat] -= RIICHI_POINTS;
	game.sticks++;
	game.events.push({ type: 'riichi', seat });
}

/** 出たアガり牌を取らなかった人は、次のツモまで（リーチ後は最後まで）ロンできない */
function markMissed(game, from, id, by) {
	for (const seat of SEATS) {
		if (seat === from) continue;
		const player = game.hand.players[seat];
		if (player.missed) continue;
		if (by === 'ankan' && !isThirteenOrphans(countKinds([...player.tiles, id]))) continue;
		if (currentWaits(player).includes(kindOf(id))) player.missed = true;
	}
}

function takeDiscard(game, seat, call) {
	const { hand } = game;
	const { id, seat: from } = call;
	const kind = kindOf(id);
	const player = hand.players[seat];
	const discarder = hand.players[from];
	// 宣言牌が鳴かれても、リーチは成立する（一発はなくなる）
	acceptRiichi(game);
	markMissed(game, from, id, 'discard');
	// 鳴いた人は手が変わるので、見逃しは引き継がない
	player.missed = false;
	const taken = discarder.river.pop();
	discarder.discards.at(-1).called = true;
	if (taken.riichi) discarder.markNext = true;
	hand.last = null;
	hand.calls++;
	for (const p of hand.players) p.ippatsu = false;

	const [name, value] = call.replies[seat].split(':');
	const own =
		name === 'kan' ? player.tiles.filter((t) => kindOf(t) === kind) : value.split(',').map((text) => Number(text));
	takeFromHand(player, own);
	player.melds.push({ type: name === 'kan' ? 'minkan' : 'pon', kind, tiles: [...own, id], from, called: id });
	hand.turn = seat;
	hand.state = 'turn';
	game.events.push({ type: name === 'kan' ? 'kan' : 'pon', seat, from, id });
	if (name === 'kan') finishKan(game, seat, { counted: true });
}

/** 槓の後の処理。ドラ表示牌を 1 枚増やし、1 枚補充する */
function finishKan(game, seat, { counted = false } = {}) {
	const { hand } = game;
	const player = hand.players[seat];
	if (!counted) {
		hand.calls++;
		for (const p of hand.players) p.ippatsu = false;
	}
	hand.kans++;
	const indicators = indicatorsOf(hand);
	game.events.push({ type: 'dora', id: indicators.at(-1) });
	// 槓でめくれたドラ表示牌の並びも河遊びになる（横だけ）
	payPatterns(game, seat, findPatterns(indicators.map(kindOf), indicators.length), 'dora');
	player.drawn = supply(hand);
	hand.rinshan = true;
	hand.state = 'turn';
	pullSeasons(game, seat);
}

// ---------------------------------------------------------------- アガり

/**
 * 役と点数の計算に渡す材料をまとめる
 * @param {{ kind: number, id: number, from: number | null, by: string, ura: number[] }} win kind は見立てた種類（白ポッチ以外は id の種類と同じ）
 */
function winContext(game, seat, { kind, id, from, by, ura }) {
	const { hand } = game;
	const player = hand.players[seat];
	const tsumo = from === null;
	const counts = countKinds(player.tiles);
	counts[kind]++;
	const ids = [...player.tiles, ...player.melds.flatMap((m) => m.tiles)];
	// 白ポッチを五筒や五索に見立てたときは、赤でも金でもない 5 として扱う
	if (kind === kindOf(id)) ids.push(id);
	const kinds = [...player.tiles.map(kindOf), kind, ...player.melds.flatMap((m) => m.tiles.map(kindOf))];
	const hits = (indicators) =>
		indicators
			.map((indicator) => doraOf(kindOf(indicator)))
			.reduce(
				(sum, dora) =>
					sum + kinds.filter((k) => k === dora).length + (dora === NORTH ? player.nuki.length : 0),
				0,
			);
	const indicators = indicatorsOf(hand);
	const last = remainingOf(hand) === 0;
	return {
		counts,
		melds: player.melds,
		winKind: kind,
		tsumo,
		riichi: player.riichi,
		ippatsu: player.ippatsu,
		lastTile: last && (tsumo ? !hand.rinshan : by === 'discard'),
		rinshan: tsumo && hand.rinshan,
		chankan: by === 'kakan',
		firstTurn: tsumo && hand.calls === 0 && player.discards.length === 0,
		dealer: seat === dealerOf(game),
		seatWind: seatWindOf(game, seat),
		roundWind: roundWindOf(game),
		dora: hits(indicators),
		ura: hits(ura),
		reds: ids.filter(isRed).length,
		golds: ids.filter(isGold).length,
		fives: kinds.filter(isFive).length,
		nuki: player.nuki.length,
		seasons: activeSeasons(player, [...indicators, ...ura]),
	};
}

/** 効果が働く季節牌。抜いたものに加えて、アガった人には表示牌（裏ドラ表示牌を含む）に出たものも働く */
const activeSeasons = (player, indicators) => [...player.seasons, ...indicators].map(kindOf).filter(isSeason);

/** リーチした人がアガったときにめくる裏ドラ表示牌。表と同じ数だけある */
const uraOf = (hand, player) =>
	player.riichi ? indicatorsOf(hand).map((_, i) => hand.wall[lowerOf(FIRST_DORA_STACK + i)]) : [];

/**
 * アリスとチューリップ。ドラ表示牌の隣から山をめくり、当たりが出る間は続ける。
 * 冬の効果は上下 2 枚ずつ（アリス）、白ポッチでのアガりは前後の牌も当たり（チューリップ）
 */
function flipTiles(hand, player, kinds, { both, tulip }) {
	const rate = both ? ALICE_CHIPS : TULIP_CHIPS;
	const steps = [];
	let total = 0;
	for (let stack = FIRST_KAN_STACK + hand.kans; upperOf(stack) >= hand.pos; stack++) {
		const ids = both ? [hand.wall[upperOf(stack)], hand.wall[lowerOf(stack)]] : [hand.wall[upperOf(stack)]];
		const step = ids.map((id) => ({ id, hits: countHits(player, kinds, kindOf(id), tulip) }));
		steps.push(step);
		const hits = step.reduce((sum, s) => sum + s.hits, 0);
		total += hits * rate;
		if (hits === 0) break;
	}
	return { both, tulip, steps, rate, total };
}

function countHits(player, kinds, flipped, tulip) {
	// 季節牌がめくれたら、抜いている季節牌がすべて当たり
	if (isSeason(flipped)) return player.seasons.length;
	const targets = tulip ? neighborsOf(flipped) : [flipped];
	return kinds.filter((k) => targets.includes(k)).length + (targets.includes(NORTH) ? player.nuki.length : 0);
}

/** アガり 1 人分の役・祝儀をまとめる */
function scoreWin(game, { seat, from, id, by }) {
	const { hand } = game;
	const player = hand.players[seat];
	const meldTiles = player.melds.flatMap((m) => m.tiles);
	const ura = uraOf(hand, player);
	const pocchi = from === null && player.riichi > 0 && id === POCCHI;
	const waits = currentWaits(player);
	const kinds = pocchi ? waits : [kindOf(id)];
	const seasons = activeSeasons(player, [...indicatorsOf(hand), ...ura]);

	let best = null;
	for (const kind of kinds) {
		const ctx = winContext(game, seat, { kind, id, from, by, ura });
		const score = evaluate(ctx);
		if (!score) continue;
		const chips = [
			['赤5', ctx.reds],
			['金5', ctx.golds * GOLD_CHIPS],
			['一発', ctx.ippatsu ? 1 : 0],
			['裏ドラ', ctx.ura],
			['北', player.nuki.length],
			[score.chipLabel, score.chips],
			// 表示牌に出た春は、抜いている季節牌と表示牌の季節牌の数だけもらえる
			['春（表示牌）', seasons.includes(SPRING) && !player.seasons.some((s) => kindOf(s) === SPRING) ? seasons.length : 0],
		];
		const flips =
			seasons.includes(WINTER) || pocchi
				? flipTiles(hand, player, [...player.tiles, ...meldTiles].map(kindOf).concat(kind), {
						both: seasons.includes(WINTER),
						tulip: pocchi,
					})
				: null;
		if (flips) chips.push([flips.tulip ? 'チューリップ' : 'アリス', flips.total]);
		const total = chips.reduce((sum, [, n]) => sum + n, 0);
		if (!best || score.rank > best.score.rank || (score.rank === best.score.rank && total > best.total)) {
			best = { kind, score, chips: chips.filter(([, n]) => n > 0), total, flips };
		}
	}
	if (!best) throw new Error('win without yaku');
	return {
		seat,
		from,
		id,
		by,
		/** 白ポッチを何に見立てたか */
		pocchiAs: pocchi ? best.kind : null,
		ippatsu: player.ippatsu,
		seasons,
		ura,
		yaku: best.score.yaku,
		yakuman: best.score.yakuman,
		han: best.score.han,
		rank: best.score.rank,
		rankName: best.score.rankName,
		chips: best.chips,
		chipTotal: best.total,
		allChips: allChips(player, seasons),
		flips: best.flips,
	};
}

const isFourSeasons = (seasons) => new Set(seasons).size === 4;
const isFourNorths = (player) => player.nuki.length === 4;
/** ロンでも全員からもらう祝儀（四北四華） */
const allChips = (player, seasons) =>
	isFourNorths(player) && isFourSeasons(seasons) ? FOUR_NORTHS_FOUR_SEASONS_CHIPS : 0;

function endInWin(game, wins) {
	const scored = wins.map((win) => scoreWin(game, win));
	settle(game, 'win', scored);
}

/** 流局。流し役満があればアガりと同じに扱い、なければノーテン罰符を動かす */
function endInDraw(game) {
	const { hand } = game;
	const order = [dealerOf(game), next(dealerOf(game)), next(next(dealerOf(game)))];
	const flowing = order.filter((seat) => isFlowingYakuman(hand.players[seat]));
	if (flowing.length > 0) {
		settle(
			game,
			'nagashi',
			flowing.map((seat) => scoreFlowing(game, seat)),
		);
		return;
	}
	const tenpai = SEATS.map((seat) => currentWaits(hand.players[seat]).length > 0);
	const count = tenpai.filter(Boolean).length;
	const pointDeltas = SEATS.map((seat) => {
		if (count === 0 || count === 3) return 0;
		return tenpai[seat] ? NOTEN_POINTS / count : -NOTEN_POINTS / (3 - count);
	});
	finishResult(game, { type: 'draw', wins: [], tenpai, pointDeltas, chipDeltas: SEATS.map(() => 0), rolls: [] });
}

/** 自分が鳴かず、鳴かれもせず、捨て牌がすべて一・九・字牌 */
const isFlowingYakuman = (player) =>
	player.discards.length > 0 &&
	!player.melds.some(isOpen) &&
	player.discards.every((d) => !d.called && isYaochu(kindOf(d.id)));

function scoreFlowing(game, seat) {
	const player = game.hand.players[seat];
	const seasons = activeSeasons(player, indicatorsOf(game.hand));
	const summer = seasons.includes(SUMMER);
	const chips = [
		['純正役満', summer ? 15 : 10],
		['北', player.nuki.length],
	].filter(([, n]) => n > 0);
	return {
		seat,
		from: null,
		id: null,
		by: 'nagashi',
		pocchiAs: null,
		ippatsu: false,
		seasons,
		ura: [],
		yaku: [],
		yakuman: ['流し役満'],
		han: 0,
		rank: summer ? 8 : 7,
		rankName: `役満${summer ? '（夏で5倍満）' : ''}`,
		chips,
		chipTotal: chips.reduce((sum, [, n]) => sum + n, 0),
		allChips: allChips(player, seasons),
		flips: null,
	};
}

/** アガりの点数と祝儀を動かす。wins は、放銃した人（ツモなら親）から近い順 */
function settle(game, type, wins) {
	const { hand } = game;
	const dealer = dealerOf(game);
	const pointDeltas = SEATS.map(() => 0);
	const chipDeltas = SEATS.map(() => 0);
	const rolls = [];
	wins.forEach((win, index) => {
		const own = SEATS.map(() => 0);
		// 積み棒と供託は、2 人がロンしたら放銃者の次に近い人だけがもらう
		const honba = index === 0 ? game.honba : 0;
		if (win.from === null) {
			for (const seat of SEATS) {
				if (seat === win.seat) continue;
				const pay = tsumoPoints(win.rank, win.seat === dealer, seat === dealer) + honba * HONBA_TSUMO;
				own[seat] -= pay;
				own[win.seat] += pay;
			}
		} else {
			const pay = ronPoints(win.rank, win.seat === dealer) + honba * HONBA_RON;
			own[win.from] -= pay;
			own[win.seat] += pay;
		}
		win.points = own[win.seat];
		if (index === 0) {
			own[win.seat] += game.sticks * RIICHI_POINTS;
			game.sticks = 0;
		}
		SEATS.forEach((seat) => {
			pointDeltas[seat] += own[seat];
		});
		payChips(chipDeltas, win.seat, win.chipTotal, win.from);
		payChips(chipDeltas, win.seat, win.allChips, null);

		for (const [reason, times] of diceReasons(hand.players[win.seat], win)) {
			rolls.push({ seat: win.seat, from: win.from, reason, times, dice: [], chips: 0, done: false });
		}
	});

	// 飛んだ人は、この局で払って 0 点以下になった人だけ。飛ばした人（wins[0]）との精算は終局のとき
	const busted = SEATS.filter((seat) => pointDeltas[seat] < 0 && game.points[seat] + pointDeltas[seat] <= 0);
	finishResult(game, { type, wins, tenpai: null, pointDeltas, chipDeltas, rolls, busted });
}

/**
 * 出目金を振る理由と、目の合計を何倍にするか。理由 1 つにつき 1 回振る
 * @returns {[string, number][]}
 */
function diceReasons(player, win) {
	const norths = isFourNorths(player);
	const seasons = isFourSeasons(win.seasons);
	/** @type {[string, number][]} */
	const reasons = [];
	if (win.yakuman.length > 0) reasons.push(['純正役満', 1]);
	if (norths && seasons) reasons.push(['四北四華', 2]);
	else if (norths) reasons.push(['四北', 1]);
	else if (seasons) reasons.push(['四華', 1]);
	if (win.pocchiAs !== null && win.ippatsu) reasons.push(['即白ポッチ', 1]);
	return reasons;
}

function finishResult(game, result) {
	const { hand } = game;
	hand.state = 'done';
	hand.call = null;
	SEATS.forEach((seat) => {
		game.points[seat] += result.pointDeltas[seat];
		game.chips[seat] += result.chipDeltas[seat];
	});
	const dealer = dealerOf(game);
	const dealerWon = result.wins.some((win) => win.seat === dealer);
	const bust = game.points.some((points) => points <= 0);
	game.result = {
		busted: [],
		...result,
		honba: game.honba,
		dealerWon,
		ok: SEATS.map(() => false),
		/** 最後の局で親がアガったら、親は終わるかどうかを選べる */
		canStop: game.round === LAST_ROUND && dealerWon && !bust ? dealer : null,
		stop: false,
	};
	game.events.push({ type: 'result' });
}

function actOnResult(game, seat, name, random) {
	const { result } = game;
	if (name === 'roll') {
		const roll = result.rolls.find((r) => !r.done);
		const dice = [1 + random(6), 1 + random(6)];
		const chips = (dice[0] === 1 && dice[1] === 1 ? 20 : dice[0] + dice[1]) * roll.times;
		roll.dice.push(dice);
		roll.chips += chips;
		// ゾロ目ならもう一度振る
		roll.done = dice[0] !== dice[1];
		payChips(game.chips, roll.seat, chips, roll.from);
		payChips(result.chipDeltas, roll.seat, chips, roll.from);
		game.events.push({ type: 'dice', seat, dice, chips });
		return;
	}
	if (name === 'stop') result.stop = true;
	result.ok[seat] = true;
	if (result.ok.every(Boolean)) nextHand(game, random);
}

/** 全員が結果を見終わったら、次の局へ進むか、対局を終える */
function nextHand(game, random) {
	const { result } = game;
	// 結果を見ている間は変えない（画面の「鳥」の印が消えて、名前の位置が動かないように）
	for (const { seat } of result.wins) game.yakitori[seat] = false;
	const bust = game.points.some((points) => points <= 0);
	const over = game.round === LAST_ROUND && (!result.dealerWon || result.stop);
	if (bust || over) {
		endGame(game);
		return;
	}
	// 連荘は親がアガったときだけ。流局なら親が移り、本場は増える
	const won = result.wins.length > 0;
	if (result.dealerWon) {
		game.honba++;
	} else {
		game.round++;
		game.honba = won ? 0 : game.honba + 1;
	}
	deal(game, random);
}

function endGame(game) {
	const { points, chips, yakitori, result } = game;
	// 同じ点数なら起家に近い方が上
	const order = [...SEATS].sort((a, b) => points[b] - points[a] || a - b);
	// 残った供託は 1 位がもらう
	points[order[0]] += game.sticks * RIICHI_POINTS;
	game.sticks = 0;
	const busts = result.busted.map((seat) => ({ seat, by: result.wins[0].seat }));
	game.final = { order, points: [...points], ...settleGame({ points, order, yakitori, busts }), chips: [...chips] };
	game.hand = null;
	game.result = null;
	game.events.push({ type: 'final' });
}
