# Homepage：GitHub 驱动的数字花园

Homepage 是公开个人主页与知识展示花园，GitHub 是文章正文来源。后台保存仓库、分支、目录、文章路径，以及展示顺序和读者权限；正文和附件由服务端按需从 GitHub 获取。日常改文章只需提交到 GitHub，不需要导出 Markdown，也不需要重建网站。

私人工作台位于 `/workspace`，仅管理员可访问，与公开首页分开。

## 内容流程

```text
Obsidian 本地编辑 → 正常提交到 GitHub
                            ↓
后台配置 GitHub 仓库 / 分支 / wiki 目录
                            ↓
后台设置文章是否展示，以及游客 / 成员 / 管理员权限
                            ↓
读者访问 → 服务端校验权限 → GitHub 读取与缓存 → Markdown 渲染
```

后台的每篇文章记录绑定一个 GitHub 文件路径，提供 GitHub 原文链接供管理员核对。只开启“展示”还不够，访问范围也需要允许该读者。隐藏文章默认仅管理员可预览，不需要额外的导出和发布流程。

## 设置 GitHub 内容源

1. 登录 `/admin`，打开“GitHub 来源”或 `/admin/source`。
2. 填写仓库、分支、文章目录和附件目录，点击“连接并读取目录”。
3. 在文章列表设置“展示”、访问范围、栏目和排序，保存后即可生效。

本机预填：

| 配置 | 值 |
| --- | --- |
| 仓库 | `CHENSHISHEN/Obsidian-Knowledge` |
| 分支 | `main` |
| 知识目录 | `Mybase/wiki` |
| 附件目录 | `Mybase/assets` |
| 正文缓存 | 30 秒，可配置 5–600 秒 |

2026-11-07 已完成真实仓库连接：`CHENSHISHEN/Obsidian-Knowledge`（私有），`main` 分支，`Mybase/wiki`。已索引 403 篇笔记，并验证管理员可读取实际正文；令牌已加载到后端容器。新文章默认不对游客展示，管理员直接保存展示与权限即可生效，不再需要导出。原本地 Git 的 origin 也已更新为新仓库地址。

### 私有仓库凭据

在服务器 `homepage/.env` 配置：

```dotenv
GITHUB_CONTENT_TOKEN=你的仓库只读令牌
```

使用 fine-grained token，仅选择所需仓库并授予 **Contents: Read-only**。不要把令牌提交到源码或发到聊天中；文件保持权限 600。保存后执行：

```bash
cd /home/chen/Github/Chens
docker compose up -d --force-recreate --wait homepage
```

令牌通过后端环境变量读取，不进入网页、前端脚本、公开 API 或 GitHub 原文 URL。后台只显示“是否已配置”。公开仓库可不使用令牌，但配额较低。

GitHub 令牌权限边界是整个仓库，`Mybase/wiki` 目录仅限制 homepage 的正常读取范围。若完整 Obsidian 私有资料在同一仓库，而你要求公网服务完全无权读取其他目录，需要使用独立内容仓库。把原文放在公开仓库时，GitHub 自身仍允许其他人直接读取，homepage 无法限制站外访问。

## 动态更新与权限

- 连接时只读取目录索引，默认新文章不向游客展示，不会下载全部正文。
- 正文按需读取，使用 ETag 条件请求与缓存。相同路径的正文修改保持已有展示和权限配置，通常在 30 秒缓存到期后生效。
- 后台“刷新目录与缓存”重新检查目录并清空正文请求缓存。新文件默认隐藏；源文件删除后停止展示。目录读取失败或被截断不会替换有效配置。
- 文章、附件、嵌入和搜索都在服务端检查权限，未授权文章不会触发正文读取。请求进行中撤销权限也会阻止正文返回。
- 搜索仅索引当前读者有权读取的文章；首次正文搜索可能需要读取尚未缓存的可见文件。
- 双链按路径、文件名和已读取元数据中的别名解析，重名歧义不会静默选择。嵌入检查被嵌入文章的权限和循环。
- 相对附件链接解析到配置目录，附件通过 homepage 鉴权后提供，不将私有 GitHub 下载地址或凭据交给浏览器。
- 缓存存放在私有 SQLite 数据卷，缓存不能替代访问控制。二进制缓存上限 100 MiB，单篇 2 MiB、单附件 20 MiB，目录最多 5000 篇文章。
- 仓库或分支变更生成独立文章标识，默认隐藏，避免继承其他来源的公开权限。

## 运行中的 Docker 服务

- 服务 / 容器：`chen-homepage` / `chen-homepage-homepage-1`
- 镜像：`chen-homepage:local`
- 持久卷：`chen-homepage-data`
- 地址：`http://72.18.214.117:4310`
- 后台：`/admin`、`/admin/source`

旧 `workbench-workbench-1` 容器与网络已删除，原账户及权限保留。数据库备份位于 `homepage/.local/backups/`，原卷也保留用于回退。

```bash
cd /home/chen/Github/Chens
docker compose ps
docker compose logs --tail=50
bash homepage/scripts/rebuild-homepage.sh
```

仅更改后台来源配置或 GitHub 文章无需重建容器。更改 `.env` 需要重建容器使环境变量生效；修改应用代码则需要重新构建镜像。

## 新安装

```bash
cd /path/to/Chens/homepage
npm ci
npm run setup
cd ..
docker volume create chen-homepage-data
docker compose up -d --build
```

默认管理员 `chen`，初始随机密码在 `homepage/.env` 中；仅用于首次初始化，不覆盖已有账户。根目录 `.env` 配置 Docker 监听地址与端口，`homepage/.env` 配置应用凭据和 `PUBLIC_URL`。公开地址必须与 `PUBLIC_URL` 一致，否则写操作会被来源校验拒绝。

## 开发与验证

```bash
npm run homepage:check
npm run homepage:test
cd homepage && npm run test:browser
```

自动化测试使用合成 GitHub API 响应与临时数据库，不依赖私人仓库。覆盖目录连接、直接展示、权限、搜索、附件、别名、缓存更新、删除、并发撤权与失败时保留有效配置。真实仓库连接需要有效的网络和凭据，模拟测试通过不代表私有仓库已连通。

旧本地快照、选文导出与本地发布程序保留为兼容工具，不再是主页的主要内容流程。原 Astro 源码与静态构建也保留，上游 MIT 许可见项目 LICENSE。
