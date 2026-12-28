import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  // O contrato do JSON mora na skill; o front usa o mesmo arquivo.
  server: { fs: { allow: ['..'] } },
})
