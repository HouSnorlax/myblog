import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const blog = defineCollection({
	loader: glob({ pattern: '**/[^_]*.{md,mdx}', base: './src/content/blog' }),
	schema: ({ image }) =>
		z
			.object({
				title: z.string(),
				// 日付と要約は2通りの書き方ができる（記事では published_at と snippet を使っている）
				published_at: z.coerce.date().optional(),
				pubDate: z.coerce.date().optional(),
				snippet: z.string().optional(),
				description: z.string().optional(),
				updatedDate: z.coerce.date().optional(),
				heroImage: image().optional(),
				tag: z.array(z.string()).default([]),
				// true の記事は本番のビルドに入れない（npm run dev では「下書き」の印付きで見られる）
				draft: z.boolean().default(false),
				// トップページに出すお知らせ。記事へのリンクになる。notice_until の日（日本時間）の終わりまで出す
				notice: z.string().optional(),
				notice_until: z.coerce.date().optional(),
			})
			// どちらで書いても、コードからは date と snippet として読めるようにそろえる。
			// 日付がない記事は 1970/01/01 扱いになり、一覧の最後に並ぶ
			.transform(({ published_at, pubDate, snippet, description, ...data }) => ({
				...data,
				date: published_at ?? pubDate ?? new Date(0),
				snippet: snippet || description || '',
			})),
});

export const collections = { blog };
