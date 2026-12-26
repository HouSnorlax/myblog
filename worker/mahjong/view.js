// 対局の状態から、1 人の画面に送る内容を作る。
// ほかの人の手牌と山は決して含めない（含めるのは枚数だけ）。返事を待っている相手が誰かも伝えない

import {
	choicesOf,
	currentWaits,
	dealerOf,
	isFuriten,
	legalActions,
	seatWindOf,
	seatsOf,
	waitsAfterDiscard,
} from './game.js';
import { countKinds } from './hand.js';
import { ruleOf } from './rules.js';
import { sortTiles } from './tiles.js';
import { indicatorsOf, remainingOf } from './wall.js';

/**
 * @param {object} game
 * @param {number | null} seat 見る人の席。観戦なら null
 */
export function viewFor(game, seat) {
	if (game.final) return { phase: 'final', final: game.final };
	const { hand, result } = game;
	return {
		phase: result ? 'result' : 'play',
		round: game.round,
		honba: game.honba,
		sticks: game.sticks,
		dealer: dealerOf(game),
		points: game.points,
		chips: game.chips,
		remaining: remainingOf(hand),
		indicators: indicatorsOf(hand),
		/** 麻雀jewel で使っている宝石 */
		jewels: game.jewels,
		turn: hand.turn,
		last: hand.last,
		/** アガりの内容を選んでいる席（カーネリアン） */
		choosing: hand.state === 'choose' ? hand.choices.filter((c) => c.outcomes.length > 1).map((c) => c.seat) : [],
		players: seatsOf(game).map((s) => {
			const player = hand.players[s];
			return {
				wind: seatWindOf(game, s),
				count: player.tiles.length,
				drew: player.drawn !== null,
				melds: player.melds,
				nuki: player.nuki,
				seasons: player.seasons,
				yakitori: game.yakitori[s],
				river: player.river,
				riichi: player.riichi > 0 || hand.declaring === s,
				ragna: Boolean(player.ragna),
				open: Boolean(player.open),
				twin: Boolean(player.twin),
				...(isRevealed(hand, result, s) ? { tiles: revealedTiles(player, result, s) } : {}),
			};
		}),
		me: seat === null ? null : ownView(game, seat),
		result: result ? resultView(result) : null,
	};
}

/** オープン立直が通った人か */
const isOpenHand = (player) => Boolean(player.open) && player.riichi > 0;

/** 手牌を見せるのは、アガった人、流局でテンパイしていた人、九種九牌の人と、オープン立直が通った人だけ */
function isRevealed(hand, result, seat) {
	if (isOpenHand(hand.players[seat])) return true;
	if (!result) return hand.state === 'choose' && hand.choices.some((c) => c.seat === seat);
	return result.wins.some((win) => win.seat === seat && win.by !== 'nagashi') || Boolean(result.tenpai?.[seat]) || result.by === seat;
}

/** 公開する手牌。九種九牌では、ツモった牌も 9 種類に数えているので入れる */
const revealedTiles = ({ tiles, drawn }, result, seat) => (result?.by === seat ? sortTiles([...tiles, drawn]) : tiles);

function resultView(result) {
	const { type, reason, by, wins, tenpai, pointDeltas, chipDeltas, rolls, busted, honba, ok, canStop, stopEnds } = result;
	return { type, reason, by, wins, tenpai, pointDeltas, chipDeltas, rolls, busted, honba, ok, canStop, stopEnds };
}

function ownView(game, seat) {
	const { hand } = game;
	const player = hand.players[seat];
	const actions = legalActions(game, seat);
	const seen = countSeen(game, seat);
	const withLeft = (kinds) => kinds.map((kind) => ({ kind, left: 4 - seen[kind] }));
	// 鳴いた直後は 1 枚切るまで待ちが決まらない
	const settled = player.tiles.length % 3 === 1;
	const waits = settled ? currentWaits(game, player) : [];

	/** リーチできる牌ごとの、切った後の待ち */
	const riichiWaits = {};
	for (const action of actions) {
		const [name, id] = action.split(':');
		if (Object.hasOwn(ruleOf(game).riichiKinds, name)) riichiWaits[id] ??= withLeft(waitsAfterDiscard(game, seat, Number(id)));
	}
	const { call } = hand;
	return {
		seat,
		tiles: player.tiles,
		drawn: player.drawn,
		actions,
		waits: withLeft(waits),
		furiten: waits.length > 0 && isFuriten(player, waits),
		riichiWaits,
		// 鳴きやロンができるときだけ、その牌を伝える
		target: call && actions.length > 0 && !game.result ? { seat: call.seat, id: call.id, by: call.by } : null,
		/** アガりの内容を選ぶときの、選び方ごとの点数と祝儀 */
		choices: choicesOf(game, seat),
	};
}

/** 自分から見えている牌の枚数（待ちの残り枚数を出すため） */
function countSeen(game, seat) {
	const { hand } = game;
	const own = hand.players[seat];
	return countKinds([
		...own.tiles,
		...(own.drawn === null ? [] : [own.drawn]),
		...indicatorsOf(hand),
		...hand.players.flatMap((p) => [...p.river.map((t) => t.id), ...p.melds.flatMap((m) => m.tiles), ...p.nuki]),
		...hand.players.flatMap((p, s) => (s !== seat && isOpenHand(p) ? p.tiles : [])),
	]);
}
