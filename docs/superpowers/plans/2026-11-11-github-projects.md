# GitHub Projects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 在动态项目页展示 GitHub 账号的公开仓库。

**Architecture:** 新增独立仓库数据表与 GitHubProjects 适配器，worker 异步刷新，页面本地分页读取。

**Tech Stack:** 现有 Node 24、SQLite、Express 和原生 HTML/CSS。

**Spec:** `docs/superpowers/specs/2026-11-11-github-projects-design.md`

## Global Constraints

- 默认账号 `CHENSHISHEN`。
- 每页 24 条，5 分钟后台检查，无凭据公开 API。
- 只修改本项目，不部署或推送。

### Task 1: 同步与存储

- [x] 新增 `github-projects.mjs`，提供 `sync()`、`syncIfDue()`、`page(page)`，处理 API 分页、超时、限流、严格公开过滤、完整结果事务替换和失败保留。
- [x] 迁移 v4 创建 github_projects 与索引；worker 独立调度项目同步，配置由 server/service 传递。
- [x] 合成测试验证多页、失败不部分替换、公开过滤、无凭据、零网络页面读取和 worker 实际同步。

### Task 2: 页面与配置

- [x] `/projects` 改为独立项目视图，24 条分页、公开仓库卡片、最近更新排序和空状态；与现有风格一致。
- [x] `.env.example` 和 README 说明账号配置、同步周期、首次同步与本地缓存。

### Task 3: 验证

- [x] 执行动态解析检查、全部自动测试、浏览器尝试、`pnpm build` 及 `git diff --check`；记录环境限制。

## 验证记录

动态应用解析检查通过（29 个文件），全部 40 项测试通过；含真实独立 worker 中知识库请求未完成时公开项目已完成同步的验证。项目页覆盖公开过滤、24 条分页、私有状态变更、字符转义、限流及失败保持完整数据。

浏览器脚本已增加 25 个公开项目的桌面与手机检查；当前 Chromium 因 `setsockopt EPERM` 无法启动，未执行页面断言。`pnpm build` 因包管理器存储锁只读未启动。`git diff --check` 通过。真实账号仓库 API 在当前工具环境中不可访问，真实联网同步尚未验证；实现与测试使用模拟公开 API，不将模拟项目写入持久数据或源码数据集。没有部署或推送。

接口依据：[GitHub 公开用户仓库接口](https://docs.github.com/en/rest/repos/repos#list-repositories-for-a-user)。
