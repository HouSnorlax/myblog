import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import remarkBracketRuby from './src/plugins/remark-bracket-ruby.mjs';

// https://astro.build/config
export default defineConfig({
	site: 'https://muho.muho.workers.dev',
	markdown: {
		// mdx() にもこの設定が引き継がれる
		remarkPlugins: [remarkBracketRuby],
	},
	integrations: [
		mdx(),
		// 3.6.1 以降は Astro 5 が必要でビルドが失敗するため、package.json で 3.6.0 に固定している
		sitemap(),
	],
});
