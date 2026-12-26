# 关帝圣签管理后台

生产入口为 https://www.qianyuqifu.com/admin 。预览使用本次 Vercel 部署域名加 `/admin`。登录后选择区间，再点指标查看逐日明细。今日、昨日的趋势各展示截至对应日期的 7 天。所有统计均按北京时间。

## 首次上线

1. 核对生产与预览所用 Supabase 项目，确认已有 001 至 004。项目所有者在 Supabase SQL Editor 一次性运行 [005_admin_metrics.sql](supabase/migrations/005_admin_metrics.sql)。这是共库操作，默认管理员名单为空。无需改原表、旧视图、Metabase 权限或配置 service role。
2. 在 Authentication → Users 找到指定且已验证邮箱的账号。若没有，由账号所有者在受信任环境创建并设置独立强密码、完成邮箱验证。不要把密码、令牌或密钥发到聊天、工单或仓库。不要按邮箱自动认领既有身份。核实用户身份和 Auth UID 后，在 SQL Editor 将下方占位符替换为该 UID 并执行。不要填写前台访客 ID。

```sql
insert into guandi_private.admins (user_id)
select id from auth.users
where id = '<已核实的 Auth UID>'::uuid
  and email_confirmed_at is not null and deleted_at is null
on conflict do nothing
returning true as granted;
```

3. 核实 Preview 来源及提交后，使用已授权账号的邮箱、密码登录。检查未授权账号、退出后刷新、表格和下方对账 SQL。预览与生产访问同一数据集，预览入口若要求 Vercel 登录，先在平台完成认证。按项目流程由负责人合并 PR，确认生产部署成功、复测后按发布提交打版本标签。
4. 若变更 Supabase 项目，服务端使用与前台配套的 `SUPABASE_URL` 和 `SUPABASE_ANON_KEY`（仅公开 publishable key）。后台使用 Auth 密码登录及 [Supabase 会话校验](https://supabase.com/docs/guides/auth/sessions)，仅保留短期 HttpOnly Cookie，最长一小时，不持久化刷新令牌。过期请重新登录。所有查询都由 PostgREST 校验用户令牌，函数再核对当前会话、账号和授权。接口只输出汇总字段。不要在请求日志中记录表单、Cookie 或认证头。

## 验收与对账

Node 24 下运行 `npm ci`、`npm test`、`npm run build`。测试使用隔离的 PGlite 实例及模拟 Auth，覆盖 003 对账、跨日去重、匿名与非管理员拒绝、会话删除、接口授权及输出过滤。Vite 本地预览通过 `/admin.html` 查看界面，鉴权需 Vercel 函数。以 SQL Editor 的同一时点结果核对，不向浏览器传送访客标识。

```sql
with clock as (select (now() at time zone 'Asia/Shanghai')::date as d)
select count(distinct visitor_id) filter(where stat_date=d) as today,
       count(distinct visitor_id) filter(where stat_date=d-1) as yesterday,
       count(distinct visitor_id) filter(where stat_date between d-7 and d-1) as week,
       count(distinct visitor_id) filter(where stat_date between d-30 and d-1) as month,
       count(distinct visitor_id) as total
from public.daily_active cross join clock;
select * from public.analytics_daily order by stat_date desc limit 31;
select event_name, reached_sessions from public.analytics_funnel
where event_name in ('welcome_start','result_thanks');
select count(*) as completed, count(distinct user_id) as participants
from public.draw_records;
```

无来源记录或无可识别访客时后台显示暂无数据，SQL 的 count 在空集合上可能返回 0。活跃按任意事件去重，新增按 users 首次建档，访问和结果曝光按各自 show 会话去重，完成次数按落库记录。旧埋点无法还原 PV、物理人数或区分预览环境。查询成功仅说明该次读取成功。数据增长后关注全历史聚合耗时。本次未变更 003 的授权，旧视图的可见范围需与旧看板使用者另行核实。

## 撤权与回滚

- 单人撤权由所有者执行 `delete from guandi_private.admins where user_id = '<已核实的 Auth UID>'::uuid;`，下次查询即拒绝。已显示的页面需关闭或退出。
- 停用整个后台可执行 `revoke execute on function public.admin_metrics() from authenticated;`，保留 005 对象。恢复时还原对应的 execute 授权。
- 如前台异常，使用 Vercel 回滚至上线前核实的成功部署，并通过回退 PR 恢复应用版本。不要回退共享业务数据或删除旧视图。
