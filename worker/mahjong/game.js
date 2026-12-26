// 対局の進行。どのゲームにも共通の流れだけを書き、違うところは rules.js の決まり（ruleOf）に任せる。
//
// 対局の状態は JSON にできる 1 つのオブジェクト（game）で、ここにある関数がそれを書き換える。
// 通信や保存、時刻は扱わない（worker/mahjong/table.js と room.js の仕事）。乱数は random(n)（0 以上 n 未満の整数）を受け取る。
//
// 流れ
//   createGame → (legalActions で選べる操作を出し、act で 1 つ実行する。続きが自動で決まる間は advance を呼ぶ) → game.final
// 席は 0 から人数 − 1 までで、0 が起家

import {
	CHUN,
	EAST,
	HAKU,
	NORTH,
	POCCHI,
	SPRING,
	doraOf,
	isAutoPulled,
	isYaochu,
	kindOf,
	markOf,
	numberOf,
	sortTiles,
	wildOf,
} from './tiles.js';
import { countKinds, isOpen, isThirteenOrphans, isWinningShape, startsSequence, waitsOf } from './hand.js';
import { findPatterns } from './river.js';
import { ruleOf } from './rules.js';
import { hasRoomForKan, indicatorsOf, remainingOf, supply, uraIndicatorsOf } from './wall.js';
import { readings } from './yaku.js';

/** 供託の 1 本 */
const STICK_POINTS = 1000;
const MAX_KANS = 4;

/** seat から順に並べた、全員の席 */
const seatsFrom = (game, seat) => game.points.map((_, i) => (seat + i) % game.points.length);
export const seatsOf = (game) => seatsFrom(game, 0);
/** 次にツモる人から順に並べた、ほかの人の席 */
const othersFrom = (game, seat) => seatsFrom(game, seat).slice(1);

export const dealerOf = (game) => game.round % game.points.length;
/**
 * 場風。全員が 1 回ずつ親をすると、次の風に移る。東西場のゲームでは、東場の西と南場の北も場風になる
 * @param {import('./rules.js').Rule} rule
 * @param {number} round
 */
export function roundWindsOf({ players, hasTwoRoundWinds }, round) {
	const wind = EAST + Math.floor(round / players);
	return hasTwoRoundWinds ? [wind, wind + 2] : [wind];
}
/** 自風。三人麻雀では東・南・西（北家はいない） */
export const seatWindOf = (game, seat) => EAST + seatsFrom(game, dealerOf(game)).indexOf(seat);

const removeOne = (list, value) => {
	const index = list.indexOf(value);
	if (index === -1) throw new Error(`tile ${value} is not here`);
	list.splice(index, 1);
};

/** 手の内のすべて（ツモった牌を含む） */
const heldBy = (player) => (player.drawn === null ? player.tiles : [...player.tiles, player.drawn]);
/** 今の待ち（ツモった牌は含めない） */
export const currentWaits = (game, player) => waitsOf(countKinds(player.tiles), player.melds, ruleOf(game).shapes);

/** 鳴いた牌も合わせた、その人の牌 */
const withMelds = (player, ids) => [...ids, ...player.melds.flatMap((m) => m.tiles)];
/** 門前か。鳴いても門前と同じに扱う牌（ターコイズ）があれば、それも */
const isMenzen = (rule, player, ids) => !player.melds.some(isOpen) || Boolean(rule.keepsMenzen?.(withMelds(player, ids)));

/**
 * @param {number[]} ids
 * @param {(n: number) => number} random
 */
function shuffled(ids, random) {
	const wall = [...ids];
	for (let i = wall.length - 1; i > 0; i--) {
		const j = random(i + 1);
		[wall[i], wall[j]] = [wall[j], wall[i]];
	}
	return wall;
}

/**
 * 新しい対局を始める
 * @param {(n: number) => number} random
 * @param {keyof typeof import('./limits.js').GAMES} rule
 * @param {object} [options]
 * @param {import('./tiles.js').JewelChoice} [options.jewels] 麻雀jewel で使う宝石
 * @param {number[]} [options.wall] テスト用に山を決めるとき
 */
export function createGame(random, rule, { jewels, wall } = {}) {
	const { players, startPoints, hasYakitori } = ruleOf({ rule });
	const each = (value) => new Array(players).fill(value);
	const game = {
		rule,
		...(jewels ? { jewels } : {}),
		round: 0,
		honba: 0,
		/** 場に出ている供託。1000 点を 1 と数える（ラグナ立直の 1 万点は 10） */
		sticks: 0,
		points: each(startPoints),
		chips: each(0),
		/** まだ一度もアガっていないか（焼き鳥のないゲームでは、いつも false） */
		yakitori: each(hasYakitori),
		hand: null,
		result: null,
		final: null,
		/** 画面に知らせる出来事。送ったら空にする */
		events: [],
	};
	deal(game, random, wall);
	return game;
}

