// 卓の表示と、手牌・ボタンの操作
import { doraOf, kindName, kindOf, tileName } from '../../../worker/mahjong/tiles.js';
import { button, el, kindTile, plain, redraw, signClass, signed, tile, tileBack } from './dom';
import type { Child } from './dom';
import type { Settings } from './settings';
import type { GameEvent, Meld, OwnView, PlayView, PlayerView, RuleName, State, Wait, Win } from './types';

type Place = 'left' | 'right' | 'top' | 'me';
/** 宣言できるリーチの種類（worker/mahjong/rules.js の riichiKinds） */
type RiichiKind = 'riichi' | 'ragna' | 'open' | 'twin';
/** 手牌を押したときにすること */
type Mode = 'discard' | RiichiKind;
/** top（向かい）は、4 人で打つゲームだけで使う */
const PLACES: Place[] = ['left', 'right', 'top', 'me'];

const WINDS = new Map([
	[20, '東'],
	[21, '南'],
	[22, '西'],
	[23, '北'],
]);

/** リーチの名前。tag は、名前の横の札に入る長さにしたもの。color は、見分けるための色を付けるクラス */
const RIICHI: Record<RiichiKind, { name: string; tag: string; color: string; note?: string }> = {
	riichi: { name: 'リーチ', tag: 'リーチ', color: '' },
	ragna: { name: 'ラグナ立直', tag: 'ラグナ', color: 'is-ragna' },
	open: { name: 'オープンリーチ', tag: 'オープン', color: 'is-open', note: '供託は2,000点で、手牌を全員に見せます' },
	twin: { name: 'ダブルターコイズ', tag: 'ターコイズ', color: 'is-twin', note: '次の番から、2回ずつツモります' },
};
const RIICHI_KINDS = Object.keys(RIICHI) as RiichiKind[];
/** その人がしているリーチの種類 */
const riichiOf = (player: PlayerView) => RIICHI_KINDS.find((kind) => kind !== 'riichi' && player[kind]) ?? 'riichi';

/** 鳴きやロンの対象になった牌の呼び方（by は worker/mahjong/game.js の hand.call） */
const CALLED: Record<string, string> = { discard: '捨て牌', nuki: '抜いた北', kakan: '加カンした牌', ankan: '暗カンした牌' };

/** 河がこの枚数を超えたら 4 段目、5 段目になる（1 段は 6 枚） */
const THREE_ROWS = 18;
const FOUR_ROWS = 24;

/** 局の名前。round は 0（東1局）から数える */
export const roundName = (round: number, players: number) => `${round < players ? '東' : '南'}${(round % players) + 1}局`;

/** 画面の並び。右が次にツモる人（下家）、左が自分の前の人（上家）、4 人なら向かいがその間の人（対面） */
function seatsAround(bottom: number, players: number): Map<Place, number> {
	const seats = new Map<Place, number>([
		['me', bottom],
		['right', (bottom + 1) % players],
		['left', (bottom + players - 1) % players],
	]);
	return players === 4 ? seats.set('top', (bottom + 2) % 4) : seats;
}

interface Options {
	act(action: string): void;
	takeOver(seat: number): void;
	openMenu(): void;
	settings: Settings;
	onSettings(): void;
}

/** 1 人分の表示。どこにどの向きで置くかは mahjong.css が決める */
const createSeat = (place: Place) => ({
	/** 名前と祝儀 */
	plate: el('div', 'plate'),
	/** 中央の表示に出す、風と点数 */
	score: el('div', `score score-${place}`),
	/** 相手の伏せた手牌。自分の手牌は #hand に出す */
	concealed: el('div', 'concealed'),
	/** 自動で抜いた季節牌や五萬と、抜いた北 */
	extras: el('div', 'extras'),
	melds: el('div', 'melds'),
	river: el('div', 'river'),
	callout: el('div', 'callout'),
});

export class Board {
	#root: HTMLElement;
	#options: Options;
	#seats = { left: createSeat('left'), right: createSeat('right'), top: createSeat('top'), me: createSeat('me') };
	#indicators = el('div', 'indicators');
	#round = el('div', 'round');
	#waits = el('div', 'waits');
	#controls = el('div', 'controls');
	#actions = el('div', 'actions');
	#hand = el('div', 'hand');

