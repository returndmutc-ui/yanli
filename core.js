/** 研粒 local-first data layer. No secrets, account access, or hidden uploads. */
export const STORAGE_KEY = 'yanli.v1';

const LIMITS = Object.freeze({
  papers: 40000, privatePapers: 2000, catalogPapers: 20000, snapshots: 12000,
  backupBytes: 8 * 1024 * 1024, sourceText: 160000,
  growingStateBytes: 6 * 1024 * 1024,
  field: 12000, note: 60000, history: 3000, evidence: 20, recall: 20,
});
const BLOCKED_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const SOURCE_LEVELS = new Set(['abstract', 'fulltext', 'project', 'user', 'metadata']);
const RATINGS = new Set(['again', 'hard', 'good']);
const nowISO = () => new Date().toISOString();
const copy = value => JSON.parse(JSON.stringify(value));
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function fail(message) { throw new Error(message); }
function object(value, label = '数据') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(label + '格式不正确。');
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) fail(label + '必须为普通对象。');
  return value;
}
function assertSafeTree(value, depth = 0) {
  if (depth > 18) fail('数据嵌套过深，无法导入。');
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    if (value.length > LIMITS.papers) fail('数据项目过多，请分批导入。');
    for (const entry of value) assertSafeTree(entry, depth + 1);
  } else {
    object(value);
    for (const key of Object.keys(value)) {
      if (BLOCKED_KEYS.has(key)) fail('数据含有不安全的字段。');
      assertSafeTree(value[key], depth + 1);
    }
  }
}
function string(value, label, max = LIMITS.field, required = false) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') fail(label + '必须为文字。');
  if (value.length > max) fail(label + '过长，最多允许 ' + max + ' 个字符。');
  value = value.replace(/\u0000/g, '').trim();
  if (required && !value) fail('请填写' + label + '。');
  return value;
}
function safeID(value) {
  const id = string(value, '论文编号', 160, true);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(id) || BLOCKED_KEYS.has(id)) {
    fail('论文编号格式不正确。');
  }
  return id;
}
function makeID() {
  const random = globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function'
    ? globalThis.crypto.randomUUID()
    : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
  return 'paper-' + random;
}
function iso(value, label = '时间', allowNull = false) {
  if ((value === null || value === undefined || value === '') && allowNull) return null;
  if (typeof value !== 'string' || value.length > 40 ||
      !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) {
    fail(label + '格式不正确，请使用包含时区的时间。');
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1970 || date.getUTCFullYear() > 2300) {
    fail(label + '无效。');
  }
  return date.toISOString();
}
function integer(value, label, max, fallback = 0, min = 0) {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) fail(label + '超出允许范围。');
  return value;
}
function safeURL(value, label = '来源链接') {
  value = string(value, label, 4096);
  if (!value) return '';
  let url;
  try { url = new URL(value); } catch { fail(label + '格式不正确。'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    fail(label + '只接受不含账号密码的 http 或 https 地址。');
  }
  return url.href;
}
function topics(value = []) {
  if (!Array.isArray(value) || value.length > 20) fail('主题最多允许 20 项。');
  return [...new Set(value.map(item => string(item, '主题', 60, true)))];
}
function excerpt(text, length = 500) {
  return text.length > length ? text.slice(0, length).trimEnd() + '…' : text;
}
function publicationDate(value) {
  value = string(value, '出版日期', 40);
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return iso(value, '出版日期');
  const match = value.match(/^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/);
  if (!match) fail('出版日期须为 YYYY、YYYY-MM、YYYY-MM-DD 或带时区的 ISO 时间。');
  const year = Number(match[1]), month = Number(match[2] || 1), day = Number(match[3] || 1);
  if (year < 1500 || year > 2300 || month < 1 || month > 12 ||
      day < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) fail('出版日期无效。');
  return value;
}
function checkGrowthSize(nextState) {
  if (new TextEncoder().encode(JSON.stringify(nextState)).length > LIMITS.growingStateBytes) {
    fail('本地资料已达到容量上限。请导出备份，并精简原始材料后再添加；现有记录未被修改。');
  }
}

/** Accept a DOI, DOI resolver URL, or a pasted citation containing a DOI. */
export function normalizeDoi(input) {
  if (typeof input !== 'string' || input.length > 8000) return '';
  let value = input.trim();
  try { value = decodeURIComponent(value); } catch { /* Preserve malformed escaped input. */ }
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (/^(?:dx\.)?doi\.org$/i.test(url.hostname)) value = url.pathname.slice(1);
    } catch { return ''; }
  }
  const match = value.match(/10\.\d{4,9}\/[^\s<>"?#]+/i);
  if (!match) return '';
  let doi = match[0].replace(/[.,;:]+$/, '');
  while (doi.endsWith(')') && (doi.match(/\)/g) || []).length > (doi.match(/\(/g) || []).length) {
    doi = doi.slice(0, -1);
  }
  while (doi.endsWith(']') && (doi.match(/\]/g) || []).length > (doi.match(/\[/g) || []).length) {
    doi = doi.slice(0, -1);
  }
  return doi.length <= 512 && doi.split('/')[1] ? doi.toLowerCase() : '';
}

/** Plain-text only: rendering code must use textContent or HTML escaping. */
export function validatePaper(raw) {
  object(raw, '论文');
  assertSafeTree(raw);
  const title = string(raw.title || raw.originalTitle, '论文标题', 1200, true);
  const doiRaw = string(raw.doi, 'DOI', 8000);
  const doi = doiRaw ? normalizeDoi(doiRaw) : '';
  if (doiRaw && !doi) fail('DOI 格式不正确。');
  const sourceLevel = raw.sourceLevel || 'user';
  if (!SOURCE_LEVELS.has(sourceLevel)) fail('资料来源类型不正确。');
  const evidenceRaw = raw.evidence || [];
  if (!Array.isArray(evidenceRaw) || evidenceRaw.length > LIMITS.evidence) fail('依据条目过多或格式不正确。');
  const recallRaw = raw.recall || [];
  if (!Array.isArray(recallRaw) || recallRaw.length > LIMITS.recall) fail('回忆问题过多或格式不正确。');
  const result = {
    id: raw.id ? safeID(raw.id) : makeID(),
    title,
    originalTitle: string(raw.originalTitle, '原始题名', 1600),
    authors: string(raw.authors, '作者', 2000),
    year: raw.year === null || raw.year === undefined || raw.year === '' ? null
      : integer(raw.year, '年份', 2300, null, 1500),
    venue: string(raw.venue, '期刊或会议', 500),
    doi,
    url: safeURL(raw.url || (doi ? 'https://doi.org/' + doi : '')),
    topics: topics(raw.topics),
    sourceLevel,
    sourceLabel: string(raw.sourceLabel || ({
      abstract: '基于原文摘要', fulltext: '基于全文材料', project: '作者项目说明',
      user: '用户提供材料', metadata: '仅书目信息',
    })[sourceLevel], '来源说明', 300),
    summary: string(raw.summary, '速览内容'),
    problem: string(raw.problem, '研究问题'),
    method: string(raw.method, '方法'),
    result: string(raw.result, '结果'),
    limitations: string(raw.limitations, '适用边界'),
    insight: string(raw.insight, '研究启发'),
    evidence: evidenceRaw.map(entry => {
      object(entry, '依据');
      return {
        label: string(entry.label, '依据名称', 300, true),
        text: string(entry.text, '依据摘录', LIMITS.field),
        url: safeURL(entry.url),
      };
    }),
    recall: recallRaw.map(entry => {
      object(entry, '回忆问题');
      const points = entry.checkpoints || [];
      if (!Array.isArray(points) || points.length > 12) fail('每个回忆问题最多 12 个核对点。');
      return {
        question: string(entry.question, '回忆问题', 2000, true),
        answer: string(entry.answer, '参考答案', 6000, true),
        checkpoints: points.map(point => string(point, '核对点', 1200, true)),
      };
    }),
    sourceText: string(raw.sourceText, '原始材料', LIMITS.sourceText),
    isSeed: raw.isSeed === true,
    createdAt: iso(raw.createdAt || nowISO(), '创建时间'),
    updatedAt: iso(raw.updatedAt || raw.createdAt || nowISO(), '更新时间'),
  };
  if (raw.archivedAt) result.archivedAt = iso(raw.archivedAt, '归档时间');
  if (raw.addedAt) result.addedAt = iso(raw.addedAt, '入库时间');
  if (raw.publicationDate) result.publicationDate = publicationDate(raw.publicationDate);
  if (raw.batchId) result.batchId = string(raw.batchId, '入库批次', 200);
  if (raw.catalogId) result.catalogId = string(raw.catalogId, '目录编号', 200);
  if (raw.language) result.language = string(raw.language, '语言', 80);
  if (raw.readingLevel) {
    if (!['abstract-guide', 'metadata', 'curated'].includes(raw.readingLevel)) fail('解读类型不正确。');
    result.readingLevel = raw.readingLevel;
  }
  return result;
}

function stripMarkup(html) {
  const input = String(html || '').slice(0, LIMITS.sourceText);
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(input, 'text/html');
    doc.querySelectorAll('script,style,iframe,object').forEach(node => node.remove());
    return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
  }
  return input
    .replace(/<(script|style|iframe|object)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, entity => ({
      '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ',
    })[entity])
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, code) => {
      const number = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : Number(code);
      return number > 0 && number <= 0x10ffff && !(number >= 0xd800 && number <= 0xdfff)
        ? String.fromCodePoint(number) : '';
    }).replace(/\s+/g, ' ').trim();
}

