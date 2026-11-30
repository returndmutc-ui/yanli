import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STORAGE_KEY, createStore, normalizeDoi, validatePaper, paperFromText,
  lookupDoi, exportNotesMarkdown,
} from '../core.js';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key) { return data.get(key) || null; },
    setItem(key, value) { data.set(key, value); },
    get data() { return data; },
  };
}
const seed = {
  id: 'seed-a', title: '物理残差怎样参与训练？', originalTitle: 'A real paper title',
  doi: '10.1016/j.jcp.2018.10.045', url: 'https://doi.org/10.1016/j.jcp.2018.10.045',
  sourceLevel: 'abstract', topics: ['PINN'], summary: '来自摘要的一条陈述。',
  recall: [{ question: '什么参与训练？', answer: '物理残差。', checkpoints: ['物理残差'] }],
  createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
};
function fixture(start = '2026-11-30T10:30:00+08:00') {
  let now = new Date(start);
  const storage = memoryStorage();
  const store = createStore([seed], { storage, now: () => new Date(now) });
  return { store, storage, setNow: value => { now = new Date(value); } };
}

test('DOIs normalize resolver URLs, case, citation punctuation and balanced parentheses', () => {
  assert.equal(normalizeDoi('https://doi.org/10.1016/J.JCP.2018.10.045?download=1'), seed.doi);
  assert.equal(normalizeDoi('doi:10.1234/EXAMPLE).'), '10.1234/example');
  assert.equal(normalizeDoi('10.1002/(SICI)ABC'), '10.1002/(sici)abc');
  assert.equal(normalizeDoi('not a DOI'), '');
  assert.equal(normalizeDoi('10.1234/'), '');
});

test('bookmark, note and review persist through reload without conflating their states', () => {
  const { store, storage } = fixture();
  assert.equal(store.toggleBookmark(seed.id), true);
  assert.equal(store.getState().reviews[seed.id], undefined);
  store.saveNote(seed.id, '我自己的研究想法。');
  store.addReview(seed.id);
  const reloaded = createStore([seed], { storage });
  assert.deepEqual(reloaded.getState().bookmarks, [seed.id]);
  assert.equal(reloaded.getState().notes[seed.id].text, '我自己的研究想法。');
  assert.ok(reloaded.getState().reviews[seed.id]);
  reloaded.removeReview(seed.id);
  assert.deepEqual(reloaded.getState().bookmarks, [seed.id]);
});

test('case-insensitive DOI upsert preserves canonical ID, notes and queue', () => {
  const { store } = fixture();
  store.toggleBookmark(seed.id);
  store.saveNote(seed.id, '保留笔记');
  store.addReview(seed.id);
  const saved = store.upsertPaper({ title: '更新后的标题', doi: seed.doi.toUpperCase(), id: 'another-id' });
  assert.equal(saved.id, seed.id);
  assert.equal(store.getState().papers.length, 1);
  assert.equal(store.getState().notes[seed.id].text, '保留笔记');
  assert.ok(store.getState().reviews[seed.id]);
  assert.deepEqual(store.getState().bookmarks, [seed.id]);
});

test('review schedule advances on local calendar dates and keeps existing queue date', () => {
  const { store, setNow } = fixture('2026-11-30T23:50:00+08:00');
  store.addReview(seed.id);
  assert.equal(store.dueReviews().length, 1);
  const review = store.gradeReview(seed.id, 'good');
  const due = new Date(review.dueAt);
  const now = new Date('2026-11-30T23:50:00+08:00');
  const expected = new Date(now);
  expected.setDate(expected.getDate() + 1);
  expected.setHours(8, 0, 0, 0);
  assert.equal(due.getTime(), expected.getTime());
  assert.equal(store.dueReviews().length, 0);
  assert.equal(store.addReview(seed.id).dueAt, review.dueAt);
  setNow(review.dueAt);
  assert.equal(store.dueReviews().length, 1);
  assert.equal(store.gradeReview(seed.id, 'good').intervalDays, 3);
  assert.equal(store.getState().history.filter(e => e.action.startsWith('review-')).length, 2);
});

