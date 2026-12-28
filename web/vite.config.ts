import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Nome exibido no site. Mude só aqui.
process.env.VITE_NOME ??= 'Anamnese'

export default defineConfig({
  plugins: [react()],
  // O contrato do JSON mora na skill; o front usa o mesmo arquivo.
  server: { fs: { allow: ['..'] } },
})
