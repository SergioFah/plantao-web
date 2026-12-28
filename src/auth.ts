import type { AuthError } from '@supabase/supabase-js'

export const SENHA_MINIMA = 10

export function mensagemDeErro(e: AuthError): string {
  switch (e.code) {
    case 'invalid_credentials': return 'E-mail ou senha incorretos.'
    case 'weak_password': return 'Senha fraca. Use uma mais longa ou menos comum.'
    case 'same_password': return 'A senha nova precisa ser diferente da atual.'
    case 'reauthentication_needed': return 'Por segurança, saia, entre de novo e repita a troca.'
    case 'over_request_rate_limit': return 'Muitas tentativas. Espere alguns minutos e tente de novo.'
    default: return 'Não deu para concluir. Confira sua conexão e tente de novo.'
  }
}

// Sem caracteres que se confundem (0/O, 1/l/I), para dar para ditar ou digitar.
export function gerarSenha(): string {
  const letras = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const sorteio = crypto.getRandomValues(new Uint32Array(14))
  return Array.from(sorteio, (n) => letras[n % letras.length]).join('')
}
