# 研粒：公共论文库更新工作流

## 目标与已授权范围

用户要求此 GitHub Pages 网站首次收录总计 500 篇论文，之后在工作模式中每个日批次新增 30 篇。更新目标固定为本仓库 `returndmutc-ui/yanli` 的 `main` 分支；网站为 https://returndmutc-ui.github.io/yanli/ 。执行真实检索、整理、校验与发布，完成后在任务结果中报告新增数、主题分布、总数、发布状态和网站链接。

日常任务只修改公共文献数据和必要的更新记录。个人笔记、收藏、复习状态保存在用户浏览器，不属于任务可读取或上传的数据。无需访问浏览器登录态、请求新的密钥或向其他人发消息。

## 先读当前状态

1. 读取本文件及 `data/catalog.json`、`data/updates.json`、`scripts/collect_candidates.py`、`scripts/apply-batch.mjs`。以远端最新 `main` 为准，不能沿用旧任务的论文总数。
2. 获取当前分支 HEAD SHA，保留为本次提交的父版本与更新条件。使用独立工作目录或同步干净工作区，保护现有未提交改动。
3. 若上海当地日期对应的 `daily-YYYY-MM-DD` 已在更新记录中，视为已完成；检查该批发布状态并报告，不能再次添加 30 篇。

## 检索与选择

- 主要方向：深海采矿沉积物羽流、浮力羽流与射流、浊流与颗粒输运、分层流体与湍流、流体相关 PINN、神经算子与数据驱动流体力学。
- 使用 Crossref 出版者提交的元数据、arXiv 作者摘要，以及必要的原始出版社/作者论文页面核实。可使用无密钥公开 API；服务限制时采用其允许的限速和重试，不能绕过访问限制。
- 使用 `python3 scripts/collect_candidates.py --mode daily --target 60 --exclude data/catalog.json --output /tmp/yanli-candidates.json` 取得至少 60 篇候选并排除现有目录。脚本支持 `--max-pages` 分页，默认最多四页；若候选不足，检查检索与过滤结果，再适当继续分页或使用另一公开学术源。
- 优先近期相关论文；不足时补充相关基础论文。这里的 30 篇是**本网站新入库**，不承诺它们均为当天新发表。分别保留出版日期与入库日期。
- 按规范化 DOI、规范化原题名及已知预印本/期刊版本关系去重。排除撤稿、勘误条目、纯生态/医学/材料器件应用，以及只有“fluid”“neural”等泛词却与研究方向无关的结果。
- 尽量保持主题多样性，避免单一方向填满整批。每篇必须有可核实的标题、作者、年份、来源链接和足够可理解的摘要或全文材料。

## 中文学习卡

以实际读到的摘要或全文为依据，逐篇生成中文题目、简短速览、至少一道可以从材料核对答案的回忆题，并说明材料范围与适用边界。没有依据时留空方法、结果等字段，不能根据题名编造实验、数值、结论或“研究证明”。摘要不能冒充全文精读。

标准字段以 `core.js` 的 `validatePaper` 为准。保留 `originalTitle`、`authors`（字符串）、`year`、`doi`、`url`、`topics`、`sourceLevel`、`sourceLabel`、`evidence`、`recall`。摘要导读使用 `sourceLevel: "abstract"`、`readingLevel: "abstract-guide"`；仅书目信息不能伪造问答，也不能拿来满足本批学习卡数量。

编号必须稳定且安全，可由规范化 DOI 的 SHA-256 前 20 位生成 `paper-…`。原文摘要仅作为临时分析材料，不整段复制进公开仓库；公开卡片使用自己的简短中文归纳，附原论文与元数据链接。不要上传 `data/candidates.json`、临时全文、密钥或私人文件。

将 30 篇已校对对象写入临时 `batch.json`。保留真实 `publicationDate`；`addedAt`、`batchId` 与批次时间由入库脚本统一设置。

## 校验、提交与发布

```bash
node scripts/apply-batch.mjs /absolute/path/to/batch.json
npm run validate:catalog
```

入库脚本要求恰好 30 个新条目，遇到重复会整体拒绝，并生成当日唯一批次。校验成功后，将 `data/catalog.json` 和 `data/updates.json` 放进**同一提交**。仅数据变化无需修改 Service Worker 缓存版本，也无需重复跑与数据无关的 UI 测试。

可使用已连接 GitHub 的 Git 数据接口：以刚读取的远端树为基础创建树和提交，使用 `expected_sha` 更新 `main`，保持快进。若分支已变化，重新读取、合并并校验，不能强制覆盖。也可以使用已经获准的正常 Git 推送通道；不要从浏览器或连接器提取凭据。

GitHub Pages 会从 `main` 根目录发布。检查该提交对应的 `pages build and deployment` 工作流；必要时读取失败步骤并修复实际问题。确认成功后回读目录的总量、最新批次和提交 SHA。页面会在打开、回到前台或手动刷新时取得公共库更新；关闭页面期间不推送手机通知。

如果检索或发布失败，保留已完成草稿并准确报告原因。候选不足 30 篇时报告缺口，不虚构条目或用重复文献凑数；任务已创建不等于某次更新已经完成。
