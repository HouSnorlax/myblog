// 卓の表示と、手牌・ボタンの操作
import { doraOf, kindName, kindOf, tileName } from '../../../worker/mahjong/tiles.js';
import { button, el, kindTile, plain, redraw, signClass, signed, tile, tileBack } from './dom';
import type { Child } from './dom';
import type { Settings } from './settings';
import type { GameEvent, Meld, OwnView, PlayView, PlayerView, State, Wait } from './types';

type Place = 'left' | 'right' | 'me';
const PLACES: Place[] = ['left', 'right', 'me'];

const WINDS = new Map([
	[20, '東'],
	[21, '南'],
	[22, '西'],
]);

/** 鳴きやロンの対象になった牌の呼び方（by は worker/mahjong/game.js の hand.call） */
const CALLED: Record<string, string> = { discard: '捨て牌', nuki: '抜いた北', kakan: '加カンした牌', ankan: '暗カンした牌' };

/** 河がこの枚数を超えたら 4 段目になる（1 段は 6 枚） */
const THREE_ROWS = 18;

export const roundName = (round: number) => `${round < 3 ? '東' : '南'}${(round % 3) + 1}局`;

/** 画面の並び。右が次にツモる人（下家）、左がその次の人（上家） */
export function seatsAround(bottom: number): Record<Place, number> {
	return { me: bottom, right: (bottom + 1) % 3, left: (bottom + 2) % 3 };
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
	/** 季節牌と、抜いた北 */
	extras: el('div', 'extras'),
	melds: el('div', 'melds'),
	river: el('div', 'river'),
	callout: el('div', 'callout'),
});

export class Board {
	#options: Options;
	#seats = { left: createSeat('left'), right: createSeat('right'), me: createSeat('me') };
	#indicators = el('div', 'indicators');
	#round = el('div', 'round');
	#waits = el('div', 'waits');
	#controls = el('div', 'controls');
	#actions = el('div', 'actions');
	#hand = el('div', 'hand');

	#state: State | null = null;
	#live = false;
	/** リーチする牌を選んでいるか */
	#riichiMode = false;
	/** 1 回目のタップで選んだ牌 */
	#selected: number | null = null;
	/** マウスを乗せている牌（リーチの待ちを見せる） */
	#hovered: number | null = null;
	/** 今の操作が、指で始まったものか */
	#touching = false;

