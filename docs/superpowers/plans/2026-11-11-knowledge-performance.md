# Knowledge Performance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 消除页面读取中的远程正文等待、重复全库查询和无限列表，建立可重试的本地同步与搜索。

**Architecture:** Express 与 SQLite 保留，GitHub 同步在独立 worker 执行。元数据、正文、来源同步、持久化任务、页面渲染职责分离，读取只使用已准备好的本地版本。

**Tech Stack:** Node 24、Express 5、node:sqlite、worker_threads、SQLite FTS5、原生服务端 HTML/CSS/JS。

**Spec:** `docs/superpowers/specs/2026-11-11-knowledge-performance-design.md`

## Global Constraints

- 只修改 Chens 项目，中文界面，不部署或推送。
- 公开列表每页 24 条，后台每页 50 条；动态授权内容 no-store。
- 管理员撤权即时生效；源文件删除在同步确认后撤回。
- 默认同步间隔 5 分钟，SHA 不变不重新解析。
- 兼容旧 SQLite 数据、快照导入和现有用户/权限。

## Task 1: 本地查询与版本迁移

Files: `homepage/src/store.mjs`、新增 `migrations.mjs`、`search.mjs`、`content.mjs`、`test/performance.test.mjs`。

- [x] 增加迁移版本表；补齐 ready、content_sha、summary、附件尺寸和 FTS5 索引，用事务回填旧内容。
- [x] 提供 `articlePage(user,{query,topic,kind,page,pageSize}) -> {items,total,page,pages,pageSize}`、`topicCounts(user,{kind})` 和 `articleStats(user)`；SQL 中实施权限，列表不返回正文。
- [x] 使用转义后的字面查询，FTS trigram 处理 3 字符以上搜索，短词用 SQL `instr(lower(...),lower(?))`；在同一个 SQL 中关联文章权限。
- [x] 测试 125 条分页、中文短词、隐藏正文、SQL 通配符字面含义和常量级查询次数。

## Task 2: 增量同步与本地读取

Files: `homepage/src/github-source.mjs`、`app.mjs`、`test/github.test.mjs`。

- [x] `syncContents({onProgress})` 扫描目录、比较 SHA，仅处理变更。使用单篇事务切换正文、摘要、别名和索引，随后重新解析受目录变化影响的引用。
- [x] 保留旧 content_sha 对应版本直到新版本成功；删除来源文件移除可读状态、索引与附件引用。
- [x] GET 路由不调用 prepare/hydrate；未准备文章发布返回 409；配置请求只扫描并提交同步任务。
- [x] 更新原远程缓存测试为显式后台同步，保留 ACL、删除、失败保持有效版本和来源隔离测试。

## Task 3: 持久化任务与 worker

Files: 新增 `homepage/src/jobs.mjs`、`sync-worker.mjs`、`sync-service.mjs`；修改 `server.mjs`。

- [x] `SyncJobs.enqueue()` 去重活动任务；任务 queued/running/succeeded/failed，保存尝试次数、下一次执行时间、进度和最后错误。
- [x] worker 启动时恢复未完成任务，超时和限流失败指数退避，最多 3 次；每 5 分钟提交同步。
- [x] 服务端提供任务提交与状态读取接口，后台页面轮询；退出时先关闭 worker，再关闭 SQLite。
- [x] 测试去重、重试、重启恢复、配置切换时隔离旧任务和 worker 的真实执行。

## Task 4: 分页界面与浏览器性能

Files: `homepage/src/views.mjs`、`public/app.js`、`public/app.css`、`markdown.mjs`。

- [x] 替换全量文章和主题查询；搜索表单在服务端筛选，分页链接保留栏目、主题和关键词。
- [x] 显示同步中/失败/完成和未就绪状态，提交后显示任务进度，避免刷新接口阻塞。
- [x] 缓存只含解析结果的 Markdown token；权限相关 HTML 每次重新生成；图片尺寸从附件记录读取，允许 width/height/decoding 属性。
- [x] 公共资源地址带内容版本，字体 CSS 直接链接；减少离屏内容绘制，手机关闭页头实时模糊。

## Task 5: 资源缓存、CI 和文档

Files: 新增 `homepage/src/assets.mjs`、`.github/workflows/homepage-ci.yml`；修改 README、性能脚本和浏览器脚本。

- [x] 版本正确的静态请求返回 public,max-age=31536000,immutable；无版本请求需重新验证；支持 gzip 和 Vary: Accept-Encoding。
- [x] 动态 CI 使用 Node 24，依次 npm ci、解析检查、测试、浏览器、容量基准并保存结果；不触发动态部署。
- [x] README 说明后台同步、更新延迟、任务状态、迁移、测试和部署前备份。

## Task 6: 集成验证

- [x] 运行 `npm --prefix homepage run build`、`npm --prefix homepage test` 和隔离性能脚本，记录与旧基线比较。
- [x] 浏览器验证 24/50 条分页、搜索保持参数、手机布局、后台任务状态、图片尺寸及权限变化。
- [x] 执行 `pnpm build` 和 `git diff --check`，记录环境限制；审查同步期间撤权、缓存命中、失败与删除路径。

## Execution decisions

- 用户已授权直接实施，使用当前工作区保留已有评估产物；不要求再次选择执行方式。
- 不部署、不修改运行中数据；新行为通过临时数据库验证。

## Completion record

所有代码步骤已完成，38 项测试与容量断言通过。浏览器及根目录静态完整构建已尝试，但分别受 Chromium 系统调用与字体插件端口权限限制；详细边界见 `docs/assessments/2026-11-11-implementation-results.md`。没有部署、推送或修改运行中数据。
