import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const isSingle = mode === 'single'
  return {
    plugins: isSingle ? [react(), viteSingleFile()] : [react()],
    base: './',
    build: {
      target: 'es2020',
      cssCodeSplit: !isSingle ? true : false,
      assetsInlineLimit: isSingle ? 100000000 : 4096,
      rollupOptions: {
        output: {
          manualChunks: undefined,
        },
      },
    },
  }
})
