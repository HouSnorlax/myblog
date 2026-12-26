// 対局が始まる前の部屋。打つゲーム・席・準備・使う宝石・これまでの成績
import { GAMES } from '../../../worker/mahjong/limits.js';
import { JEWEL_NAMES, pocchiFor, tileName } from '../../../worker/mahjong/tiles.js';
import type { JewelChoice } from '../../../worker/mahjong/tiles.js';
import { button, el, plain, redraw, signClass, signed, tile } from './dom';
import { JEWEL_EFFECTS, POCCHI_EFFECTS, SUITS, optionsOf } from './jewels';
import type { Suit } from './jewels';
import type { HistoryEntry, RuleName, Seat, State } from './types';

const RULES = Object.keys(GAMES) as RuleName[];
const GAME_NOTES: Record<RuleName, string> = {
	gotou: '東南戦\n35,000点持ち\n季節牌・河遊び',
	ragna: '東風戦\n45,000点持ち\nチー・ラグナ立直',
	jewel: '東風戦\n25,000点持ち\n宝石の牌',
};
/** 打つ人数 */
const PLAYERS: Record<RuleName, number> = { gotou: 3, ragna: 3, jewel: 4 };
/** 得点の単位 */
const SCORE_LABELS: Record<RuleName, string> = { gotou: '得点', ragna: 'pt', jewel: '合計' };

const dateFormat = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export class Lobby {
	#games = el('section', 'game-choice');
	#seats = el('ul', 'seats');
	#actions = el('div', 'lobby-actions');
	#jewels = el('section', 'jewel-choice');
	#histories = el('div');
	#send: (message: object) => void;

	constructor(root: HTMLElement, send: (message: object) => void) {
		this.#send = send;
		// 宝石は、ゲームを変えたときに席とボタンの位置が動かないよう、その下に出す
		root.append(this.#games, this.#seats, this.#actions, this.#jewels, this.#histories);
	}

	render(state: State) {
		const { rule, jewels, seat, seats, history } = state;
		redraw(this.#games, rule, () => [
			el('h2', '', '打つゲーム'),
			el('div', 'game-cards', ...RULES.map((name) => this.#gameCard(name, name === rule))),
			el('p', 'waiting', '誰でも選べます。変えると、全員の準備が取り消されます'),
		]);

		this.#seats.style.setProperty('--seats', String(seats.length));
		this.#seats.classList.toggle('has-four', seats.length === 4);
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
		const guide = seats.includes(null) ? `空いている席があります。${seats.length}人そろわなくても、BOTを入れて打てます` : full;
		redraw(this.#actions, seat === null ? guide : [seat, ready, rule, jewels], () => {
			if (seat === null) {
				return [
					canJoin && button('action is-main', () => this.#send({ type: 'join' }), '席に着く'),
					el('p', 'waiting', guide),
				];
			}
			return [
				button(
					ready ? 'action is-pass' : 'action is-main',
					// 画面に出ているゲームと宝石を送る。押すのと同時に変わっていたら、断ってもらえる
					() => this.#send({ type: 'ready', value: !ready, rule, jewels }),
					ready ? '準備を取り消す' : '準備する',
				),
				button('action is-pass', () => this.#send({ type: 'leave' }), '席を立つ'),
				el('p', 'waiting', `${seats.length}人が準備すると始まります。親と席順はくじ引きで決まります`),
				el('p', 'waiting', 'BOTが入った対局は、成績に残りません'),
				jewels && el('p', 'waiting', '使う宝石は、この下で選べます'),
			];
		});

		redraw(this.#jewels, jewels ?? null, () => (jewels ? this.#jewelChoice(jewels) : []));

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
			el('span', 'game-note', `${PLAYERS[rule]}人打ち\n${GAME_NOTES[rule]}`),
			el('span', 'game-mark', isChosen ? '✓ 選択中' : 'これにする'),
		);
		node.setAttribute('aria-pressed', String(isChosen));
		return node;
	}

	/** 色ごとに 1 種類ずつ選ぶ宝石と、それに合わせて決まるポッチ */
	#jewelChoice(jewels: JewelChoice) {
		const line = (id: number, effect: string) =>
			el('li', '', tile(id), el('span', '', el('b', '', tileName(id)), effect));
		return [
			el('h2', '', '使う宝石'),
			el('p', 'waiting', '五筒・五索・五萬に、選んだ宝石が3枚ずつ入ります'),
			el('p', 'waiting', '誰でも選べます。変えると、全員の準備が取り消されます'),
			...SUITS.map((suit) =>
				el('div', 'jewel-options', ...optionsOf(suit).map(({ jewel, id }) => this.#jewelButton(jewels, suit, jewel, id))),
			),
			el('h3', '', '選んだ宝石の効果'),
			el(
				'ul',
				'tile-effects',
				...SUITS.map((suit) => {
					const { jewel, id } = optionsOf(suit).find((option) => option.jewel === jewels[suit])!;
					return line(id, JEWEL_EFFECTS[jewel]);
				}),
				...pocchiFor(jewels).map((id) => line(id, POCCHI_EFFECTS[id])),
			),
		];
	}

	#jewelButton(jewels: JewelChoice, suit: Suit, jewel: JewelChoice[Suit], id: number) {
		const isChosen = jewels[suit] === jewel;
		const node = button(
			'jewel-option',
			() => this.#send({ type: 'jewels', jewels: { ...jewels, [suit]: jewel } }),
			tile(id),
			el('span', '', JEWEL_NAMES[jewel]),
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
			totalsTable(games, SCORE_LABELS[rule], PLAYERS[rule]),
			el('ol', 'games', ...[...games].reverse().map(gameLine)),
			button('small-button', clear, '成績を消す'),
		);
	}
}

/** 名前ごとの合計。得点の高い順に並べる */
function totalsTable(history: HistoryEntry[], scoreLabel: string, players: number) {
	const totals = new Map<string, { places: number[]; score: number; chips: number }>();
	for (const game of history) {
		game.order.forEach((seat, place) => {
			const total = totals.get(game.names[seat]) ?? { places: Array<number>(players).fill(0), score: 0, chips: 0 };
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
		el(
			'thead',
			'',
			el('tr', '', ...['', ...Array.from({ length: players }, (_, i) => `${i + 1}着`), scoreLabel, '祝儀'].map((text) => el('th', '', text))),
		),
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