test('again means ten minutes, hard means tomorrow, and only explicit grades change schedule', () => {
  const { store, setNow } = fixture();
  const first = store.gradeReview(seed.id, 'again');
  assert.equal(new Date(first.dueAt) - new Date(first.lastReviewedAt), 600000);
  assert.equal(first.lapses, 1);
  const before = store.getState().reviews[seed.id];
  store.markRead(seed.id);
  store.toggleBookmark(seed.id);
  store.saveNote(seed.id, '仅写笔记，不应改日期');
  assert.deepEqual(store.getState().reviews[seed.id], before);
  setNow(first.dueAt);
  const second = store.gradeReview(seed.id, 'hard');
  assert.equal(second.intervalDays, 1);
  assert.equal(second.repetitions, 2);
});

test('next review follows local date across UTC midnight and daylight-saving transition', () => {
  const previousTZ = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Shanghai';
    const shanghai = fixture('2026-11-30T23:50:00+08:00');
    assert.equal(shanghai.store.gradeReview(seed.id, 'good').dueAt, '2026-12-01T00:00:00.000Z');
    process.env.TZ = 'America/New_York';
    const newYork = fixture('2026-03-07T20:00:00-05:00');
    assert.equal(newYork.store.gradeReview(seed.id, 'good').dueAt, '2026-03-08T12:00:00.000Z');
  } finally {
    if (previousTZ === undefined) delete process.env.TZ;
    else process.env.TZ = previousTZ;
  }
});

test('metadata or text drafts require the user to add a recall question first', () => {
  const { store } = fixture();
  const draft = paperFromText({ title: '原始材料', text: '这是用户提供的摘要内容。' });
  assert.equal(draft.sourceLevel, 'user');
  assert.equal(draft.method, '');
  assert.equal(draft.result, '');
  assert.deepEqual(draft.recall, []);
  store.upsertPaper(draft);
  assert.throws(() => store.addReview(draft.id), /补充回忆问题/);
});

test('backup merge preserves newer notes and schedule, and remaps records by DOI', () => {
  const a = fixture('2026-11-30T10:00:00Z');
  a.store.saveNote(seed.id, '旧笔记');
  a.store.gradeReview(seed.id, 'again');
  const backup = JSON.parse(a.store.exportBackup());
  backup.state.papers[0].id = 'different-id';
  backup.state.notes['different-id'] = backup.state.notes[seed.id];
  backup.state.reviews['different-id'] = backup.state.reviews[seed.id];
  delete backup.state.notes[seed.id];
  delete backup.state.reviews[seed.id];
  backup.state.history.forEach(entry => { entry.paperId = 'different-id'; });
  backup.state.bookmarks = ['different-id'];
  a.setNow('2026-12-01T10:00:00Z');
  a.store.saveNote(seed.id, '新笔记');
  a.store.gradeReview(seed.id, 'good');
  const newerSchedule = a.store.getState().reviews[seed.id];
  a.store.importBackup(JSON.stringify(backup));
  assert.equal(a.store.getState().papers.length, 1);
  assert.equal(a.store.getState().notes[seed.id].text, '新笔记');
  assert.deepEqual(a.store.getState().reviews[seed.id], newerSchedule);
  assert.deepEqual(a.store.getState().bookmarks, [seed.id]);
});

test('invalid or malicious backup is rejected atomically without changing memory/storage', () => {
  const { store, storage } = fixture();
  store.toggleBookmark(seed.id); // Version 2 backups contain only personal or explicitly referenced papers.
  const before = store.exportBackup();
  const savedBefore = storage.getItem(STORAGE_KEY);
  const invalid = JSON.parse(before);
  invalid.state.notes[seed.id] = { text: 'bad date', updatedAt: 'tomorrow' };
  assert.throws(() => store.importBackup(JSON.stringify(invalid)), /时间/);
  assert.equal(store.exportBackup(), before);
  assert.equal(storage.getItem(STORAGE_KEY), savedBefore);
  const unsafe = before.replace('"notes": {}', '"notes": {"__proto__": {"polluted": true}}');
  assert.throws(() => store.importBackup(unsafe), /不安全/);
  assert.equal({}.polluted, undefined);
  assert.throws(() => store.importBackup('x'.repeat(8 * 1024 * 1024 + 1)), /8 MB/);
});

test('unsafe links and dictionary IDs are rejected, text remains inert plain text', () => {
  assert.throws(() => validatePaper({ ...seed, url: 'javascript:alert(1)' }), /http/);
  assert.throws(() => validatePaper({ ...seed, id: '__proto__' }), /编号/);
  assert.throws(() => validatePaper({ ...seed, url: 'https://username:password@example.com' }), /账号密码/);
  assert.throws(() => validatePaper({ ...seed, recall: [{ question: 'q', answer: '' }] }), /参考答案/);
  const paper = validatePaper({ ...seed, title: '<img src=x onerror=alert(1)>' });
  assert.equal(paper.title, '<img src=x onerror=alert(1)>');
});