export async function lookupDoi(input, { signal } = {}) {
  const doi = normalizeDoi(input);
  if (!doi) fail('请粘贴有效 DOI，例如 10.1126/sciadv.abn1219。');
  const controller = new AbortController();
  let timeoutExpired = false;
  const timeout = setTimeout(() => { timeoutExpired = true; controller.abort(); }, 16000);
  const cancel = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', cancel, { once: true });
  }
  try {
    const response = await fetch('https://api.crossref.org/works/' + encodeURIComponent(doi), {
      headers: { Accept: 'application/json' }, signal: controller.signal, credentials: 'omit',
    });
    if (response.status === 404) fail('Crossref 未找到这篇论文。请检查 DOI，或改用粘贴摘要导入。');
    if (response.status === 429) fail('论文服务请求较多，请稍后重试，或先粘贴摘要。');
    if (!response.ok) fail('论文服务暂时不可用，请稍后重试，或改用粘贴摘要。');
    let payload;
    try { payload = await response.json(); } catch { fail('论文服务返回格式异常，请稍后重试。'); }
    const item = payload && payload.message;
    if (!item || typeof item !== 'object') fail('论文服务未返回有效书目信息。');
    const originalTitle = stripMarkup(Array.isArray(item.title) ? item.title[0] : item.title);
    if (!originalTitle) fail('此记录缺少论文题名，请改用手动导入。');
    const abstract = stripMarkup(item.abstract);
    const dateParts = item.published && item.published['date-parts'] ||
      item['published-print'] && item['published-print']['date-parts'] ||
      item['published-online'] && item['published-online']['date-parts'] ||
      item.issued && item.issued['date-parts'];
    const publicationYear = dateParts && dateParts[0] && dateParts[0][0];
    const authors = Array.isArray(item.author) ? item.author.slice(0, 40).map(author =>
      [author.given, author.family].filter(part => typeof part === 'string').join(' ') ||
      (typeof author.name === 'string' ? author.name : '')
    ).filter(Boolean).join(', ') : '';
    const url = 'https://doi.org/' + doi;
    return validatePaper({
      title: originalTitle, originalTitle, authors, doi, url,
      year: Number.isInteger(publicationYear) && publicationYear >= 1500 && publicationYear <= 2300 ? publicationYear : null,
      venue: stripMarkup(Array.isArray(item['container-title']) ? item['container-title'][0] : item['container-title']),
      topics: ['待整理'], sourceLevel: abstract ? 'abstract' : 'metadata',
      sourceLabel: abstract ? 'Crossref 原始摘要 · 未自动深度解读' : 'Crossref 书目信息 · 暂无摘要',
      summary: abstract ? excerpt(abstract)
        : '已获取题名、作者和出版信息。补充摘要或阅读笔记后，即可制作自己的学习卡。',
      limitations: abstract ? '当前仅导入公开摘要，方法细节和适用条件仍需回到原文核对。'
        : '当前仅有书目信息，无法据此判断研究结果与适用边界。',
      sourceText: abstract,
      evidence: abstract ? [{ label: '公开摘要原文', text: excerpt(abstract, LIMITS.field - 1), url }] : [],
      recall: [],
    });
  } catch (error) {
    if (controller.signal.aborted) {
      if (timeoutExpired) fail('论文查询超时。可以稍后重试，或先粘贴摘要离线导入。');
      const aborted = new Error('已取消论文查询。');
      aborted.name = 'AbortError';
      throw aborted;
    }
    if (error instanceof TypeError) fail('暂时无法连接论文服务。请检查网络，或改用粘贴摘要离线导入。');
    throw error;
  } finally {
    clearTimeout(timeout);
    if (signal) signal.removeEventListener('abort', cancel);
  }
}

