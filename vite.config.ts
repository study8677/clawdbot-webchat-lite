import { randomUUID } from 'node:crypto'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'dev-csp',
      apply: 'serve',
      transformIndexHtml: {
        order: 'post',
        handler(html) {
          // Vite prepends React Refresh before the CSP meta tag. Move the
          // policy first and authorize the preamble and HMR styles per page.
          const nonce = randomUUID()
          const policy = html.match(/<meta http-equiv="Content-Security-Policy"[^>]*>/)![0]
          const devPolicy = policy.replace(/(script-src|style-src) 'self'/g, `$& 'nonce-${nonce}'`)
          return html.replace(policy, '')
            .replace('<head>', `<head>${devPolicy}<meta property="csp-nonce" nonce="${nonce}">`)
            .replace('<script type="module">', `<script type="module" nonce="${nonce}">`)
        },
      },
    },
  ],
})
