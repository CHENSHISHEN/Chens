# Homepage：GitHub 驱动的数字花园

Homepage 是公开个人主页与知识展示花园。GitHub 保存原始文章，独立后台 worker 将变化同步到本地 SQLite；首页、知识库列表、搜索和已同步文章详情直接读取本地内容。日常编辑只需正常提交 GitHub，无需导出 Markdown 或重建网站。

私人工作台位于 `/workspace`，仅管理员可访问。

## 内容流程

```text
Obsidian 编辑 → 提交 GitHub → 后台检查目录及文件 SHA
                                      ↓
                           下载变化正文、生成摘要和索引
                                      ↓
                           切换本地有效内容版本
                                      ↓
读者访问 → 当前权限校验 → 本地分页查询 / 搜索 / 正文渲染
```

后台默认每 5 分钟检查一次更新，实际可见延迟还包括同步耗时；可以在 `/admin` 或 `/admin/source` 点击“同步知识库”。任务在后台执行，页面显示排队、进度、成功或失败，期间仍可阅读已有有效版本。

## 设置 GitHub 内容源

1. 登录 `/admin`，打开“GitHub 来源”或 `/admin/source`。
2. 填写仓库、分支、文章目录及附件目录，点击“连接并读取目录”。这一步扫描目录并提交首次内容同步任务。
3. 等待正文同步完成。新文章默认隐藏、仅管理员可预览；正文未准备好时不能启用展示，保存发布会返回 409。
4. 返回 `/admin#articles` 的“文章与权限”，逐层展开目录，勾选单篇文章或整个目录。在上方选择访问范围、展示状态或栏目，点击“应用到所选文章”。勾选表示待操作对象，目录半选表示部分文章已选；新文章不会自动继承。
5. 每篇文章仍可单独编辑展示、访问范围、栏目和排序。批量工具默认保持各项原值，只更改明确选择的字段。未同步文章可设置访问范围，但不能展示。目录或权限被其他操作更新时，保存提示冲突，整批不部分写入。

每篇文章绑定 GitHub 路径，后台提供原文链接。开启展示和允许当前读者访问必须同时满足。知识库每页 24 篇。GitHub 模式的文章管理使用主内容区目录树，读取一次轻量元数据，仅展开时创建子节点，每次最多新增 50 项。筛选按标题及来源路径保留层级，筛选后的目录勾选只选择匹配文章，跨筛选保留的选择会明确计数。旧本地模式保留每页 50 行表单。左侧不再展示知识主题列表。

本机预填配置：

| 配置 | 值 |
| --- | --- |
| 仓库 | `CHENSHISHEN/Obsidian-Knowledge` |
| 分支 | `main` |
| 知识目录 | `Mybase/wiki` |
| 附件目录 | `Mybase/assets` |
| 附件请求缓存 | 默认 30 秒，可配置 5–600 秒 |
| 后台自动检查 | 5 分钟 |

历史记录：2026-11-07 曾完成上述私有仓库连接，索引 403 篇笔记并验证实际正文读取。这是当时运行版本的记录，不代表本次性能改造已经部署或当前线上数量。

### 私有仓库凭据

在服务器 `homepage/.env` 配置：

```dotenv
GITHUB_CONTENT_TOKEN=你的仓库只读令牌
```

使用 fine-grained token，只选择所需仓库并授予 **Contents: Read-only**。令牌只由后端与同步 worker 使用，不进入前端、公开 API 或 GitHub 原文链接；不要提交 `.env`，文件保持权限 600。

保存环境变量后需重新创建容器使其生效；修改应用代码需重建镜像。操作说明见下方“升级已有安装”。GitHub 文章更新、后台展示设置和来源配置不需要重建网站。

GitHub 令牌的权限边界是整个仓库，配置目录限制应用正常读取范围。需要在仓库层面隔离其他私有资料时，应使用独立内容仓库。

## 更新、搜索与权限

