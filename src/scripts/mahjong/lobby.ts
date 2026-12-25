// 対局が始まる前の部屋。打つゲーム・席・準備・これまでの成績
import { GAMES } from '../../../worker/mahjong/limits.js';
import { button, el, plain, redraw, signClass, signed } from './dom';
import type { HistoryEntry, RuleName, Seat, State } from './types';

const RULES = Object.keys(GAMES) as RuleName[];
const GAME_NOTES: Record<RuleName, string> = {
	gotou: '東南戦\n35,000点持ち\n季節牌・河遊び',
	ragna: '東風戦\n45,000点持ち\nチー・ラグナ立直',
};

const dateFormat = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export class Lobby {
	#games = el('section', 'game-choice');
	#seats = el('ul', 'seats');
	#actions = el('div', 'lobby-actions');
	#histories = el('div');
	#send: (message: object) => void;

	constructor(root: HTMLElement, send: (message: object) => void) {
		this.#send = send;
		root.append(this.#games, this.#seats, this.#actions, this.#histories);
	}

	render(state: State) {
		const { rule, seat, seats, history } = state;
		redraw(this.#games, rule, () => [
			el('h2', '', '打つゲーム'),
			el('div', 'game-cards', ...RULES.map((name) => this.#gameCard(name, name === rule))),
			el('p', 'waiting', '誰でも選べます。変えると、全員の準備が取り消されます'),
		]);

		redraw(this.#seats, [seats, seat], () =>
			seats.map((member, i) => {
				if (!member) {
					// 何も入れない行も空けておく（人や BOT が入ったときに、文字やボタンの位置が変わらないように）
					return el(
						'li',
						'seat is-empty',
						el('span', 'seat-name', '空席'),
						el('span', 'seat-status', '\u00a0'),
						el('span', 'seat-slot', seat !== null && this.#botButton(i)),
					);
				}
				const status = member.online
					? el('span', 'seat-status', member.ready ? '準備完了' : '準備中')
					: el('span', 'tag is-offline', '切断中');
				return el(
					'li',
					`seat ${member.ready ? 'is-ready' : ''} ${i === seat ? 'is-me' : ''}`,
					el('span', 'seat-name', member.name),
					status,
					el('span', 'seat-slot', (member.bot || !member.online) && this.#removeButton(i, member)),
				);
			}),
		);

		const ready = seat !== null && Boolean(seats[seat]?.ready);
		// 席に着いていない人への案内。空席がなくても、BOT か切断中の人の席には着ける（「外す」を押さなくてもよい）
		const hasBot = seats.some((m) => m?.bot);
		const canJoin = hasBot || seats.some((m) => !m?.online);
		const full = hasBot ? 'BOTと代わって席に着けます' : canJoin ? '切断中の人の席に着けます' : '満席です。始まると観戦できます';
		const guide = seats.includes(null) ? '空いている席があります。3人そろわなくても、BOTを入れて打てます' : full;
		redraw(this.#actions, seat === null ? guide : [seat, ready, rule], () => {
			if (seat === null) {
				return [
					canJoin && button('action is-main', () => this.#send({ type: 'join' }), '席に着く'),
					el('p', 'waiting', guide),
				];
			}
			return [
				button(
					ready ? 'action is-pass' : 'action is-main',
					() => this.#send({ type: 'ready', value: !ready, rule }),
					ready ? '準備を取り消す' : '準備する',
				),
				button('action is-pass', () => this.#send({ type: 'leave' }), '席を立つ'),
				el('p', 'waiting', '3人が準備すると始まります。親と席順はくじ引きで決まります'),
				el('p', 'waiting', 'BOTが入った対局は、成績に残りません'),
			];
		});

		// 選んでいるゲームの成績を先に出す
		redraw(this.#histories, [history, rule], () =>
			[rule, ...RULES.filter((name) => name !== rule)].map((name) => {
				const games = history.filter((entry) => entry.rule === name);
				return games.length > 0 && this.#historyOf(name, games);
			}),
		);
	}

	#gameCard(rule: RuleName, isChosen: boolean) {
		const node = button(
			'game-card',
			() => this.#send({ type: 'rule', rule }),
			el('strong', '', GAMES[rule]),
			el('span', 'game-note', GAME_NOTES[rule]),
			el('span', 'game-mark', isChosen ? '✓ 選択中' : 'これにする'),
		);
		node.setAttribute('aria-pressed', String(isChosen));
		return node;
	}

	#botButton(seat: number) {
		return button('action', () => this.#send({ type: 'bot', seat }), el('span', '', 'BOTを', el('wbr'), '入れる'));
	}

	/** BOT か、切断中の人を席から外す。戻ってくればまた座れるので、確かめずに外す */
	#removeButton(seat: number, { name, bot }: Seat) {
		const node = button('action', () => this.#send({ type: 'remove', seat }), '外す');
		node.setAttribute('aria-label', `${name}${bot ? '' : 'さん'}を席から外す`);
		return node;
	}

	#historyOf(rule: RuleName, games: HistoryEntry[]) {
		const clear = () => {
			if (window.confirm(`${GAMES[rule]}の成績をすべて消しますか？元には戻せません。`)) this.#send({ type: 'clear', rule });
		};
		return el(
			'section',
			'history',
			el('h2', '', `これまでの成績（${GAMES[rule]}）`),
			totalsTable(games, rule === 'ragna' ? 'pt' : '得点'),
			el('ol', 'games', ...[...games].reverse().map(gameLine)),
			button('small-button', clear, '成績を消す'),
		);
	}
}

/** 名前ごとの合計。得点の高い順に並べる */
function totalsTable(history: HistoryEntry[], scoreLabel: string) {
	const totals = new Map<string, { places: number[]; score: number; chips: number }>();
	for (const game of history) {
		game.order.forEach((seat, place) => {
			const total = totals.get(game.names[seat]) ?? { places: [0, 0, 0], score: 0, chips: 0 };
			total.places[place]++;
			total.score += game.scores[seat];
			total.chips += game.chips[seat];
			totals.set(game.names[seat], total);
		});
	}
	const rows = [...totals].sort(([, a], [, b]) => b.score - a.score);
	const change = (n: number) => el('td', signClass(n), signed(n));
	return el(
		'table',
		'totals',
		el('thead', '', el('tr', '', ...['', '1着', '2着', '3着', scoreLabel, '祝儀'].map((text) => el('th', '', text)))),
		el(
			'tbody',
			'',
			...rows.map(([name, { places, score, chips }]) =>
				el('tr', '', el('th', '', name), ...places.map((n) => el('td', '', String(n))), change(score), change(chips)),
			),
		),
	);
}

function gameLine(game: HistoryEntry) {
	return el(
		'li',
		'',
		el('time', '', dateFormat.format(new Date(game.at))),
		...game.order.map((seat) =>
			el(
				'span',
				'',
				`${game.names[seat]} `,
				el('b', signClass(game.scores[seat]), signed(game.scores[seat])),
				el('small', '', `（${plain(game.points[seat])}点・祝儀 ${signed(game.chips[seat])}）`),
			),
		),
	);
}
