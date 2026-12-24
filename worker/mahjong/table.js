// 部屋（卓）の管理。席に着く・BOT・準備・対局の開始と終了・席の引き継ぎ・中止・成績。
// 通信と保存は worker/mahjong/room.js の仕事で、ここは状態（table）を書き換えるだけ

import { chooseAction } from './bot.js';
import { SEATS, act, advance, createGame, legalActions } from './game.js';
import { GAMES, SEAT_KEEP_MINUTES } from './limits.js';
import { ruleOf } from './rules.js';
import { viewFor } from './view.js';

/** 残しておく成績の数（ゲームごと） */
const HISTORY_LIMIT = 50;
/** 対局中に接続が切れてからこの時間がたったら、戻らない人とみなして、中止できることを画面で知らせる */
const AWAY_MS = 60 * 1000;
const SEAT_KEEP_MS = SEAT_KEEP_MINUTES * 60 * 1000;

/**
 * @typedef {object} Member
 * @property {string} id
 * @property {string} name
 * @property {number} [leftAt] 接続が切れた時刻。つながっている間はない
 * @property {boolean} [away] 対局中に切れたまま、しばらく戻らないか
 * @property {boolean} [bot] 人ではなく BOT か。BOT は接続を持たないが、いつも席にいて、準備もできているものとして扱う
 */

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
		/** 次に打つゲーム */
		rule: 'gotou',
		game: null,
		/** 中止を提案した席と、賛成した席 */
		aborting: null,
		/** 終わった対局の成績（新しいものが後ろ） */
		history: [],
	};
}

/** 選んでいるゲーム（対局中はそのゲーム）。名前を保存していない卓・対局・成績は、五等サンマのもの */
const ruleNameOf = ({ rule }) => rule ?? 'gotou';

export const seatOf = (table, memberId) => {
	const seat = table.seats.findIndex((member) => member?.id === memberId);
	return seat === -1 ? null : seat;
};

/**
 * 席に着いている人の接続の状態を、卓に反映する。誰かの接続が変わったときと、定期的な確認のときに呼ぶ。
 * 対局前に切れた人は「準備」を取り消し、しばらく戻らなければ席を空ける。対局中は、続きを打てるように席を残す
 * @param {object} table
 * @param {number} now
 * @param {(id: string) => boolean} isOnline
 * @returns {boolean} 卓が変わったか
 */
export function tidySeats(table, now, isOnline) {
	const before = JSON.stringify([table.seats, table.ready]);
	for (const seat of SEATS) {
		const member = table.seats[seat];
		if (!member || member.bot) continue;
		if (isOnline(member.id)) {
			table.seats[seat] = { id: member.id, name: member.name };
			continue;
		}
		member.leftAt ??= now;
		const gone = now - member.leftAt;
		if (table.game) member.away = gone >= AWAY_MS;
		else if (gone >= SEAT_KEEP_MS) vacate(table, seat);
		else table.ready[seat] = false;
	}
	if (JSON.stringify([table.seats, table.ready]) === before) return false;
	table.version++;
	return true;
}

/** 席を空ける。人が誰もいなくなったら、BOT も席を立つ */
function vacate(table, seat) {
	table.seats[seat] = null;
	if (!table.seats.some((member) => member && !member.bot)) table.seats = [null, null, null];
	table.ready = table.ready.map((ready, i) => ready && table.seats[i] !== null);
}

