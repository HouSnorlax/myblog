// 画面の設定。この端末のブラウザーだけに保存する

const STORAGE_KEY = 'mahjong-settings';

export interface Settings {
	/** 北を自動で抜く */
	autoNuki: boolean;
	/** タッチ操作で、1 回のタップで切る */
	oneTap: boolean;
	/** ポン・カン・チーを聞かない。次の局になると元に戻る（保存しない） */
	noCalls: boolean;
}

export function loadSettings(): Settings {
	const settings = { autoNuki: false, oneTap: false, noCalls: false };
	try {
		const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
		settings.autoNuki = saved.autoNuki === true;
		settings.oneTap = saved.oneTap === true;
	} catch {
		// 保存を許可していないブラウザーでは、毎回初めの設定で始める
	}
	return settings;
}

export function saveSettings({ autoNuki, oneTap }: Settings) {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify({ autoNuki, oneTap }));
	} catch {
		// 保存できなくても、この画面では効く
	}
}
