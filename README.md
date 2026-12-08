# Chen Homepage

个人主页与数字花园，展示博客、知识主题、项目和工具。公开首页以知识和文章为主；私人统一工作台是仅管理员可访问的独立区域。

- 动态 Docker 应用：[`homepage/`](homepage/README.md)
- GitHub 内容源：`CHENSHISHEN/Obsidian-Knowledge` 的 `Mybase/wiki`；本机知识库目录暂为 `Obsidian0-Knowledge/Mybase`
- 公开首页：`/`；知识库：`/knowledge`
- 公开项目：`/projects`，后台同步 `CHENSHISHEN` 的公开仓库，每页 24 条；账号可通过 `GITHUB_PROJECTS_OWNER` 配置
- 内容管理：`/admin`；管理员来源目录：`/admin/source`
- 私人工作台：`/workspace`，游客和普通成员返回 404

```bash
cd homepage
npm ci
npm run setup
cd ..
docker volume create chen-homepage-data
docker compose up -d --build
```

2026-11-11 已将页面性能优化和 GitHub 公开项目一起部署至 Docker 服务 `chen-homepage-homepage-1`，使用镜像 `chen-homepage:local` 和原数据卷 `chen-homepage-data`。真实同步完成 405 篇管理员知识库文章和 5 个公开项目，桌面与手机浏览器检查通过。部署、备份和回退记录见 [本次部署记录](docs/assessments/2026-11-11-deployment.md)。

后续已上线知识库多层目录勾选、批量保存，以及系统字体和跳转反馈优化，验证与性能对照见 [目录与导航更新](docs/assessments/2026-11-11-source-tree-navigation-results.md)。

当前访问地址为 `http://72.18.214.117:4310`，公开项目位于 `/projects`。升级前备份数据库及保留旧镜像；重建入口：

```bash
bash homepage/scripts/rebuild-homepage.sh
```

内容由后台 worker 从 GitHub 增量同步到 SQLite，默认每 5 分钟检查一次，也可手动提交同步任务并查看进度。首页、列表、搜索和已同步正文直接读本地；附件可在鉴权后按需获取。知识库每页 24 篇，后台每页 50 行；新文章默认隐藏，准备完成后才可启用展示。同步失败保留已有有效版本，管理员撤权立即生效。

私有仓库需在 `homepage/.env` 配置 `GITHUB_CONTENT_TOKEN`。2026-11-07 曾连接 `CHENSHISHEN/Obsidian-Knowledge` 并索引 403 篇笔记，此数量是历史记录。新版本启动时自动执行数据库迁移，升级及验证方式见 [动态应用说明](homepage/README.md)。动态应用 CI 检查权限、同步、分页和浏览器表现，不执行部署。

原 Astro 源码与静态构建流程继续保留，说明归档在 [README.static.md](README.static.md)；MIT 上游许可见 [LICENSE](LICENSE)。

2026-11-12 根据后台截图纠正目录位置：左侧知识主题列表已移除，目录勾选与批量赋权统一位于 `/admin#articles` 的“文章与权限”中；GitHub 来源页保留连接与同步配置。详见 [目录赋权修正记录](docs/assessments/2026-11-12-admin-permission-tree-results.md)。