	#state: State | null = null;
	#live = false;
	/** リーチのボタンを押すと、切る牌を選ぶ間だけ変わる */
	#mode: Mode = 'discard';
	/** チーに使う牌を選んでいるか */
	#isChoosingChi = false;
	/** 1 回目のタップで選んだ牌 */
	#selected: number | null = null;
	/** マウスを乗せている牌（リーチの待ちを見せる） */
	#hovered: number | null = null;
	/** 今の操作が、指で始まったものか */
	#touching = false;

	constructor(root: HTMLElement, options: Options) {
		this.#root = root;
		this.#options = options;
		const { left, right, top, me } = this.#seats;
		const side = (place: Place, { plate, concealed, extras, melds }: typeof left) =>
			el('section', `side side-${place}`, plate, el('div', 'rack', melds, extras, concealed));
		root.append(
			side('left', left),
			side('right', right),
			side('top', top),
			el('div', 'center', this.#indicators, this.#round, left.score, right.score, top.score, me.score),
			...PLACES.map((place) => el('div', `pond pond-${place}`, this.#seats[place].river, this.#seats[place].callout)),
			this.#waits,
			el('div', 'bar', this.#controls, me.plate),
			me.extras,
			me.melds,
			el('div', 'hand-area', this.#actions, this.#hand),
		);

		this.#hand.addEventListener('pointerdown', (event) => (this.#touching = event.pointerType === 'touch'));
		this.#hand.addEventListener('click', (event) => {
			const id = tileIdAt(event.target);
			// 指では隣の牌を押しやすいので、同じ牌を 2 回押したら切る（キーボードの操作では pointerdown が起きない）
			if (id !== null) this.#choose(id, this.#touching && !options.settings.oneTap);
			this.#touching = false;
		});
		const hover = (id: number | null) => {
			if (id === this.#hovered) return;
			this.#hovered = id;
			this.#drawActions();
		};
		this.#hand.addEventListener('mouseover', (event) => hover(tileIdAt(event.target)));
		this.#hand.addEventListener('mouseleave', () => hover(null));
		this.#hand.addEventListener('focusin', (event) => hover(tileIdAt(event.target)));
	}

	/**
	 * @param live 一番新しい状態か（続きがまだ届いているときは、操作できないようにする）
	 */
	render(state: State, live: boolean) {
		const game = state.game as PlayView;
		this.#state = state;
		this.#live = live;
		const { me } = game;
		if (!me || withPrefix(me.actions, this.#mode).length === 0) this.#mode = 'discard';
		if (!me || withPrefix(me.actions, 'chi').length === 0) this.#isChoosingChi = false;
		if (!me || ![...me.tiles, me.drawn].includes(this.#selected)) this.#selected = null;

		// 向かいの席と、4 人用の並びにする（mahjong-four.css）
		this.#root.classList.toggle('is-four', game.players.length === 4);
		this.#drawCenter(state, game);
		const seats = seatsAround(state.seat ?? 0, game.players.length);
		for (const [place, seat] of seats) this.#drawSeat(place, seat, state, game);
		this.#drawControls();
		this.#drawOwn();
		this.#callOut(state, game, seats);
	}

	/** 中央の表示。ドラと、いまの局。全員の風と点数は #drawSeat が入れる */
	#drawCenter(state: State, game: PlayView) {
		const lit = patternCells(state.events, 'dora');
		redraw(this.#indicators, [game.indicators, lit], () => [
			el('span', 'label', 'ドラ表示'),
			...game.indicators.map((id, i) => tile(id, lit.includes(i) ? 'is-lit' : '')),
		]);
		this.#indicators.style.setProperty('--count', String(game.indicators.length));
		const round = roundName(game.round, game.players.length);
		redraw(this.#round, [round, game.honba, game.sticks, game.remaining], () => [
			el('div', 'round-name', el('strong', '', round), el('span', '', `${game.honba}本場`)),
			el('div', 'counts', el('span', '', `供託 ${game.sticks}`), el('span', '', `残り ${game.remaining}`)),
		]);
	}

	#drawSeat(place: Place, seat: number, state: State, game: PlayView) {
		const { plate, score, concealed, extras, melds, river } = this.#seats[place];
		const player = game.players[seat];
		const member = state.seats[seat];
		const dora = doraKinds(game);
		const isDealer = seat === game.dealer;
		const called = this.#available().includes('pass') ? game.me?.target?.id : null;
		const riichi = player.riichi ? riichiOf(player) : null;

		const points = plain(game.points[seat]);
		score.classList.toggle('is-turn', game.phase === 'play' && game.turn === seat);
		redraw(score, [player.wind, isDealer, game.points[seat], riichi], () => [
			el('span', isDealer ? 'wind is-dealer' : 'wind', WINDS.get(player.wind)),
			el('span', points.length > '35,000'.length ? 'points is-long' : 'points', points),
			riichi && riichiStick(riichi),
		]);

		// 狭い画面でも切れないよう、札は 1 つだけにする（リーチは、リーチ棒と横向きの牌でも分かる）
		const tag =
			member?.online === false
				? el('span', 'tag is-offline', '切断中')
				: riichi && el('span', `tag ${RIICHI[riichi].color || 'is-riichi'}`, RIICHI[riichi].tag);
		redraw(plate, [member, player.yakitori, game.chips[seat], riichi], () => [
			el('span', 'name', player.yakitori && birdMark(), el('span', 'name-text', member?.name)),
			el('span', `chips ${signClass(game.chips[seat])}`, el('span', 'chips-label', '祝儀 '), signed(game.chips[seat])),
			tag,
		]);

		concealed.classList.toggle('is-revealed', Boolean(player.tiles));
		if (place !== 'me') {
			redraw(concealed, [player.tiles, player.count, player.drew, game.phase], () => concealedTiles(player, game.phase === 'play'));
		}
		redraw(extras, [player.seasons, player.nuki, dora, player.nuki.includes(called ?? -1)], () => [
			el('span', 'seasons', ...player.seasons.map((id) => tile(id, doraClass(id, dora)))),
			el('span', 'nuki', ...player.nuki.map((id) => tile(id, `${doraClass(id, dora)} ${id === called ? 'is-called' : ''}`))),
		]);
		redraw(melds, [player.melds, dora], () => player.melds.map((meld) => meldTiles(meld, seat, game.players.length, dora)));
		// 鳴いた牌を、置ける幅まで縮めるため（mahjong.css）。--pair は、2 つずつ並べたときの長い方の段
		const lengths = player.melds.map(meldLength);
		const sum = (from: number, to?: number) => lengths.slice(from, to).reduce((total, length) => total + length, 0);
		melds.style.setProperty('--melds', String(lengths.length || 1));
		melds.style.setProperty('--length', String(sum(0) || 1));
		melds.style.setProperty('--pair', String(Math.max(sum(0, 2), sum(2)) || 1));

		river.classList.toggle('is-long', player.river.length > THREE_ROWS);
		river.classList.toggle('is-longer', player.river.length > FOUR_ROWS);
		const lit = patternCells(state.events, 'river', seat);
		const added = state.events.some((e) => e.type === 'discard' && e.seat === seat);
		redraw(river, [player.river, game.last, lit, dora, player.river.at(-1)?.id === called], () =>
			player.river.map((t, i) => {
				const newest = i === player.river.length - 1;
				return tile(
					t.id,
					[
						doraClass(t.id, dora),
						t.tsumogiri && 'is-tsumogiri',
						t.riichi && 'is-sideways',
						t.id === game.last && 'is-last',
						t.id === called && 'is-called',
						lit.includes(i) && 'is-lit',
						newest && added && 'is-new',
					]
						.filter(Boolean)
						.join(' '),
				);
			}),
		);
	}

	// ---------------------------------------------------------------- 自分の手牌とボタン

	#ownView() {
		const game = this.#state?.game;
		return game && game.phase !== 'final' ? game.me : null;
	}

	/** 今選べる操作。局の結果を見ている間の操作は、結果の画面（result.ts）で選ぶ */
	#available() {
		const game = this.#state?.game;
		return this.#live && game?.phase === 'play' ? (game.me?.actions ?? []) : [];
	}

	#drawOwn() {
		this.#drawHand();
		this.#drawActions();
		this.#drawWaits();
	}

	#drawHand() {
		const me = this.#ownView();
		const game = this.#state?.game as PlayView;
		this.#hand.classList.toggle('is-choosing', this.#mode !== 'discard');
		for (const kind of RIICHI_KINDS) if (RIICHI[kind].color) this.#hand.classList.toggle(RIICHI[kind].color, this.#mode === kind);
		if (!me) {
			// 観戦中は、手前の人（席 0）の伏せた手牌を出す
			const [player] = game.players;
			redraw(this.#hand, [player.tiles, player.count, player.drew, game.phase], () =>
				concealedTiles(player, game.phase === 'play').map((node) => node && el('span', 'hand-tile', node)),
			);
			return;
		}
		const mode = this.#mode;
		const available = this.#available();
		const choices = withPrefix(available, mode).flatMap(tilesOf);
		// 印を付ける牌。リーチするときは切れる牌、鳴けるときは使う牌
		const callKinds = [...withPrefix(available, 'pon'), ...withPrefix(available, 'chi')].flatMap(tilesOf).map(kindOf);
		const usable = mode === 'discard' ? me.tiles.filter((id) => callKinds.includes(kindOf(id))) : choices;
		// 切れない牌（オープンリーチの人の当たり牌と、喰い替えになる牌）は、暗くして知らせる
		const showsLocked = game.players.length === 4 && mode === 'discard' && choices.length > 0 && !game.players[me.seat].riichi;
		const dora = doraKinds(game);
		const drew = this.#state?.events.some((e) => e.type === 'draw' && e.seat === me.seat) ?? false;
		redraw(this.#hand, [me.tiles, me.drawn, choices, mode, this.#selected, usable, dora], () => {
			const handTile = (id: number, isDrawn = false) => {
				const node = el(
					'button',
					isDrawn ? 'hand-tile is-drawn' : 'hand-tile',
					tile(id, `${doraClass(id, dora)} ${isDrawn && drew ? 'is-new' : ''}`),
				);
				node.type = 'button';
				node.dataset.id = String(id);
				node.disabled = !choices.includes(id);
				node.classList.toggle('is-selected', id === this.#selected);
				node.classList.toggle('is-usable', usable.includes(id));
				node.classList.toggle('is-locked', showsLocked && !choices.includes(id));
				node.setAttribute('aria-label', `${tileName(id)}${mode === 'discard' ? 'を切る' : `で${RIICHI[mode].name}`}`);
				return node;
			};
			return [...me.tiles.map((id) => handTile(id)), me.drawn !== null && handTile(me.drawn, true)];
		});
	}