	constructor(root: HTMLElement, options: Options) {
		this.#options = options;
		const { left, right, me } = this.#seats;
		const side = (place: Place, { plate, concealed, extras, melds }: typeof left) =>
			el('section', `side side-${place}`, plate, el('div', 'rack', melds, extras, concealed));
		root.append(
			side('left', left),
			side('right', right),
			el('div', 'center', this.#indicators, this.#round, left.score, right.score, me.score),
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
		if (!me?.actions.some((a) => a.startsWith('riichi:'))) this.#riichiMode = false;
		if (!me || ![...me.tiles, me.drawn].includes(this.#selected)) this.#selected = null;

		this.#drawCenter(state, game);
		const seats = seatsAround(state.seat ?? 0);
		for (const place of PLACES) this.#drawSeat(place, seats[place], state, game);
		this.#drawControls();
		this.#drawOwn();
		this.#callOut(state.events, game, seats);
	}

	/** 中央の表示。ドラと、いまの局。3 人の風と点数は #drawSeat が入れる */
	#drawCenter(state: State, game: PlayView) {
		const lit = patternCells(state.events, 'dora');
		redraw(this.#indicators, [game.indicators, lit], () => [
			el('span', 'label', 'ドラ表示'),
			...game.indicators.map((id, i) => tile(id, lit.includes(i) ? 'is-lit' : '')),
		]);
		redraw(this.#round, [game.round, game.honba, game.sticks, game.remaining], () => [
			el('div', 'round-name', el('strong', '', roundName(game.round)), el('span', '', `${game.honba}本場`)),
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

		score.classList.toggle('is-turn', game.phase === 'play' && game.turn === seat);
		redraw(score, [player.wind, isDealer, game.points[seat], player.riichi], () => [
			el('span', isDealer ? 'wind is-dealer' : 'wind', WINDS.get(player.wind)),
			el('span', 'points', plain(game.points[seat])),
			player.riichi && el('span', 'stick'),
		]);

		// 狭い画面でも切れないよう、札は 1 つだけにする（リーチは、リーチ棒と横向きの牌でも分かる）
		const tag =
			member?.online === false
				? el('span', 'tag is-offline', '切断中')
				: player.riichi && el('span', 'tag is-riichi', 'リーチ');
		redraw(plate, [member, player.yakitori, game.chips[seat], player.riichi], () => [
			el('span', 'name', player.yakitori && birdMark(), el('span', 'name-text', member?.name)),
			el('span', `chips ${signClass(game.chips[seat])}`, `祝儀 ${signed(game.chips[seat])}`),
			tag,
		]);

		if (place !== 'me') redraw(concealed, [player.tiles, player.count, player.drew], () => concealedTiles(player));
		redraw(extras, [player.seasons, player.nuki, dora, player.nuki.includes(called ?? -1)], () => [
			el('span', 'seasons', ...player.seasons.map((id) => tile(id))),
			el('span', 'nuki', ...player.nuki.map((id) => tile(id, `${doraClass(id, dora)} ${id === called ? 'is-called' : ''}`))),
		]);
		redraw(melds, [player.melds, dora], () => player.melds.map((meld) => meldTiles(meld, seat, dora)));

		river.classList.toggle('is-long', player.river.length > THREE_ROWS);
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
		this.#hand.classList.toggle('is-choosing', this.#riichiMode);
		if (!me) {
			// 観戦中は、手前の人の伏せた手牌を出す
			const player = game.players[seatsAround(0).me];
			redraw(this.#hand, [player.tiles, player.count, player.drew], () =>
				concealedTiles(player).map((node) => node && el('span', 'hand-tile', node)),
			);
			return;
		}
		const verb = this.#riichiMode ? 'riichi:' : 'discard:';
		const available = this.#available();
		const choices = available.filter((a) => a.startsWith(verb)).map((a) => Number(a.slice(verb.length)));
		// 印を付ける牌。リーチするときは切れる牌、鳴けるときは使う牌（対象と同じ種類）
		const canCall = available.some((a) => a.startsWith('pon:'));
		const called = me.target && canCall ? me.tiles.filter((id) => kindOf(id) === kindOf(me.target!.id)) : [];
		const usable = this.#riichiMode ? choices : called;
		const dora = doraKinds(game);
		const drew = this.#state?.events.some((e) => e.type === 'draw' && e.seat === me.seat) ?? false;
		redraw(this.#hand, [me.tiles, me.drawn, choices, this.#riichiMode, this.#selected, usable, dora], () => {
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
				node.setAttribute('aria-label', `${tileName(id)}${this.#riichiMode ? 'でリーチ' : 'を切る'}`);
				return node;
			};
			return [...me.tiles.map((id) => handTile(id)), me.drawn !== null && handTile(me.drawn, true)];
		});
	}

	#choose(id: number, twoTaps: boolean) {
		const action = `${this.#riichiMode ? 'riichi' : 'discard'}:${id}`;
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
		this.#riichiMode = false;
		this.#selected = null;
		this.#options.act(action);
		this.#drawOwn();
	}