test('failed writes keep newest state exportable and expose a durable warning', () => {
  const storage = memoryStorage();
  const { store } = { store: createStore([seed], { storage }) };
  storage.setItem = () => { throw new Error('quota'); };
  store.saveNote(seed.id, '存储失败时仍能导出');
  assert.match(store.storageError, /尚未保存/);
  assert.equal(JSON.parse(store.exportBackup()).state.notes[seed.id].text, '存储失败时仍能导出');
});

test('growth limit rejects oversized additions before mutating and leaves backup restorable', () => {
  const { store } = fixture();
  store.markRead(seed.id);
  const sourceText = 'a'.repeat(160000);
  let rejected = false;
  for (let index = 0; index < 45; index += 1) {
    const beforeCount = store.getState().papers.length;
    try {
      store.upsertPaper({ id: 'large-' + index, title: '材料 ' + index, sourceText });
    } catch (error) {
      assert.match(error.message, /容量上限/);
      assert.equal(store.getState().papers.length, beforeCount);
      rejected = true;
      break;
    }
  }
  assert.equal(rejected, true);
  const backup = store.exportBackup();
  assert.ok(new TextEncoder().encode(backup).length < 8 * 1024 * 1024);
  const other = createStore([], { storage: memoryStorage() });
  other.importBackup(backup);
  assert.equal(other.getState().papers.length, store.getState().papers.length);
});

test('corrupted storage is not silently overwritten; explicit valid restoration can recover', () => {
  const storage = memoryStorage({ [STORAGE_KEY]: '{broken' });
  const store = createStore([seed], { storage });
  assert.match(store.storageError, /无法读取/);
  store.saveNote(seed.id, '本次临时笔记');
  assert.equal(storage.getItem(STORAGE_KEY), '{broken');
  store.importBackup(store.exportBackup());
  assert.equal(store.storageError, null);
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).notes[seed.id].text, '本次临时笔记');
});

test('archiving preserves notes and scheduling but removes archived cards from due queue', () => {
  const { store } = fixture();
  store.saveNote(seed.id, '保留');
  store.addReview(seed.id);
  store.removePaper(seed.id);
  assert.equal(store.dueReviews().length, 0);
  assert.equal(store.getState().notes[seed.id].text, '保留');
  store.restorePaper(seed.id);
  assert.equal(store.dueReviews().length, 1);
});

test('Markdown export includes source and actual notes, escaping raw HTML', () => {
  const { store } = fixture();
  store.saveNote(seed.id, '自己的想法\n<script>alert(1)</script>');
  const text = exportNotesMarkdown(store.getState());
  assert.match(text, /10\.1016\/j\.jcp\.2018\.10\.045/);
  assert.match(text, /自己的想法/);
  assert.ok(!text.includes('<script>'));
  assert.match(text, /&lt;script&gt;/);
});

test('DOI importer preserves literal abstract, strips markup, and never fabricates deep analysis', async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return { ok: true, status: 200, json: async () => ({ message: {
      title: ['A paper'], author: [{ given: 'A', family: 'Researcher' }],
      'container-title': ['Journal'], published: { 'date-parts': [[2024, 1, 2]] },
      abstract: '<jats:p>Observation &amp; evidence.</jats:p><script>bad()</script>',
    } }) };
  };
  try {
    const paper = await lookupDoi(seed.doi);
    assert.equal(paper.sourceText, 'Observation & evidence.');
    assert.equal(paper.sourceLevel, 'abstract');
    assert.equal(paper.method, '');
    assert.deepEqual(paper.recall, []);
    assert.equal(request.options.credentials, 'omit');
    assert.ok(request.url.startsWith('https://api.crossref.org/works/'));
    assert.ok(!JSON.stringify(paper).includes('bad()'));
  } finally { globalThis.fetch = originalFetch; }
});

test('DOI record without abstract explicitly remains metadata-only', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ message: { title: ['Title only'] } }) });
  try {
    const paper = await lookupDoi(seed.doi);
    assert.equal(paper.sourceLevel, 'metadata');
    assert.equal(paper.year, null);
    assert.match(paper.limitations, /仅有书目信息/);
    assert.equal(paper.result, '');
  } finally { globalThis.fetch = originalFetch; }
});

