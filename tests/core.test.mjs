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
