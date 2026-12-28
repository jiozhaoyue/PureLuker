import { defineConfig } from 'vitepress';

export default defineConfig({
  base: '/PureLuker/docs/',
  cleanUrls: true,
  ignoreDeadLinks: true,
  lastUpdated: true,
  rewrites(id) {
    if (id.endsWith('.en.md')) {
      return `en/${id.replace(/\.en\.md$/, '.md')}`;
    }
    return id;
  },
  locales: {
    root: {
      label: '简体中文',
      lang: 'zh-CN',
      title: 'PureLuker 文档',
      description: '纯前端、免后端静态 Web/PWA 与全平台薄壳文档站',
      themeConfig: {
        nav: [
          { text: '首页', link: '/' },
          { text: '内置扩展与注入', link: '/pl-injections' },
          { text: '安装包与分发渠道', link: '/packaging' },
          { text: '兼容性矩阵', link: '/CompatibilityMatrix' },
          { text: '宿主契约', link: '/FrontendHostContract' },
        ],
        sidebar: [
          {
            text: '文档导航',
            items: [
              { text: '概览与稳定脚本 URL', link: '/' },
              { text: 'PureLuker 内置扩展与注入说明', link: '/pl-injections' },
              { text: '安装包与全平台分发渠道', link: '/packaging' },
              { text: '兼容性矩阵', link: '/CompatibilityMatrix' },
              { text: 'Frontend Host Contract', link: '/FrontendHostContract' },
            ],
          },
        ],
        socialLinks: [{ icon: 'github', link: 'https://github.com/jiozhaoyue/PureLuker' }],
        search: { provider: 'local' },
      },
    },
    en: {
      label: 'English',
      lang: 'en-US',
      link: '/en/',
      title: 'PureLuker Docs',
      description: 'Pure-frontend, backend-free static Web/PWA and thin multi-platform shell documentation',
      themeConfig: {
        nav: [
          { text: 'Home', link: '/en/' },
          { text: 'Built-in Injections', link: '/en/pl-injections' },
              { text: 'Packages & Distribution Channels', link: '/en/packaging' },
          { text: 'Packages & Channels', link: '/en/packaging' },
          { text: 'Compatibility Matrix', link: '/CompatibilityMatrix' },
          { text: 'Host Contract', link: '/FrontendHostContract' },
        ],
        sidebar: [
          {
            text: 'Documentation',
            items: [
              { text: 'Overview & Stable Script URLs', link: '/en/' },
              { text: 'Built-in Injections', link: '/en/pl-injections' },
              { text: 'Compatibility Matrix', link: '/CompatibilityMatrix' },
              { text: 'Frontend Host Contract', link: '/FrontendHostContract' },
            ],
          },
        ],
        socialLinks: [{ icon: 'github', link: 'https://github.com/jiozhaoyue/PureLuker' }],
        search: { provider: 'local' },
      },
    },
  },
});
