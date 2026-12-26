// サーバーから届く内容の形（worker/mahjong/table.js の tableView と view.js の viewFor に合わせる）
import type { GAMES } from '../../../worker/mahjong/limits.js';
import type { JewelChoice } from '../../../worker/mahjong/tiles.js';

/** 打つゲーム */
export type RuleName = keyof typeof GAMES;

export interface RiverTile {
	id: number;
	tsumogiri: boolean;
	riichi: boolean;
}

export interface Meld {
	type: 'chi' | 'pon' | 'minkan' | 'kakan' | 'ankan';
	/** 面子の牌の種類。チーなら一番小さい牌 */
	kind: number;
	tiles: number[];
	/** 鳴いた牌を捨てた席と、その牌 */
	from?: number;
	called?: number;
}

export interface PlayerView {
	wind: number;
	/** 手の内の枚数（ツモった牌は含まない） */
	count: number;
	drew: boolean;
	melds: Meld[];
	nuki: number[];
	/** 自動で抜いた牌（季節牌か五萬） */
	seasons: number[];
	/** まだ一度もアガっていないか */
	yakitori: boolean;
	river: RiverTile[];
	riichi: boolean;
	/** ふつうのリーチでなければ、その種類（ラグナ立直・オープン立直・ダブルターコイズ立直） */
	ragna: boolean;
	open: boolean;
	twin: boolean;
	/** 公開された手牌。局が終わったときと、オープン立直が通ったとき */
	tiles?: number[];
}

export interface Wait {
	kind: number;
	/** 自分から見えていない枚数 */
	left: number;
}

/** カーネリアンの使い方の 1 つと、そのときの点数と祝儀 */
export interface WinChoice {
	/** 「−1翻・祝儀5枚」のほうに使う枚数と、手牌にある枚数 */
	carnelian: number;
	carnelians: number;
	han: number;
	fu: number;
	rankName: string;
	chipTotal: number;
	points: number;
}

export interface OwnView {
	seat: number;
	tiles: number[];
	drawn: number | null;
	actions: string[];
	waits: Wait[];
	furiten: boolean;
	/** リーチできる牌の id ごとの、切った後の待ち */
	riichiWaits: Record<string, Wait[]>;
	/** 鳴きやロンの対象の牌 */
	target: { seat: number; id: number; by: string } | null;
	choices: WinChoice[];
}

export interface Flips {
	both: boolean;
	tulip: boolean;
	steps: { id: number; hits: number }[][];
	/** 当たり 1 枚の祝儀 */
	rate: number;
	total: number;
}

export interface Win {
	seat: number;
	from: number | null;
	id: number | null;
	by: string;
	/** ポッチを何の牌としてアガったか */
	pocchiAs: number | null;
	ura: number[];
	yaku: [string, number][];
	yakuman: string[];
	han: number;
	/** 符。数えないゲームと、役満にはない */
	fu?: number;
	rankName: string;
	/** 段の名前に添える説明 */
	note?: string;
	points: number;
	/** 責任払いをする人の席 */
	pao?: number;
	/** 祝儀の内訳 */
	chips: [string, number][];
	/** 祝儀の全体を倍にしたもの。1 つで 2 倍、2 つで 3 倍になる */
	doubles?: string[];
	/** 倍にした後の合計。カーネリアンの使い方によっては、マイナスになる */
	chipTotal: number;
	/** ロンでも 2 人からもらう祝儀（四北四華） */
	allChips: number;
	flips: Flips | null;
}

export interface Roll {
	seat: number;
	reason: string;
	/** 目の合計を何倍にするか */
	times: number;
	dice: [number, number][];
	chips: number;
	done: boolean;
}

export interface ResultView {
	type: 'win' | 'nagashi' | 'draw' | 'abort';
	/** 途中流局の理由と、宣言した人 */
	reason?: string;
	by?: number | null;
	wins: Win[];
	tenpai: boolean[] | null;
	pointDeltas: number[];
	chipDeltas: number[];
	rolls: Roll[];
	busted: number[];
	honba: number;
	ok: boolean[];
	/** 続けるかどうかを選べる親の席 */
	canStop: number | null;
	/** 続けないと終局になるか。false なら、親を流して次の局へ進む */
	stopEnds?: boolean;
}

export interface PlayView {
	phase: 'play' | 'result';
	round: number;
	honba: number;
	sticks: number;
	dealer: number;
	points: number[];
	chips: number[];
	remaining: number;
	indicators: number[];
	turn: number;
	/** 一番新しい捨て牌 */
	last: number | null;
	/** アガりの内容を選んでいる人（カーネリアン） */
	choosing: number[];
	players: PlayerView[];
	me: OwnView | null;
	result: ResultView | null;
}

/** 終局の成績。order は 1 着から順の席で、ほかは席の順 */
export interface FinalView {
	order: number[];
	points: number[];
	/** 得点の内訳（worker/mahjong/ の final.js・ragna.js・jewel.js） */
	parts: [string, number[]][];
	scores: number[];
	chips: number[];
}

export interface HistoryEntry extends Omit<FinalView, 'parts'> {
	at: number;
	rule: RuleName;
	names: string[];
}

export interface Seat {
	name: string;
	/** 人ではなく BOT か。いつも接続中で、準備もできている */
	bot: boolean;
	online: boolean;
	/** 接続が切れたまま、しばらく戻らないか */
	away: boolean;
	ready: boolean;
}

export type GameEvent =
	| { type: 'season'; seat: number; id: number; chips: number }
	| { type: 'draw' | 'riichi' | 'tsumo' | 'ron'; seat: number }
	| { type: 'nuki' | 'kan' | 'pon' | 'chi'; seat: number; id: number }
	| { type: 'discard'; seat: number; id: number; riichi: boolean }
	| { type: 'dora'; id: number }
	| { type: 'pattern'; seat: number; name: string; chips: number; cells: number[]; place: 'river' | 'dora' }
	| { type: 'dice'; seat: number; dice: [number, number]; chips: number }
	| { type: 'result' | 'final' };

export interface State {
	type: 'state';
	version: number;
	name: string;
	seat: number | null;
	seats: (Seat | null)[];
	aborting: { by: number; agreed: number[] } | null;
	/** BOT の番か。見せ終わったら next を送って、1 手進めてもらう */
	botTurn: boolean;
	/** 選んでいるゲーム（対局中はそのゲーム） */
	rule: RuleName;
	/** 選んでいる宝石（麻雀jewel のとき） */
	jewels?: JewelChoice;
	game: PlayView | { phase: 'final'; final: FinalView } | null;
	events: GameEvent[];
	history: HistoryEntry[];
}
