import { getCollection, type CollectionEntry } from 'astro:content';

export type BlogEntry = CollectionEntry<'blog'>;

/** 一覧ページ1ページあたりの記事数 */
export const POSTS_PER_PAGE = 10;

/** すべての記事を新しい順に返す */
export async function getSortedPosts(): Promise<BlogEntry[]> {
	const posts = await getCollection('blog');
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
