# Chen Homepage

个人主页与数字花园，展示博客、知识主题、项目和工具。公开首页以知识和文章为主；私人统一工作台是仅管理员可访问的独立区域。

- 动态 Docker 应用：[`homepage/`](homepage/README.md)
- GitHub 内容源：`CHENSHISHEN/Obsidian-Knowledge` 的 `Mybase/wiki`；本机知识库目录暂为 `Obsidian0-Knowledge/Mybase`
- 公开首页：`/`；知识库：`/knowledge`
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

新版 Docker 服务已上线：`chen-homepage-homepage-1`，镜像 `chen-homepage:local`。旧 `workbench-workbench-1` 容器及其网络已删除，账户和权限已迁入独立数据卷 `chen-homepage-data`。备份保存在 `homepage/.local/backups/`，旧数据卷也保留作回退。

访问 `http://72.18.214.117:4310`。日后重建：

```bash
bash homepage/scripts/rebuild-homepage.sh
```

内容源支持 GitHub 直读。在后台配置仓库、分支、目录以及每篇文章的展示和访问权限后，服务端按需读取正文，无需选文导出或重新构建网站。私有仓库需要在 `homepage/.env` 配置 `GITHUB_CONTENT_TOKEN`。当前已成功连接 `CHENSHISHEN/Obsidian-Knowledge`，后台索引到 403 篇笔记并已验证真实正文读取。文章默认仅管理员可预览，具体设置见 [动态应用说明](homepage/README.md)。

原 Astro 源码与静态构建流程继续保留，说明归档在 [README.static.md](README.static.md)；MIT 上游许可见 [LICENSE](LICENSE)。
