import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { createCloud } from './server/cloud.mjs'
import { createNativeSolidWorks } from './server/native-solidworks.mjs'
import { validatePart } from './src/project.ts'

function cloud() {
  const native = createNativeSolidWorks()
  function configure(server) {
    let api
    server.middlewares.use(native.handle)
    server.middlewares.use((req, res, next) => {
      if (!req.url?.startsWith('/api/cloud/')) return next()
      api ??= createCloud({ validateProject: validatePart })
      api.handle(req, res, next)
    })
    server.httpServer?.once('close', () => api?.close())
  }
  return { name: 'solid-cloud', configureServer: configure, configurePreviewServer: configure }
}

export default defineConfig({
  plugins: [react(), cloud()],
  server: {
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.solid-cloud/**', '**/*.sqlite*'] },
  },
  // A worker-only dependency discovered on first export would reload the editor.
  optimizeDeps: { include: ['replicad-opencascadejs'] },
})
