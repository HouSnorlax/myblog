// 対局が始まる前の部屋。席・準備・これまでの成績
import { button, el, plain, redraw, signClass, signed } from './dom';
import type { HistoryEntry, State } from './types';

const dateFormat = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export class Lobby {
	#seats = el('ul', 'seats');
	#actions = el('div', 'lobby-actions');
	#history = el('section', 'history');
	#send: (message: object) => void;

	constructor(root: HTMLElement, send: (message: object) => void) {
		this.#send = send;
		root.append(this.#seats, this.#actions, this.#history);
	}

	render(state: State) {
		const { seat, seats, history } = state;
		redraw(this.#seats, [seats, seat], () =>
			seats.map((member, i) => {
				if (!member) return el('li', 'seat is-empty', el('span', 'seat-name', '空席'));
				const status = !member.online ? '切断中' : member.ready ? '準備完了' : '準備中';
				return el(
					'li',
					`seat ${member.ready ? 'is-ready' : ''} ${i === seat ? 'is-me' : ''}`,
					el('span', 'seat-name', member.name),
					el('span', 'seat-status', status),
				);
			}),
		);

		// 空席がなくても、切断中の人の席には座れる
		const canJoin = seat === null && seats.some((m) => !m?.online);
		const ready = seat !== null && Boolean(seats[seat]?.ready);
		redraw(this.#actions, [seat, canJoin, ready], () => {
			if (seat === null) {
				return [
					canJoin && button('action is-main', () => this.#send({ type: 'join' }), '席に着く'),
					el('p', 'waiting', canJoin ? '空いている席があります' : '満席です。始まると観戦できます'),
				];
			}
			return [
				button(
					ready ? 'action is-pass' : 'action is-main',
					() => this.#send({ type: 'ready', value: !ready }),
					ready ? '準備を取り消す' : '準備する',
				),
				button('action is-pass', () => this.#send({ type: 'leave' }), '席を立つ'),
				el('p', 'waiting', '3人が準備すると始まります。親と席順はくじ引きで決まります'),
			];
		});

		redraw(this.#history, history, () => {
			if (history.length === 0) return [];
			return [
				el('h2', '', 'これまでの成績'),
				totalsTable(history),
				el('ol', 'games', ...[...history].reverse().map(gameLine)),
				button(
					'small-button',
					() => {
						if (window.confirm('これまでの成績をすべて消しますか？元には戻せません。')) this.#send({ type: 'clear' });
					},
					'成績を消す',
				),
			];
		});
	}
}

/** 名前ごとの合計。得点の高い順に並べる */
function totalsTable(history: HistoryEntry[]) {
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
		el('thead', '', el('tr', '', ...['', '1着', '2着', '3着', '得点', '祝儀'].map((text) => el('th', '', text)))),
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