test('DOI lookup gives useful network/404 errors and honors cancellation', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    await assert.rejects(lookupDoi(seed.doi), /未找到/);
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(lookupDoi(seed.doi), /检查网络/);
    globalThis.fetch = async (_, options) => {
      if (options.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
    };
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(lookupDoi(seed.doi, { signal: controller.signal }), { name: 'AbortError' });
  } finally { globalThis.fetch = originalFetch; }
});

function catalogPapers(count, start = 0) {
  return Array.from({ length: count }, (_, offset) => {
    const index = start + offset;
    return validatePaper({
      ...seed, id: 'catalog-' + index, doi: '10.9999/catalog-' + index,
      url: 'https://doi.org/10.9999/catalog-' + index,
      title: '公共论文 ' + index, summary: '公开且有来源的内容 ' + index,
      addedAt: '2026-12-01T00:00:00.000Z', publicationDate: '2025-06-12',
      batchId: 'initial-500', catalogId: 'catalog-' + index, readingLevel: 'abstract-guide',
    });
  });
}
function catalogMeta(papers, updatedAt = '2026-12-01T00:00:00.000Z') {
  return { schemaVersion: 1, total: papers.length, updatedAt };
}
function legacyState(papers) {
  return { version: 1, papers, bookmarks: [], reviews: {}, notes: {}, history: [], settings: { theme: 'system', dailyGoal: 3, topics: [] } };
}

test('530 then 6500 public entries stay out of localStorage and unreferenced backups', () => {
  const storage = memoryStorage();
  const store = createStore([], { storage });
  const first = catalogPapers(530);
  const result = store.syncCatalog(first, catalogMeta(first));
  assert.equal(result.total, 530);
  assert.equal(result.added, 530);
  assert.equal(store.getState().papers.length, 530);
  assert.equal(store.getState().catalog.paperIds.length, 530);
  assert.equal(store.getState().catalog.loaded, true);
  const saved = JSON.parse(storage.getItem(STORAGE_KEY));
  assert.deepEqual(saved.papers, []);
  assert.deepEqual(saved.snapshots, []);
  assert.equal(JSON.parse(store.exportBackup()).state.papers.length, 0);
  const sizeBefore = storage.getItem(STORAGE_KEY).length;
  const expanded = catalogPapers(6500);
  store.syncCatalog(expanded, catalogMeta(expanded, '2026-12-02T00:00:00.000Z'));
  store.updateSettings({ theme: 'dark' });
  assert.equal(store.getState().catalog.total, 6500);
  assert.equal(store.getState().papers.length, 6500);
  assert.ok(storage.getItem(STORAGE_KEY).length < sizeBefore + 100);
  assert.ok(storage.getItem(STORAGE_KEY).length < 1000);
});

test('public metadata stays intact and genuine publication dates are distinct from added dates', () => {
  const papers = catalogPapers(1);
  const store = createStore([], { storage: memoryStorage() });
  store.syncCatalog(papers, catalogMeta(papers));
  const paper = store.getState().papers[0];
  assert.equal(paper.addedAt, '2026-12-01T00:00:00.000Z');
  assert.equal(paper.publicationDate, '2025-06-12');
  assert.equal(paper.batchId, 'initial-500');
  assert.equal(paper.catalogId, 'catalog-0');
  assert.equal(paper.readingLevel, 'abstract-guide');
  assert.throws(() => validatePaper({ ...paper, publicationDate: '2025-02-30' }), /出版日期/);
});

test('repeated sync and publisher updates never overwrite personal edits, notes or schedule', () => {
  const storage = memoryStorage();
  const store = createStore([], { storage, now: () => new Date('2026-12-01T10:00:00Z') });
  const papers = catalogPapers(530);
  store.syncCatalog(papers, catalogMeta(papers));
  const id = papers[0].id;
  store.toggleBookmark(id);
  store.saveNote(id, '必须保存的手机笔记');
  store.gradeReview(id, 'good');
  store.upsertPaper({ id, title: '我亲自修改的题名', method: '我补充的方法分析' });
  const previous = store.getState().reviews[id];
  const updated = papers.map(paper => ({ ...paper, summary: '出版社新摘要', updatedAt: '2027-01-01T00:00:00Z' }));
  for (let attempt = 0; attempt < 3; attempt += 1) store.syncCatalog(updated, catalogMeta(updated, '2027-01-01T00:00:00Z'));
  const view = store.getState();
  const edited = view.papers.find(paper => paper.id === id);
  assert.equal(edited.title, '我亲自修改的题名');
  assert.equal(edited.method, '我补充的方法分析');
  assert.equal(view.notes[id].text, '必须保存的手机笔记');
  assert.deepEqual(view.reviews[id], previous);
  assert.ok(view.bookmarks.includes(id));
  assert.ok(view.catalog.paperIds.includes(id));
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).papers.length, 1);
  const reloaded = createStore([], { storage });
  reloaded.syncCatalog(updated, catalogMeta(updated));
  assert.equal(reloaded.getState().papers.find(paper => paper.id === id).title, '我亲自修改的题名');
});