export function paperFromText({ title = '', text, url = '', topic = '' } = {}) {
  const sourceText = string(text, '原始材料', LIMITS.sourceText, true);
  return validatePaper({
    title: string(title, '论文标题', 1200) || excerpt(sourceText.split(/\r?\n/)[0], 100),
    url, topics: topic ? [topic] : ['待整理'],
    sourceLevel: 'user', sourceLabel: '用户提供材料 · 原文摘录',
    summary: excerpt(sourceText), sourceText,
    limitations: '这是用户提供材料的摘录；请根据原论文补充结论与适用条件。',
    evidence: [{ label: '导入材料原文', text: excerpt(sourceText, LIMITS.field - 1), url }],
    recall: [],
  });
}

function validateReview(raw) {
  object(raw, '复习记录');
  const lastRating = raw.lastRating || null;
  if (lastRating !== null && !RATINGS.has(lastRating)) fail('复习自评值不正确。');
  const lastReviewedAt = iso(raw.lastReviewedAt, '上次复习时间', true);
  const dueAt = iso(raw.dueAt, '下次复习时间');
  return {
    dueAt,
    intervalDays: integer(raw.intervalDays, '复习间隔', 3650),
    repetitions: integer(raw.repetitions, '复习次数', 100000),
    lapses: integer(raw.lapses, '遗忘次数', 100000),
    lastReviewedAt, lastRating,
    updatedAt: iso(raw.updatedAt || lastReviewedAt || dueAt, '复习更新时间'),
  };
}
function settings(raw = {}) {
  object(raw, '设置');
  const theme = raw.theme || 'system';
  if (!['system', 'light', 'dark'].includes(theme)) fail('主题设置不正确。');
  return { theme, dailyGoal: integer(raw.dailyGoal, '每日目标', 20, 3, 1), topics: topics(raw.topics) };
}
function validateState(raw) {
  object(raw, '备份内容');
  assertSafeTree(raw);
  if (raw.version !== 1) fail('此备份版本暂不支持。');
  if (!Array.isArray(raw.papers) || raw.papers.length > LIMITS.papers) fail('论文记录过多，无法处理。');
  const papers = raw.papers.map(validatePaper);
  const ids = new Set();
  const dois = new Set();
  for (const paper of papers) {
    if (ids.has(paper.id) || paper.doi && dois.has(paper.doi)) fail('备份中存在重复的论文编号或 DOI。');
    ids.add(paper.id);
    if (paper.doi) dois.add(paper.doi);
  }
  const checkID = id => { safeID(id); if (!ids.has(id)) fail('备份中的学习记录没有对应论文。'); };
  if (!Array.isArray(raw.bookmarks || []) || (raw.bookmarks || []).length > LIMITS.papers) {
    fail('收藏记录格式不正确。');
  }
  const bookmarks = [...new Set(raw.bookmarks || [])];
  bookmarks.forEach(checkID);
  const reviews = Object.create(null);
  object(raw.reviews || {}, '复习列表');
  for (const [id, review] of Object.entries(raw.reviews || {})) {
    checkID(id); reviews[id] = validateReview(review);
  }
  const notes = Object.create(null);
  object(raw.notes || {}, '笔记列表');
  for (const [id, note] of Object.entries(raw.notes || {})) {
    checkID(id); object(note, '笔记');
    notes[id] = { text: string(note.text, '笔记', LIMITS.note), updatedAt: iso(note.updatedAt, '笔记更新时间') };
  }
  const incomingHistory = raw.history || [];
  if (!Array.isArray(incomingHistory) || incomingHistory.length > LIMITS.history) fail('学习历史过多或格式不正确。');
  const history = incomingHistory.map(entry => {
    object(entry, '学习历史'); checkID(entry.paperId);
    return { paperId: entry.paperId, action: string(entry.action, '学习动作', 60, true), at: iso(entry.at, '学习时间') };
  });
  return { version: 1, papers, bookmarks, reviews, notes, history, settings: settings(raw.settings) };
}
function freshState(seedPapers) {
  return validateState({
    version: 1, papers: seedPapers, bookmarks: [], reviews: {}, notes: {}, history: [], settings: {},
  });
}
function chooseNewer(current, incoming, field = 'updatedAt') {
  return !current || new Date(incoming[field]).getTime() > new Date(current[field]).getTime()
    ? incoming : current;
}
function nextLocalMorning(date, days) {
  const due = new Date(date);
  due.setDate(due.getDate() + days);
  due.setHours(8, 0, 0, 0);
  return due;
}

