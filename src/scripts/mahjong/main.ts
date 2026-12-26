// 麻雀の部屋の画面（src/pages/mahjong.astro）。サーバーから届いた状態を順に表示し、押された操作を送る。
// 何ができるか、何が起きたかを決めるのはすべてサーバーで、ここでは判定しない
import { Board } from './board';
import { Connection, getSession, login, logout } from './connection';
import { button, el, preloadTiles, redraw } from './dom';
import { Lobby } from './lobby';
import { ResultPanel, drawFinal, flipSeconds } from './result';
import { loadSettings, saveSettings } from './settings';
import type { GameEvent, PlayView, State } from './types';

const PAGE_TITLE = document.title;
const NAME_STORAGE_KEY = 'mahjong-name';

const find = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const settings = loadSettings();

// ---------------------------------------------------------------- 画面の切り替え

type Screen = 'loading' | 'message' | 'login' | 'lobby' | 'board';

function show(screen: Screen) {
	document.body.dataset.screen = screen;
	if (screen === 'board') {
		void keepAwake();
	} else {
		void wakeLock?.release();
		resultPanel.close();
		find('abort').hidden = true;
		document.title = PAGE_TITLE;
	}
}

// 対局中は、待っている間に画面が消えないようにする（対応しているブラウザーだけ）
let wakeLock: WakeLockSentinel | null = null;
async function keepAwake() {
	if (wakeLock || document.hidden) return;
	wakeLock = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
	wakeLock?.addEventListener('release', () => (wakeLock = null));
}

function showMessage(text: string, retryLabel?: string) {
	find('message-text').textContent = text;
	const retry = find('message-retry');
	retry.hidden = !retryLabel;
	retry.textContent = retryLabel ?? '';
	show('message');
}

let toastTimer = 0;
function toast(text: string) {
	const node = find('toast');
	node.textContent = text;
	node.hidden = false;
	window.clearTimeout(toastTimer);
	toastTimer = window.setTimeout(() => (node.hidden = true), 3000);
}

// ---------------------------------------------------------------- 届いた状態を順に見せる

let current: State | null = null;
/** まだ見せていない状態。ほかの人の動きが分かるよう、少しずつ間を空けて見せる */
let queue: State[] = [];
let queueTimer = 0;
/** 操作を送って、返事を待っているか */
let pending = false;

/** その出来事を見せてから、次に進むまでの間（ミリ秒） */
function pauseAfter(events: GameEvent[]) {
	const has = (...types: GameEvent['type'][]) => events.some((e) => types.includes(e.type));
	if (has('result', 'pattern', 'tsumo', 'ron')) return 1100;
	if (has('chi', 'pon', 'kan', 'nuki', 'season')) return 700;
	if (events.some((e) => e.type === 'discard' && e.riichi)) return 800;
	if (has('discard')) return 380;
	if (has('draw')) return 220;
	return 0;
}

function receive(state: State, first: boolean) {
	if (first) {
		// つなぎ直したときは、途中を飛ばして今の状態を出す
		queue = [];
		window.clearTimeout(queueTimer);
		queueTimer = 0;
	}
	queue.push(state);
	pump();
}

function pump() {
	while (!queueTimer && queue.length > 0) {
		const state = queue.shift()!;
		apply(state);
		// たまっているときは速める。隠れたタブでは時計が遅くなるので、待たずに進める
		const pause = document.hidden ? 0 : pauseAfter(state.events) * (queue.length > 5 ? 0.4 : 1);
		if (pause > 0) {
			queueTimer = window.setTimeout(() => {
				queueTimer = 0;
				pump();
			}, pause);
		}
	}
	if (!queueTimer) settle();
}

function apply(state: State) {
	const before = current;
	current = state;
	pending = false;
	const { game } = state;
	document.body.dataset.rule = state.rule;
	let isMyTurn = false;

	if (!game) {
		show('lobby');
		lobby.render(state);
	} else if (game.phase === 'final') {
		const names = state.seats.map((m) => m?.name ?? '');
		drawFinal(find('final'), game.final, state.rule, names, () => (find('final').hidden = true));
		resultPanel.close();
	} else {
		show('board');
		const previous = before?.game;
		if (!previous || previous.phase === 'final' || previous.round !== game.round || previous.honba !== game.honba) {
			settings.noCalls = false;
		}
		if (game.phase === 'play') resultPanel.close();
		// 次の対局が始まっていたら、前の成績は閉じる
		if (state.events.length > 0) find('final').hidden = true;
		// 設定で自動に選ぶときは、押せる状態にしない（枠が一瞬だけ出て消えると、ちらついて見える）
		const isAuto = autoAction(state) !== null;
		isMyTurn = !isAuto && (game.me?.actions.length ?? 0) > 0;
		board.render(state, queue.length === 0 && !isAuto);
		if (resultPanel.isOpen) resultPanel.render(state, false);
	}
	drawAbort(state);
	document.title = isMyTurn ? `● ${PAGE_TITLE}` : PAGE_TITLE;
}

