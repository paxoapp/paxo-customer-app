import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { homeSeoBlockHtml, homeFaqJsonLd } from './src/homeContent.js'

// The home page's crawlable text and FAQ structured data come from src/homeContent.js (the same words the visible
// section shows), so the three can never disagree. Both land inside the <!--home-seo:start/end--> markers, which
// scripts/make-about.mjs strips from /about, /terms and the other app pages: they belong to "/" only.
function homeSeoContent() {
  return {
    name: 'home-seo-content',
    transformIndexHtml(html) {
      return html
        .replace('<!--home-seo-content-->', () => homeSeoBlockHtml())
        .replace(
          '<!--home-seo-jsonld-->',
          () => `<script type="application/ld+json">\n${homeFaqJsonLd()}\n    </script>`
        )
    },
  }
}

export default defineConfig({
  plugins: [react(), homeSeoContent()],
})