function deal(game, random, wall = shuffled(ruleOf(game).tilesFor(game.jewels), random)) {
	const rule = ruleOf(game);
	const dealer = dealerOf(game);
	game.result = null;
	const hand = {
		wall,
		pos: 0,
		firstIndicators: rule.indicators,
		...rule.wall,
		kans: 0,
		/** 補充に使った枚数 */
		supplied: 0,
		turn: dealer,
		/** 'draw' 次の人がツモる / 'turn' ツモった（鳴いた）人の番 / 'call' 鳴きやロンの返事待ち / 'choose' アガった人が選んでいる */
		state: 'draw',
		/** 鳴きと槓の回数。0 のうちは天和・地和・人和・ダブルリーチがある */
		calls: 0,
		/** 直前の補充が槓によるものか（嶺上開花） */
		rinshan: false,
		call: null,
		/** リーチを宣言して、その牌が通るのを待っている席 */
		declaring: null,
		/** 鳴いた直後に切れない種類（喰い替えの禁止） */
		banned: [],
		/** ダブルターコイズ立直をした人の、1 回の番の 2 回目のツモか */
		second: false,
		/** 一番新しい捨て牌（画面で目立たせる） */
		last: null,
		players: game.points.map(() => ({
			tiles: [],
			drawn: null,
			melds: [],
			nuki: [],
			/** 自動で抜いた牌（五等サンマでは季節牌、ラグナ麻雀では五萬） */
			seasons: [],
			/** 河に見えている牌（鳴かれた牌は除く） */
			river: [],
			/** 捨てたすべての牌（フリテンと流し役満の判定用） */
			discards: [],
			riichi: 0,
			/** ふつうのリーチでなければ、その種類 */
			ragna: false,
			open: false,
			twin: false,
			ippatsu: false,
			/** 見逃しによるフリテン。次のツモまで（リーチ後はその局の最後まで） */
			missed: false,
			/** リーチを宣言した牌が鳴かれたので、次の捨て牌を横に向ける */
			markNext: false,
		})),
	};
	game.hand = hand;
	for (const seat of seatsFrom(game, dealer)) {
		hand.players[seat].tiles = sortTiles(hand.wall.slice(hand.pos, hand.pos + 13));
		hand.pos += 13;
	}
	// 配られた季節牌と五萬は、親から順に、最初のツモの前に抜く
	for (const seat of seatsFrom(game, dealer)) pullSeasons(game, seat);
}

/**
 * 季節牌と五萬を抜いて補充する。続けて引いたときも抜く。
 * 春を抜くと、抜いている季節牌の数だけ祝儀がもらえる。その後に抜いた季節牌も 1 枚ずつもらえるので、
 * 順番で合計は変わらないが、1 度にまとめて見せられるように春を最後に抜く
 */
