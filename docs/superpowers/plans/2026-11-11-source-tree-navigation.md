# Source Tree and Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 按多层目录批量选择展示文章并消除导航中的大体积字体依赖。

**Architecture:** 保留原服务端页面；管理员目录元数据 API 配合按需 DOM、版本校验事务保存。系统字体与轻量导航反馈优化现有全页跳转，Server-Timing 区分服务端耗时。

**Tech Stack:** Express、SQLite、原生 JavaScript/CSS、Playwright。

**Spec:** `docs/superpowers/specs/2026-11-11-source-tree-navigation-design.md`

## Global Constraints

- 只修改 Chens，不推送远程；沿用现有账号与访问权限。
- 目录勾选只调整展示开关，未同步正文不能公开展示。
- 子节点每次最多新增 50 个；元数据响应不含正文与令牌。
- 私有页面保持 no-store，不使用预取结果绕过当前权限。

### Task 1: 目录选择接口

- [x] 新增 `source-selection.mjs`：读取当前来源活动元数据、计算版本；保存 ID 与 published 变更，校验来源、版本、就绪状态、重复 ID，事务原子更新。
- [x] app 增加管理员 GET `/api/admin/source/tree` 与 PATCH `/api/admin/source/selection`，写接口保留 CSRF，单独限制请求至 768KiB，最多 5000 篇。
- [x] 测试多层、Unicode 路径、空/未同步文章、访问控制、权限保持、并发冲突与来源切换。

### Task 2: 目录界面

- [x] 新增版本化 `public/source-tree.js`，元数据建树、目录半选、递归勾选、待保存计数、撤销、单次原子保存与错误恢复；只展开时创建子节点，50 条分批显示。
- [x] views.source 替换平铺表单为目录入口，保留来源配置和同步状态；每篇链接到原后台权限编辑。
- [x] 浏览器覆盖深层目录、部分选择、全选、保存与刷新、未同步禁用、移动宽度以及未登录重定向。

### Task 3: 导航修复

- [x] 去掉 layout 网页字体样式链接，系统中文字体优先；继续保留已存在字体资源端点的兼容能力。
- [x] app.js 增加原生导航进度反馈，忽略锚点、新标签及外链；pageshow 和超时恢复状态。
- [x] 增加 Server-Timing 测量；更新资源测试与浏览器断言，验证导航不再请求字体。
- [x] 在相同模拟慢网络参数下对照项目、知识库、返回首页的 DOM 与字体就绪耗时。

### Task 4: 发布验证

- [x] 动态构建、全部测试和容器内浏览器检查通过；执行根目录 pnpm build 并记录环境限制。
- [x] SQLite 在线快照与旧镜像备份，隔离候选验证，再更新实际服务；生产仅执行读验证，记录性能与权限状态。

执行结果与环境限制见 `docs/assessments/2026-11-11-source-tree-navigation-results.md`。根目录静态构建因只读 pnpm store 未完成；动态构建、41 项测试、隔离及线上浏览器检查通过。