	#choose(id: number, twoTaps: boolean) {
		const action = `${this.#mode}:${id}`;
		if (!this.#available().includes(action)) return;
		if (twoTaps && this.#selected !== id) {
			this.#selected = id;
			this.#drawOwn();
			return;
		}
		this.#act(action);
	}

	#act(action: string) {
		this.#live = false;
		this.#mode = 'discard';
		this.#isChoosingChi = false;
		this.#selected = null;
		this.#options.act(action);
		this.#drawOwn();
	}

	#drawActions() {
		const actions = this.#available();
		const me = this.#ownView();
		const riichiTile = this.#mode === 'discard' ? null : this.#riichiTile();
		const watching = this.#state?.seat === null;
		const away = watching ? seatsAway(this.#state!) : [];
		this.#actions.classList.toggle('is-watching', watching);
		this.#actions.classList.toggle('is-many', away.length > 1);
		const names = away.map((seat) => this.#state?.seats[seat]?.name ?? '');
		const game = this.#state?.game as PlayView;
		const choosing = game.phase === 'play' && actions.length === 0 ? game.choosing.map((seat) => this.#state?.seats[seat]?.name) : [];
		redraw(this.#actions, [actions, this.#mode, this.#isChoosingChi, riichiTile, me?.target, away, names, choosing], () => {
			if (away.length > 0) return [this.#takeOverPrompt(away, names)];
			if (choosing.length > 0) return [promptBox('', [el('p', '', `${choosing.join('さんと')}さんが、カーネリアンの使い方を選んでいます`)], [])];
			if (!me) return [];
			if (withPrefix(actions, 'carnelian').length > 0) return [this.#choicePrompt(me)];
			if (this.#mode !== 'discard') return [this.#riichiPrompt(me, this.#mode, riichiTile)];
			if (this.#isChoosingChi) return [this.#chiPrompt(me, withPrefix(actions, 'chi'))];
			return [actions.includes('pass') ? this.#callPrompt(me, actions) : this.#turnPrompt(actions)];
		});
	}

	#actionButton(className: string, action: string, ...content: (Node | string)[]) {
		return button(`action ${className}`, () => this.#act(action), ...content);
	}

	/** 手牌を押したときにすることを切り替えるボタン */
	#modeButton(className: string, mode: Mode, text: string) {
		const choose = () => {
			this.#mode = mode;
			this.#selected = null;
			this.#drawOwn();
		};
		return button(`action ${className}`, choose, text);
	}

	/** チーに使う牌を選ぶ枠を、開くか閉じるボタン */
	#chiButton(className: string, isChoosing: boolean, text: string) {
		const toggle = () => {
			this.#isChoosingChi = isChoosing;
			this.#drawActions();
		};
		return button(`action ${className}`, toggle, text);
	}

	/** 自分の番に、牌を切る代わりにできること。何もなければ出さない */
	#turnPrompt(actions: string[]) {
		const canTsumo = actions.includes('tsumo');
		const riichis = RIICHI_KINDS.filter((kind) => withPrefix(actions, kind).length > 0);
		const canRiichi = riichis.length > 0;
		const canNuki = actions.includes('nuki');
		const canAbort = actions.includes('nine');
		const kans = [...withPrefix(actions, 'ankan'), ...withPrefix(actions, 'kakan')];
		const words = [canTsumo && 'ツモ', canRiichi && 'リーチ', canNuki && '北抜き', kans.length > 0 && 'カン', canAbort && '九種九牌'];
		if (!words.some(Boolean)) return false;
		// 北抜きと槓だけのときは、よくあるので光らせない
		return promptBox(
			canTsumo ? 'is-win' : canRiichi || canAbort ? 'is-glowing' : '',
			[canRiichi && riichiStick('riichi'), promptText(words)],
			[
				canTsumo && this.#actionButton('is-win', 'tsumo', 'ツモ'),
				...riichis.map((kind) => this.#modeButton(RIICHI[kind].color || 'is-main', kind, RIICHI[kind].name)),
				canNuki && this.#actionButton('', 'nuki', '北を抜く'),
				canAbort && this.#actionButton('', 'nine', '九種九牌で流す'),
				// 槓は、id ではなく牌の種類で届く
				...kans.map((a) => this.#actionButton('', a, 'カン', ...tilesOf(a).map(kindTile))),
			],
		);
	}

	/** リーチする牌を選んでいる間。待ちが変わっても枠やボタンが動かないよう、待ちの欄の大きさは変えない */
	#riichiPrompt(me: OwnView, kind: RiichiKind, riichiTile: number | null) {
		const { name, color, note } = RIICHI[kind];
		const waits = riichiTile === null ? null : me.riichiWaits[riichiTile].map(waitTile);
		const guide = el('p', 'riichi-guide', `${name}で切る牌を選んでください`, note && el('small', '', note));
		return promptBox(
			color,
			[el('div', 'riichi-waits', ...(waits ? [el('span', 'label', '待ち'), ...waits] : [guide]))],
			[this.#modeButton('is-pass', 'discard', 'やめる')],
		);
	}

	/** カーネリアンの使い方を選ぶとき。どう違うかが分かるよう、点数と祝儀を並べて見せる */
	#choicePrompt({ choices, drawn }: OwnView) {
		const each = drawn === null ? '' : 'ずつ';
		return promptBox(
			'is-win',
			[el('div', 'prompt-text', el('strong', '', 'カーネリアンの使い方を', el('wbr'), '選んでください'))],
			choices.map(({ carnelian, carnelians, points, chipTotal, han, rankName }) =>
				this.#actionButton(
					'is-main is-choice',
					`carnelian:${carnelian}`,
					el('small', '', ...choiceName(carnelians - carnelian, carnelian)),
					el('span', '', `${plain(points)}点`),
					el('span', '', `祝儀 ${plain(chipTotal)}枚${each}`),
					el('small', '', [`${han}翻`, rankName].filter(Boolean).join(' ')),
				),
			),
		);
	}

	/** 鳴きやロンができるとき */
	#callPrompt({ target }: OwnView, actions: string[]) {
		const canRon = actions.includes('ron');
		const canKan = actions.includes('kan');
		const pons = withPrefix(actions, 'pon');
		const chis = withPrefix(actions, 'chi');
		const from =
			target && el('span', '', `${this.#state?.seats[target.seat]?.name ?? ''}さんの`, el('wbr'), CALLED[target.by]);
		return promptBox(
			canRon ? 'is-win' : 'is-glowing',
			[
				target && tile(target.id),
				promptText([canRon && 'ロン', pons.length > 0 && 'ポン', canKan && 'カン', chis.length > 0 && 'チー'], from),
			],
			[
				canRon && this.#actionButton('is-win', 'ron', 'ロン'),
				// どの色の 5 を使うかで選び方が分かれるときは、使う 2 枚を見せる
				...pons.map((a) => {
					const used = pons.length > 1 ? tilesOf(a) : [];
					return this.#actionButton('is-main', a, 'ポン', ...used.map((id) => tile(id)));
				}),
				canKan && this.#actionButton('is-main', 'kan', 'カン'),
				// 使う牌の選び方がいくつもあるときは、押した後に選ぶ
				chis.length === 1 && this.#actionButton('is-main', chis[0], 'チー'),
				chis.length > 1 && this.#chiButton('is-main', true, 'チー'),
				this.#actionButton('is-pass', 'pass', 'パス'),
			],
		);
	}

	/** チーに使う 2 枚を選んでいる間 */
	#chiPrompt({ target }: OwnView, chis: string[]) {
		return promptBox(
			'',
			[target && tile(target.id), el('div', 'prompt-text', el('strong', '', 'チーに使う2枚を選んでください'))],
			[
				...chis.map((a) => {
					const used = tilesOf(a);
					const node = this.#actionButton('is-main is-pair', a, ...used.map((id) => tile(id)));
					node.setAttribute('aria-label', `${used.map(tileName).join('と')}でチー`);
					return node;
				}),
				this.#chiButton('is-pass', false, '戻る'),
			],
		);
	}

	/** 観戦している人に、接続が切れた人の続きを打てることを知らせる。何人もいるときは、ボタンを名前だけにする */
	#takeOverPrompt(away: number[], names: string[]) {
		const isMany = away.length > 1;
		const heading = isMany ? '切断中の人の席を引き継ぐ' : '接続が切れている人がいます';
		return promptBox(
			'',
			[el('div', 'prompt-text', el('strong', '', heading))],
			away.map((seat, i) => {
				const label = `${names[i]}さんの席を引き継ぐ`;
				const node = button('action', () => this.#options.takeOver(seat), isMany ? `${names[i]}さん` : label);
				node.setAttribute('aria-label', label);
				return node;
			}),
		);
	}

	/** 待ちを見せる牌。マウスを乗せた牌、1 回押した牌、候補が 1 枚だけならその牌 */
	#riichiTile() {
		const ids = Object.keys(this.#ownView()?.riichiWaits ?? {}).map(Number);
		const candidates = [this.#hovered, this.#selected, ids.length === 1 ? ids[0] : null];
		return candidates.find((id) => id !== null && ids.includes(id)) ?? null;
	}

	#drawWaits() {
		const { waits = [], furiten = false } = this.#ownView() ?? {};
		redraw(this.#waits, [waits, furiten], () =>
			waits.length === 0
				? []
				: [el('span', 'label', '待ち'), ...waits.map(waitTile), furiten && el('span', 'tag is-furiten', 'フリテン')],
		);
	}

	#drawControls() {
		const { settings, onSettings, openMenu } = this.#options;
		const seated = this.#state?.seat !== null;
		// 麻雀jewel の北は、ふつうの牌
		const hasNuki = this.#state?.rule !== 'jewel';
		redraw(this.#controls, [seated, hasNuki, settings.autoNuki, settings.noCalls], () => {
			const menu = button('menu-button', openMenu, 'メニュー');
			if (!seated) return [el('span', 'label', '観戦中'), menu];
			const toggle = (key: 'autoNuki' | 'noCalls', text: string) => {
				const node = button(
					'toggle',
					() => {
						settings[key] = !settings[key];
						onSettings();
						this.#drawControls();
					},
					text,
				);
				node.setAttribute('aria-pressed', String(settings[key]));
				return node;
			};
			return [hasNuki && toggle('autoNuki', '北は自動'), toggle('noCalls', '鳴かない'), menu];
		});
	}

	// ---------------------------------------------------------------- 発声など

	/** 「ポン」「リーチ」などを、その人の場所に少しの間だけ大きく出す */
	#callOut({ events, rule }: State, game: PlayView, seats: Map<Place, number>) {
		for (const [place, seat] of seats) {
			const words = events.flatMap((event) => wordsFor(event, seat, game, rule));
			if (words.length === 0) continue;
			const strong = words.some((w) => w.strong);
			this.#seats[place].callout.replaceChildren(
				el('span', strong ? 'callout-text is-strong' : 'callout-text', words.map((w) => w.text).join('　')),
			);
		}
	}
}

