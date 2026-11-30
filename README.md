# 研粒 · Paper Seed

一个面向科研碎片时间的手机网页：导入论文线索，刷卡筛选，展开导读，先回忆再翻答案，按间隔复习，留下个人研究笔记。

此版本为可直接部署到 **GitHub Pages** 的纯静态应用，使用原生 HTML / CSS / JavaScript，无运行时 CDN、网络字体或服务器密钥。

## 可以使用的功能

- 6 篇带有真实来源的种子论文，覆盖深海羽流、PINN、梯度问题与神经算子。
- 有限轮次的卡片阅读、跳过和撤销、主题筛选、论文详情与证据链接。
- 收藏与复习独立管理；先显示回忆问题，再显示答案和自评。
- 基于当前设备时间安排复习；今天的自评不被表述为长期掌握。
- DOI 检索：通过 Crossref 获取书目信息，以及该记录存在时的摘要。
- 粘贴摘要或文字，建立私人学习材料；支持补充自己的解读、回忆问题与答案。
- 个人笔记、书架搜索、备份导出与合并恢复、Markdown 笔记导出。
- 自动、浅色、深色外观；支持时可添加到手机桌面并缓存应用资源。

## 数据和内容边界

**学习记录保存在当前浏览器的本地存储中。** 微信内置浏览器、系统浏览器、另一台手机通常各自保存数据。跨设备迁移请先导出 JSON 备份，再在另一设备导入；清除浏览器数据前先备份。

网站代码和内置公开导读可以公开发布，个人笔记和自行导入的材料不会被提交到 GitHub 仓库。本应用没有云端同步、用户登录或站外分析脚本。

只有主动执行 DOI 检索时，才会向 `api.crossref.org` 发送该 DOI。原文链接由用户主动打开。元数据记录缺少摘要时，应用会保留论文线索并提示补充材料，不会虚构研究方法或结论。Crossref 出现网络/限流错误时，可以继续使用离线文字导入。

**此版没有在线大模型或自动 PDF 全文分析服务。** 粘贴文字生成的是有来源标记的摘录草稿，用户可编辑；种子导读有独立核实的公开来源。微信公众号链接作为线索保存，不承诺读取任意公众号全文或微信收藏。后续若接入 AI，密钥必须放在受控后端，不能写进公开网页。

PWA 安装与离线能力取决于系统和浏览器，微信内可能不支持。第一次完整在线打开后，支持服务工作线程的浏览器才可能使用已缓存的应用；DOI 检索始终需要网络。

## GitHub Pages 部署

1. 创建专用仓库，例如 `yanli`。如果使用 GitHub Free，选择公开仓库来发布 Pages。
2. 将本项目的 `index.html`、`styles.css`、`app.js`、`core.js`、`seeds.js`、`pwa.js`、`sw.js`、`manifest.webmanifest`、`.nojekyll` 和 `assets/` 放在仓库根目录。其余源码、说明和测试可以同时保留。
3. 在仓库 **Settings → Pages → Build and deployment** 中选择 **Deploy from a branch**。
4. 选择 **main** 分支和 **/(root)**，保存。
5. 等待 GitHub 的 Pages 构建完成，使用该页面实际返回的 **Visit site** 地址。

所有资源均采用相对地址，因此支持 GitHub Pages 项目子目录，无需修改路径。无需配置收费服务、API 密钥或自定义域名。

官方说明：

- [创建 GitHub Pages 网站](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)
- [配置发布来源](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
- [Crossref 元数据 API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/)

## 开发与验证

需要支持原生 ESM 和 `node:test` 的 Node.js。应用运行本身没有 npm 依赖。

```bash
npm test
npm run build
```

`build.py` 只将公开网页文件复制到 `dist/`，用于预览或其他静态托管。直接使用上述 GitHub Pages 根目录部署时，不需要构建。

核心测试覆盖 DOI 标准化、导入去重、数据验证、回忆调度、存储失败以及备份合并。实际微信和 iOS/Android 兼容性仍应在目标设备验收，尤其是文件下载、备份恢复及 PWA 支持。

## 文件结构

- `index.html` / `styles.css` / `app.js`：响应式界面与操作流程。
- `core.js`：数据保存、导入、复习调度、备份恢复。
- `seeds.js`：有来源的公开论文导读。
- `manifest.webmanifest` / `sw.js` / `pwa.js`：渐进式网页应用增强。
- `tests/core.test.mjs`：数据与调度测试。

更新应用资源时，同时更新 `sw.js` 中的缓存版本。更改数据结构时应保留旧备份兼容性，避免丢失笔记。
