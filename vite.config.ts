import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  server: { host: '127.0.0.1', port: 5470, strictPort: true },
  plugins: [
    tailwindcss(),
    // src/server never reaches the browser: a build that would send it there fails.
    tanstackStart({ importProtection: { behavior: 'error', client: { files: ['**/src/server/**', '**/src/tasks/**'] } } }),
    react(),
  ],
})
