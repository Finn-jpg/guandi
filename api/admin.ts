import { sanitize } from '../src/admin/metrics.ts'

export const config = { runtime: 'edge' }
const url = process.env.SUPABASE_URL ?? 'https://vumcfikfbbhhrvximuay.supabase.co'
const apikey = process.env.SUPABASE_ANON_KEY ?? 'sb_publishable_KRHkayGwg8hboPp8YVf23g_JQQbxy9y'
const cookieName = '__Host-guandi-admin'
function call(path: string, token?: string, body?: unknown) {
  return fetch(url + path, {
    method: 'POST',
    redirect: 'error',
    cache: 'no-store',
    headers: {
      apikey,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(10000),
  })
}

export default async function handler(req: Request) {
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  const reply = (status: number, data: unknown = {}) => Response.json(data, { status, headers })
  const setCookie = (value = '', ttl = 0) =>
    headers.set(
      'Set-Cookie',
      cookieName + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + ttl,
    )
  if (req.method !== 'POST') return reply(405)
  const site = req.headers.get('sec-fetch-site')
  if (
    req.headers.get('origin') !== new URL(req.url).origin ||
    (site && site !== 'same-origin') ||
    req.headers.get('content-type')?.split(';')[0] !== 'application/json'
  )
    return reply(403)
  const input = await req.json().catch(() => null)
  if (!['login', 'read', 'logout'].includes(input?.action)) return reply(400)
  let token = req.headers
    .get('cookie')
    ?.split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(cookieName + '='))
    ?.slice(cookieName.length + 1)
  const login = input.action === 'login'
  let ttl = 0
  try {
    if (input.action === 'logout') {
      setCookie()
      if (token) {
        const out = await call('/auth/v1/logout?scope=local', token)
        if (!out.ok && out.status !== 401) return reply(503)
      }
      return reply(200)
    }
    if (login) {
      const { email, password } = input
      if (
        typeof email !== 'string' ||
        !email ||
        email.length > 320 ||
        typeof password !== 'string' ||
        !password ||
        password.length > 4096
      )
        return reply(400)
      const auth = await call('/auth/v1/token?grant_type=password', undefined, { email, password })
      if (!auth.ok)
        return reply(
          auth.status === 429 ? 429 : auth.status === 400 || auth.status === 401 ? 401 : 503,
        )
      const session = await auth.json()
      token = session.access_token
      ttl = Math.min(3600, session.expires_in)
      if (typeof token !== 'string' || !token || !Number.isInteger(ttl) || ttl <= 0)
        return reply(503)
    }
    if (!token) return reply(401)
    // PostgREST 校验 JWT，RPC 每次检查当前会话和授权。无管理员权限不发 Cookie。
    const res = await call('/rest/v1/rpc/admin_metrics', token)
    if (!res.ok) {
      if (login) await call('/auth/v1/logout?scope=local', token).catch(() => {})
      if (res.status === 401 || res.status === 403) {
        setCookie()
        return reply(login ? 401 : res.status)
      }
      return reply(503)
    }
    const data = sanitize(await res.json())
    if (login) setCookie(token, ttl)
    return reply(200, data)
  } catch {
    return reply(503)
  }
}