/** 'chi:120,124' のような操作から、決まった名前のものだけを取り出す */
const withPrefix = (actions: string[], name: string) => actions.filter((a) => a.startsWith(`${name}:`));
/** その操作の、: の後に並んだ番号（牌の id か、槓なら牌の種類） */
const tilesOf = (action: string) => action.slice(action.indexOf(':') + 1).split(',').map(Number);

/** リーチ棒。ラグナ立直では 1 万点の棒になる */
const riichiStick = (kind: RiichiKind) => el('span', `stick ${RIICHI[kind].color}`);

/** できることを入れる枠。気づきやすいよう、手牌のすぐ上に出す */
const promptBox = (className: string, about: Child[], buttons: Child[]) =>
	el('div', `prompt ${className}`, el('div', 'prompt-about', ...about), el('div', 'prompt-buttons', ...buttons));

const promptText = (words: (string | false)[], note?: Child) =>
	el('div', 'prompt-text', el('strong', '', `${words.filter(Boolean).join('・')}できます`), note);

/** カーネリアンの使い方の名前。翻を増やすほうに han 枚、祝儀を増やすほうに chips 枚を使う */
function choiceName(han: number, chips: number): Child[] {
	if (chips === 0) return ['翻を増やす'];
	if (han === 0) return ['祝儀を増やす'];
	return han === chips ? ['半分ずつ'] : [`翻に${han}枚・`, el('wbr'), `祝儀に${chips}枚`];
}

