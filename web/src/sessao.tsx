import type { Session } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { supabase, type Perfil } from './supabase'

type Estado = {
  carregando: boolean
  sessao: Session | null
  perfil: Perfil | null
  erro: string | null
  recarregar: () => Promise<void>
}

const Contexto = createContext<Estado | null>(null)

export function useSessao() {
  const v = useContext(Contexto)
  if (!v) throw new Error('useSessao fora do ProvedorSessao')
  return v
}

export function ProvedorSessao({ children }: { children: ReactNode }) {
  const [sessao, setSessao] = useState<Session | null | undefined>(undefined)
  const [perfil, setPerfil] = useState<Perfil | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_evento, s) => setSessao(s))
    return () => data.subscription.unsubscribe()
  }, [])

  const id = sessao?.user.id
  const recarregar = useCallback(async () => {
    if (!id) return
    const { data, error } = await supabase.from('perfis').select('*').eq('id', id).maybeSingle()
    setPerfil(data)
    setErro(error ? 'Não deu para carregar seu perfil.' : data ? null : 'Sua conta não tem perfil cadastrado.')
  }, [id])

  useEffect(() => {
    setPerfil(null)
    setErro(null)
    void recarregar()
  }, [recarregar])

  const carregando = sessao === undefined || Boolean(sessao && !perfil && !erro)
  return (
    <Contexto value={{ carregando, sessao: sessao ?? null, perfil, erro, recarregar }}>{children}</Contexto>
  )
}
