import { lazy, Suspense } from 'react'
import { Navigate, NavLink, Route, Routes } from 'react-router'
import { Aguardando } from './paginas/Aguardando'
import { Desempenho } from './paginas/Desempenho'
import { Entrar } from './paginas/Entrar'
import { MinhaSenha } from './paginas/MinhaSenha'
import { NovoSimulado } from './paginas/NovoSimulado'
import { Prova } from './paginas/Prova'
import { Provas } from './paginas/Provas'
import { Simulado } from './paginas/Simulado'
import { Simulados } from './paginas/Simulados'
import { Temas } from './paginas/Temas'
import { Usuarios } from './paginas/Usuarios'
import { useSessao } from './sessao'
import { supabase } from './supabase'

// Só admin usa; traz o validador de schema junto.
const Importar = lazy(() => import('./paginas/Importar'))

export function App() {
  const { carregando, sessao, perfil } = useSessao()
  if (carregando) return <p className="pagina" role="status">Carregando…</p>
  if (!sessao) return <Entrar />
  if (perfil?.status !== 'ativo') return <Aguardando />

  const admin = perfil.papel === 'admin'
  return (
    <>
      <header className="topo">
        <NavLink to="/" className="marca">{import.meta.env.VITE_NOME}</NavLink>
        <nav aria-label="Principal">
          <NavLink to="/" end>Simulados</NavLink>
          <NavLink to="/desempenho">Desempenho</NavLink>
          <NavLink to="/provas">Provas</NavLink>
          {admin && <NavLink to="/importar">Importar</NavLink>}
          {admin && <NavLink to="/temas">Temas</NavLink>}
          {admin && <NavLink to="/usuarios">Usuários</NavLink>}
          <NavLink to="/senha">Minha senha</NavLink>
        </nav>
        <button className="discreto" onClick={() => supabase.auth.signOut()}>Sair</button>
      </header>
      <main className="pagina">
        <Suspense fallback={<p role="status">Carregando…</p>}>
          <Routes>
            <Route path="/" element={<Simulados />} />
            <Route path="/novo" element={<NovoSimulado />} />
            <Route path="/simulado/:id" element={<Simulado />} />
            <Route path="/desempenho" element={<Desempenho />} />
            <Route path="/provas" element={<Provas />} />
            <Route path="/provas/:id" element={<Prova />} />
            <Route path="/senha" element={<MinhaSenha />} />
            {admin && <Route path="/importar" element={<Importar />} />}
            {admin && <Route path="/temas" element={<Temas />} />}
            {admin && <Route path="/usuarios" element={<Usuarios />} />}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>
    </>
  )
}