- worker 根据文件 SHA 增量同步。未变化正文不重新下载和解析；内容变化时一并更新正文、摘要、标签、别名及搜索索引。
- 新版本处理成功后才切换本地有效内容；GitHub 断连、限流或处理失败保留已有版本，任务自动退避重试，进度与状态持久化在 SQLite 中。
- 首页、列表、搜索、已同步正文详情不在读请求里访问 GitHub。附件未缓存或缓存过期时，可以在鉴权后按需请求 GitHub；私有下载地址和凭据不交给浏览器。
- 管理员修改展示与访问范围后立即生效。源文件删除在后台同步确认后撤回；不能把“保留有效版本”当作绕过撤权或明确删除的理由。
- 页面、搜索结果及计数、双链、嵌入和附件都检查当前权限。搜索索引保存在服务端，返回内容受当前读者权限约束。
- 搜索使用 SQLite FTS5 trigram；1–2 字符的中文或英文短词回退到 SQL 字面子串匹配。短词开销需要与真实数据集一同验证。
- 双链按路径、文件名和别名解析；重名歧义不静默选择。嵌入检查目标权限和循环；权限相关的最终 HTML 不跨读者共享缓存。
- 图片使用已知附件尺寸预留空间，并延迟加载。解析 token 缓存按正文版本更新，正文缓存不能替代权限判断。
- 公共 CSS、JS 使用版本 URL 和独立缓存；页面使用系统字体，避免中文字体分包下载阻塞。旧字体端点保留兼容。授权页面、正文及附件保持 `no-store`。
- 站内点击跳转立即显示进度反馈；响应头 `Server-Timing: app;dur=…` 可区分应用处理时间和网络、浏览器资源等待。
- 私有缓存总量上限 100 MiB，单篇正文 2 MiB、单附件 20 MiB，目录最多 5000 篇文章。仓库或分支切换使用独立来源标识，新来源默认隐藏。

### 界面

界面移植自根目录 Astro 站（Devosfera 风格）：顶部导航、侧栏、终端风格首页、精选与最近更新卡片、明暗主题。

- 主题：右上角按钮切换，偏好保存在名为 `theme` 的 Cookie（`light` 或 `dark`，不含身份信息），由服务端直接渲染，首屏不闪烁。默认深色。
- 搜索：任意页面按 `⌘K` / `Ctrl+K` 或 `/` 打开站内搜索，结果来自 `GET /api/articles`，只含当前读者可读的文章。
- 样式在 `public/app.css`，脚本在 `public/app.js`。页面满足 CSP：没有内联样式、内联脚本和事件属性，新增页面时保持这一点（`test/space-theme.test.mjs` 会检查）。
- 背景噪点是同源文件 `public/grain.svg`（CSP 不允许 `data:` 图片）。字体沿用系统字体，不额外下载。

### 附件禁发名单

下列附件在代码层面一律不对外提供：不进入附件索引，正文里的引用显示为“引用未发布或无权访问”，下载接口返回 404。对所有读者一视同仁，管理员也不例外，需要查看请直接打开 GitHub 原文件。

- 原始目录（或仓库路径）含 `公司产品`、`售前`、`项目经历`、`交付文档` 之一（整段目录名相同）的附件。
- 简历：路径或文件名含“简历”、`resume`，或形如 `C00197005-姓名-岗位` 的候选人编号。
- Office 文件：Word、Excel、PowerPoint 及其模板和宏文件，另含 WPS、OpenDocument、RTF。

规则在 `src/asset-policy.mjs`，调整名单只改文件顶部的常量。附件的原始目录取自知识库附件目录下的 `attachment_manifest.json`，每次同步读取一次。清单存在但损坏时同步失败并保留上一个有效版本；清单不存在时只按路径、扩展名和文件名过滤，此时按原始目录禁发不生效，请保证清单随附件一起提交。

升级后数据库里已有的附件记录没有核验标记，在下一次同步完成前一律拒绝下载（通常几分钟内，期间正文图片会暂时不显示）。

### 列表与同步 API

`GET /api/articles?q=关键词&page=2` 返回当前读者可读文章，每页 24 条。正文不在列表响应中。响应头包括：

- `X-Total-Count`：当前筛选下的可读文章数。
- `X-Page`：实际返回页码。
- `X-Total-Pages`：总页数。

