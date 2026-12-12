import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // 개발 환경에서는 Service Worker 완전히 비활성화
      devOptions: {
        enabled: false,
        type: 'module',
      },
      // 개발 환경에서 Service Worker 파일 자체를 생성하지 않음
      injectRegister: null,
      strategies: 'generateSW',
      manifest: {
        // public/manifest.json과 같은 값으로 맞춘다(예전 'Infection SY' 이름이 남아 있었다).
        name: 'Super Germ Battle',
        short_name: 'GermBattle',
        start_url: '/',
        display: 'standalone',
        background_color: '#f0fdf4',
        theme_color: '#06b6d4',
        icons: [
          {
            src: '/pwa-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/pwa-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
        ],
      },
    }),
  ],
})