function personalState() {
  return {
    version: 2, papers: [], snapshots: [], bookmarks: [], reviews: {}, notes: {},
    history: [], settings: settings(), aliases: {}, legacyPaperIds: [],
  };
}
function referencedIDs(state) {
  return new Set([
    ...state.bookmarks, ...Object.keys(state.reviews), ...Object.keys(state.notes),
    ...state.history.map(entry => entry.paperId),
  ]);
}
function aliasMap(raw = {}) {
  object(raw, '论文编号映射');
  if (Object.keys(raw).length > LIMITS.papers) fail('论文编号映射过多。');
  const result = {};
  for (const [from, to] of Object.entries(raw)) result[safeID(from)] = safeID(to);
  return result;
}
function validatePersonal(raw) {
  object(raw, '个人数据'); assertSafeTree(raw);
  if (raw.version !== 2) fail('个人数据版本不正确。');
  if (!Array.isArray(raw.papers) || raw.papers.length > LIMITS.privatePapers) {
    fail('个人导入与编辑最多允许 2000 篇；公共目录不占用此额度。');
  }
  const snapshots = raw.snapshots || [];
  if (!Array.isArray(snapshots) || snapshots.length > LIMITS.snapshots) fail('引用快照过多。');
  const combined = validateState({ ...raw, version: 1, papers: [...raw.papers, ...snapshots] });
  const privateIDs = new Set(raw.papers.map(paper => paper.id));
  const legacyIDs = raw.legacyPaperIds || [];
  if (!Array.isArray(legacyIDs) || legacyIDs.some(id => !privateIDs.has(safeID(id)))) {
    fail('旧版论文记录映射不正确。');
  }
  return {
    ...combined, version: 2,
    papers: combined.papers.filter(paper => privateIDs.has(paper.id)),
    snapshots: combined.papers.filter(paper => !privateIDs.has(paper.id)),
    aliases: aliasMap(raw.aliases),
    legacyPaperIds: [...new Set(legacyIDs)],
  };
}
function personalFromLegacy(raw) {
  const old = validateState(raw);
  if (old.papers.length > LIMITS.privatePapers) fail('旧版私人论文超过可迁移数量，请分批恢复。');
  return { ...old, version: 2, snapshots: [], aliases: {}, legacyPaperIds: old.papers.map(paper => paper.id) };
}
function identityIndex(papers) {
  const byID = new Map(), byDOI = new Map();
  for (const paper of papers) {
    if (!byID.has(paper.id)) byID.set(paper.id, paper);
    if (paper.doi && !byDOI.has(paper.doi)) byDOI.set(paper.doi, paper);
  }
  return { byID, byDOI };
}
function samePaperContent(a, b) {
  const ignored = new Set([
    'id', 'createdAt', 'updatedAt', 'isSeed', 'addedAt', 'publicationDate', 'batchId',
    'catalogId', 'readingLevel', 'language',
  ]);
  const relevant = paper => Object.fromEntries(Object.keys(paper).filter(key => !ignored.has(key))
    .sort().map(key => [key, paper[key]]));
  return JSON.stringify(relevant(a)) === JSON.stringify(relevant(b));
}
function snapshotPaper(paper) {
  // The complete private edits remain in papers. Only public source text is shortened here.
  return { ...copy(paper), sourceText: excerpt(paper.sourceText || '', 4000) };
}
function pruneSnapshots(state) {
  const refs = referencedIDs(state);
  const privateIDs = new Set(state.papers.map(paper => paper.id));
  state.snapshots = state.snapshots.filter(paper => refs.has(paper.id) && !privateIDs.has(paper.id));
}
function reconcileLegacy(state, catalog) {
  const legacy = new Set(state.legacyPaperIds);
  const refs = referencedIDs(state);
  const remaining = [];
  for (const paper of state.papers) {
    const current = catalog.get(paper.id);
    if (legacy.has(paper.id) && current && samePaperContent(paper, current)) {
      if (refs.has(paper.id) && !state.snapshots.some(item => item.id === paper.id)) {
        state.snapshots.push(snapshotPaper(paper));
      }
      legacy.delete(paper.id);
    } else {
      remaining.push(paper);
    }
  }
  state.papers = remaining;
  state.legacyPaperIds = [...legacy];
  pruneSnapshots(state);
}
function canonicalCatalog(rawPapers, seeds, previous, personal) {
  const identities = identityIndex([
    ...personal.papers, ...personal.snapshots, ...previous.values(), ...seeds,
  ]);
  const aliases = { ...personal.aliases };
  const result = new Map(), dois = new Map();
  const add = paper => {
    const alias = aliases[paper.id];
    const byID = identities.byID.get(alias || paper.id);
    if (byID && byID.doi && paper.doi && byID.doi !== paper.doi) {
      fail('目录论文编号对应不同 DOI，已停止同步，个人记录未修改。');
    }
    const found = byID || (paper.doi && identities.byDOI.get(paper.doi));
    const id = found ? found.id : alias || paper.id;
    if (id !== paper.id) aliases[paper.id] = id;
    const canonical = { ...paper, id };
    const duplicate = result.get(id);
    if (duplicate && duplicate.doi && canonical.doi && duplicate.doi !== canonical.doi) {
      fail('目录包含冲突的论文编号。');
    }
    if (canonical.doi && dois.has(canonical.doi) && dois.get(canonical.doi) !== id) {
      fail('目录包含重复 DOI。');
    }
    result.set(id, canonical);
    if (canonical.doi) dois.set(canonical.doi, id);
    identities.byID.set(id, canonical);
    if (canonical.doi) identities.byDOI.set(canonical.doi, canonical);
  };
  seeds.forEach(add);
  rawPapers.forEach(add);
  return { catalog: result, aliases };
}
function validatedCatalogPapers(raw) {
  if (!Array.isArray(raw) || raw.length > LIMITS.catalogPapers) fail('公共目录最多支持 20000 篇。');
  const validated = raw.map(validatePaper);
  const ids = new Set(), dois = new Set();
  for (const paper of validated) {
    if (ids.has(paper.id) || paper.doi && dois.has(paper.doi)) fail('公共目录存在重复编号或 DOI。');
    ids.add(paper.id); if (paper.doi) dois.add(paper.doi);
  }
  return validated;
}