	#drawActions() {
		const actions = this.#available();
		const me = this.#ownView();
		const riichiTile = this.#riichiMode ? this.#riichiTile() : null;
		const watching = this.#state?.seat === null;
		const away = watching ? seatsAway(this.#state!) : [];
		this.#actions.classList.toggle('is-watching', watching);
		this.#actions.classList.toggle('is-many', away.length > 1);
		const names = away.map((seat) => this.#state?.seats[seat]?.name ?? '');
		redraw(this.#actions, [actions, this.#riichiMode, riichiTile, me?.target, away, names], () => {
			if (away.length > 0) return [this.#takeOverPrompt(away, names)];
			if (!me) return [];
			if (this.#riichiMode) return [this.#riichiPrompt(me, riichiTile)];
			return [actions.includes('pass') ? this.#callPrompt(me, actions) : this.#turnPrompt(actions)];
		});
	}

	#actionButton(className: string, action: string, ...content: (Node | string)[]) {
		return button(`action ${className}`, () => this.#act(action), ...content);
	}

	#riichiButton(className: string, text: string) {
		const toggle = () => {
			this.#riichiMode = !this.#riichiMode;
			this.#selected = null;
			this.#drawOwn();
		};
		return button(`action ${className}`, toggle, text);
	}

	/** 自分の番に、牌を切る代わりにできること。何もなければ出さない */
	#turnPrompt(actions: string[]) {
		const canTsumo = actions.includes('tsumo');
		const canRiichi = actions.some((a) => a.startsWith('riichi:'));
		const canNuki = actions.includes('nuki');
		const kans = ['ankan:', 'kakan:'].flatMap((prefix) =>
			actions.filter((a) => a.startsWith(prefix)).map((a) => ({ action: a, kind: Number(a.slice(prefix.length)) })),
		);
		const words = [canTsumo && 'ツモ', canRiichi && 'リーチ', canNuki && '北抜き', kans.length > 0 && 'カン'];
		if (!words.some(Boolean)) return false;
		// 北抜きと槓だけのときは、よくあるので光らせない
		return promptBox(
			canTsumo ? 'is-win' : canRiichi ? 'is-glowing' : '',
			[canRiichi && el('span', 'stick'), promptText(words)],
			[
				canTsumo && this.#actionButton('is-win', 'tsumo', 'ツモ'),
				canRiichi && this.#riichiButton('is-main', 'リーチ'),
				canNuki && this.#actionButton('', 'nuki', '北を抜く'),
				...kans.map(({ action, kind }) => this.#actionButton('', action, 'カン', kindTile(kind))),
			],
		);
	}

	/** リーチする牌を選んでいる間。待ちが変わっても枠やボタンが動かないよう、待ちの欄の大きさは変えない */
	#riichiPrompt(me: OwnView, riichiTile: number | null) {
		const waits = riichiTile === null ? null : me.riichiWaits[riichiTile].map(waitTile);
		return promptBox(
			'',
			[el('div', 'riichi-waits', ...(waits ? [el('span', 'label', '待ち'), ...waits] : ['リーチで切る牌を選んでください']))],
			[this.#riichiButton('is-pass', 'やめる')],
		);
	}

	/** 鳴きやロンができるとき */
	#callPrompt({ target }: OwnView, actions: string[]) {
		const canRon = actions.includes('ron');
		const canKan = actions.includes('kan');
		const pons = actions.filter((a) => a.startsWith('pon:'));
		const from =
			target && el('span', '', `${this.#state?.seats[target.seat]?.name ?? ''}さんの`, el('wbr'), CALLED[target.by]);
		return promptBox(
			canRon ? 'is-win' : 'is-glowing',
			[target && tile(target.id), promptText([canRon && 'ロン', pons.length > 0 && 'ポン', canKan && 'カン'], from)],
			[
				canRon && this.#actionButton('is-win', 'ron', 'ロン'),
				// 赤と金のどちらを使うかで選び方が分かれるときは、使う 2 枚を見せる
				...pons.map((a) => {
					const used = pons.length > 1 ? a.slice('pon:'.length).split(',') : [];
					return this.#actionButton('is-main', a, 'ポン', ...used.map((id) => tile(Number(id))));
				}),
				canKan && this.#actionButton('is-main', 'kan', 'カン'),
				this.#actionButton('is-pass', 'pass', 'パス'),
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
		redraw(this.#controls, [seated, settings.autoNuki, settings.noCalls], () => {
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
			return [toggle('autoNuki', '北は自動'), toggle('noCalls', '鳴かない'), menu];
		});
	}

	// ---------------------------------------------------------------- 発声など

	/** 「ポン」「リーチ」などを、その人の場所に少しの間だけ大きく出す */
	#callOut(events: GameEvent[], game: PlayView, seats: Record<Place, number>) {
		for (const place of PLACES) {
			const seat = seats[place];
			const words = events.flatMap((event) => wordsFor(event, seat, game));
			if (words.length === 0) continue;
			const strong = words.some((w) => w.strong);
			this.#seats[place].callout.replaceChildren(
				el('span', strong ? 'callout-text is-strong' : 'callout-text', words.map((w) => w.text).join('　')),
			);
		}
	}
}

