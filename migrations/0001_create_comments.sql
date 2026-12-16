-- コメント欄のデータベース（Cloudflare D1）
-- 本番に適用: npx wrangler d1 migrations apply DB --remote

CREATE TABLE comments (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	-- 記事の URL 名（src/content/blog のファイル名）
	post TEXT NOT NULL CHECK (length(post) BETWEEN 1 AND 64),
	name TEXT NOT NULL,
	body TEXT NOT NULL,
	-- 投稿日時（1970年からのミリ秒）
	created_at INTEGER NOT NULL,
	-- 連投の判定用。IP アドレスと日付から作った目印で、IP アドレスそのものは保存しない。2日後に空にする
	sender TEXT NOT NULL DEFAULT '',
	-- 同じ内容の連投の判定用
	fingerprint TEXT NOT NULL DEFAULT '',
	-- 1 なら削除済み。名前と本文は消してあり、連投の判定のためだけに2日間残す
	deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
	-- 1 なら管理人のコメント。npm run comments -- post で書いたものだけで、サイトの API からは 1 にできない
	owner INTEGER NOT NULL DEFAULT 0 CHECK (owner IN (0, 1)),
	-- 万一プログラムの確認をすり抜けても、長すぎる内容は保存しない
	CHECK (deleted = 1 OR (length(name) BETWEEN 1 AND 20 AND length(body) BETWEEN 1 AND 400))
);

CREATE INDEX comments_by_post ON comments (post, created_at);
CREATE INDEX comments_by_sender ON comments (sender, created_at);
CREATE INDEX comments_by_time ON comments (created_at);
CREATE INDEX comments_by_fingerprint ON comments (fingerprint, created_at);

-- 設定。posting が 'open' のときだけ投稿を受け付ける（npm run comments -- close / open で切り替える）
CREATE TABLE settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

INSERT INTO settings (key, value) VALUES ('posting', 'open');
