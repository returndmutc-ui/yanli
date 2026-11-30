import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { normalizeDoi, validatePaper } from '../core.js';

export const titleKey = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export function checkCatalog(catalog) {
  if (catalog?.schemaVersion !== 1 || !Array.isArray(catalog.papers)) throw new Error('目录结构不正确。');
  if (catalog.total !== catalog.papers.length) throw new Error('目录总数与实际论文数不一致。');
  if (!catalog.total || catalog.total > 20000) throw new Error('目录数量超出当前支持范围。');
  if (!Number.isFinite(Date.parse(catalog.updatedAt))) throw new Error('目录更新时间无效。');
  const ids = new Set(), dois = new Set(), titles = new Set();
  const counts = {}, levels = {};
  for (const raw of catalog.papers) {
    if (!raw.id) throw new Error('公开论文必须有稳定编号。');
    const p = validatePaper(raw);
    const doi = normalizeDoi(p.doi), key = titleKey(p.originalTitle || p.title);
    if (ids.has(p.id) || (doi && dois.has(doi)) || titles.has(key)) throw new Error('发现重复论文：' + p.id);
    if (!p.originalTitle || !p.authors || !p.year || !p.url || !p.topics.length) throw new Error('书目信息不完整：' + p.id);
    if (!raw.addedAt || !Number.isFinite(Date.parse(raw.addedAt)) || !raw.batchId) throw new Error('缺少入库来源：' + p.id);
    if (!p.evidence.length || !p.evidence.some(e => e.url)) throw new Error('缺少可追溯依据：' + p.id);
    if (!p.summary || !p.limitations) throw new Error('卡片缺少速览或材料边界：' + p.id);
    if (p.sourceLevel === 'metadata' && p.recall.length) throw new Error('仅元数据卡不能伪造回忆答案：' + p.id);
    if (raw.readingLevel === 'abstract-guide' && (!p.recall.length || !/[\u3400-\u9fff]/.test(p.summary))) throw new Error('摘要导读需要中文归纳和回忆题：' + p.id);
    ids.add(p.id); if (doi) dois.add(doi); titles.add(key);
    const topic = p.topics[0]; counts[topic] = (counts[topic] || 0) + 1;
    const level = raw.readingLevel || p.sourceLevel; levels[level] = (levels[level] || 0) + 1;
  }
  return { total: ids.size, dois: dois.size, topics: counts, levels, updatedAt: catalog.updatedAt };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const catalog = JSON.parse(readFileSync(resolve(root, 'data/catalog.json'), 'utf8'));
  const summary = checkCatalog(catalog);
  const updates = JSON.parse(readFileSync(resolve(root, 'data/updates.json'), 'utf8'));
  if (updates?.schemaVersion !== 1 || !Array.isArray(updates.updates) || !updates.updates.length) throw new Error('更新记录不完整。');
  if (updates.updates[0].total !== summary.total) throw new Error('更新记录与目录总数不一致。');
  console.log(JSON.stringify(summary, null, 2));
}