function pullSeasons(game, seat) {
	const { hand } = game;
	const player = hand.players[seat];
	for (;;) {
		const seasons = heldBy(player)
			.filter((id) => isAutoPulled(kindOf(id)))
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
	const payers = from === null ? chips.map((_, other) => other).filter((other) => other !== seat) : [from];
	for (const payer of payers) {
		chips[payer] -= count;
		chips[seat] += count;
	}
}

// ---------------------------------------------------------------- 選べる操作

/**
 * その席が今できる操作。空なら待つだけ。
 * 'discard:<id>' 'riichi:<id>' 'ragna:<id>' 'open:<id>' 'twin:<id>' 'tsumo' 'nine' 'nuki' 'ankan:<kind>' 'kakan:<kind>'
 * 'ron' 'pon:<id>,<id>' 'chi:<id>,<id>' 'kan' 'pass' 'carnelian:<枚数>' 'roll' 'ok' 'stop'
 * @returns {string[]}
 */
export function legalActions(game, seat) {
	if (game.final || !seatsOf(game).includes(seat)) return [];
	if (game.result) return resultActions(game, seat);
	const { hand } = game;
	if (hand.state === 'call') return hand.call.replies[seat] === undefined ? (hand.call.options[seat] ?? []) : [];
	if (hand.state === 'choose') return (choiceOf(hand, seat)?.outcomes ?? []).map((o) => `carnelian:${o.carnelian}`);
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

const canKan = (hand) => hand.kans < MAX_KANS && hasRoomForKan(hand);

function turnActions(game, seat) {
	const { hand } = game;
	const { hasNuki, hasAborts } = ruleOf(game);
	const player = hand.players[seat];
	const held = heldBy(player);
	const actions = [];
	const drew = player.drawn !== null;
	if (drew && tsumoReadings(game, seat).length > 0) actions.push('tsumo');

	if (player.riichi) {
		// リーチ後に選べるのは、引いた牌のことだけ
		const kind = kindOf(player.drawn);
		if (hasNuki && kind === NORTH) return [...actions, 'nuki'];
		if (canKan(hand) && keepsWaitsWithAnkan(game, player, kind)) actions.push(`ankan:${kind}`);
		return [...actions, `discard:${player.drawn}`];
	}

	if (drew) {
		if (hasAborts && isNineOrphans(hand, player)) actions.push('nine');
		if (hasNuki && held.some((id) => kindOf(id) === NORTH)) actions.push('nuki');
		if (canKan(hand)) {
			const counts = countKinds(held);
			counts.forEach((n, kind) => {
				if (n === 4 && !(hasNuki && kind === NORTH)) actions.push(`ankan:${kind}`);
			});
			for (const meld of player.melds) {
				if (meld.type === 'pon' && counts[meld.kind] > 0) actions.push(`kakan:${meld.kind}`);
			}
		}
	}
	const discardable = avoidOpenHands(game, seat, discardableFrom(ruleOf(game), held, hand.banned ?? []));
	// 鳴いた後に、手の内に北と喰い替えになる牌しかなければ、切る牌がないので抜けるようにする
	if (hasNuki && !drew && discardable.length === 0) actions.push('nuki');
	for (const id of discardable) {
		actions.push(...riichiKindsWith(game, seat, id).map((kind) => `${kind}:${id}`));
	}
	for (const id of discardable) actions.push(`discard:${id}`);
	return actions;
}

/** 切れる牌。北を抜くゲームでは、北は切れない */
const discardableFrom = ({ hasNuki }, ids, banned) =>
	ids.filter((id) => !(hasNuki && kindOf(id) === NORTH) && !banned.includes(kindOf(id)));

/**
 * オープン立直をした人の当たり牌を除く。リーチしていない人は、ほかに切れる牌がある限り、それを切れない
 * （手牌が見えているので、振り込むのは間違えて押したときだけ）
 */
function avoidOpenHands(game, seat, ids) {
	const exposed = othersFrom(game, seat).flatMap((other) => {
		const player = game.hand.players[other];
		if (!player.open || !player.riichi) return [];
		const waits = currentWaits(game, player);
		return isFuriten(player, waits) ? [] : waits;
	});
	const safe = ids.filter((id) => !exposed.includes(kindOf(id)));
	return safe.length > 0 ? safe : ids;
}

/** 九種九牌。最初のツモで（誰も鳴いていないうちに）、一九字牌が 9 種類以上あるか */
function isNineOrphans(hand, player) {
	if (hand.calls > 0 || player.discards.length > 0) return false;
	return new Set(heldBy(player).map(kindOf).filter(isYaochu)).size >= 9;
}

/** その牌を切った後の待ち */
export function waitsAfterDiscard(game, seat, id) {
	const player = game.hand.players[seat];
	const rest = heldBy(player).filter((t) => t !== id);
	return waitsOf(countKinds(rest), player.melds, ruleOf(game).shapes);
}

/**
 * その牌を切って宣言できるリーチの種類。門前でテンパイしていて、供託の点があり、必要な数のツモが残っていること。
 * ツモった後だけなので、鳴いた直後には宣言できない
 */
function riichiKindsWith(game, seat, id) {
	const { hand } = game;
	const rule = ruleOf(game);
	const player = hand.players[seat];
	if (player.drawn === null || remainingOf(hand) < rule.riichiDraws) return [];
	const rest = heldBy(player).filter((t) => t !== id);
	const kinds = Object.entries(rule.riichiKinds).filter(([, { points }]) => game.points[seat] >= points);
	if (kinds.length === 0 || !isMenzen(rule, player, rest) || waitsAfterDiscard(game, seat, id).length === 0) return [];
	return kinds.filter(([, { needs }]) => !needs || needs(withMelds(player, rest))).map(([kind]) => kind);
}

/** リーチ後の暗槓。引いた牌でする槓で、待ちが変わらないときだけできる */
function keepsWaitsWithAnkan(game, player, kind) {
	const same = player.tiles.filter((id) => kindOf(id) === kind);
	if (same.length !== 3) return false;
	const rest = player.tiles.filter((id) => kindOf(id) !== kind);
	const melds = [...player.melds, { type: 'ankan', kind, tiles: [...same, player.drawn] }];
	const after = waitsOf(countKinds(rest), melds, ruleOf(game).shapes);
	const before = currentWaits(game, player);
	return after.length === before.length && after.every((k, i) => k === before[i]);
}

/** 捨て牌に対して、ほかの人ができること。何もできない人は含まない */
function discardOptions(game, from, id) {
	const { hand } = game;
	const rule = ruleOf(game);
	const { hasChi } = rule;
	const kind = kindOf(id);
	const canCall = remainingOf(hand) > 0;
	const options = {};
	for (const [distance, seat] of othersFrom(game, from).entries()) {
		const player = hand.players[seat];
		const own = [];
		if (canRon(game, seat, id)) own.push('ron');
		if (canCall && !player.riichi) {
			const same = player.tiles.filter((t) => kindOf(t) === kind);
			const pons = pairsOf(same, same).map((pair) => ({ name: 'pon', pair }));
			// チーは、次の人だけができる
			const chis = hasChi && distance === 0 ? chiPairs(player.tiles, kind).map((pair) => ({ name: 'chi', pair })) : [];
			const allowed = ({ name, pair }) => !hasChi || canDiscardAfterCall(rule, player, name, pair, kind);
			const texts = (calls) => calls.filter(allowed).map(({ name, pair }) => `${name}:${pair.join(',')}`);
			own.push(...texts(pons));
			if (same.length === 3 && canKan(hand)) own.push('kan');
			own.push(...texts(chis));
		}
		if (own.length > 0) options[seat] = [...own, 'pass'];
	}
	return options;
}

/** 見分ける必要のある色や印。五等サンマの白ポッチは、鳴けば普通の白と同じなので分けない */
const lookOf = (id) => (id === POCCHI ? null : markOf(id));

/** a と b から 1 枚ずつ選ぶ組み合わせ。色や印の組み合わせが同じものは、1 つにまとめる */
function pairsOf(a, b) {
	const pairs = new Map();
	for (const x of a) {
		for (const y of b) {
			if (x === y) continue;
			const key = [`${kindOf(x)}${lookOf(x)}`, `${kindOf(y)}${lookOf(y)}`].sort().join();
			if (!pairs.has(key)) pairs.set(key, [x, y]);
		}
	}
	return [...pairs.values()];
}

/** チーに使う 2 枚の選び方 */
function chiPairs(tiles, kind) {
	const ofKind = (k) => tiles.filter((id) => kindOf(id) === k);
	return [kind - 2, kind - 1, kind].filter(startsSequence).flatMap((start) => {
		const [low, high] = [start, start + 1, start + 2].filter((k) => k !== kind);
		return pairsOf(ofKind(low), ofKind(high));
	});
}

/** 喰い替えになるので、鳴いた直後に切れない種類。鳴いた牌と同じ牌と、チーした順子の反対の端につながる牌 */
export function bannedAfterCall(name, pair, kind) {
	if (name === 'pon') return [kind];
	const start = Math.min(kind, ...pair.map(kindOf));
	const banned = [kind];
	if (kind === start && numberOf(kind) <= 6) banned.push(kind + 3);
	if (kind === start + 2 && numberOf(kind) >= 4) banned.push(kind - 3);
	return banned;
}

/** 鳴いた後に、切れる牌か抜ける北が残るか */
function canDiscardAfterCall(rule, player, name, pair, kind) {
	const rest = player.tiles.filter((id) => !pair.includes(id));
	if (rule.hasNuki && rest.some((id) => kindOf(id) === NORTH)) return true;
	return discardableFrom(rule, rest, bannedAfterCall(name, pair, kind)).length > 0;
}

export function isFuriten(player, waits) {
	return player.missed || player.discards.some((d) => waits.includes(kindOf(d.id)));
}

/** @param {'discard' | 'kakan' | 'ankan' | 'nuki'} [by] 牌が出た理由 */
function canRon(game, seat, id, by = 'discard') {
	const player = game.hand.players[seat];
	const { shapes } = ruleOf(game);
	const kind = kindOf(id);
	const counts = countKinds([...player.tiles, id]);
	if (!isWinningShape(counts, player.melds, shapes)) return false;
	// 暗槓の牌でアガれるのは国士無双だけ
	if (by === 'ankan' && !(player.melds.length === 0 && isThirteenOrphans(counts, shapes))) return false;
	const waits = currentWaits(game, player);
	if (!waits.includes(kind) || isFuriten(player, waits)) return false;
	return hasYaku(game, winContext(game, seat, { kind, id, from: game.hand.turn, by, ura: [] }));
}

/** ツモった牌の読み方。ポッチはどの待ちとしても読める。空ならアガれない */
function tsumoReadings(game, seat) {
	const player = game.hand.players[seat];
	const waits = currentWaits(game, player);
	const id = player.drawn;
	const kinds = isWild(player, id) ? waits : waits.filter((k) => k === kindOf(id));
	return kinds.filter((k) => hasYaku(game, winContext(game, seat, { kind: k, id, from: null, by: 'tsumo', ura: [] })));
}

/** ツモった牌が、どの待ちとしても読めるポッチか */
const isWild = (player, id) => wildOf(id) === 'tenpai' || (wildOf(id) === 'riichi' && player.riichi > 0);

/** アガりの形になっている手に、役があるか */
function hasYaku(game, ctx) {
	const rule = ruleOf(game);
	if (rule.hasTileYaku?.(ctx)) return true;
	return readings(ctx, rule).some(({ yaku, yakuman }) => yaku.length > 0 || yakuman.length > 0);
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
	else if (game.hand.state === 'choose') choose(game, seat, Number(value));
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
			hand.banned = [];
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
		case 'nine':
			endInAbort(game, '九種九牌', seat);
			return;
		case 'riichi':
		case 'ragna':
		case 'open':
		case 'twin':
			hand.declaring = seat;
			for (const kind of SPECIAL_RIICHI) player[kind] = name === kind;
			discard(game, seat, Number(value));
			return;
		default:
			discard(game, seat, Number(value));
	}
}

/** ふつうのリーチと違うもの。player の同じ名前の項目に、印を付ける */
const SPECIAL_RIICHI = ['ragna', 'open', 'twin'];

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
	// ダブルターコイズ立直の一発は、その番の 2 回目のツモまである
	if (!drawsAgain(hand, seat)) player.ippatsu = false;
	player.river.push({ id, tsumogiri, riichi: declares || player.markNext });
	player.markNext = false;
	player.discards.push({ id, called: false });
	hand.last = id;
	hand.banned = [];
	game.events.push({ type: 'discard', seat, id, riichi: declares });

	if (afterRiichi && ruleOf(game).hasRiverPlay) {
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

/** 切った後に、同じ番でもう一度ツモるか（ダブルターコイズ立直。宣言した番は 1 回だけ） */
function drawsAgain(hand, seat) {
	const player = hand.players[seat];
	return Boolean(player.twin) && player.riichi > 0 && !hand.second;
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
	for (const other of othersFrom(game, seat)) {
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
	// ロンできる人がまだ決めていなければ待つ（何人もロンなら、全員がアガる）
	if (waiting.some((s) => call.options[s].includes('ron'))) return;
	const order = othersFrom(game, call.seat);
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
	const claims = order.filter((s) => call.replies[s] !== undefined && call.replies[s] !== 'pass');
	const isChi = (action) => action.startsWith('chi:');
	// ポンと槓はチーより先。先にチーと答えた人がいても、ポンできる人がまだ決めていなければ待つ
	const strong = claims.find((s) => !isChi(call.replies[s]));
	if (strong === undefined) {
		const canBeat = (s) => claims.length === 0 || call.options[s].some((a) => a !== 'pass' && !isChi(a));
		if (waiting.some(canBeat)) return;
	}
	const caller = strong ?? claims[0];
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
	const again = drawsAgain(hand, seat);
	acceptRiichi(game);
	markMissed(game, seat, id, 'discard');
	if (ruleOf(game).hasAborts && isFourWinds(hand)) {
		endInAbort(game, '四風連打');
		return;
	}
	hand.second = again;
	hand.turn = again ? seat : othersFrom(game, seat)[0];
	hand.state = 'draw';
}

/** 四風連打。誰も鳴かないうちに、全員が最初に同じ風牌を捨てたか */
function isFourWinds({ calls, players }) {
	const kinds = players.map(({ discards }) => (discards.length === 1 ? kindOf(discards[0].id) : null));
	const [first] = kinds;
	return calls === 0 && isWind(first) && kinds.every((kind) => kind === first);
}

const isWind = (kind) => kind !== null && kind >= EAST && kind <= NORTH;
const isDragon = (kind) => kind >= HAKU && kind <= CHUN;

function acceptRiichi(game) {
	const { hand } = game;
	const seat = hand.declaring;
	if (seat === null) return;
	hand.declaring = null;
	const player = hand.players[seat];
	// 誰も鳴かないうちの、最初の捨て牌でのリーチはダブルリーチ
	player.riichi = player.discards.length === 1 && hand.calls === 0 ? 2 : 1;
	player.ippatsu = true;
	const deposit = ruleOf(game).riichiKinds[SPECIAL_RIICHI.find((kind) => player[kind]) ?? 'riichi'].points;
	game.points[seat] -= deposit;
	game.sticks += deposit / STICK_POINTS;
	game.events.push({ type: 'riichi', seat });
}

/** 出たアガり牌を取らなかった人は、次のツモまで（リーチ後は最後まで）ロンできない */
function markMissed(game, from, id, by) {
	const { shapes } = ruleOf(game);
	for (const seat of othersFrom(game, from)) {
		const player = game.hand.players[seat];
		if (player.missed) continue;
		if (by === 'ankan' && !isThirteenOrphans(countKinds([...player.tiles, id]), shapes)) continue;
		if (currentWaits(game, player).includes(kindOf(id))) player.missed = true;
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
	hand.second = false;
	for (const p of hand.players) p.ippatsu = false;

	const [name, value] = call.replies[seat].split(':');
	const own =
		name === 'kan' ? player.tiles.filter((t) => kindOf(t) === kind) : value.split(',').map((text) => Number(text));
	takeFromHand(player, own);
	player.melds.push({
		type: name === 'kan' ? 'minkan' : name,
		kind: Math.min(kind, ...own.map(kindOf)),
		tiles: [...own, id],
		from,
		called: id,
	});
	if (ruleOf(game).hasPao) notePao(player, from);
	hand.turn = seat;
	hand.state = 'turn';
	game.events.push({ type: name, seat, from, id });
	if (name === 'kan') finishKan(game, seat, { counted: true });
	else if (ruleOf(game).hasChi) hand.banned = bannedAfterCall(name, own, kind);
}

/** 責任払い（パオ）。3 つ目の三元牌か 4 つ目の風牌を鳴かせた人を、覚えておく */
function notePao(player, from) {
	const { kind, type } = player.melds.at(-1);
	if (type === 'chi') return;
	const count = (test) => player.melds.filter((m) => m.type !== 'chi' && test(m.kind)).length;
	if (isDragon(kind) && count(isDragon) === 3) player.pao = { yakuman: '大三元', seat: from };
	if (isWind(kind) && count(isWind) === 4) player.pao = { yakuman: '大四喜', seat: from };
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
	if (ruleOf(game).hasRiverPlay) {
		payPatterns(game, seat, findPatterns(indicators.map(kindOf), indicators.length), 'dora');
	}
	player.drawn = supply(hand);
	hand.rinshan = true;
	hand.state = 'turn';
	pullSeasons(game, seat);
}

// ---------------------------------------------------------------- アガり

/**
 * 役と点数の計算に渡す材料をまとめる
 * @param {{ kind: number, id: number, from: number | null, by: string, ura: number[] }} win kind は見立てた種類（ポッチ以外は id の種類と同じ）
 * @returns {import('./yaku.js').WinContext}
 */
function winContext(game, seat, { kind, id, from, by, ura }) {
	const { hand } = game;
	const player = hand.players[seat];
	const tsumo = from === null;
	const counts = countKinds(player.tiles);
	counts[kind]++;
	const held = withMelds(player, player.tiles);
	const kinds = [...held.map(kindOf), kind];
	// 抜いた牌にも、ドラが乗る
	const own = [...kinds, ...[...player.nuki, ...player.seasons].map(kindOf)];
	const hits = (indicators) =>
		indicators.map(doraOf).reduce((sum, dora) => sum + own.filter((k) => k === dora).length, 0);
	const indicators = indicatorsOf(hand);
	const last = remainingOf(hand) === 0;
	return {
		counts,
		melds: player.melds,
		menzen: isMenzen(ruleOf(game), player, [...player.tiles, id]),
		winKind: kind,
		standsIn: kind !== kindOf(id),
		tsumo,
		riichi: player.riichi,
		open: Boolean(player.open),
		twin: Boolean(player.twin),
		ippatsu: player.ippatsu,
		lastTile: last && (tsumo ? !hand.rinshan : by === 'discard'),
		rinshan: tsumo && hand.rinshan,
		chankan: by === 'kakan',
		firstTurn: hand.calls === 0 && player.discards.length === 0,
		dealer: seat === dealerOf(game),
		seatWind: seatWindOf(game, seat),
		roundWinds: roundWindsOf(ruleOf(game), game.round),
		dora: hits(indicators),
		ura: hits(ura),
		ids: [...held, id],
		kinds,
		nuki: player.nuki.length,
		pulled: player.seasons,
		shown: [...indicators, ...ura],
	};
}

/** アガり 1 人分の役・点数・祝儀をまとめる。アガった人が選べるときは、選び方ごとに 1 つずつ */
function scoreWin(game, { seat, from, id, by }) {
	const { hand } = game;
	const player = hand.players[seat];
	const ura = player.riichi ? uraIndicatorsOf(hand) : [];
	const asPocchi = from === null && isWild(player, id);
	const kinds = asPocchi ? currentWaits(game, player) : [kindOf(id)];
	const contexts = kinds.map((kind) => winContext(game, seat, { kind, id, from, by, ura }));
	const outcomes = ruleOf(game).outcomes({ game, hand, player, seat, from, id, asPocchi, contexts });
	return outcomes.map((outcome) => ({ seat, from, id, by, ippatsu: player.ippatsu, ura, ...outcome }));
}

function endInWin(game, wins) {
	const { hand } = game;
	const choices = wins.map((win) => ({ seat: win.seat, outcomes: scoreWin(game, win) }));
	if (choices.every(({ outcomes }) => outcomes.length === 1)) {
		settle(
			game,
			'win',
			choices.map(({ outcomes }) => outcomes[0]),
		);
		return;
	}
	// 点数と祝儀のどちらを取るかを、アガった人に選んでもらう（カーネリアン）
	hand.state = 'choose';
	hand.call = null;
	hand.choices = choices;
	const [{ from }] = wins;
	game.events.push(...wins.map(({ seat }) => ({ type: from === null ? 'tsumo' : 'ron', seat })));
}

/** まだ選んでいない、その席のアガり */
const choiceOf = (hand, seat) => hand.choices?.find((c) => c.seat === seat && c.outcomes.length > 1);

/** アガりの内容を選ぶときの、選び方ごとの結果。画面で見比べるのに使う */
export function choicesOf(game, seat) {
	const { hand } = game;
	if (hand.state !== 'choose') return [];
	const honba = hand.choices[0].seat === seat ? game.honba : 0;
	return (choiceOf(hand, seat)?.outcomes ?? []).map((outcome) => {
		const { carnelian, carnelians, han, fu, rankName, chipTotal } = outcome;
		return { carnelian, carnelians, han, fu, rankName, chipTotal, points: pointsMoved(game, { ...outcome }, honba)[seat] };
	});
}

function choose(game, seat, carnelian) {
	const { hand } = game;
	const choice = choiceOf(hand, seat);
	choice.outcomes = choice.outcomes.filter((o) => o.carnelian === carnelian);
	if (hand.choices.some(({ outcomes }) => outcomes.length > 1)) return;
	settle(
		game,
		'win',
		hand.choices.map(({ outcomes }) => outcomes[0]),
	);
}

/** 九種九牌と四風連打。点は動かず、親が移る。seat は手牌を見せる人 */
function endInAbort(game, reason, seat = null) {
	const none = game.points.map(() => 0);
	finishResult(game, { type: 'abort', reason, by: seat, wins: [], tenpai: null, pointDeltas: none, chipDeltas: none, rolls: [] });
}

/** 流局。流し役満があればアガりと同じに扱い、なければノーテン罰符を動かす */
function endInDraw(game) {
	const { hand } = game;
	const rule = ruleOf(game);
	const flowing = seatsFrom(game, dealerOf(game)).filter((seat) => rule.isFlowing?.(hand.players[seat]));
	if (flowing.length > 0) {
		settle(
			game,
			'nagashi',
			flowing.map((seat) => rule.scoreFlowing(hand, seat)),
		);
		return;
	}
	const tenpai = hand.players.map(({ tiles, melds }) => {
		return waitsOf(countKinds(tiles), melds, rule.shapes, { countEmpty: rule.countsEmptyTenpai }).length > 0;
	});
	const count = tenpai.filter(Boolean).length;
	const isEven = count === 0 || count === tenpai.length;
	const pointDeltas = tenpai.map((ready) => {
		if (isEven) return 0;
		return ready ? rule.notenPoints / count : -rule.notenPoints / (tenpai.length - count);
	});
	finishResult(game, { type: 'draw', wins: [], tenpai, pointDeltas, chipDeltas: tenpai.map(() => 0), rolls: [] });
}

/** アガりの点数と祝儀を動かす。wins は、放銃した人（ツモなら親）から近い順 */
function settle(game, type, wins) {
	const { hand } = game;
	const rule = ruleOf(game);
	const pointDeltas = game.points.map(() => 0);
	const chipDeltas = game.points.map(() => 0);
	const rolls = [];
	wins.forEach((win, index) => {
		// 積み棒と供託は、何人もロンしたら、放銃者の次に近い人だけがもらう
		const own = pointsMoved(game, win, index === 0 ? game.honba : 0);
		win.points = own[win.seat];
		if (index === 0) {
			own[win.seat] += game.sticks * STICK_POINTS;
			game.sticks = 0;
		}
		own.forEach((n, seat) => {
			pointDeltas[seat] += n;
		});
		if (win.from === null && win.pao !== undefined) {
			payChips(chipDeltas, win.seat, win.chipTotal * (game.points.length - 1), win.pao);
		} else {
			payChips(chipDeltas, win.seat, win.chipTotal, win.from);
		}
		payChips(chipDeltas, win.seat, win.allChips, null);

		for (const [reason, times] of rule.diceReasons(hand.players[win.seat], win)) {
			rolls.push({ seat: win.seat, from: win.from, reason, times, dice: [], chips: 0, done: false });
		}
	});

	// 飛んだ人は、この局で払って点がなくなった人だけ。飛ばした人（wins[0]）との精算は終局のとき
	const busted = seatsOf(game).filter((seat) => pointDeltas[seat] < 0 && rule.isBust(game.points[seat] + pointDeltas[seat]));
	finishResult(game, { type, wins, tenpai: null, pointDeltas, chipDeltas, rolls, busted });
}

/** そのアガりで動く点（席ごとの増減）。供託は含まない */
function pointsMoved(game, win, honba) {
	const { pay, honba: rate } = ruleOf(game);
	const dealer = dealerOf(game);
	const own = game.points.map(() => 0);
	const move = (from, points) => {
		own[from] -= points;
		own[win.seat] += points;
	};
	const { pao } = game.hand.players[win.seat];
	const isPao = Boolean(pao) && win.yakuman.includes(pao.yakuman);
	if (isPao) win.pao = pao.seat;
	if (win.from === null) {
		for (const seat of othersFrom(game, win.seat)) {
			// 責任払いなら、その人が全員分を払う
			move(isPao ? pao.seat : seat, pay.tsumo(win, win.seat === dealer, seat === dealer) + honba * rate.tsumo);
		}
	} else {
		// 責任払いの人とは別の人が放銃したら、半分ずつ。本場の分は放銃した人が払う
		const points = pay.ron(win, win.seat === dealer);
		const share = isPao ? points / 2 : 0;
		move(win.from, points - share + honba * rate.ron);
		if (isPao) move(pao.seat, share);
	}
	return own;
}

/** 親が続けるか。アガったときと、ゲームによっては流局でテンパイしていたとき */
const dealerStays = (game, { wins, tenpai }) =>
	wins.some((win) => win.seat === dealerOf(game)) || (ruleOf(game).tenpaiStays && Boolean(tenpai?.[dealerOf(game)]));

/** 点数の高い順の席。同じ点数なら、起家に近い方が上 */
const ranking = ({ points }) => points.map((_, seat) => seat).sort((a, b) => points[b] - points[a] || a - b);

/**
 * 結果の後にどうなるか（game.points は、この局の分を動かした後）
 * @returns {'end' | 'move' | 'stay' | 'choose'} 終局 / 親が移る / 親が続ける / 親が続けるかを選ぶ
 */
function outlook(game, result) {
	const { isBust, isCold, isLastRound, dealerMayPass } = ruleOf(game);
	if (game.points.some((n) => isBust(n) || isCold?.(n, game.round))) return 'end';
	const isLast = isLastRound(game);
	if (!dealerStays(game, result)) return isLast ? 'end' : 'move';
	if (dealerMayPass) return isLast && ranking(game)[0] === dealerOf(game) ? 'end' : 'choose';
	return isLast ? 'choose' : 'stay';
}

function finishResult(game, result) {
	const { hand } = game;
	hand.state = 'done';
	hand.call = null;
	for (const seat of seatsOf(game)) {
		game.points[seat] += result.pointDeltas[seat];
		game.chips[seat] += result.chipDeltas[seat];
	}
	game.result = {
		busted: [],
		...result,
		honba: game.honba,
		ok: game.points.map(() => false),
		/** 親が続けるかを選べるとき、その席 */
		canStop: outlook(game, result) === 'choose' ? dealerOf(game) : null,
		/** 続けないと、終局になるか（ならなければ、親を流して次の局へ進む） */
		stopEnds: ruleOf(game).isLastRound(game),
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
	const plan = outlook(game, result);
	// 結果を見ている間は変えない（画面の「鳥」の印が消えて、名前の位置が動かないように）
	for (const { seat } of result.wins) game.yakitori[seat] = false;
	if (plan === 'end' || (result.stop && ruleOf(game).isLastRound(game))) {
		endGame(game);
		return;
	}
	if (plan !== 'move' && !result.stop) {
		game.honba++;
	} else {
		// 流局で親が移るときは本場が増える。アガりの後や、親を流したときは 0 に戻る
		game.round++;
		game.honba = result.wins.length > 0 || result.stop ? 0 : game.honba + 1;
	}
	deal(game, random);
}

function endGame(game) {
	const { points, chips, yakitori, result } = game;
	const order = ranking(game);
	// 残った供託は 1 位がもらう
	points[order[0]] += game.sticks * STICK_POINTS;
	game.sticks = 0;
	const busts = result.busted.map((seat) => ({ seat, by: result.wins[0].seat }));
	const settled = ruleOf(game).settle({ points, order, chips, yakitori, busts });
	game.final = { order, points: [...points], ...settled, chips: [...chips] };
	game.hand = null;
	game.result = null;
	game.events.push({ type: 'final' });
}