/** 設定によって、聞かずに選ぶ操作 */
function autoAction({ game }: State) {
	const actions = game?.phase === 'play' ? (game.me?.actions ?? []) : [];
	if (settings.noCalls && actions.includes('pass') && !actions.includes('ron')) return 'pass';
	if (settings.autoNuki && actions.includes('nuki') && !actions.includes('tsumo')) return 'nuki';
	return null;
}

let botTimer = 0;

/** 見せ終わったところですること。結果を開き、BOT の番を進め、自動の操作をする */
function settle() {
	const state = current;
	const game = state?.game;
	if (!state || !game || game.phase === 'final' || queue.length > 0) return;
	if (game.phase === 'result' && !resultPanel.isOpen) resultPanel.render(state, pending);

	window.clearTimeout(botTimer);
	if (state.botTurn && state.seat !== null) {
		const next = () => {
			// 待つ間に新しい状態が届いたら、送らない（番号の古い合図には、返事が来ない）
			if (current === state) connection.request({ type: 'next', version: state.version });
		};
		botTimer = window.setTimeout(next, botDelay(game, state.events));
		return;
	}
	const action = autoAction(state);
	if (action) act(action);
}

/** BOT の次の 1 手までの間（ミリ秒）。サイコロは、アガりの内容を見せて、牌をめくり終わってから振る */
function botDelay({ result }: PlayView, events: GameEvent[]) {
	// 隠れたタブでは見せる間を空けないので、その分を待つ（続けて送りすぎると、部屋から切られる）
	if (!result) return document.hidden ? 1000 : 250;
	const isNew = events.some((e) => e.type === 'result');
	return 1000 + (isNew ? Math.max(0, ...result.wins.map(flipSeconds)) * 1000 : 0);
}

function act(action: string) {
	if (!current || pending) return;
	pending = connection.request({ type: 'act', version: current.version, action });
	if (resultPanel.isOpen) resultPanel.render(current, pending);
}

// ---------------------------------------------------------------- 通信

const connection = new Connection({
	onState: receive,
	onRefused(reason) {
		pending = false;
		toast(reason);
		if (current?.game && current.game.phase !== 'final') {
			board.render({ ...current, events: [] }, true);
			if (resultPanel.isOpen) resultPanel.render(current, false);
		}
	},
	onStatus(connected) {
		find('offline').hidden = connected;
	},
	onEnd(reason) {
		current = null;
		find('offline').hidden = true;
		if (reason === 'login') showLogin();
		else showMessage('ほかの画面で開かれたため、この画面の接続を閉じました。', 'この画面で続ける');
	},
});

const send = (message: object) => {
	if (!connection.send(message)) toast('つなぎ直しています。少し待ってからお試しください');
};

const lobby = new Lobby(find('lobby-body'), send);
const resultPanel = new ResultPanel(find('result'), act);
const board = new Board(find('board'), {
	act,
	takeOver(seat) {
		if (window.confirm(`${current?.seats[seat]?.name ?? ''}さんの席を引き継いで打ちますか？`)) send({ type: 'takeover', seat });
	},
	openMenu: () => find<HTMLDialogElement>('menu').showModal(),
	settings,
	onSettings() {
		saveSettings(settings);
		syncMenu();
		// 自動に選ぶはずだった操作をやめたときは、自分で選べるように戻す
		if (current?.game && current.game.phase !== 'final') {
			board.render({ ...current, events: [] }, queue.length === 0 && !pending && !autoAction(current));
		}
		settle();
	},
});

// ---------------------------------------------------------------- 入室

function showLogin() {
	const name = find<HTMLInputElement>('login-name');
	try {
		name.value ||= localStorage.getItem(NAME_STORAGE_KEY) ?? '';
	} catch {
		// 保存を許可していないブラウザーでは、毎回入力してもらう
	}
	show('login');
	(name.value ? find('login-password') : name).focus();
}

find<HTMLFormElement>('login-form').addEventListener('submit', async (event) => {
	event.preventDefault();
	const name = find<HTMLInputElement>('login-name');
	const password = find<HTMLInputElement>('login-password');
	const submit = find<HTMLButtonElement>('login-submit');
	const error = find('login-error');
	submit.disabled = true;
	error.textContent = '';
	const refusal = await login(name.value, password.value);
	submit.disabled = false;
	if (refusal) {
		error.textContent = refusal;
		return;
	}
	password.value = '';
	try {
		localStorage.setItem(NAME_STORAGE_KEY, name.value.trim());
	} catch {
		// 次に入力し直すだけ
	}
	enter();
});

function enter() {
	show('loading');
	preloaded ??= preloadTiles();
	connection.start();
}
let preloaded: HTMLImageElement[] | undefined;

async function start() {
	show('loading');
	const session = await getSession().catch(() => null);
	if (!session) showMessage('部屋につながりませんでした。通信状況を確かめてください。', 'もう一度つなぐ');
	else if (!session.open) showMessage('部屋はまだ開いていません。');
	else if (session.name) enter();
	else showLogin();
}

find('message-retry').addEventListener('click', () => void start());

// ---------------------------------------------------------------- メニュー・ルール・中止