export function createStore(seedPapers = [], options = {}) {
  const clock = typeof options.now === 'function' ? options.now : () => new Date();
  const currentDate = () => {
    const date = new Date(clock());
    if (!Number.isFinite(date.getTime())) fail('当前时间无效，暂时无法保存记录。');
    return date;
  };
  const seeds = validatedCatalogPapers(seedPapers);
  let state = personalState();
  let storage = null, storageError = null, protectUnreadable = false;
  const listeners = new Set();
  let catalog = new Map(seeds.map(paper => [paper.id, paper]));
  let catalogMeta = { schemaVersion: 1, loaded: false, total: catalog.size, updatedAt: null, added: 0, updated: 0 };

  try {
    storage = own(options, 'storage') ? options.storage : globalThis.localStorage;
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      throw new Error('unavailable');
    }
    const serialized = storage.getItem(STORAGE_KEY);
    if (serialized) {
      if (new TextEncoder().encode(serialized).length > LIMITS.backupBytes) throw new Error('large');
      const parsed = JSON.parse(serialized);
      state = parsed.version === 1 ? personalFromLegacy(parsed) : validatePersonal(parsed);
    }
  } catch {
    protectUnreadable = storage !== null;
    storageError = '当前无法读取本地存储，操作暂存在本次页面。请导出备份，避免关闭页面后丢失。';
  }
  const initial = canonicalCatalog([], seeds, new Map(), state);
  catalog = initial.catalog;
  state.aliases = initial.aliases;
  reconcileLegacy(state, catalog);

  function mergedPapers(personal = state, publicPapers = catalog) {
    const merged = new Map();
    // Private imports and edits retain precedence even if the publisher updates a public entry later.
    personal.papers.forEach(paper => merged.set(paper.id, paper));
    publicPapers.forEach(paper => { if (!merged.has(paper.id)) merged.set(paper.id, paper); });
    personal.snapshots.forEach(paper => { if (!merged.has(paper.id)) merged.set(paper.id, paper); });
    return [...merged.values()];
  }
  function view() {
    return {
      version: 1, papers: mergedPapers(), bookmarks: state.bookmarks, reviews: state.reviews,
      notes: state.notes, history: state.history, settings: state.settings,
      catalog: { ...catalogMeta, total: catalog.size, paperIds: [...catalog.keys()] },
    };
  }
  function notify() {
    if (!listeners.size) return;
    for (const listener of listeners) {
      try { listener(copy(view()), storageError); } catch { /* Saving is independent of view callbacks. */ }
    }
  }
  function persist(allowReplacingUnreadable = false) {
    if (protectUnreadable && !allowReplacingUnreadable) { notify(); return; }
    try {
      if (!storage) throw new Error('unavailable');
      storage.setItem(STORAGE_KEY, JSON.stringify(state));
      storageError = null; protectUnreadable = false;
    } catch {
      storageError = '本次修改尚未保存到浏览器，可能是存储空间不足或权限受限。请立即导出备份。';
    }
    notify();
  }
  function commit(next, allowReplacingUnreadable = false) {
    pruneSnapshots(next);
    if (next.papers.length > LIMITS.privatePapers) {
      fail('个人导入与编辑最多允许 2000 篇；公共目录不占用此额度。');
    }
    checkGrowthSize(next);
    state = next;
    persist(allowReplacingUnreadable);
  }
  function requirePaper(id) {
    safeID(id);
    const canonical = state.aliases[id] || id;
    const paper = state.papers.find(entry => entry.id === canonical) || catalog.get(canonical) ||
      state.snapshots.find(entry => entry.id === canonical);
    if (!paper) fail('没有找到这篇论文。');
    return paper;
  }
  function addReference(next, paper) {
    if (next.papers.some(item => item.id === paper.id)) return;
    const snapshot = snapshotPaper(paper);
    const index = next.snapshots.findIndex(item => item.id === paper.id);
    if (index < 0) next.snapshots.push(snapshot);
    else next.snapshots[index] = snapshot;
  }
  function log(next, paperId, action, at) {
    next.history.push({ paperId, action, at });
    if (next.history.length > LIMITS.history) next.history.splice(0, next.history.length - LIMITS.history);
  }
  function requireRecall(paper) {
    if (!paper.recall.length) fail('请先在学习卡中补充回忆问题和参考答案，再加入复习。');
  }
  persist();

  return {
    get storageError() { return storageError; },
    getState() { return copy(view()); },
    subscribe(listener) {
      if (typeof listener !== 'function') fail('订阅函数无效。');
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    syncCatalog(papers, meta = {}) {
      object(meta, '目录信息'); assertSafeTree(meta);
      if (meta.schemaVersion !== undefined && meta.schemaVersion !== 1) fail('公共目录版本暂不支持。');
      const validated = validatedCatalogPapers(papers);
      const declaredTotal = meta.total === undefined ? validated.length
        : integer(meta.total, '目录总量', LIMITS.catalogPapers);
      if (declaredTotal !== validated.length) fail('目录总量与实际条目不一致，请稍后重试。');
      const updatedAt = iso(meta.updatedAt || currentDate().toISOString(), '目录更新时间');
      const next = copy(state);
      const prepared = canonicalCatalog(validated, seeds, catalog, next);
      next.aliases = prepared.aliases;
      reconcileLegacy(next, prepared.catalog);
      let added = 0, updated = 0;
      for (const [id, paper] of prepared.catalog) {
        if (!catalog.has(id)) added += 1;
        else if (!samePaperContent(catalog.get(id), paper)) updated += 1;
      }
      // No full public catalogue is written. Only legacy de-duplication, aliases and reference snapshots may change.
      catalog = prepared.catalog;
      catalogMeta = { schemaVersion: 1, loaded: true, total: catalog.size, updatedAt, added, updated };
      state = next;
      persist();
      return { added, updated, total: catalog.size, updatedAt, available: mergedPapers().length };
    },
    upsertPaper(raw) {
      object(raw, '论文'); assertSafeTree(raw);
      const all = mergedPapers();
      const incomingDoi = normalizeDoi(raw.doi || '');
      const existing = all.find(paper => incomingDoi && paper.doi === incomingDoi) ||
        all.find(paper => raw.id && paper.id === (state.aliases[raw.id] || raw.id));
      const at = currentDate().toISOString();
      const validated = validatePaper({
        ...(existing || {}), ...raw, id: existing ? existing.id : raw.id || makeID(),
        createdAt: existing ? existing.createdAt : raw.createdAt || at, updatedAt: at,
      });
      if (all.some(paper => paper.id !== validated.id && validated.doi && paper.doi === validated.doi)) {
        fail('已存在相同 DOI 的论文，请编辑已有卡片。');
      }
      const next = copy(state);
      const previous = next.papers.findIndex(paper => paper.id === validated.id);
      if (previous < 0) next.papers.unshift(validated);
      else next.papers[previous] = validated;
      next.legacyPaperIds = next.legacyPaperIds.filter(id => id !== validated.id);
      next.snapshots = next.snapshots.filter(paper => paper.id !== validated.id);
      commit(next);
      return copy(validated);
    },
    removePaper(id) {
      const paper = requirePaper(id);
      return this.upsertPaper({ ...paper, archivedAt: currentDate().toISOString() });
    },
    restorePaper(id) {
      const paper = copy(requirePaper(id));
      delete paper.archivedAt;
      // Explicitly pass the empty value so an older overlay cannot reinsert archivedAt.
      return this.upsertPaper({ ...paper, archivedAt: '' });
    },
    toggleBookmark(id) {
      const paper = requirePaper(id); id = paper.id;
      const next = copy(state);
      const present = next.bookmarks.includes(id);
      next.bookmarks = present ? next.bookmarks.filter(item => item !== id) : [...next.bookmarks, id];
      if (!present) addReference(next, paper);
      commit(next);
      return !present;
    },
    addReview(id) {
      const paper = requirePaper(id); id = paper.id; requireRecall(paper);
      if (own(state.reviews, id)) return copy(state.reviews[id]);
      const next = copy(state), at = currentDate().toISOString();
      const record = {
        dueAt: at, intervalDays: 0, repetitions: 0, lapses: 0,
        lastReviewedAt: null, lastRating: null, updatedAt: at,
      };
      next.reviews[id] = record;
      addReference(next, paper);
      commit(next);
      return copy(record);
    },
    removeReview(id) {
      id = requirePaper(id).id;
      const next = copy(state);
      delete next.reviews[id];
      commit(next);
    },
    gradeReview(id, rating) {
      const paper = requirePaper(id); id = paper.id; requireRecall(paper);
      if (!RATINGS.has(rating)) fail('请选择“没想起”“有印象”或“能解释”。');
      const previous = state.reviews[id] || { intervalDays: 0, repetitions: 0, lapses: 0 };
      const date = currentDate();
      const intervalDays = rating === 'again' ? 0 : rating === 'hard' ? 1
        : previous.intervalDays < 1 ? 1 : previous.intervalDays < 3 ? 3
          : previous.intervalDays < 7 ? 7 : Math.min(180, previous.intervalDays * 2);
      const due = rating === 'again' ? new Date(date.getTime() + 10 * 60 * 1000)
        : nextLocalMorning(date, intervalDays);
      const record = {
        dueAt: due.toISOString(), intervalDays, repetitions: previous.repetitions + 1,
        lapses: previous.lapses + (rating === 'again' ? 1 : 0),
        lastReviewedAt: date.toISOString(), lastRating: rating, updatedAt: date.toISOString(),
      };
      const next = copy(state);
      next.reviews[id] = record;
      log(next, id, 'review-' + rating, date.toISOString());
      addReference(next, paper);
      commit(next);
      return copy(record);
    },
    saveNote(id, text) {
      const paper = requirePaper(id); id = paper.id;
      text = string(text, '笔记', LIMITS.note);
      if (state.notes[id] && state.notes[id].text === text) return copy(state.notes[id]);
      const note = { text, updatedAt: currentDate().toISOString() };
      const next = copy(state);
      next.notes[id] = note;
      addReference(next, paper);
      commit(next);
      return copy(note);
    },
    markRead(id) {
      const paper = requirePaper(id); id = paper.id;
      const at = currentDate();
      const today = date => date.getFullYear() + '-' + date.getMonth() + '-' + date.getDate();
      const previous = [...state.history].reverse().find(item => item.paperId === id && item.action === 'read');
      if (!previous || today(new Date(previous.at)) !== today(at)) {
        const next = copy(state);
        log(next, id, 'read', at.toISOString());
        addReference(next, paper);
        commit(next);
      }
    },
    updateSettings(patch) {
      object(patch, '设置'); assertSafeTree(patch);
      const next = copy(state);
      next.settings = settings({ ...next.settings, ...patch });
      commit(next);
      return copy(next.settings);
    },
    dueReviews() {
      const at = currentDate().getTime();
      return mergedPapers().filter(paper => !paper.archivedAt && state.reviews[paper.id] &&
        new Date(state.reviews[paper.id].dueAt).getTime() <= at)
        .sort((a, b) => new Date(state.reviews[a.id].dueAt) - new Date(state.reviews[b.id].dueAt)).map(copy);
    },
    exportBackup() {
      const selected = [...state.papers, ...state.snapshots];
      const payload = {
        format: 'yanli-backup', version: 2, exportedAt: currentDate().toISOString(),
        state: {
          version: 1, papers: selected, bookmarks: state.bookmarks, reviews: state.reviews,
          notes: state.notes, history: state.history, settings: state.settings,
        },
        privatePaperIds: state.papers.map(paper => paper.id),
        legacyPaperIds: state.legacyPaperIds, aliases: state.aliases,
      };
      const pretty = JSON.stringify(payload, null, 2);
      return new TextEncoder().encode(pretty).length <= LIMITS.backupBytes ? pretty : JSON.stringify(payload);
    },
    importBackup(text) {
      if (typeof text !== 'string' || new TextEncoder().encode(text).length > LIMITS.backupBytes) {
        fail('备份文件不能超过 8 MB。');
      }
      let payload;
      try { payload = JSON.parse(text); } catch { fail('无法读取 JSON 文件，请选择研粒导出的完整备份。'); }
      object(payload, '备份'); assertSafeTree(payload);
      if (payload.format !== 'yanli-backup' || ![1, 2].includes(payload.version)) {
        fail('请选择研粒版本 1 或 2 的备份文件。');
      }
      iso(payload.exportedAt, '备份导出时间');
      const incoming = validateState(payload.state);
      const incomingIDs = new Set(incoming.papers.map(paper => paper.id));
      const incomingPrivate = payload.version === 1 ? [...incomingIDs] : payload.privatePaperIds;
      if (!Array.isArray(incomingPrivate) || incomingPrivate.length > LIMITS.privatePapers ||
          incomingPrivate.some(id => !incomingIDs.has(safeID(id)))) fail('备份的个人论文映射不正确。');
      const privateIDs = new Set(incomingPrivate);
      const incomingLegacy = payload.version === 1 ? incomingPrivate : payload.legacyPaperIds || [];
      if (!Array.isArray(incomingLegacy) || incomingLegacy.some(id => !privateIDs.has(safeID(id)))) {
        fail('备份的旧版论文映射不正确。');
      }
      const next = copy(state), remap = new Map();
      const current = identityIndex(mergedPapers());
      let addedPapers = 0, updatedNotes = 0;
      for (const paper of incoming.papers) {
        const existing = current.byDOI.get(paper.doi) || current.byID.get(paper.id);
        if (existing && existing.doi && paper.doi && existing.doi !== paper.doi) {
          fail('备份中的论文编号对应不同 DOI，已取消导入以保护现有记录。');
        }
        const id = existing ? existing.id : paper.id;
        remap.set(paper.id, id);
        const normalized = { ...paper, id };
        if (!existing) addedPapers += 1;
        if (privateIDs.has(paper.id)) {
          const index = next.papers.findIndex(item => item.id === id);
          const previous = index >= 0 ? next.papers[index] : null;
          const chosen = chooseNewer(previous, normalized);
          if (index >= 0) next.papers[index] = chosen;
          else next.papers.push(chosen);
          next.snapshots = next.snapshots.filter(item => item.id !== id);
          if (incomingLegacy.includes(paper.id) && !previous) next.legacyPaperIds.push(id);
        } else if (!next.papers.some(item => item.id === id)) {
          const index = next.snapshots.findIndex(item => item.id === id);
          if (index >= 0) next.snapshots[index] = chooseNewer(next.snapshots[index], normalized);
          else next.snapshots.push(normalized);
        }
        current.byID.set(id, normalized);
        if (paper.doi) current.byDOI.set(paper.doi, normalized);
        if (id !== paper.id) next.aliases[paper.id] = id;
      }
      for (const [from, to] of Object.entries(aliasMap(payload.aliases))) {
        const target = remap.get(to) || to;
        if (!own(next.aliases, from)) next.aliases[from] = target;
      }
      next.bookmarks = [...new Set([...next.bookmarks, ...incoming.bookmarks.map(id => remap.get(id))])];
      for (const [sourceID, record] of Object.entries(incoming.notes)) {
        const id = remap.get(sourceID), previous = next.notes[id];
        const chosen = chooseNewer(previous, record);
        if (chosen !== previous) updatedNotes += 1;
        next.notes[id] = chosen;
      }
      for (const [sourceID, record] of Object.entries(incoming.reviews)) {
        const id = remap.get(sourceID);
        next.reviews[id] = chooseNewer(next.reviews[id], record);
      }
      const combined = [...next.history, ...incoming.history.map(entry => ({ ...entry, paperId: remap.get(entry.paperId) }))];
      const unique = new Map(combined.map(entry => [entry.paperId + '|' + entry.action + '|' + entry.at, entry]));
      next.history = [...unique.values()].sort((a, b) => new Date(a.at) - new Date(b.at)).slice(-LIMITS.history);
      next.legacyPaperIds = [...new Set(next.legacyPaperIds)];
      reconcileLegacy(next, catalog);
      pruneSnapshots(next);
      const validated = validatePersonal(next);
      commit(validated, true);
      return { papers: addedPapers, notes: updatedNotes };
    },
  };
}

