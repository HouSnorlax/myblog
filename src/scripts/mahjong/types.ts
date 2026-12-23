// サーバーから届く内容の形（worker/mahjong/table.js の tableView と view.js の viewFor に合わせる）

export interface RiverTile {
	id: number;
	tsumogiri: boolean;
	riichi: boolean;
}

export interface Meld {
	type: 'pon' | 'minkan' | 'kakan' | 'ankan';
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
	seasons: number[];
	/** まだ一度もアガっていないか */
	yakitori: boolean;
	river: RiverTile[];
	riichi: boolean;
	/** 局が終わって公開された手牌 */
	tiles?: number[];
}

export interface Wait {
	kind: number;
	/** 自分から見えていない枚数 */
	left: number;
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
	pocchiAs: number | null;
	/** 効果のあった季節牌の種類 */
	seasons: number[];
	ura: number[];
	yaku: [string, number][];
	yakuman: string[];
	han: number;
	rankName: string;
	points: number;
	chips: [string, number][];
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
	type: 'win' | 'nagashi' | 'draw';
	wins: Win[];
	tenpai: boolean[] | null;
	pointDeltas: number[];
	chipDeltas: number[];
	rolls: Roll[];
	busted: number[];
	honba: number;
	ok: boolean[];
	/** 終わるかどうかを選べる席（最後の局でアガった親） */
	canStop: number | null;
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
	players: PlayerView[];
	me: OwnView | null;
	result: ResultView | null;
}

/** 終局の成績。order は 1 着から順の席で、ほかは席の順 */
export interface FinalView {
	order: number[];
	points: number[];
	/** 得点の内訳（worker/mahjong/final.js） */
	parts: [string, number[]][];
	scores: number[];
	chips: number[];
}

export interface HistoryEntry extends Omit<FinalView, 'parts'> {
	at: number;
	names: string[];
}

export interface Seat {
	name: string;
	online: boolean;
	/** 接続が切れたまま、しばらく戻らないか */
	away: boolean;
	ready: boolean;
}

export type GameEvent =
	| { type: 'season'; seat: number; id: number; chips: number }
	| { type: 'draw' | 'riichi'; seat: number }
	| { type: 'nuki' | 'kan' | 'pon'; seat: number; id: number }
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
	game: PlayView | { phase: 'final'; final: FinalView } | null;
	events: GameEvent[];
	history: HistoryEntry[];
}