for (const dialog of document.querySelectorAll('dialog')) {
	// 外側を押すか、閉じるボタンで閉じる
	dialog.addEventListener('click', (event) => {
		const target = event.target as Element;
		if (target === dialog || target.closest('[data-close]')) dialog.close();
	});
}
/** ルールの説明を、選んだゲームのものにする */
function showRules(rule: string | undefined) {
	for (const tab of document.querySelectorAll<HTMLElement>('[data-rules-tab]')) {
		tab.setAttribute('aria-pressed', String(tab.dataset.rulesTab === rule));
	}
	for (const text of document.querySelectorAll<HTMLElement>('[data-rules-text]')) {
		text.hidden = text.dataset.rulesText !== rule;
	}
	find('rules').scrollTop = 0;
}
for (const opener of document.querySelectorAll('[data-open-rules]')) {
	opener.addEventListener('click', () => {
		find<HTMLDialogElement>('rules').showModal();
		showRules(document.body.dataset.rule);
	});
}
for (const tab of document.querySelectorAll<HTMLElement>('[data-rules-tab]')) {
	tab.addEventListener('click', () => showRules(tab.dataset.rulesTab));
}

const oneTap = find<HTMLInputElement>('setting-one-tap');
const syncMenu = () => (oneTap.checked = settings.oneTap);
syncMenu();
oneTap.addEventListener('change', () => {
	settings.oneTap = oneTap.checked;
	saveSettings(settings);
});

for (const node of document.querySelectorAll('[data-logout]')) {
	node.addEventListener('click', async () => {
		if (current?.game && !window.confirm('対局中です。退室すると席は切断中になります。退室しますか？')) return;
		const refusal = await logout();
		if (refusal) {
			toast(refusal);
			return;
		}
		connection.stop();
		current = null;
		showLogin();
	});
}

/** 自分のほかに、つながっている参加者がいるか（BOT は数えない） */
const hasOthers = ({ seats, seat }: State) => seats.some((member, i) => i !== seat && member?.online && !member.bot);

/** 対局の中止を提案する。聞く相手がいなければその場で終わるので、先に確かめる */
function proposeAbort() {
	if (!current) return;
	if (!hasOthers(current) && !window.confirm('対局を中止して部屋に戻りますか？この対局の成績は残りません。')) return;
	send({ type: 'abort', value: true });
}
find('menu-abort').addEventListener('click', proposeAbort);

/** 戻らない人を待つことにして、お知らせを閉じたか */
let isWaiting = false;
function keepWaiting() {
	isWaiting = true;
	if (current) drawAbort(current);
}

/** 対局の中止についてのお知らせ。出ている提案か、接続が切れたまま戻らない人がいることを知らせる */
function drawAbort(state: State) {
	const { aborting, game, seats, seat } = state;
	const isAlone = !hasOthers(state);
	// 観戦している人が終わらせられるのは、参加者が誰もつながっていないときだけ
	const canAbort = seat !== null || isAlone;
	const menuItem = find('menu-abort');
	menuItem.hidden = !canAbort;
	menuItem.textContent = isAlone ? '対局を中止する' : '対局の中止を提案する';

	const hasAway = game !== null && game.phase !== 'final' && seats.some((member) => member?.away);
	if (!hasAway) isWaiting = false;
	const isStuck = hasAway && canAbort && !isWaiting;

	const node = find('abort');
	node.hidden = !aborting && !isStuck;
	redraw(node, [aborting, seats, seat, isStuck], () => {
		if (aborting) return proposalNotice(state, aborting);
		if (!isStuck) return [];
		return [
			el('p', '', '接続が切れたまま戻らない人がいます'),
			button('small-button is-main', proposeAbort, isAlone ? '対局を中止する' : '中止を提案する'),
			button('small-button', keepWaiting, '待つ'),
		];
	});
}

/** 中止の提案への返事を聞く。つながっている参加者が全員賛成したら、成績を残さずに部屋に戻る */
function proposalNotice({ seats, seat }: State, { by, agreed }: NonNullable<State['aborting']>) {
	const answer = (value: boolean, text: string) =>
		button(value ? 'small-button is-main' : 'small-button', () => send({ type: 'abort', value }), text);
	const asked = seat !== null && !agreed.includes(seat);
	// 返事をしていない人の接続が切れて、残りの全員が賛成しているときは、もう一度送れば終わる
	const isSettled = seats.every((member, i) => !member?.online || member.bot || agreed.includes(i));
	return [
		el('p', '', `${seats[by]?.name ?? ''}さんが対局の中止を提案しています（賛成 ${agreed.length}人）`),
		asked && answer(true, '賛成'),
		seat !== null && !asked && isSettled && answer(true, '中止する'),
		seat !== null && answer(false, asked ? '反対' : '取り下げる'),
	];
}

document.addEventListener('visibilitychange', () => {
	if (document.hidden) return;
	if (document.body.dataset.screen === 'board') void keepAwake();
	// 隠れている間にたまった分は、待たずに見せる
	window.clearTimeout(queueTimer);
	queueTimer = 0;
	pump();
});

void start();
