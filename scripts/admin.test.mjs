import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import handler from '../api/admin.ts'
import { sanitize } from '../src/admin/metrics.ts'

const migration = (name) => readFile('supabase/migrations/' + name + '.sql', 'utf8')

test('仅授权且有效的 Auth 会话可查询，逐日和区间与 003 口径对账', async (t) => {
  const db = new PGlite()
  t.after(() => db.close())
  const uid = crypto.randomUUID(),
    sid = crypto.randomUUID()
  await db.exec(`
 create role anon; create role authenticated;
 create schema auth;
 create table auth.users(id uuid primary key,email_confirmed_at timestamptz,deleted_at timestamptz,banned_until timestamptz);
 create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
 create function auth.uid() returns uuid language sql as $$select '${uid}'::uuid$$;
 create function auth.jwt() returns jsonb language sql as $$select jsonb_build_object('session_id','${sid}')$$;
 insert into auth.users values ('${uid}',now());
 insert into auth.sessions values ('${sid}','${uid}');
 set time zone 'UTC';
 `)
  for (const name of ['001_init', '002_events', '003_analytics', '005_admin_metrics'])
    await db.exec(await migration(name))
  const read = async () =>
    sanitize((await db.query('select public.admin_metrics() as result')).rows[0].result)
  await db.exec('set role anon')
  await assert.rejects(read, { code: '42501' })
  await db.exec('set role authenticated')
  await assert.rejects(read, { code: '42501' })
  await assert.rejects(db.exec(`insert into guandi_private.admins values ('${uid}')`), {
    code: '42501',
  })
  await db.exec(
    `reset role; insert into guandi_private.admins values ('${uid}'); set role authenticated`,
  )
  const row = (s, k) => s.rows.find((d) => d.k === k)
  const empty = await read()
  assert.equal(row(empty, 'today').active, null)
  assert.equal(row(empty, 'all').lo, null)
  const a = crypto.randomUUID(),
    b = crypto.randomUUID(),
    c = crypto.randomUUID()
  await db.exec(`reset role;
 create temp view clock as select date_trunc('day',now(),'Asia/Shanghai') d;
 insert into users(id,first_seen_at) select '${a}',d-interval '31 days' from clock;
 insert into events(visitor_id,session_id,event_name,event_type,created_at)
 select person::uuid,session::uuid,event,'show',d-offset_time::interval from clock cross join (values
 ('${a}','${a}','welcome_start','0 days'),
 ('${a}','${b}','welcome_start','1 second'),
 ('${a}','${b}','welcome_start','2 seconds'),
 ('${a}','${b}','result_thanks','1 minute'),
 ('${a}','${a}','draw','7 days'),
 ('${b}','${c}','draw','7 days'),
 ('${c}','${c}','draw','30 days')
 ) x(person,session,event,offset_time);
 insert into draw_records(user_id,sign_no,created_at) select '${a}',1,d-interval '1 hour' from clock, generate_series(1,2);
 `)
  const daily = (
    await db.query(
      'select stat_date::text d,active_users::int active,new_users::int fresh from analytics_daily',
    )
  ).rows
  await db.exec('set role authenticated')
  const s = await read()
  assert.deepEqual(
    ['today', 'yesterday', 'week', 'month', 'all'].map((k) => row(s, k).active),
    [1, 1, 2, 3, 3],
  )
  for (const day of daily) {
    const d = row(s, day.d)
    if (day.active) assert.equal(d.active, day.active)
    assert.equal(d.fresh, day.fresh)
  }
  const yesterday = row(s, 'yesterday')
  assert.deepEqual(
    [yesterday.visits, yesterday.results, yesterday.completed, yesterday.participants],
    [1, 1, 2, 1],
  )
  assert.equal(row(s, 'today').completed, null)
  assert.equal(row(s, 'all').fresh, 1)
  assert.ok(!JSON.stringify(s).includes(a))
  await db.exec('reset role; delete from auth.sessions; set role authenticated')
  await assert.rejects(read, { code: '42501' })
})

test('管理接口默认拒绝、授权后签发短期 Cookie、响应白名单和退出', async (t) => {
  const origin = 'https://example.test'
  const post = (body, cookie = '', from = origin) =>
    handler(
      new Request(origin + '/api/admin', {
        method: 'POST',
        headers: { origin: from, cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    )
  const login = { action: 'login', email: 'unit@example.test', password: crypto.randomUUID() }
  const session = crypto.randomUUID()
  const date = '2026-12-26'
  const rows = ['today', 'yesterday', 'week', 'month', 'all'].map((k) => ({
    k,
    lo: date,
    hi: date,
    active: 3,
    fresh: 1,
    visits: 4,
    results: 2,
    participants: 1,
    completed: 2,
    extra: 'private',
  }))
  let status = 403
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.includes('/token?')) return Response.json({ access_token: session, expires_in: 8000 })
    assert.equal(options.headers.Authorization, 'Bearer ' + session)
    if (url.includes('/logout?scope=local')) return new Response(null, { status: 204 })
    assert.ok(url.endsWith('/rpc/admin_metrics'))
    return Response.json({ rows, at: new Date() }, { status })
  })
  assert.equal((await post({ action: 'read' })).status, 401)
  assert.equal((await post(login, '', 'https://other.test')).status, 403)
  const rejected = await post(login)
  assert.equal(rejected.status, 401)
  assert.match(rejected.headers.get('set-cookie'), /Max-Age=0/)
  status = 200
  const ok = await post(login)
  const cookie = ok.headers.get('set-cookie')
  assert.match(cookie, /Secure; HttpOnly; SameSite=Strict; Max-Age=3600/)
  assert.match(ok.headers.get('cache-control'), /no-store/)
  const payload = await ok.text()
  assert.ok(!payload.includes(session) && !payload.includes('private'))
  const id = cookie.split(';')[0]
  assert.equal((await post({ action: 'read' }, id)).status, 200)
  status = 403
  assert.equal((await post({ action: 'read' }, id)).status, 403)
  status = 404
  assert.equal((await post({ action: 'read' }, id)).status, 503)
  assert.match((await post({ action: 'logout' }, id)).headers.get('set-cookie'), /Max-Age=0/)
})