/** まだ一度もアガっていない印 */
function birdMark() {
	const node = el('span', 'bird', '鳥');
	node.title = '焼き鳥（まだアガっていません）';
	return node;
}

/** 接続が切れている人の席 */
const seatsAway = ({ seats }: State) => seats.flatMap((member, seat) => (member?.online === false ? [seat] : []));

/** 伏せた手牌。公開されたら、牌を見せる（オープンリーチの人がツモった牌は、伏せたまま） */
function concealedTiles({ tiles, count, drew }: PlayerView, isPlaying: boolean) {
	if (tiles) return [...tiles.map((id) => tile(id)), isPlaying && drew && tileBack('is-drawn')];
	return [...Array.from({ length: count }, () => tileBack()), drew && tileBack('is-drawn')];
}

/** 待ちの牌と、自分から見えていない枚数 */
function waitTile({ kind, left }: Wait) {
	const node = el('span', left === 0 ? 'wait is-none' : 'wait', kindTile(kind), el('span', 'left', `${left}枚`));
	node.setAttribute('aria-label', `${kindName(kind)} 残り${left}枚`);
	return node;
}

function tileIdAt(target: EventTarget | null) {
	const node = target instanceof Element ? target.closest<HTMLButtonElement>('button[data-id]') : null;
	return node ? Number(node.dataset.id) : null;
}

