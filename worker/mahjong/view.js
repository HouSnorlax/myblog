// 対局の状態から、1 人の画面に送る内容を作る。
// ほかの人の手牌と山は決して含めない（含めるのは枚数だけ）。返事を待っている相手が誰かも伝えない

import { SEATS, currentWaits, dealerOf, indicatorsOf, isFuriten, legalActions, remainingOf, seatWindOf } from './game.js';
import { countKinds, waitsOf } from './hand.js';
import { kindOf } from './tiles.js';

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
		turn: hand.turn,
		last: hand.last,
		players: SEATS.map((s) => {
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
				// 手牌を見せるのは、アガった人と、流局でテンパイしていた人だけ
				...(isRevealed(result, s) ? { tiles: player.tiles } : {}),
			};
		}),
		me: seat === null ? null : ownView(game, seat),
		result: result ? resultView(result) : null,
	};
}

const isRevealed = (result, seat) =>
	Boolean(result && (result.wins.some((win) => win.seat === seat && win.by !== 'nagashi') || result.tenpai?.[seat]));

function resultView(result) {
	const { type, wins, tenpai, pointDeltas, chipDeltas, rolls, busted, honba, ok, canStop } = result;
	return { type, wins, tenpai, pointDeltas, chipDeltas, rolls, busted, honba, ok, canStop };
}

function ownView(game, seat) {
	const { hand } = game;
	const player = hand.players[seat];
	const actions = legalActions(game, seat);
	const seen = countSeen(game, seat);
	const withLeft = (kinds) => kinds.map((kind) => ({ kind, left: 4 - seen[kind] }));
	// 鳴いた直後は 1 枚切るまで待ちが決まらない
	const settled = player.tiles.length % 3 === 1;
	const waits = settled ? currentWaits(player) : [];

	/** リーチできる牌ごとの、切った後の待ち */
	const riichiWaits = {};
	for (const action of actions) {
		if (!action.startsWith('riichi:')) continue;
		const id = Number(action.slice('riichi:'.length));
		const rest = [...player.tiles, player.drawn].filter((t) => t !== id);
		riichiWaits[id] = withLeft(waitsOf(countKinds(rest), player.melds));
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
	};
}

/** 自分から見えている牌の枚数（待ちの残り枚数を出すため） */
function countSeen(game, seat) {
	const { hand } = game;
	const own = hand.players[seat];
	const ids = [
		...own.tiles,
		...(own.drawn === null ? [] : [own.drawn]),
		...indicatorsOf(hand),
		...hand.players.flatMap((p) => [...p.river.map((t) => t.id), ...p.melds.flatMap((m) => m.tiles), ...p.nuki]),
	];
	const seen = new Array(31).fill(0);
	for (const id of ids) seen[kindOf(id)]++;
	return seen;
}