管理员调用 `POST /api/admin/sync` 或 `POST /api/admin/github/refresh`，GitHub 模式返回 **202** 和 `{ok:true,job:...}`，表示任务已提交。通过 `GET /api/admin/status` 查看任务进度；接口仍需原有会话与写操作 CSRF 校验。保存来源配置会扫描目录并在返回值中附带首次同步任务。旧快照模式的同步接口仍返回同步结果。

管理员 `GET /api/admin/source/tree` 获取当前来源的目录元数据、来源标识与版本；`PATCH /api/admin/source/permissions` 提交 `{sourceKey,version,changes:[{id,access?,published?,kind?,position?}]}`，每篇至少一个有效字段，最多 5000 篇、768 KiB。写入需要 CSRF，来源或版本过期返回 409，整批事务不会部分保存。旧 `/api/admin/source/selection` 保留只更新展示开关的兼容接口。

## 运行服务与升级已有安装

历史部署使用以下名称：

- 服务 / 容器：`chen-homepage` / `chen-homepage-homepage-1`
- 镜像：`chen-homepage:local`
- 持久卷：`chen-homepage-data`
- 当时访问地址：`http://72.18.214.117:4310`
- 后台：`/admin`、`/admin/source`

2026-11-11 已部署页面性能改造及公开项目展示。原账户、权限及数据卷继续使用；当次实际同步完成 405 篇管理员文章和 5 个公开项目。部署前旧镜像和一致性数据库快照已保留，位置及回退步骤见 [部署记录](../docs/assessments/2026-11-11-deployment.md)。

升级步骤：

1. 停止旧服务，备份完整 `chen-homepage-data` 卷，包含 SQLite 文件及可能存在的 WAL；保留当前镜像以便回退。
2. 重建应用镜像并启动。新版本启动时自动执行有版本记录的数据库迁移，保留旧用户、权限和已有有效正文。
3. 在后台检查来源和同步任务，等待首次补齐本地内容；抽查公开、成员和管理员文章。
4. 回退时停止服务，恢复升级前的数据卷备份并使用旧镜像。

项目已有重建入口（执行会更新运行服务）：

```bash
bash homepage/scripts/rebuild-homepage.sh
```

仅重载环境变量时，在项目根目录执行 `docker compose up -d --force-recreate --wait homepage`。本次开发验证不会自动运行上述部署命令。

## HTTPS 与域名（Cloudflare Tunnel）

用 Cloudflare Tunnel 把 `https://pages.chencc.cc` 接到本服务：HTTPS 由 Cloudflare 终止，服务器不需要开放 80/443，也不会影响同机其他网关。

**一、在 Cloudflare 和 GitHub 完成（需要你的账号）**

1. Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared，命名后复制令牌。
2. DNS 里 `pages` 目前是指向 GitHub Pages 的 CNAME，先删除这条记录，否则 Tunnel 无法创建同名记录。
3. 在该 Tunnel 的 Public Hostname 添加：`pages.chencc.cc`，服务类型 HTTP，地址 `homepage:4310`。
4. GitHub 仓库 Settings → Pages，移除自定义域名并取消发布。根目录 Astro 站的 `public/CNAME` 与 `.github/workflows/deploy.yml` 不再需要，确认后删除，避免之后推送又触发部署。

**二、在服务器上切换**

1. 项目根目录 `.env` 追加一行（不要提交）：`CLOUDFLARE_TUNNEL_TOKEN=令牌`。
2. 修改两个 `.env`。端口绑定地址由项目根目录的 `.env` 决定（compose 用它展开 `ports`），`homepage/.env` 里的 `BIND_ADDRESS` 容器内用不到：

   ```dotenv
   # 项目根目录 .env
   BIND_ADDRESS=127.0.0.1

   # homepage/.env
   PUBLIC_URL=https://pages.chencc.cc
   TRUST_PROXY=1
   ```

3. 先备份数据卷，再执行：

   ```bash
   docker compose up -d --force-recreate --wait homepage
   docker compose --profile tunnel up -d
   ```

