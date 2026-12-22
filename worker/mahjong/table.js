// 部屋（卓）の管理。席に着く・準備・対局の開始と終了・席の引き継ぎ・中止・成績。
// 通信と保存は worker/mahjong/room.js の仕事で、ここは状態（table）を書き換えるだけ

import { SEATS, act, advance, createGame, legalActions } from './game.js';
import { viewFor } from './view.js';

const HISTORY_LIMIT = 50;

/** @typedef {{ id: string, name: string }} Member */

export function createTable() {
	return {
		/** 状態が変わるたびに増える番号 */
		version: 1,
		/**
		 * 席ごとの、今の選択肢が出たときの番号（since）。それより前の画面からの操作は断る。
		 * ほかの人の返事などで version だけが進んだときは、前の画面からの操作も受け付ける
		 */
		offers: SEATS.map(() => ({ key: '', since: 1 })),
		/** @type {(Member | null)[]} 参加する人。対局が始まると席の順（0 が起家）になる */
		seats: [null, null, null],
		ready: [false, false, false],
		game: null,
		/** 中止を提案した席と、賛成した席 */
		aborting: null,
		/** 終わった対局の成績（新しいものが後ろ） */
		history: [],
	};
}

export const seatOf = (table, memberId) => {
	const seat = table.seats.findIndex((member) => member?.id === memberId);
	return seat === -1 ? null : seat;
};

/**
 * 対局前に接続が切れた人の「準備」を取り消す。変わったら true
 * @param {object} table
 * @param {string} memberId
 */
export function dropReady(table, memberId) {
	const seat = seatOf(table, memberId);
	if (table.game || seat === null || !table.ready[seat]) return false;
	table.ready[seat] = false;
	table.version++;
	return true;
}

/**
 * 参加者からの連絡を処理する。状態が変わるたびに emit を呼ぶ（続けて進むときは 1 段階ずつ呼ぶ）。
 * できないことなら理由を返し、状態は変えない
 * @param {object} table
 * @param {Member} member
 * @param {any} message
 * @param {{ random: (n: number) => number, now: number, isOnline: (id: string) => boolean, emit: () => void }} context
 * @returns {string | null} 断った理由。受け付けたら null
 */
export function handle(table, member, message, context) {
	const seat = seatOf(table, member.id);
	const { emit, isOnline, random, now } = context;
	const changed = () => {
		table.version++;
		noteOffers(table);
		emit();
		if (table.game) table.game.events = [];
		return null;
	};

	switch (message.type) {
		case 'join': {
			if (table.game) return '対局中です';
			if (seat !== null) return null;
			// 空いている席がなければ、接続が切れている人の席に入る
			let free = table.seats.indexOf(null);
			if (free === -1) free = table.seats.findIndex((m) => !isOnline(m.id));
			if (free === -1) return '満席です';
			table.seats[free] = { id: member.id, name: member.name };
			table.ready[free] = false;
			return changed();
		}
		case 'leave': {
			if (table.game) return '対局中です';
			if (seat === null) return null;
			table.seats[seat] = null;
			table.ready[seat] = false;
			return changed();
		}
		case 'ready': {
			if (table.game) return '対局中です';
			if (seat === null) return '先に席に着いてください';
			table.ready[seat] = message.value === true;
			if (table.ready.every(Boolean) && table.seats.every((m) => m && isOnline(m.id))) start(table, random);
			changed();
			if (table.game) runAhead(table, now, changed);
			return null;
		}
		case 'act': {
			if (!table.game) return '対局は始まっていません';
			if (seat === null) return '席に着いていません';
			// 送る間に選択肢が変わっていたら、今の画面を見て選び直してもらう
			if (!(message.version >= table.offers[seat].since)) return '状況が変わりました';
			if (typeof message.action !== 'string' || !act(table.game, seat, message.action, random)) return 'その操作はできません';
			changed();
			runAhead(table, now, changed);
			return null;
		}
		case 'takeover': {
			if (!table.game) return '対局は始まっていません';
			if (seat !== null) return 'すでに席に着いています';
			const target = message.seat;
			if (!SEATS.includes(target)) return 'その席はありません';
			if (isOnline(table.seats[target].id)) return 'その席の人は接続中です';
			table.seats[target] = { id: member.id, name: member.name };
			table.aborting = null;
			return changed();
		}
		case 'abort': {
			if (!table.game) return '対局は始まっていません';
			if (seat === null) return '席に着いていません';
			if (message.value !== true) {
				if (!table.aborting) return null;
				table.aborting = null;
				return changed();
			}
			table.aborting ??= { by: seat, agreed: [] };
			if (!table.aborting.agreed.includes(seat)) table.aborting.agreed.push(seat);
			// 接続している参加者が全員賛成したら、成績を残さずに終える
			const waiting = SEATS.filter((s) => isOnline(table.seats[s].id) && !table.aborting.agreed.includes(s));
			if (waiting.length === 0) finish(table);
			return changed();
		}
		case 'clear': {
			if (table.game) return '対局中です';
			table.history = [];
			return changed();
		}
		default:
			return '不明な操作です';
	}
}

function noteOffers(table) {
	for (const seat of SEATS) {
		const key = offerKey(table.game, seat);
		if (key !== table.offers[seat].key) table.offers[seat] = { key, since: table.version };
	}
}

/** その席の選択肢を見分ける文字列。同じ「パス」でも、違う牌に対するものなら別の文字列になる */
function offerKey(game, seat) {
	if (!game?.hand) return '';
	const { hand, result } = game;
	const rolled = result ? result.rolls.reduce((n, roll) => n + roll.dice.length, 0) : 0;
	return [game.round, game.honba, hand.pos, hand.supplied, hand.call?.id, rolled, ...legalActions(game, seat)].join(' ');
}

function start(table, random) {
	// 席（起家と並び）は毎回くじ引きで決める
	const members = [...table.seats];
	for (let i = members.length - 1; i > 0; i--) {
		const j = random(i + 1);
		[members[i], members[j]] = [members[j], members[i]];
	}
	table.seats = members;
	table.aborting = null;
	table.game = createGame(random);
}

/** 人の操作を待つところまで進める。対局が終わったら成績を残して部屋に戻る */
function runAhead(table, now, changed) {
	while (advance(table.game)) changed();
	const { final } = table.game;
	if (!final) return;
	table.history.push({
		at: now,
		names: table.seats.map((m) => m.name),
		order: final.order,
		points: final.points,
		scores: final.scores,
		chips: final.chips,
	});
	table.history = table.history.slice(-HISTORY_LIMIT);
	finish(table);
	changed();
}

function finish(table) {
	table.game = null;
	table.aborting = null;
	table.ready = [false, false, false];
}

/**
 * 1 人の画面に送る内容
 * @param {object} table
 * @param {Member} member
 * @param {(id: string) => boolean} isOnline
 */
export function tableView(table, member, isOnline) {
	const seat = seatOf(table, member.id);
	return {
		type: 'state',
		version: table.version,
		name: member.name,
		seat,
		seats: table.seats.map((m, i) => (m ? { name: m.name, online: isOnline(m.id), ready: table.ready[i] } : null)),
		aborting: table.aborting,
		game: table.game ? viewFor(table.game, seat) : null,
		events: table.game?.events ?? [],
		history: table.game ? [] : table.history,
	};
}
