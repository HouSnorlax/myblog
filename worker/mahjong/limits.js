// 部屋の入り方の決まり。画面（src/pages/mahjong.astro）でも同じ値を使う

/** 名前の文字数 */
export const NAME_MAX = 10;
/** 部屋のパスワードの長さ。短いパスワードは当てられやすいので、登録されていても部屋を開けない */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 100;
/** 入室が続く期間（30 日） */
export const SESSION_SECONDS = 30 * 24 * 60 * 60;