function markdownText(value) {
  return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
export function exportNotesMarkdown(state) {
  const checked = validateState(state);
  const lines = ['# 研粒 · 我的论文笔记', '', '此文件包含用户笔记及来源信息。', ''];
  let count = 0;
  for (const paper of checked.papers) {
    const note = checked.notes[paper.id];
    if (!note || !note.text.trim()) continue;
    count += 1;
    lines.push('## ' + markdownText(paper.title).replace(/[\r\n]+/g, ' '), '');
    if (paper.originalTitle) lines.push('原文题名：' + markdownText(paper.originalTitle), '');
    if (paper.authors) lines.push('作者：' + markdownText(paper.authors), '');
    if (paper.venue || paper.year) lines.push('来源：' + markdownText(paper.venue) + (paper.year ? ' · ' + paper.year : ''), '');
    if (paper.doi) lines.push('DOI：' + markdownText(paper.doi), '');
    if (paper.url) lines.push('原文链接：' + paper.url, '');
    lines.push('材料依据：' + markdownText(paper.sourceLabel), '', '### 我的记录', '',
      markdownText(note.text), '', '笔记更新时间：' + note.updatedAt, '', '---', '');
  }
  if (!count) lines.push('还没有保存个人笔记。', '');
  return lines.join('\n');
}
