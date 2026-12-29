// @ts-check
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import tailwindcss from '@tailwindcss/vite';

const SITE = 'https://mcp-tool-shop-org.github.io';
const BASE = '/attestia';
const OG_IMAGE = `${SITE}${BASE}/og-image.png`;
const OG_DESCRIPTION =
  'Proves an event, transaction, or state transition happened and binds that proof to a chain. Ships the financial domain: vault, treasury, and registrum.';

/**
 * Expressive Code plugin that makes rendered <pre> code blocks keyboard-focusable
 * scroll regions (WCAG 2.2 SC 2.1.1) in static HTML without requiring JavaScript.
 */
const accessibleCodeBlocksPlugin = {
  name: 'accessible-code-blocks',
  hooks: {
    /** @param {{ renderData: { blockAst: any }, codeBlock: { language?: string } }} context */
    postprocessRenderedBlock({ renderData, codeBlock }) {
      /** @param {any} node */
      function visit(node) {
        if (!node) return;
        if (node.type === 'element' && node.tagName === 'pre') {
          node.properties = node.properties || {};
          node.properties.tabIndex = 0;
          node.properties.role = 'region';
          const lang =
            codeBlock?.language && codeBlock.language !== 'plaintext'
              ? `${codeBlock.language} code block`
              : 'Code block';
          node.properties.ariaLabel = lang;
          return;
        }
        if (Array.isArray(node.children)) {
          for (const child of node.children) visit(child);
        }
      }
      visit(renderData.blockAst);
    },
  },
};

/**
 * Progressive enhancement for Starlight handbook pages: wraps Markdown tables in
 * a keyboard-focusable scroll container (preserving native <table> semantics) and
 * ensures any scrollable code block or table region is keyboard-accessible.
 */
const HANDBOOK_SCROLL_A11Y_SCRIPT = `(() => {
  const init = () => {
    const getHeadingLabel = (el, fallback) => {
      let prev = el.previousElementSibling;
      while (prev) {
        if (/^H[1-6]$/.test(prev.tagName)) {
          const text = prev.textContent?.trim();
          if (text) return text + ' ' + fallback;
        }
        prev = prev.previousElementSibling;
      }
      return fallback;
    };

    const regions = [];
    for (const table of document.querySelectorAll('.sl-markdown-content table')) {
      let wrapper = table.parentElement;
      if (!wrapper || !wrapper.classList.contains('sl-table-scroll')) {
        wrapper = document.createElement('div');
        wrapper.className = 'sl-table-scroll';
        table.parentNode?.insertBefore(wrapper, table);
        wrapper.appendChild(table);
      }
      regions.push({ el: wrapper, label: getHeadingLabel(wrapper, 'data table'), always: true });
    }

    for (const pre of document.querySelectorAll('.sl-markdown-content pre, .expressive-code pre')) {
      regions.push({ el: pre, label: pre.getAttribute('aria-label') || 'Code block', always: pre.hasAttribute('tabindex') });
    }

    const sync = () => {
      for (const item of regions) {
        const overflows = item.el.scrollWidth > item.el.clientWidth + 1;
        if (overflows || item.always) {
          item.el.setAttribute('tabindex', '0');
          item.el.setAttribute('role', 'region');
          if (!item.el.getAttribute('aria-label')) {
            item.el.setAttribute('aria-label', item.label);
          }
        } else if (document.activeElement !== item.el) {
          item.el.removeAttribute('tabindex');
          item.el.removeAttribute('role');
        }
      }
    };

    sync();
    window.addEventListener('load', sync);
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(sync);
      for (const item of regions) {
        ro.observe(item.el);
        if (item.el.firstElementChild) ro.observe(item.el.firstElementChild);
      }
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();`;

export default defineConfig({
  site: SITE,
  base: BASE,
  integrations: [
    starlight({
      title: 'Attestia',
      description: 'Attestia handbook',
      favicon: '/favicon.svg',
      components: {
        Search: './src/components/Search.astro',
      },
      expressiveCode: {
        plugins: [accessibleCodeBlocksPlugin],
      },
      head: [
        // Open Graph
        { tag: 'meta', attrs: { property: 'og:type', content: 'website' } },
        { tag: 'meta', attrs: { property: 'og:title', content: 'Attestia' } },
        { tag: 'meta', attrs: { property: 'og:description', content: OG_DESCRIPTION } },
        { tag: 'meta', attrs: { property: 'og:image', content: OG_IMAGE } },
        { tag: 'meta', attrs: { property: 'og:url', content: `${SITE}${BASE}/` } },
        // Twitter / X
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
        { tag: 'meta', attrs: { name: 'twitter:title', content: 'Attestia' } },
        { tag: 'meta', attrs: { name: 'twitter:description', content: OG_DESCRIPTION } },
        { tag: 'meta', attrs: { name: 'twitter:image', content: OG_IMAGE } },
        // Keyboard-accessible scroll regions for handbook tables & code blocks
        { tag: 'script', content: HANDBOOK_SCROLL_A11Y_SCRIPT },
      ],
      social: [
        { icon: 'github', label: 'GitHub', href: 'https://github.com/mcp-tool-shop-org/attestia' },
      ],
      sidebar: [
        { label: 'Handbook', items: [{ autogenerate: { directory: 'handbook' } }] },
      ],
      customCss: ['./src/styles/starlight-custom.css'],
      disable404Route: true,
    }),
  ],
  vite: { plugins: [tailwindcss()] },
});
