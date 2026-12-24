// 局の結果と、終局の成績
import { kindName, tileName } from '../../../worker/mahjong/tiles.js';
import { LAST_ROUND, meldTiles, roundName } from './board';
import { button, el, plain, redraw, signClass, signed, tile } from './dom';
import type { FinalView, Flips, PlayView, Roll, RuleName, State, Win } from './types';

/** アリスとチューリップを 1 組ずつめくって見せる間隔（秒） */
const FLIP_SECONDS = 0.7;
/** めくり終わるまでの時間（秒） */
export const flipSeconds = ({ flips }: Win) => (flips ? 0.5 + flips.steps.length * FLIP_SECONDS : 0);

export class ResultPanel {
	#root: HTMLElement;
	#act: (action: string) => void;
	#wins = el('div', 'wins');
	#rolls = el('div', 'rolls');
	#changes = el('div', 'changes');
	#actions = el('div', 'result-actions');
	#peek: HTMLButtonElement;

	constructor(root: HTMLElement, act: (action: string) => void) {
		this.#root = root;
		this.#act = act;
		this.#peek = button('small-button peek', () => this.#setPeeking(!root.classList.contains('is-peeking')));
		const side = el('div', 'result-side', this.#rolls, this.#changes);
		root.append(el('div', 'card result-card', this.#wins, side, this.#actions), this.#peek);
		this.#setPeeking(false);
	}

	/** 結果を一時的によけて、卓を見る */
	#setPeeking(peeking: boolean) {
		this.#root.classList.toggle('is-peeking', peeking);
		this.#peek.textContent = peeking ? '結果に戻る' : '卓を見る';
	}

	get isOpen() {
		return !this.#root.hidden;
	}

	close() {
		this.#root.hidden = true;
		this.#setPeeking(false);
	}

	/** @param pending 送った操作の返事を待っているか */
	render(state: State, pending: boolean) {
		const game = state.game as PlayView;
		const { result } = game;
		if (!result) return;
		this.#root.hidden = false;
		const nameOf = (seat: number) => state.seats[seat]?.name ?? '';

		// 同じ局の間は作り直さない（めくる動きを最初からやり直さないため）
		redraw(this.#wins, [game.round, result.honba, result.wins], () => {
			const title = el('p', 'result-round', `${roundName(game.round)} ${result.honba}本場`);
			if (result.type === 'draw') return [title, ...drawSections(game, nameOf)];
			return [title, ...result.wins.map((win) => winSection(win, game, nameOf))];
		});
		redraw(this.#rolls, result.rolls, () => result.rolls.map((roll) => rollLine(roll, state.rule, nameOf(roll.seat))));
		redraw(this.#changes, [game.points, game.chips, result.ok, state.seats], () => [changesTable(state, game)]);

		const actions = pending ? [] : (game.me?.actions ?? []);
		const roll = result.rolls.find((r) => !r.done);
		const waiting = roll
			? `${nameOf(roll.seat)}さんがサイコロを振ります`
			: `ほかの人を待っています（${result.ok.filter(Boolean).length} / 3）`;
		// 押せる間は、ほかの人の返事が届いてもボタンを作り直さない（作り直すと、ちょうど押していた操作が消える）
		redraw(this.#actions, actions.length > 0 ? [game.round, actions, result.rolls.length] : waiting, () => {
			const choice = (className: string, action: string, text: string) =>
				button(`action ${className}`, () => this.#act(action), text);
			if (actions.includes('roll')) return [choice('is-win', 'roll', 'サイコロを振る')];
			if (actions.includes('ok')) {
				if (!actions.includes('stop')) return [choice('is-main', 'ok', '次へ')];
				// 最後の局なら終わるかどうか、その前の局なら親を流すかどうかを選ぶ
				const [stop, stay] = game.round === LAST_ROUND ? ['ここで終わる', '続ける'] : ['親を流す', '連荘する'];
				return [choice('is-pass', 'stop', stop), choice('is-main', 'ok', stay)];
			}
			return [el('p', 'waiting', waiting)];
		});
	}
}

function winSection(win: Win, game: PlayView, nameOf: (seat: number) => string) {
	const player = game.players[win.seat];
	const label = win.by === 'nagashi' ? '流し役満' : win.from === null ? 'ツモ' : 'ロン';
	const section = el(
		'section',
		'win',
		el(
			'h2',
			'win-title',
			el('span', 'win-label', label),
			el('span', 'win-name', nameOf(win.seat)),
			win.from !== null && el('span', 'win-from', `放銃 ${nameOf(win.from)}`),
		),
	);
	if (win.id !== null) {
		section.append(
			el(
				'div',
				'win-tiles',
				...(player.tiles ?? []).map((id) => tile(id)),
				tile(win.id, 'is-drawn'),
				...player.melds.map((meld) => meldTiles(meld, win.seat, [])),
			),
			el(
				'div',
				'win-dora',
				el('span', 'label', 'ドラ表示'),
				...game.indicators.map((id) => tile(id)),
				win.ura.length > 0 && el('span', 'label', '裏'),
				...win.ura.map((id) => tile(id)),
				(player.nuki.length > 0 || player.seasons.length > 0) && el('span', 'label', '抜き'),
				...[...player.nuki, ...player.seasons].map((id) => tile(id)),
			),
		);
	}
	if (win.id !== null && win.pocchiAs !== null) {
		section.append(el('p', 'win-note', `${tileName(win.id)}を${kindName(win.pocchiAs)}としてアガり`));
	}

	const yaku =
		win.yakuman.length > 0
			? win.yakuman.map((name) => el('li', 'is-yakuman', name))
			: win.yaku.map(([name, han]) => el('li', '', name, el('span', 'count', `${han}翻`)));
	section.append(el('ul', 'yaku', ...yaku));

	const isYakuman = win.yakuman.length > 0;
	const rank = isYakuman ? win.rankName : win.rankName.endsWith('翻') ? `${win.han}翻` : `${win.han}翻 ${win.rankName}`;
	section.append(
		el(
			'p',
			'win-score',
			el('span', 'win-rank', rank, win.note && el('small', '', `（${win.note}）`)),
			el('strong', 'win-points', `${plain(win.points)}点`),
		),
	);

	if (win.flips) section.append(flipLine(win.flips));
	const { chipTotal, allChips, doubles = [] } = win;
	const times = 1 + doubles.length;
	const total =
		win.from === null
			? `2人から${chipTotal + allChips}枚ずつ`
			: [chipTotal > 0 && `${chipTotal}枚`, allChips > 0 && `2人から${allChips}枚ずつ`].filter(Boolean).join('と、');
	const chips = el(
		'div',
		'win-chips',
		el('span', 'label', '祝儀'),
		el(
			'ul',
			'yaku',
			...win.chips.map(([name, count]) => el('li', '', name, el('span', 'count', `${count}枚`))),
			allChips > 0 && el('li', '', '四北四華', el('span', 'count', `${allChips}枚オール`)),
			chipTotal + allChips === 0 && el('li', '', 'なし'),
		),
		times > 1 && chipTotal > 0 && el('p', 'win-double', `${doubles.join('・')}で${times}倍（${chipTotal / times}枚 → ${chipTotal}枚）`),
		chipTotal + allChips > 0 && el('strong', 'win-chip-total', total),
	);
	chips.style.animationDelay = `${flipSeconds(win)}s`;
	section.append(chips);
	return section;
}

/** めくった牌と、当たりの祝儀の枚数を、1 組ずつ順に見せる */
function flipLine({ tulip, both, steps, rate }: Flips) {
	const name = tulip ? (both ? 'チューリップ（上下）' : 'チューリップ') : 'アリス';
	const line = el('div', 'flips', el('span', 'label', name));
	steps.forEach((step, i) => {
		const hits = step.reduce((sum, s) => sum + s.hits, 0);
		const node = el(
			'span',
			hits > 0 ? 'flip is-hit' : 'flip',
			el('span', 'flip-tiles', ...step.map((s) => tile(s.id))),
			el('span', 'flip-hits', hits > 0 ? `+${hits * rate}` : 'はずれ'),
		);
		node.style.animationDelay = `${0.5 + i * FLIP_SECONDS}s`;
		line.append(node);
	});
	return line;
}

function drawSections(game: PlayView, nameOf: (seat: number) => string) {
	const tenpai = game.players.map((player, seat) => ({ player, seat })).filter(({ player }) => player.tiles);
	return [
		el('h2', 'win-title', el('span', 'win-label is-draw', '流局')),
		...tenpai.map(({ player, seat }) =>
			el(
				'section',
				'win',
				el('p', 'win-name', `${nameOf(seat)}（テンパイ）`),
				el(
					'div',
					'win-tiles',
					...(player.tiles ?? []).map((id) => tile(id)),
					...player.melds.map((meld) => meldTiles(meld, seat, [])),
				),
			),
		),
		tenpai.length === 0 && el('p', 'win-note', '全員ノーテン'),
	].filter((node): node is HTMLElement => node !== false);
}

function rollLine(roll: Roll, rule: RuleName, name: string) {
	const last = roll.dice.length - 1;
	return el(
		'div',
		'roll',
		el('span', 'roll-reason', `${rule === 'ragna' ? 'サイコロチャンス' : '出目金'}（${roll.reason}${roll.times > 1 ? `・${roll.times}倍` : ''}） ${name}`),
		...roll.dice.map(([a, b], i) => el('span', i === last ? 'dice is-new' : 'dice', die(a), die(b))),
		roll.dice.length > 0 && el('strong', 'roll-chips', `${roll.chips}枚`),
		roll.dice.length > 0 && !roll.done && el('span', 'roll-again', 'ゾロ目なのでもう1回'),
	);
}

/** サイコロの目。3×3 のマスのうち、目のある場所（左上から 0〜8） */
const PIPS: Record<number, number[]> = {
	1: [4],
	2: [2, 6],
	3: [2, 4, 6],
	4: [0, 2, 6, 8],
	5: [0, 2, 4, 6, 8],
	6: [0, 2, 3, 5, 6, 8],
};

function die(value: number) {
	const node = el('span', `die die-${value}`, ...Array.from({ length: 9 }, (_, i) => el('i', PIPS[value].includes(i) ? 'pip' : '')));
	node.setAttribute('role', 'img');
	node.setAttribute('aria-label', String(value));
	return node;
}

function changesTable(state: State, game: PlayView) {
	const result = game.result!;
	const body = el('tbody');
	// 親から順に並べる
	for (const i of [0, 1, 2]) {
		const seat = (game.dealer + i) % 3;
		const name = el(
			'span',
			'change-name',
			el('span', 'name', state.seats[seat]?.name),
			result.busted.includes(seat) && el('span', 'tag is-offline', '飛び'),
			result.ok[seat] && el('span', 'ok-mark', '✓'),
		);
		body.append(
			el(
				'tr',
				seat === state.seat ? 'is-me' : '',
				el('th', '', name),
				el('td', signClass(result.pointDeltas[seat]), signed(result.pointDeltas[seat])),
				el('td', '', plain(game.points[seat])),
				el('td', signClass(result.chipDeltas[seat]), signed(result.chipDeltas[seat])),
				el('td', '', signed(game.chips[seat])),
			),
		);
	}
	return el(
		'table',
		'',
		el('thead', '', el('tr', '', ...['', '点数', '持ち点', '祝儀', '合計'].map((text) => el('th', '', text)))),
		body,
	);
}

/** 終局の成績。部屋に戻ってからも、閉じるまで出しておく */
export function drawFinal(root: HTMLElement, final: FinalView, rule: RuleName, names: string[], close: () => void) {
	const { order, points, parts, scores, chips } = final;
	/** 1 着から順に並べた、1 項目分の行。項目の名前は、かっこの前で折り返せるようにする */
	const row = (className: string, label: string, values: number[], format = signed) =>
		el('tr', className, el('th', '', label.replace('（', '\u200b（')), ...order.map((seat) => el('td', signClass(values[seat]), format(values[seat]))));
	const chipRow = row('final-chips', '祝儀', chips, (n) => `${signed(n)}枚`);
	const partRows = parts.map(([label, values]) => row('', label, values));
	// ラグナ麻雀では祝儀も点に直して合計に入れ、五等サンマでは別に数える
	const rows =
		rule === 'ragna'
			? [chipRow, ...partRows, row('final-total', '合計（pt）', scores)]
			: [...partRows, row('final-total', '合計', scores), chipRow];
	root.replaceChildren(
		el(
			'div',
			'card final-card',
			el('h2', 'final-title', '終局'),
			el(
				'table',
				rule === 'ragna' ? 'final-table is-ragna' : 'final-table',
				el(
					'thead',
					'',
					el(
						'tr',
						'',
						el('td'),
						...order.map((seat, place) => el('th', '', el('span', 'final-place', `${place + 1}着`), names[seat])),
					),
				),
				el(
					'tbody',
					'',
					row('final-points', '持ち点', points, plain),
					...rows,
				),
			),
			el('div', 'result-actions', button('action is-main', close, '部屋に戻る')),
		),
	);
	root.hidden = false;
}