切换后：`http://72.18.214.117:4310` 不再可访问；已有会话失效，需要重新登录；站点返回 HSTS，浏览器之后一年内只走 HTTPS。`PUBLIC_URL` 同时决定可接受的请求来源，写错会导致登录和后台写操作被拒（403）。

**三、验证**

```bash
curl -sI https://pages.chencc.cc/ | grep -i strict-transport-security
curl -s -o /dev/null -w '%{http_code}\n' http://72.18.214.117:4310/   # 应连接失败
docker compose --profile tunnel logs --tail 20 cloudflared             # 应显示 Registered tunnel connection
```

`TRUST_PROXY=1` 之后，登录限流按 `X-Forwarded-For` 区分访客。上线后用两台不同网络的设备各试错几次密码，确认互不影响。

**回退**：把根目录 `.env` 的 `BIND_ADDRESS`、`homepage/.env` 的 `PUBLIC_URL` 和 `TRUST_PROXY` 改回原值并重建 homepage，再 `docker compose --profile tunnel stop cloudflared`，并在 Cloudflare 删除该 Public Hostname。HSTS 已被浏览器记住的话，原域名在到期前只能走 HTTPS。

## 新安装

```bash
cd /path/to/Chens/homepage
npm ci
npm run setup
cd ..
docker volume create chen-homepage-data
docker compose up -d --build
```

运行环境为 Node 24。默认管理员 `chen` 的首次初始化密码由 setup 写入本机 `.env`，不会覆盖已有账户。根目录 `.env` 配置 Docker 监听地址与端口，`homepage/.env` 配置应用凭据和 `PUBLIC_URL`；公开地址需与 `PUBLIC_URL` 一致。

## 开发与验证

在项目根目录检查动态应用：

```bash
npm run homepage:check
npm run homepage:test
cd homepage
npx playwright install chromium
npm run test:browser
node scripts/performance-audit.mjs
```

测试使用合成 GitHub 响应和临时数据库，不需要私有仓库凭据。浏览器脚本通过内存 HTTP 路由检查原应用，覆盖登录、权限、125 篇文章下的 24/50 条分页、服务端筛选、搜索与主题参数、主内容区多层目录选择、筛选与批量赋权、未保存时同步及退出保护、导航反馈、零字体请求、手机布局及滚动帧间隔诊断。滚动采样用于比较，不作跨平台严格 FPS 断言。

`.github/workflows/homepage-ci.yml` 对动态应用相关 push 和 PR 执行 Node 24 安装、解析检查、自动化测试、Chromium 浏览器验证和隔离容量基准，并保存截图与诊断 JSON；不部署应用。浏览器或服务端权限受到本地沙箱限制时，应记录未完成项，不能将静态检查视为浏览器通过。

旧本地快照、选文导出与发布程序保留兼容。原 Astro 源码与静态构建继续保留，但不参与动态知识库搜索；MIT 上游许可见项目 LICENSE。

## GitHub 公开项目

`/projects` 展示 GitHub 账号的公开仓库，默认账号为 `CHENSHISHEN`。可在 `homepage/.env` 设置 `GITHUB_PROJECTS_OWNER=其他账号`；环境变量变更后需要重建运行服务。

项目使用公开用户仓库接口，不使用私有知识库令牌。启动后后台独立同步，每 5 分钟检查更新；知识库正在同步时，项目同步仍可执行。全部远程分页成功后才替换本地结果，失败或限流时保留最近一次成功数据并稍后重试。私有、非公开及其他账号仓库不会进入项目列表；项目转为私有或删除后，在下一次成功同步时移除。

页面直接读取本地数据，每页 24 个项目，按最近推送时间排序；卡片显示简介、主要语言、Stars、Forks、更新日期及 GitHub 仓库链接，Fork 与已归档项目带状态标记。首次同步尚未完成时提供账号链接；无公开仓库时显示空状态。数据库会自动执行 v4 迁移，知识库与项目分表存储。

验证：`npm test` 包含公开过滤、远程分页、页面分页、限流、失败保留及项目与知识库并行同步的合成测试，不依赖真实 GitHub 网络。`npm run test:browser` 包含 25 个项目的桌面/手机分页检查。