const doraKinds = (game: PlayView) => game.indicators.map(doraOf).filter((k) => k !== null);
const doraClass = (id: number, dora: number[]) => (dora.includes(kindOf(id)) ? 'is-dora' : '');

/** 河遊びの並びに入っている牌の位置 */
function patternCells(events: GameEvent[], place: 'river' | 'dora', seat?: number) {
	return events.flatMap((e) => (e.type === 'pattern' && e.place === place && (seat === undefined || e.seat === seat) ? e.cells : []));
}

/** 面子の長さが、牌の幅の何枚分か。横向きの牌は 1 枚と 3 分の 1 で、加槓した牌はその上に重なる */
function meldLength({ type, tiles }: Meld) {
	if (type === 'ankan') return tiles.length;
	return (type === 'kakan' ? 3 : tiles.length) + 1 / 3;
}

/**
 * 鳴いた面子と槓。横向きの牌の場所で、誰から鳴いたかを表す。左端なら上家、右端なら下家、
 * 左から 2 枚目なら向かいの人から。加槓した牌は、横向きの牌の上に重ねる
 */
export function meldTiles(meld: Meld, seat: number, players: number, dora: number[] = []) {
	const node = el('span', 'meld');
	if (meld.type === 'ankan') {
		node.append(...meld.tiles.map((id, i) => (i === 0 || i === 3 ? tileBack() : tile(id, doraClass(id, dora)))));
		return node;
	}
	const added = meld.type === 'kakan' ? meld.tiles.at(-1) : undefined;
	const own = meld.tiles.filter((id) => id !== meld.called && id !== added).map((id) => tile(id, doraClass(id, dora)));
	const sideways = [meld.called, added]
		.filter((id) => id !== undefined)
		.map((id) => tile(id, `is-sideways ${doraClass(id, dora)}`));
	const called = el('span', 'meld-called', ...sideways);
	const distance = ((meld.from ?? seat) - seat + players) % players;
	const position = distance === players - 1 ? 0 : distance === 1 ? own.length : 1;
	node.append(...own.slice(0, position), called, ...own.slice(position));
	return node;
}

