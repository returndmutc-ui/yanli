import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { checkCatalog, titleKey } from './validate-catalog.mjs';
import { normalizeDoi, validatePaper } from '../core.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const inputPath = process.argv[2];
if (!inputPath) throw new Error('用法：node scripts/apply-batch.mjs /absolute/path/to/batch.json');
const catalogPath = resolve(root, 'data/catalog.json'), updatesPath = resolve(root, 'data/updates.json');
const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
const updates = JSON.parse(readFileSync(updatesPath, 'utf8'));
checkCatalog(catalog);
const input = JSON.parse(readFileSync(resolve(inputPath), 'utf8'));
const incoming = Array.isArray(input) ? input : input.papers;
if (!Array.isArray(incoming) || incoming.length !== 30) throw new Error('常规更新批次必须恰好包含 30 篇已整理的论文。不足时保留草稿并报告缺口。');
const now = new Date().toISOString();
const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const batchId = 'daily-' + date;
if (updates.updates.some(entry => entry.id === batchId)) {
  console.log(JSON.stringify({ alreadyApplied: true, batchId, total: catalog.total }));
  process.exit(0);
}
const knownIds = new Set(catalog.papers.map(p => p.id));
const knownDois = new Set(catalog.papers.map(p => normalizeDoi(p.doi)).filter(Boolean));
const knownTitles = new Set(catalog.papers.map(p => titleKey(p.originalTitle || p.title)));
const papers = incoming.map(raw => {
  if (!raw.id) throw new Error('请先为每篇论文创建稳定编号。');
  const p = validatePaper(raw), doi = normalizeDoi(p.doi), key = titleKey(p.originalTitle || p.title);
  if (knownIds.has(p.id) || (doi && knownDois.has(doi)) || knownTitles.has(key)) throw new Error('批次存在已收录或重复论文：' + p.id);
  knownIds.add(p.id); if (doi) knownDois.add(doi); knownTitles.add(key);
  return { ...raw, ...p, isSeed: true, catalogId: p.id, addedAt: now, batchId, createdAt: now, updatedAt: now };
});
const next = { ...catalog, updatedAt: now, total: catalog.total + papers.length, papers: [...catalog.papers, ...papers] };
const summary = checkCatalog(next);
const topicCounts = {};
for (const p of papers) topicCounts[p.topics[0]] = (topicCounts[p.topics[0]] || 0) + 1;
const entry = { id: batchId, at: now, date, added: papers.length, total: next.total, kind: 'daily', topicCounts, note: '本批为新入库文献；出版日期见各论文卡片。' };
const nextUpdates = { ...updates, updatedAt: now, updates: [entry, ...updates.updates] };
// Each file is prepared before either is replaced; publish both in one Git commit.
writeFileSync(catalogPath + '.tmp', JSON.stringify(next, null, 2) + '\n');
writeFileSync(updatesPath + '.tmp', JSON.stringify(nextUpdates, null, 2) + '\n');
renameSync(catalogPath + '.tmp', catalogPath);
renameSync(updatesPath + '.tmp', updatesPath);
console.log(JSON.stringify({ batchId, added: papers.length, ...summary }, null, 2));
