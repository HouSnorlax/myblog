// 部屋の決まり（打てるゲーム・入り方・席）。画面（src/pages/mahjong.astro とルールの説明）でも同じ値を使う

/** 部屋で打てるゲーム。始める前に選ぶ */
export const GAMES = { gotou: '五等サンマ', ragna: 'ラグナ麻雀', jewel: '麻雀jewel' };

/** 名前の文字数 */
export const NAME_MAX = 10;
/** 部屋のパスワードの長さ。短いパスワードは当てられやすいので、登録されていても部屋を開けない */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 100;
/** 入室が続く期間（30 日） */
export const SESSION_SECONDS = 30 * 24 * 60 * 60;
/** 対局前に接続が切れた人の席を、空けずに待つ時間（分） */
export const SEAT_KEEP_MINUTES = 5;
