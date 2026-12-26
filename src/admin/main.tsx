import { useState, useEffect, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import './styles.css'
import { labels, periods, metrics, type Snapshot, type Metric, type Period } from './metrics'

const hints: Record<Metric, string> = {
  active: '任意事件 · 区间去重',
  fresh: '首次建立访客记录',
  visits: '欢迎页曝光 · 去重会话',
  completed: '确认通过 · 落库次数',
  participants: '有求签记录 · 区间去重',
  results: '结果页曝光 · 去重会话',
}
const count = (n: number | null) => (n === null ? '暂无数据' : n.toLocaleString('zh-CN'))
const format = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short',
  timeStyle: 'medium',
  hour12: false,
  timeZone: 'Asia/Shanghai',
})

function Dashboard({ data }: { data: Snapshot }) {
  const [period, selectPeriod] = useState<Period>('today')
  const [metric, selectMetric] = useState<Metric>('active')
  const summary = data.rows.find((r) => r.k === period)!
  const today = data.rows.find((r) => r.k === 'today')!.hi
  const days = data.rows.filter(
    (row) =>
      row.k === row.hi &&
      (period === 'all' ? summary.lo && row.hi >= summary.lo : row.hi <= summary.hi),
  )
  const trend = period === 'all' ? days : days.slice(period === 'month' ? -30 : -7)
  const peak = Math.max(1, ...trend.map((d) => d[metric] ?? 0))
  const [focus, setFocus] = useState('')
  const point = trend.find((d) => d.k === focus) ?? trend[trend.length - 1]
  const range =
    summary.lo === null
      ? '暂无历史记录'
      : summary.lo === summary.hi
        ? summary.hi
        : summary.lo + ' 至 ' + summary.hi
  return (
    <>
      <section className="statusline">
        <span>
          <i /> 聚合查询正常
        </span>
        <span>刷新于 {format.format(new Date(data.at))} · 北京时间</span>
        <span>生产与预览共库，无法拆分</span>
      </section>
      <div className="guandi-admin-range">
        <div>
          <h1>运营概览</h1>
          <p>
            {range}
            {summary.hi === today ? ' · 今日未结束' : ''}
          </p>
        </div>
        <div className="segments">
          {(Object.keys(periods) as Period[]).map((p) => (
            <button
              key={p}
              aria-pressed={p === period}
              onClick={() => {
                selectPeriod(p)
                setFocus('')
              }}
            >
              {periods[p]}
            </button>
          ))}
        </div>
      </div>
      <section className="guandi-admin-stats" aria-label="选择趋势指标">
        {metrics.map((key) => (
          <button key={key} aria-pressed={metric === key} onClick={() => selectMetric(key)}>
            <span>{labels[key]}</span>
            <strong className={summary[key] === null ? 'missing' : ''}>
              {count(summary[key])}
            </strong>
            <small>{hints[key]}</small>
          </button>
        ))}
      </section>
      <section className="guandi-admin-panel">
        <div className="guandi-admin-range">
          <h2>{labels[metric]}趋势</h2>
          <span>
            {period === 'all'
              ? '全部日期'
              : period === 'month'
                ? '近 30 完整日'
                : period === 'today'
                  ? '近 7 日含今日'
                  : '近 7 完整日'}{' '}
            · 逐日
          </span>
        </div>
        {point && trend.some((d) => d[metric] !== null) ? (
          <>
            <p className="guandi-admin-focus">
              {point.k} {point.k === today ? '（未完）' : ''}　{labels[metric]}{' '}
              <b>{count(point[metric])}</b>
            </p>
            <div
              className="guandi-admin-scroll"
              ref={(node) => {
                if (node && !focus) node.scrollLeft = node.scrollWidth
              }}
            >
              <div className="guandi-admin-chart" style={{ minWidth: trend.length * 29 }}>
                {trend.map(({ k, [metric]: n }, idx) => (
                  <button
                    key={k}
                    onMouseEnter={() => setFocus(k)}
                    onClick={() => setFocus(k)}
                    onFocus={() => setFocus(k)}
                    aria-label={k + ' ' + count(n)}
                    aria-pressed={point.k === k}
                  >
                    <span className="bar-area">
                      {n === null ? (
                        '—'
                      ) : (
                        <span
                          className={k === today ? 'bar partial' : 'bar'}
                          style={{ height: n === 0 ? 0 : Math.max(2, (n / peak) * 100) + '%' }}
                        >
                          {trend.length <= 7 && <b>{n}</b>}
                        </span>
                      )}
                    </span>
                    <small>
                      {trend.length <= 7 || idx % 3 === 0 ? k.slice(5).replace('-', '/') : ' '}
                    </small>
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : (
          <p className="guandi-admin-focus">暂无数据，该时段没有对应来源记录。</p>
        )}
        <p className="guandi-admin-note">
          选择上方指标切换趋势，点按柱形查看数值。斜纹表示今日，横线表示该日缺少对应来源记录。
        </p>
      </section>
      <section className="guandi-admin-panel">
        <h2>每日明细</h2>
        <div className="guandi-admin-scroll guandi-admin-table">
          <table>
            <thead>
              <tr>
                <th>北京日期</th>
                {metrics.map((key) => (
                  <th key={key}>{labels[key]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {trend
                .slice()
                .reverse()
                .map((row) => (
                  <tr key={row.k}>
                    <th>
                      {row.k}
                      {row.k === today ? ' *' : ''}
                    </th>
                    {metrics.map((key) => (
                      <td key={key}>{row[key] === null ? '—' : count(row[key])}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        <p className="guandi-admin-note">
          * 今日未结束。各时段分别去重，逐日数值相加可能重复计算同一访客或会话。
        </p>
      </section>
      <section className="guandi-admin-panel guandi-admin-info">
        <h2>统计口径与运行状态</h2>
        <p>
          访客按同源浏览器标识统计，清除缓存、换设备可能重复计数。新增按首次建档时间统计，补录求签时也可能建档。
        </p>
        <p>
          访问按欢迎页曝光会话计算，回到欢迎页会重新开会话。求签完成按写入的求签记录计算，求签访客按浏览器去重。结果曝光是会话数。
        </p>
        <p>
          暂无数据或横线表示对应来源没有记录，无法判断是否漏报。区间统计仅涵盖已上报记录。零表示已有来源记录但该指标没有匹配项。
        </p>
        <p>
          页面浏览量（PV）暂无数据，未采集独立页面浏览日志。前台可用率与 AI
          运行状态暂无数据，未接入监控日志。查询状态仅反映本次数据库读取。
        </p>
      </section>
    </>
  )
}

function Admin() {
  const [data, setData] = useState<Snapshot>()
  const [busy, setBusy] = useState(true)
  const [message, setMessage] = useState('')
  const [offline, setOffline] = useState(false)
  async function request(action: 'read' | 'login' | 'logout', credentials?: FormData) {
    setBusy(true)
    setMessage('')
    setOffline(false)
    if (action === 'logout') setData(undefined)
    try {
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({ action, ...(credentials && Object.fromEntries(credentials)) }),
      })
      if (action === 'logout') {
        setMessage(res.ok ? '已退出登录' : '退出未确认，请重试或关闭浏览器并清除此站点数据。')
        return
      }
      if (!res.ok) {
        setData(undefined)
        if (res.status === 401 || res.status === 403)
          setMessage(
            action === 'login'
              ? '登录失败，请检查账号、密码及管理员授权。'
              : data
                ? '登录已失效，请重新登录。'
                : '',
          )
        else {
          setOffline(action === 'read')
          setMessage(
            res.status === 429
              ? '登录过于频繁，请稍后重试。'
              : '暂无数据，认证或聚合查询不可用，请检查迁移和权限。',
          )
        }
        return
      }
      setData(await res.json())
    } catch {
      setData(undefined)
      setOffline(action === 'read' || action === 'logout')
      setMessage(
        action === 'logout'
          ? '退出未确认，请清除此站点数据。'
          : '暂无数据，服务连接异常，请稍后重试。',
      )
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void request('read')
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload()
    }
    window.addEventListener('pageshow', restore)
    return () => window.removeEventListener('pageshow', restore)
  }, [])
  function login(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    void request('login', new FormData(e.currentTarget))
  }
  return (
    <main className="admin">
      <header>
        <span className="seal">關</span>关帝圣签 <span className="guandi-admin-sub">管理后台</span>
        {(data || offline) && (
          <nav>
            <button disabled={busy} onClick={() => request('read')}>
              {busy ? '刷新中…' : '刷新数据'}
            </button>
            <button disabled={busy} onClick={() => request('logout')}>
              退出
            </button>
          </nav>
        )}
      </header>
      {data ? (
        <Dashboard data={data} />
      ) : (
        <div className="guandi-admin-center">
          <form method="post" onSubmit={login} className="guandi-admin-panel">
            <svg viewBox="0 0 400 95" aria-hidden="true">
              <circle fill="var(--color-cinnabar)" cx="294" cy="38" r="24" />
              <path
                fill="var(--color-paper-deep)"
                d="M0 85L85 33 142 62 200 20 276 60 347 30 400 52V95H0Z"
              />
              <path
                fill="var(--color-gold)"
                opacity=".38"
                d="M0 56L41 43 76 56 112 48 221 87 330 49 370 66 400 53V95H0Z"
              />
              <path
                fill="var(--color-jade)"
                d="M0 70L60 54 164 89 224 83 271 71 317 80 400 48V95H0Z"
              />
            </svg>
            <h1>管理员登录</h1>
            <p>仅限已授权的 Supabase 账号</p>
            <label>
              邮箱
              <input
                name="email"
                autoComplete="username"
                placeholder="请输入管理员邮箱"
                type="email"
                required
              />
            </label>
            <label>
              密码
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                placeholder="请输入密码"
                required
              />
            </label>
            {message && <p role="alert">{message}</p>}
            <button disabled={busy}>{busy ? '正在验证…' : '登录后台'}</button>
          </form>
        </div>
      )}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<Admin />)
