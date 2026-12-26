// 符。使うのは麻雀jewel だけ（三人麻雀の 2 つは、翻数だけで点数が決まる）

import { isYaochu, HAKU, CHUN } from './tiles.js';
import { isTwoSided } from './yaku.js';

/** 么九牌でない牌での符。么九牌ならこの 2 倍 */
const MELD_FU = { pon: 2, minkan: 8, kakan: 8, ankan: 16 };

/**
 * 待ちの形に付く符。嵌張・辺張・単騎なら 2
 * @param {import('./yaku.js').WinContext} ctx
 * @param {import('./yaku.js').Reading} reading
 */
export function waitFu({ winKind }, { shape, winGroup }) {
	if (!shape) return 0;
	return winGroup === null || (winGroup.type === 'seq' && !isTwoSided(winGroup, winKind)) ? 2 : 0;
}

/**
 * @param {import('./yaku.js').WinContext} ctx
 * @param {import('./yaku.js').Reading} reading 国士無双には符がないので、ほかの形であること
 */
export function fuOf(ctx, reading) {
	const { melds, menzen, tsumo, seatWind, roundWinds } = ctx;
	const { shape, winGroup, yaku } = reading;
	// 七対子
	if (!shape) return 25;
	if (yaku.some(([name]) => name === '平和')) return tsumo ? 20 : 30;
	const weight = (kind) => (isYaochu(kind) ? 2 : 1);
	let fu = 20 + waitFu(ctx, reading);
	if (tsumo) fu += 2;
	else if (menzen) fu += 10;
	// 場風でも自風でもある雀頭は 4 符
	if (shape.pair >= HAKU && shape.pair <= CHUN) fu += 2;
	if (shape.pair === seatWind) fu += 2;
	if (roundWinds.includes(shape.pair)) fu += 2;
	for (const group of shape.groups) {
		// ロンした牌で完成した刻子は、鳴いた刻子と同じ
		if (group.type === 'tri') fu += weight(group.kind) * (tsumo || group !== winGroup ? 4 : 2);
	}
	for (const { type, kind } of melds) fu += weight(kind) * (MELD_FU[type] ?? 0);
	// 鳴いた平和の形のロン（20 符）は 30 符にする
	return Math.max(30, Math.ceil(fu / 10) * 10);
}
