import '@fontsource/atkinson-hyperlegible-next/400.css'
import '@fontsource/atkinson-hyperlegible-next/600.css'
import '@fontsource/atkinson-hyperlegible-next/800.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { App } from './App'
import './estilo.css'
import { ProvedorSessao } from './sessao'
import { configurado } from './supabase'

createRoot(document.getElementById('raiz')!).render(
  <StrictMode>
    {configurado ? (
      <BrowserRouter>
        <ProvedorSessao>
          <App />
        </ProvedorSessao>
      </BrowserRouter>
    ) : (
      <main className="pagina">
        <h1>Falta configurar</h1>
        <p>Copie .env.example para .env, preencha com os dados do Supabase e gere o build de novo.</p>
      </main>
    )}
  </StrictMode>,
)
