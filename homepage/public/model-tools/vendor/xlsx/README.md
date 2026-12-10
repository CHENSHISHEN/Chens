# vendored: SheetJS Community Edition

本目录的 `xlsx.mjs` 是 [SheetJS Community Edition](https://sheetjs.com/) 0.20.3 的官方 ESM 构建，
用于在浏览器里读取用户选的 `.xlsx` / `.xlsm` 词库文件（见 `../workbook.mjs`）。

- 来源：`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`（SheetJS CE 从 0.19 起不再发 npm，
  npm 上的 `xlsx` 停在 0.18.5 且带已知漏洞，所以从官方 CDN 取新版）
- 版本：0.20.3
- 许可证：Apache-2.0（见本目录 `LICENSE`）
- 解包后 `xlsx.mjs` 未做任何修改；sha256 见下

| 文件 | sha256 |
|------|--------|
| xlsx-0.20.3.tgz | 8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8 |
| xlsx.mjs（解包后原样） | 1a0fb062ee9781b13f6687371b202aaefc53b6ce55b530c027e01f9c087b77db |
| LICENSE（解包后原样） | 4d2a38ac35cda06a555c84074a819d413339cd3691b822cae50f8f322fe01f64 |

为什么放进仓库而不是 npm 依赖：npm 上的 `xlsx` 最新就是带漏洞的 0.18.5，装它会引入
GHSA-4r6h-8v6p-xvw6（原型污染）和 GHSA-5pgg-2g8v-p4x9（ReDoS）；官方源只有 tarball，
没有可锁定的 npm registry 条目。按 Apache-2.0 原样附带源码和许可证文本即可合规分发。

为什么整包约 1 MB 也能接受：`workbook.mjs` 只在用户真的选了表格文件时才
`import('./vendor/xlsx/xlsx.mjs')` 动态加载它，首页、文章页和工具页本身都不会下载这 1 MB
（gzip 后约 250 KB）。构建脚本不解析本目录，服务端按静态资源直出。
