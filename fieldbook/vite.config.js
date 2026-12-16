import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // Переменные VITE_* читаются из .env-файлов и из окружения хостинга (Vercel Environment Variables).
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const apiUrl = process.env.VITE_API_URL || env.VITE_API_URL

  // Сборка для продакшена без адреса API запекла бы в сайт localhost. Лучше упасть сразу и понятно.
  if (mode === 'production') {
    if (!apiUrl) {
      throw new Error('VITE_API_URL не задан. Укажите адрес API, например https://fieldbook-api.onrender.com/api (Vercel: Settings → Environment Variables), и повторите сборку.')
    }
    if (!/^https?:\/\//.test(apiUrl)) {
      throw new Error(`VITE_API_URL должен начинаться с http:// или https://, сейчас: ${apiUrl}`)
    }
  }

  return { plugins: [react()] }
})
