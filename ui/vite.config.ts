import { fileURLToPath, URL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { loadEnv, normalizePath } from 'vite'
import { defineConfig } from 'vitest/config'

const srcRoot = normalizePath(fileURLToPath(new URL('./src', import.meta.url)))

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  // Replaced before bundling so production builds tree-shake the demo transport.
  const demoGatewayAvailable = mode !== 'production' || env.VITE_MURIARC_GATEWAY === 'demo'

  return {
    plugins: [vue(), {
      name: 'muriarc-gateway-build-mode',
      transformIndexHtml() {
        // The native packager must be able to reject a leftover demo build.
        const mode = env.VITE_MURIARC_GATEWAY
        const gateway = mode === 'remote' || mode === 'demo' || mode === 'local' ? mode : 'auto'
        return [{ tag: 'meta', attrs: { name: 'muriarc-gateway', content: gateway }, injectTo: 'head' }]
      },
    }],
    define: {
      __MURIARC_DEMO_GATEWAY__: JSON.stringify(demoGatewayAvailable),
    },
    resolve: {
      alias: {
        '@': srcRoot,
      },
    },
    server: {
      port: 1420,
      strictPort: true,
    },
    preview: {
      port: 4173,
    },
    build: {
      target: ['es2021', 'chrome100', 'safari13'],
      sourcemap: true,
      rolldownOptions: {
        checks: { circularDependency: true },
        onwarn(warning, warn) {
          if (warning.code !== 'CIRCULAR_DEPENDENCY') return warn(warning)
          // Inspect the bundler's resolved runtime graph (not import text).
          // Dependencies such as Naive UI have their own internal cycles.
          if (warning.ids?.some((id) => normalizePath(id).startsWith(srcRoot + '/'))) {
            throw new Error(warning.message)
          }
        },
      },
    },
    test: {
      include: ['./src/**/*.test.ts'],
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test-setup.ts'],
    },
  }
})
