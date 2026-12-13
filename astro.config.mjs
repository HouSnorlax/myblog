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
	integrations: [mdx(), sitemap()],
	vite: {
		build: {
			// 指定しないと @media (max-width: 640px) が新しい書き方に変換され、
			// iOS 16.4 より前などのブラウザーでスマホ用の表示が効かなくなる
			cssTarget: ['chrome87', 'edge88', 'firefox78', 'safari14'],
		},
	},
});