/** できることを入れる枠。気づきやすいよう、手牌のすぐ上に出す */
const promptBox = (className: string, about: Child[], buttons: Child[]) =>
	el('div', `prompt ${className}`, el('div', 'prompt-about', ...about), el('div', 'prompt-buttons', ...buttons));

const promptText = (words: (string | false)[], note?: Child) =>
	el('div', 'prompt-text', el('strong', '', `${words.filter(Boolean).join('・')}できます`), note);

/** まだ一度もアガっていない印 */
function birdMark() {
	const node = el('span', 'bird', '鳥');
	node.title = '焼き鳥（まだアガっていません）';
	return node;
}

/** 接続が切れている人の席 */
const seatsAway = ({ seats }: State) => seats.flatMap((member, seat) => (member?.online === false ? [seat] : []));

/** 伏せた手牌。局が終わって公開されたら、牌を見せる */
function concealedTiles({ tiles, count, drew }: PlayerView) {
	if (tiles) return tiles.map((id) => tile(id));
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

const doraKinds = (game: PlayView) => game.indicators.map((id) => doraOf(kindOf(id))).filter((k) => k !== null);
const doraClass = (id: number, dora: number[]) => (dora.includes(kindOf(id)) ? 'is-dora' : '');

/** 河遊びの並びに入っている牌の位置 */
function patternCells(events: GameEvent[], place: 'river' | 'dora', seat?: number) {
	return events.flatMap((e) => (e.type === 'pattern' && e.place === place && (seat === undefined || e.seat === seat) ? e.cells : []));
}

/** 鳴いた面子と槓。横向きの牌は、左端なら上家から、右端なら下家から鳴いたもの */
export function meldTiles(meld: Meld, seat: number, dora: number[]) {
	const node = el('span', 'meld');
	if (meld.type === 'ankan') {
		node.append(...meld.tiles.map((id, i) => (i === 0 || i === 3 ? tileBack() : tile(id, doraClass(id, dora)))));
		return node;
	}
	const added = meld.type === 'kakan' ? meld.tiles.at(-1) : undefined;
	const own = meld.tiles.filter((id) => id !== meld.called && id !== added).map((id) => tile(id, doraClass(id, dora)));
	const called = [meld.called, added]
		.filter((id) => id !== undefined)
		.map((id) => tile(id, `is-sideways ${doraClass(id, dora)}`));
	node.append(...(meld.from === (seat + 2) % 3 ? [...called, ...own] : [...own, ...called]));
	return node;
}

interface Word {
	text: string;
	strong?: boolean;
}

function wordsFor(event: GameEvent, seat: number, game: PlayView): Word[] {
	if (event.type === 'result') return resultWords(seat, game);
	if (!('seat' in event) || event.seat !== seat) return [];
	switch (event.type) {
		case 'season': {
			const name = kindName(kindOf(event.id));
			return [{ text: event.chips > 0 ? `${name} +${event.chips}` : name }];
		}
		case 'nuki':
			return [{ text: '北' }];
		case 'pon':
			return [{ text: 'ポン' }];
		case 'kan':
			return [{ text: 'カン' }];
		case 'discard':
			return event.riichi ? [{ text: 'リーチ', strong: true }] : [];
		case 'pattern':
			return [{ text: `${event.name} +${event.chips}`, strong: true }];
		default:
			return [];
	}
}

function resultWords(seat: number, { result }: PlayView): Word[] {
	if (!result) return [];
	const win = result.wins.find((w) => w.seat === seat);
	if (win) return [{ text: win.by === 'nagashi' ? '流し役満' : win.from === null ? 'ツモ' : 'ロン', strong: true }];
	if (result.type === 'draw') return [{ text: result.tenpai?.[seat] ? 'テンパイ' : 'ノーテン' }];
	return [];
}