/** 準備を取り消す。keep の席の準備だけは残す */
function resetReady(table, keep) {
	table.ready = table.seats.map((member, i) => Boolean(member?.bot) || (i === keep && table.ready[i]));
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
	const { emit, isOnline, random } = context;
	const changed = () => {
		table.version++;
		noteOffers(table);
		emit();
		if (table.game) table.game.events = [];
		return null;
	};
	const isHere = (m) => Boolean(m.bot) || isOnline(m.id);
	const startIfReady = () => {
		if (table.ready.every(Boolean) && table.seats.every((m) => m && isHere(m))) start(table, random);
		changed();
		if (table.game) runAhead(table, context, changed);
		return null;
	};

	switch (message.type) {
		case 'join': {
			if (table.game) return '対局中です';
			if (seat !== null) return null;
			// 空いている席がなければ、BOT か、接続が切れている人の席に入る
			let free = table.seats.indexOf(null);
			if (free === -1) free = table.seats.findIndex((m) => m.bot);
			if (free === -1) free = table.seats.findIndex((m) => !isOnline(m.id));
			if (free === -1) return '満席です';
			table.seats[free] = { id: member.id, name: member.name };
			table.ready[free] = false;
			return changed();
		}
		case 'leave': {
			if (table.game) return '対局中です';
			if (seat === null) return null;
			vacate(table, seat);
			return changed();
		}
		// 空いている席に BOT を入れる。3 人そろうのを待っていた人が、知らないうちに BOT と打ち始めないよう、
		// ほかの人には準備し直してもらう
		case 'bot': {
			if (table.game) return '対局中です';
			if (seat === null) return '先に席に着いてください';
			const target = message.seat;
			if (!SEATS.includes(target)) return 'その席はありません';
			if (table.seats[target]) return null;
			const number = table.seats.some((m) => m?.id === 'bot-1') ? 2 : 1;
			table.seats[target] = { id: `bot-${number}`, name: `BOT ${number}`, bot: true };
			resetReady(table, seat);
			return startIfReady();
		}
		// BOT か、接続が切れている人を席から外す。切れた人は、戻ってくればまた空いている席に座れる
		case 'remove': {
			if (table.game) return '対局中です';
			const target = message.seat;
			if (!SEATS.includes(target)) return 'その席はありません';
			if (!table.seats[target]) return null;
			if (isOnline(table.seats[target].id)) return 'その席の人は接続中です';
			vacate(table, target);
			return changed();
		}
		// 知らないうちに違うゲームが始まらないよう、変えたら全員に準備し直してもらう
		case 'rule': {
			if (table.game) return '対局中です';
			const { rule } = message;
			if (typeof rule !== 'string' || !Object.hasOwn(GAMES, rule)) return 'そのゲームはありません';
			if (rule === ruleNameOf(table)) return null;
			table.rule = rule;
			resetReady(table);
			return changed();
		}
		case 'ready': {
			if (table.game) return '対局中です';
			if (seat === null) return '先に席に着いてください';
			const name = ruleNameOf(table);
			// 準備を押すのと同時に、ほかの人がゲームを変えたとき。ゲームを選べなかった頃の画面を開いたままの人も、ここで分かる
			if (message.value === true && (message.rule ?? 'gotou') !== name) {
				return `打つゲームは${GAMES[name]}です。画面と違うときは、ページを読み込み直してください`;
			}
			table.ready[seat] = message.value === true;
			return startIfReady();
		}
		case 'act': {
			if (!table.game) return '対局は始まっていません';
			if (seat === null) return '席に着いていません';
			// 送る間に選択肢が変わっていたら、今の画面を見て選び直してもらう
			if (!(message.version >= table.offers[seat].since)) return '状況が変わりました';
			if (typeof message.action !== 'string' || !act(table.game, seat, message.action, random)) return 'その操作はできません';
			changed();
			runAhead(table, context, changed);
			return null;
		}
		// 画面が、ここまでを見せ終わった。BOT の番なら 1 手だけ進める（速すぎて目が追えなくならないように）。
		// 席に着いている人の画面から 1 つずつ届くので、2 つ目からは番号が古くなっていて、何もしない
		case 'next': {
			const bot = botToMove(table);
			if (seat === null || bot === null || message.version !== table.version) return null;
			act(table.game, bot, botChoice(table.game, bot), random);
			changed();
			runAhead(table, context, changed);
			return null;
		}
		case 'takeover': {
			if (!table.game) return '対局は始まっていません';
			if (seat !== null) return 'すでに席に着いています';
			const target = message.seat;
			if (!SEATS.includes(target)) return 'その席はありません';
			if (isHere(table.seats[target])) return 'その席の人は接続中です';
			table.seats[target] = { id: member.id, name: member.name };
			table.aborting = null;
			return changed();
		}
		case 'abort': {
			if (!table.game) return '対局は始まっていません';
			const playing = SEATS.filter((s) => !table.seats[s].bot && isOnline(table.seats[s].id));
			// 席の人が誰もつながっていなければ、見ている人が終わらせてよい
			if (seat === null && playing.length > 0) return '席に着いていません';
			if (message.value !== true) {
				if (!table.aborting) return null;
				table.aborting = null;
				return changed();
			}
			if (seat !== null) {
				table.aborting ??= { by: seat, agreed: [] };
				if (!table.aborting.agreed.includes(seat)) table.aborting.agreed.push(seat);
			}
			// 接続している参加者が全員賛成したら、成績を残さずに終える
			if (playing.every((s) => table.aborting.agreed.includes(s))) finish(table, isOnline);
			return changed();
		}
		// ゲームの名前があれば、そのゲームの成績だけを消す
		case 'clear': {
			if (table.game) return '対局中です';
			const { rule } = message;
			table.history = rule === undefined ? [] : table.history.filter((entry) => ruleNameOf(entry) !== rule);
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
	table.game = createGame(random, ruleNameOf(table));
}

/** 人の操作か、BOT の番が来るまで進める。対局が終わったら成績を残して部屋に戻る */
function runAhead(table, { now, isOnline, random }, changed) {
	for (;;) {
		if (advance(table.game)) changed();
		else if (!answerAsBots(table, random, changed)) break;
	}
	const { final } = table.game;
	if (!final) return;
	// 成績は、人だけで打った対局のものを残す
	if (!table.seats.some((m) => m.bot)) addHistory(table, final, now);
	finish(table, isOnline);
	changed();
}

function addHistory(table, final, now) {
	const rule = ruleNameOf(table.game);
	table.history.push({
		at: now,
		rule,
		names: table.seats.map((m) => m.name),
		order: final.order,
		points: final.points,
		scores: final.scores,
		chips: final.chips,
	});
	const same = table.history.filter((entry) => ruleNameOf(entry) === rule);
	const dropped = new Set(same.slice(0, -HISTORY_LIMIT));
	table.history = table.history.filter((entry) => !dropped.has(entry));
}

/** 対局を終えて部屋に戻る。接続が切れている人の席は空ける */
function finish(table, isOnline) {
	table.game = null;
	table.aborting = null;
	resetReady(table);
	for (const seat of SEATS) {
		const member = table.seats[seat];
		if (member && !member.bot && !isOnline(member.id)) vacate(table, seat);
	}
}

// ---------------------------------------------------------------- BOT

/** 1 手選ぶか、サイコロを振る番になっている BOT の席。画面に見せる間を空けるため、next が届くまで進めない */
function botToMove({ game, seats }) {
	if (!game?.hand) return null;
	const { hand, result } = game;
	const seat = result ? result.rolls.find((roll) => !roll.done)?.seat : hand.state === 'turn' ? hand.turn : undefined;
	return seats[seat]?.bot ? seat : null;
}

/** 鳴くかどうかと、結果の確認には、BOT はすぐに答える。答えることがあれば true */
function answerAsBots(table, random, changed) {
	const { game, seats } = table;
	let hasAnswered = false;
	for (const seat of SEATS) {
		if (!seats[seat].bot || seat === botToMove(table) || legalActions(game, seat).length === 0) continue;
		act(game, seat, botChoice(game, seat), random);
		hasAnswered = true;
	}
	if (!hasAnswered) return false;
	// ほかの人の返事を待つか、次のツモに進むだけなら、画面は変わらない。BOT が鳴けたかどうかが分からないよう、何も送らない
	if (game.hand?.state !== 'call' && game.hand?.state !== 'draw') changed();
	return true;
}

/** BOT の選んだ操作。BOT には、その席の人の画面に送るものと同じ内容だけを渡す */
function botChoice(game, seat) {
	const view = viewFor(game, seat);
	const { actions } = view.me;
	try {
		const action = chooseAction(view, ruleOf(game));
		if (actions.includes(action)) return action;
		console.error('mahjong bot chose an impossible action:', action);
	} catch (err) {
		console.error('mahjong bot failed:', err instanceof Error ? err.stack : String(err));
	}
	// 考えられなかったときも、対局は止めない。最後にあるのは、鳴かないか、引いた牌を切る操作
	return actions.at(-1);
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
		seats: table.seats.map((m, i) =>
			m
				? {
						name: m.name,
						bot: Boolean(m.bot),
						online: Boolean(m.bot) || isOnline(m.id),
						away: Boolean(m.away),
						ready: table.ready[i],
					}
				: null,
		),
		aborting: table.aborting,
		/** BOT の番か。見せ終わった画面が、next を送って 1 手進める */
		botTurn: botToMove(table) !== null,
		rule: ruleNameOf(table.game ?? table),
		game: table.game ? viewFor(table.game, seat) : null,
		events: table.game?.events ?? [],
		history: table.game ? [] : table.history.map((entry) => ({ ...entry, rule: ruleNameOf(entry) })),
	};
}
