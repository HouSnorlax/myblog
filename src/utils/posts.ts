import { getCollection, type CollectionEntry } from 'astro:content';

export type BlogEntry = CollectionEntry<'blog'>;

/** 一覧ページ1ページあたりの記事数 */
export const POSTS_PER_PAGE = 10;

/**
 * すべての記事を新しい順に返す。
 * 下書き（draft: true）は本番のビルドには入れない。npm run dev のときだけ確認用に入れる
 */
export async function getSortedPosts(): Promise<BlogEntry[]> {
	const posts = await getCollection('blog', ({ data }) => import.meta.env.DEV || !data.draft);
	return posts.sort(
		(a, b) =>
			b.data.date.valueOf() - a.data.date.valueOf() ||
			// 同じ日付の記事はファイル名の順に並べる（getCollection が返す順番は決まっていない）
			a.id.localeCompare(b.id),
	);
}

/** 日付を「2026/11/27」の形式にする */
export function formatDate(date: Date): string {
	return date.toLocaleDateString('ja-JP', {
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
	});
}

interface MonthGroup {
	year: string;
	month: string;
	/** 「2026年11月」の形式 */
	label: string;
	posts: BlogEntry[];
}

/** 記事を年月ごとにまとめる。並び順は渡した記事の順に従う */
export function groupByMonth(posts: BlogEntry[]): MonthGroup[] {
	const groups = new Map<string, MonthGroup>();
	for (const post of posts) {
		const year = String(post.data.date.getFullYear());
		const monthNumber = post.data.date.getMonth() + 1;
		const month = String(monthNumber).padStart(2, '0');
		const key = `${year}/${month}`;

		let group = groups.get(key);
		if (!group) {
			group = { year, month, label: `${year}年${monthNumber}月`, posts: [] };
			groups.set(key, group);
		}
		group.posts.push(post);
	}
	return Array.from(groups.values());
}

interface TagGroup {
	tag: string;
	posts: BlogEntry[];
}

/** 記事をタグごとにまとめる。並び順は渡した記事の順に従う */
export function groupByTag(posts: BlogEntry[]): TagGroup[] {
	const groups = new Map<string, TagGroup>();
	for (const post of posts) {
		// 同じタグが2回書かれていても、記事が重複しないようにする
		for (const tag of new Set(post.data.tag)) {
			let group = groups.get(tag);
			if (!group) {
				group = { tag, posts: [] };
				groups.set(tag, group);
			}
			group.posts.push(post);
		}
	}
	return Array.from(groups.values());
}

/**
 * 関連記事。珍しいタグ（記事の少ないタグ）を共有している記事ほど上にし、同じくらいなら日付の近い記事を選ぶ。
 * 共通のタグがない記事は選ばない
 */
export function relatedPosts(
	post: BlogEntry,
	posts: BlogEntry[],
	{ exclude = [], limit = 3 }: { exclude?: string[]; limit?: number } = {},
): BlogEntry[] {
	const tags = new Set(post.data.tag);
	if (tags.size === 0) return [];
	const tagCounts = new Map<string, number>();
	for (const group of groupByTag(posts)) tagCounts.set(group.tag, group.posts.length);
	const excluded = new Set([post.id, ...exclude]);
	return posts
		.filter((other) => !excluded.has(other.id))
		.map((other) => {
			let score = 0;
			for (const tag of new Set(other.data.tag)) {
				if (tags.has(tag)) score += 1 / (tagCounts.get(tag) ?? 1);
			}
			return { other, score, distance: Math.abs(other.data.date.valueOf() - post.data.date.valueOf()) };
		})
		.filter(({ score }) => score > 0)
		.sort((a, b) => b.score - a.score || a.distance - b.distance || a.other.id.localeCompare(b.other.id))
		.slice(0, limit)
		.map(({ other }) => other);
}

export interface Notice {
	/** お知らせを書いた記事の id（リンク先） */
	id: string;
	text: string;
	/** 表示をやめる時刻（notice_until の翌日 0 時・日本時間）。なければずっと出す */
	until?: Date;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 期限が来ていないお知らせ。並び順は渡した記事の順に従う */
export function activeNotices(posts: BlogEntry[], now = Date.now()): Notice[] {
	return posts.flatMap((post) => {
		const text = post.data.notice?.trim();
		if (!text) return [];
		const day = post.data.notice_until;
		// 日付だけの指定は UTC の 0 時として読まれるので、その日の日本時間の終わりに直す
		const until = day
			? new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1) - JST_OFFSET_MS)
			: undefined;
		if (until && until.valueOf() <= now) return [];
		return [{ id: post.id, text, until }];
	});
}