interface Word {
	text: string;
	strong?: boolean;
}

function wordsFor(event: GameEvent, seat: number, game: PlayView, rule: RuleName): Word[] {
	if (event.type === 'result') return resultWords(seat, game, rule);
	if (!('seat' in event) || event.seat !== seat) return [];
	switch (event.type) {
		case 'season': {
			const name = tileName(event.id);
			return [{ text: event.chips > 0 ? `${name} +${event.chips}` : name }];
		}
		case 'nuki':
			return [{ text: '北' }];
		case 'pon':
			return [{ text: 'ポン' }];
		case 'chi':
			return [{ text: 'チー' }];
		case 'kan':
			return [{ text: 'カン' }];
		case 'discard':
			return event.riichi ? [{ text: RIICHI[riichiOf(game.players[seat])].name, strong: true }] : [];
		case 'tsumo':
			return [{ text: 'ツモ', strong: true }];
		case 'ron':
			return [{ text: 'ロン', strong: true }];
		case 'pattern':
			return [{ text: `${event.name} +${event.chips}`, strong: true }];
		default:
			return [];
	}
}

/** アガった人の発声 */
export const winWord = ({ by, from }: Win, rule: RuleName) =>
	by === 'nagashi' ? (rule === 'jewel' ? '流し満貫' : '流し役満') : from === null ? 'ツモ' : 'ロン';

function resultWords(seat: number, { result }: PlayView, rule: RuleName): Word[] {
	if (!result) return [];
	const win = result.wins.find((w) => w.seat === seat);
	if (win) return [{ text: winWord(win, rule), strong: true }];
	if (result.type === 'draw') return [{ text: result.tenpai?.[seat] ? 'テンパイ' : 'ノーテン' }];
	if (result.type === 'abort' && result.by === seat) return [{ text: result.reason ?? '', strong: true }];
	return [];
}

