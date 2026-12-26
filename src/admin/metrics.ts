export const periods = {
  today: '今日',
  yesterday: '昨日',
  week: '近 7 完整日',
  month: '近 30 完整日',
  all: '累计',
}
export const labels = {
  active: '活跃访客',
  fresh: '新增访客',
  visits: '访问会话',
  completed: '完成求签',
  participants: '求签访客',
  results: '结果曝光会话',
}
export type Period = keyof typeof periods
export type Metric = keyof typeof labels
export type Row = { k: string; lo: string | null; hi: string } & Record<Metric, number | null>
export type Snapshot = { at: string; rows: Row[] }
export const metrics = Object.keys(labels) as Metric[]

// 在服务端重新构造响应，避免迁移将来增加的字段透传给浏览器。
export function sanitize(input: Snapshot): Snapshot {
  const date = (s: string) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  if (typeof input.at !== 'string' || !Number.isFinite(Date.parse(input.at))) throw Error()
  const rows = input.rows.map(({ k, lo, hi, ...values }) => {
    if (
      !(
        (typeof k === 'string' && Object.prototype.hasOwnProperty.call(periods, k)) ||
        (date(k) && k === lo && lo === hi)
      ) ||
      (lo !== null && !date(lo)) ||
      !date(hi)
    )
      throw Error()
    const row = { k, lo, hi } as Row
    for (const field of metrics) {
      const n = values[field]
      if (n !== null && (!Number.isSafeInteger(n) || n < 0)) throw Error()
      row[field] = n
    }
    return row
  })
  if (!Object.keys(periods).every((key) => rows.some((row) => row.k === key))) throw Error()
  return { at: new Date(input.at).toISOString(), rows }
}
