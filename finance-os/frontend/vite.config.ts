import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
// Everything is bundled: the page never loads a font, script or image from the internet.
export default defineConfig({ plugins: [react()], base: './', build: { target: 'es2021', assetsInlineLimit: 0 }, server: { proxy: { '/api': 'http://127.0.0.1:17817' } } })
