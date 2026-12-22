import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import remarkBracketRuby from './src/plugins/remark-bracket-ruby.mjs';

// https://astro.build/config
export default defineConfig({
	site: 'https://muho.muho.workers.dev',
	markdown: {
		// ルビ記法の変換は remark プラグインなので、Astro 7 標準の Sätteri ではなく unified を使う
		processor: unified({ remarkPlugins: [remarkBracketRuby] }),
	},
	// 要素の間の改行を、これまでどおり空白として残す（Astro 7 の標準では消える）
	compressHTML: true,
	security: {
		// 各ページに Content-Security-Policy を入れ、読み込めるスクリプトを
		// このサイトのものと Turnstile（コメント欄のロボット対策）に限る。ページ内のスクリプトとスタイルは
		// Astro が自動で許可する。外部のスクリプト（埋め込みの投稿など）を使うときは scriptDirective に足す
		csp: {
			directives: [
				"default-src 'self'",
				"img-src 'self' data: https:",
				"font-src 'self' https://fonts.gstatic.com",
				"connect-src 'self'",
				"frame-src https:",
				"object-src 'none'",
				"base-uri 'self'",
				"form-action 'self'",
			],
			scriptDirective: { resources: ["'self'", 'https://challenges.cloudflare.com'] },
			styleDirective: {
				resources: ["'self'", 'https://fonts.googleapis.com', { resource: "'unsafe-inline'", kind: 'attribute' }],
			},
		},
	},
	integrations: [
		mdx(),
		// 麻雀の部屋は、知っている人だけが開くページなので載せない
		sitemap({ filter: (page) => !page.endsWith('/mahjong/') }),
	],
	vite: {
		build: {
			// 指定しないと @media (max-width: 640px) が新しい書き方に変換され、
			// iOS 16.4 より前などのブラウザーでスマホ用の表示が効かなくなる
			cssTarget: ['chrome87', 'edge88', 'firefox78', 'safari14'],
		},
	},
});
