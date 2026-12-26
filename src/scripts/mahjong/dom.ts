// 画面の部品。名前などの文字は、必ず文字のまま入れる（HTML としては扱わない）
import {
	EAST,
	SPRING,
	TILE_COUNT,
	kindName,
	kindOf,
	markOf,
	numberOf,
	suitOf,
	tileName,
} from '../../../worker/mahjong/tiles.js';
import type { Mark } from '../../../worker/mahjong/tiles.js';

export type Child = Node | string | null | undefined | false;

const isShown = (child: Child): child is Node | string => Boolean(child);

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: Child[]) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	node.append(...children.filter(isShown));
	return node;
}

export function button(className: string, onClick: () => void, ...children: Child[]) {
	const node = el('button', className, ...children);
	node.type = 'button';
	node.addEventListener('click', onClick);
	return node;
}

const drawnKeys = new WeakMap<Element, string>();

/**
 * key が前と違うときだけ、中身を作り直す。
 * 変わっていない所まで作り直すと、押している途中のボタンや、動いている途中の表示が消えてしまう
 */
export function redraw(node: Element, key: unknown, draw: () => Child[]) {
	const text = JSON.stringify(key);
	if (drawnKeys.get(node) === text) return;
	drawnKeys.set(node, text);
	node.replaceChildren(...draw().filter(isShown));
}

/** 35,000 や −1,000 のような書き方 */
export const plain = (n: number) => n.toLocaleString('ja-JP').replace('-', '−');
/** +3 や −15 のような、増減の書き方 */
export const signed = (n: number) => (n > 0 ? `+${plain(n)}` : n < 0 ? plain(n) : '±0');
export const signClass = (n: number) => (n > 0 ? 'is-plus' : n < 0 ? 'is-minus' : '');

// ---------------------------------------------------------------- 牌

/** 色や印のある牌の、絵の名前の最後に付ける文字。麻雀jewel の宝石は、p5-pearl のように名前をそのまま付ける */
const MARK_LETTERS: Partial<Record<Mark, string>> = {
	red: 'r',
	gold: 'g',
	blue: 'b',
	rainbow: 'x',
	purple: 'v',
	pink: 'k',
	ragna: 'n',
	pocchi: 'p',
	double: 'w',
};

/** public/mahjong/ にある絵の名前。m 萬子 / p 筒子 / s 索子 / z 字牌 / f 季節牌 と数字 */
function imageName(kind: number, mark: Mark | null = null) {
	const suit = suitOf(kind);
	const number = suit === 'z' ? kind - EAST + 1 : suit === 'f' ? kind - SPRING + 1 : numberOf(kind);
	return `${suit}${number}${mark ? (MARK_LETTERS[mark] ?? `-${mark}`) : ''}`;
}

function image(name: string, alt: string) {
	const img = el('img');
	img.src = `/mahjong/${name}.webp`;
	img.alt = alt;
	img.width = 150;
	img.height = 200;
	img.decoding = 'sync';
	img.draggable = false;
	return img;
}

/** 牌の絵。押せる牌はボタンの中に入れて使う */
export const tileImage = (id: number) => image(imageName(kindOf(id), markOf(id)), tileName(id));

export const tile = (id: number, className = '') => el('span', `tile ${className}`, tileImage(id));
/** 種類だけが決まっている牌（待ちの表示など） */
export const kindTile = (kind: number) => el('span', 'tile', image(imageName(kind), kindName(kind)));

export function tileBack(className = '') {
	const node = el('span', `tile is-back ${className}`);
	node.setAttribute('aria-hidden', 'true');
	return node;
}

/** 対局中に絵が遅れて出ないよう、どのゲームの牌も先に全部読み込んでおく */
export function preloadTiles() {
	const names = Array.from({ length: TILE_COUNT }, (_, id) => imageName(kindOf(id), markOf(id)));
	return [...new Set(names)].map((name) => image(name, ''));
}