test('500-paper v1 migration only drops verified duplicate public copies and retains every personal change', () => {
  const original = catalogPapers(500).map(paper => {
    const old = { ...paper };
    delete old.addedAt; delete old.publicationDate; delete old.batchId; delete old.catalogId; delete old.readingLevel;
    return old;
  });
  original[3].title = '旧版里我修改过的标题';
  original[4].recall = [{ question: '我添加的问题', answer: '我自己的答案', checkpoints: [] }];
  original[5].url = 'https://example.org/my-source';
  const legacy = legacyState(original);
  legacy.notes[original[0].id] = { text: '迁移前手机笔记', updatedAt: '2026-11-30T00:00:00Z' };
  legacy.bookmarks = [original[1].id];
  legacy.reviews[original[2].id] = {
    dueAt: '2026-12-10T00:00:00Z', intervalDays: 7, repetitions: 3, lapses: 0,
    lastReviewedAt: '2026-12-03T00:00:00Z', lastRating: 'good', updatedAt: '2026-12-03T00:00:00Z',
  };
  const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify(legacy) });
  const store = createStore([], { storage });
  assert.equal(store.storageError, null);
  assert.equal(store.getState().papers.length, 500);
  assert.equal(JSON.parse(storage.getItem(STORAGE_KEY)).papers.length, 500);
  const next = catalogPapers(530);
  store.syncCatalog(next, catalogMeta(next));
  assert.equal(store.getState().papers.length, 530);
  assert.equal(store.getState().notes[original[0].id].text, '迁移前手机笔记');
  assert.deepEqual(store.getState().bookmarks, legacy.bookmarks);
  assert.equal(store.getState().reviews[original[2].id].dueAt, '2026-12-10T00:00:00.000Z');
  for (const index of [3, 4, 5]) {
    const restored = store.getState().papers.find(paper => paper.id === original[index].id);
    assert.equal(restored.title, original[index].title);
    assert.deepEqual(restored.recall, original[index].recall);
    assert.equal(restored.url, original[index].url);
  }
  const persisted = JSON.parse(storage.getItem(STORAGE_KEY));
  assert.equal(persisted.version, 2);
  assert.equal(persisted.papers.length, 3);
  assert.equal(persisted.snapshots.length, 3);
  const again = createStore([], { storage });
  again.syncCatalog(next, catalogMeta(next));
  assert.equal(again.getState().notes[original[0].id].text, '迁移前手机笔记');
  assert.equal(again.getState().papers.length, 530);
});

test('new catalogue IDs resolve to existing legacy IDs by DOI across reload', () => {
  const oldPaper = validatePaper({ ...seed, id: 'old-phone-id' });
  const legacy = legacyState([oldPaper]);
  legacy.notes[oldPaper.id] = { text: '原编号下的笔记', updatedAt: '2026-11-30T00:00:00Z' };
  const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify(legacy) });
  const store = createStore([], { storage });
  const remote = [{ ...oldPaper, id: 'new-catalog-id', catalogId: 'new-catalog-id', addedAt: '2026-12-01T00:00:00Z' }];
  store.syncCatalog(remote, catalogMeta(remote));
  assert.equal(store.getState().papers[0].id, oldPaper.id);
  assert.equal(store.getState().notes[oldPaper.id].text, '原编号下的笔记');
  const reloaded = createStore([], { storage });
  reloaded.syncCatalog(remote, catalogMeta(remote));
  assert.equal(reloaded.getState().papers[0].id, oldPaper.id);
  assert.deepEqual(reloaded.getState().catalog.paperIds, [oldPaper.id]);
});

test('backup includes only private papers and referenced snapshots, and restores them without a network catalogue', () => {
  const papers = catalogPapers(530);
  const store = createStore([], { storage: memoryStorage() });
  store.syncCatalog(papers, catalogMeta(papers));
  store.saveNote(papers[0].id, '重要笔记');
  store.toggleBookmark(papers[1].id);
  store.addReview(papers[2].id);
  store.markRead(papers[3].id);
  store.upsertPaper({ ...papers[4], title: '我的个人编辑' });
  store.upsertPaper({ id: 'my-private-import', title: '私人导入', sourceText: '私人的完整材料', sourceLevel: 'user' });
  const backup = JSON.parse(store.exportBackup());
  assert.equal(backup.version, 2);
  assert.equal(backup.state.papers.length, 6);
  assert.equal(backup.privatePaperIds.length, 2);
  const restored = createStore([], { storage: memoryStorage() });
  restored.importBackup(JSON.stringify(backup));
  assert.equal(restored.getState().papers.length, 6);
  assert.equal(restored.getState().notes[papers[0].id].text, '重要笔记');
  assert.ok(restored.dueReviews().some(paper => paper.id === papers[2].id));
  restored.syncCatalog(papers, catalogMeta(papers));
  assert.equal(restored.getState().papers.length, 531);
  assert.equal(restored.getState().papers.find(paper => paper.id === papers[4].id).title, '我的个人编辑');
  assert.equal(restored.getState().papers.find(paper => paper.id === 'my-private-import').sourceText, '私人的完整材料');
});

test('public catalogue can exceed the local material byte ceiling without using personal capacity', () => {
  const papers = catalogPapers(530).map(paper => ({ ...paper, sourceText: 'a'.repeat(16000) }));
  const storage = memoryStorage();
  const store = createStore([], { storage });
  store.syncCatalog(papers, catalogMeta(papers));
  assert.equal(store.getState().papers.length, 530);
  assert.ok(JSON.stringify(papers).length > 8 * 1024 * 1024);
  assert.ok(storage.getItem(STORAGE_KEY).length < 1000);
  store.saveNote(papers[0].id, '仍能保存个人笔记');
  assert.ok(storage.getItem(STORAGE_KEY).length < 15000);
  assert.equal(store.storageError, null);
  assert.equal(store.getState().notes[papers[0].id].text, '仍能保存个人笔记');
});

test('failed or malformed catalogue update is atomic and leaves stored personal work untouched', () => {
  const papers = catalogPapers(2), storage = memoryStorage();
  const store = createStore([], { storage });
  store.syncCatalog(papers, catalogMeta(papers));
  store.saveNote(papers[0].id, '不能丢');
  const previous = store.getState(), stored = storage.getItem(STORAGE_KEY);
  assert.throws(() => store.syncCatalog(papers, { ...catalogMeta(papers), total: 3 }), /不一致/);
  assert.throws(() => store.syncCatalog([papers[0], papers[0]], catalogMeta(papers)), /重复/);
  assert.throws(() => store.syncCatalog([{ ...papers[0], url: 'javascript:alert(1)' }], { total: 1 }), /http/);
  assert.deepEqual(store.getState(), previous);
  assert.equal(storage.getItem(STORAGE_KEY), stored);
});

test('public records removed by a later catalogue remain available when a personal record references them', () => {
  const papers = catalogPapers(3);
  const store = createStore([], { storage: memoryStorage() });
  store.syncCatalog(papers, catalogMeta(papers));
  store.saveNote(papers[0].id, '被移出目录后仍需保留');
  store.syncCatalog(papers.slice(1), catalogMeta(papers.slice(1)));
  assert.equal(store.getState().catalog.total, 2);
  assert.equal(store.getState().papers.length, 3);
  assert.equal(store.getState().notes[papers[0].id].text, '被移出目录后仍需保留');
  assert.ok(JSON.parse(store.exportBackup()).state.papers.some(paper => paper.id === papers[0].id));
});

test('private imports may exceed the former 500-paper limit while remaining separate from public entries', () => {
  const store = createStore([], { storage: memoryStorage() });
  const privatePapers = catalogPapers(530).map(paper => ({ ...paper, isSeed: false, sourceLevel: 'user' }));
  store.importBackup(JSON.stringify({
    format: 'yanli-backup', version: 1, exportedAt: '2026-12-01T00:00:00Z',
    state: legacyState(privatePapers),
  }));
  assert.equal(store.getState().papers.length, 530);
  assert.equal(store.getState().catalog.total, 0);
  assert.equal(JSON.parse(store.exportBackup()).privatePaperIds.length, 530);
});
