import { createStore, normalizeDoi, lookupDoi, paperFromText, validatePaper, exportNotesMarkdown } from './core.js?v=2.0.0';
import { seedPapers } from './seeds.js?v=2.0.0';

const $ = (selector, scope = document) => scope.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths = {
  layers:'<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>',
  repeat:'<path d="M3 10a9 9 0 1 1 2.6 8.4"/><path d="M3 4v6h6"/><path d="M12 7v5l3 2"/>',
  shelf:'<path d="M4 3v18M9 3v18M14 4l5-1 3 17-5 1-3-17ZM2 21h11"/>',
  settings:'<path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="m9 3-1 3-3 1-2 3 2 2-1 3 3 3 3-1 2 2 3-1 1-3 3-1 2-3-2-2 1-3-3-3-3 1-2-2-3 1Z"/>',
  bookmark:'<path d="M6 3h12v18l-6-4-6 4V3Z"/>',
  book:'<path d="M12 6C8 3 4 4 2 5v15c4-2 7-1 10 1 3-2 6-3 10-1V5c-2-1-6-2-10 1Zm0 0v15"/>',
  search:'<circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/>',
  sprout:'<path d="M12 22v-8M12 14C4 15 2 10 3 6c6-1 10 2 9 8ZM12 14c-1-8 4-12 10-11 1 6-3 11-10 11Z"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  shield:'<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
  note:'<path d="M13 3H4v18h16v-9M9 15l1-5 8-8 4 4-8 8-5 1ZM16 4l4 4"/>',
  source:'<path d="M14 3H5v18h14V8l-5-5Zm0 0v5h5M8 12h8M8 16h6"/>',
  light:'<path d="M9 18h6M10 22h4M8 13a6 6 0 1 1 8 0c-1 1-1 2-1 3H9c0-1 0-2-1-3Z"/>',
  external:'<path d="M14 3h7v7M21 3l-11 11M11 5H3v16h16v-8"/>',
  chevron:'<path d="m9 5 7 7-7 7"/>',
  back:'<path d="m14 5-7 7 7 7"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 5M12 17h.01"/>',
  undo:'<path d="M3 9h10a7 7 0 0 1 0 14"/><path d="m7 5-4 4 4 4"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4M17 3v4M3 11h18M8 15h2M14 15h2"/>',
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.book}</svg>`;
const button = (text, action, cls = '', attrs = '') => `<button type="button" class="button ${cls}" data-action="${action}" ${attrs}>${text}</button>`;
const safeUrl = value => { try { const u = new URL(value); return ['https:', 'http:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } };
const dayKey = (date = new Date()) => `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
const truncate = (text, limit = 145) => String(text || '').length > limit ? String(text).slice(0, limit) + '…' : String(text || '');
const dateLabel = value => {
  const date = new Date(value); if (Number.isNaN(date.getTime())) return '等待安排';
  const today = new Date(), tomorrow = new Date(today); tomorrow.setDate(today.getDate() + 1);
  if (date <= today) return '现在可复习';
  if (dayKey(date) === dayKey(today)) return `今天 ${date.toLocaleTimeString('zh-CN', {hour:'2-digit', minute:'2-digit'})}`;
  if (dayKey(date) === dayKey(tomorrow)) return '明天';
  return date.toLocaleDateString('zh-CN', {month:'short', day:'numeric'});
};

const store = createStore(seedPapers);
const ui = { tab:'discover', view:'discover', paperId:null, from:'discover', deck:[], index:0, topic:'全部', shelfMode:'all', shelfTopic:'全部', shelfLimit:20, search:'', quiz:null, importMode:'doi', importDraft:null, importController:null, noteTimer:null, pendingNote:null, toastTimer:null, tipDismissed:false, browsed:new Set(), catalogStatus:'idle', catalogError:'', catalogUpdates:[], catalogPromise:null, lastCatalogAttempt:0 };
try { ui.tipDismissed = sessionStorage.getItem('yanli.tip.dismissed') === '1'; } catch {}
try { const seen=JSON.parse(sessionStorage.getItem('yanli.browsed')||'null');if(seen?.day===dayKey()&&Array.isArray(seen.ids))ui.browsed=new Set(seen.ids.filter(id=>typeof id==='string').slice(-20000)); } catch {}
const modal = $('#modal');
let lastFocus = null;
let renderSnapshot = null;
$('#settings-button').innerHTML = icon('settings');

function state() { return renderSnapshot || store.getState(); }
function paper(id) { return state().papers.find(p => p.id === id); }
function announce(message, duration = 3500) {
  clearTimeout(ui.toastTimer); const el = $('#toast'); el.textContent = message; el.hidden = false;
  ui.toastTimer = setTimeout(() => { el.hidden = true; }, duration);
}
function showError(error) { announce(error?.message || String(error) || '这一步没有完成，请重试。', 5500); updateStorageWarning(); }
function updateStorageWarning() {
  const warning = $('#storage-warning');
  if (store.storageError) { warning.innerHTML = `当前浏览器暂时无法可靠保存数据。请导出备份，避免丢失本次记录。<button type="button" data-action="backup">导出备份</button>`; warning.hidden = false; }
  else warning.hidden = true;
}
function applyTheme() {
  const preference = state().settings.theme || 'system';
  document.documentElement.dataset.theme = preference === 'dark' || (preference === 'system' && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
function validRecall(p) { return (p?.recall || []).filter(r => r.question?.trim() && r.answer?.trim()); }
function duePapers() { return store.dueReviews().filter(p => validRecall(p).length); }
function readToday() { return new Set(state().history.filter(h => h.action === 'read' && dayKey(new Date(h.at)) === dayKey()).map(h => h.paperId)).size; }
function hashString(s) { let n = 0; for (const c of s) n = (n * 31 + c.charCodeAt(0)) >>> 0; return n; }
function catalogIds(s=state()) { return new Set(s.catalog?.paperIds || []); }
function isImported(p,ids=catalogIds()) { return !p.isSeed && !ids.has(p.id); }
function addedTime(p) { const value=Date.parse(p.addedAt || p.createdAt || '');return Number.isFinite(value)?value:0; }
function topicMatches(p,topic) {
  const text=`${p.topics.join(' ')} ${p.title} ${p.originalTitle}`;
  const aliases={'羽流':/羽流|羽状流|plume|deep.sea.mining/i,'PINN':/PINN|physics.informed/i,'神经算子':/神经算子|neural.operator|DeepONet|Fourier.neural/i,'湍流':/湍流|turbulen/i,'颗粒输运':/颗粒|沉积|输沙|particle|sediment|suspension|floccul/i};
  return aliases[topic]?aliases[topic].test(text):text.includes(topic);
}
function candidatePapers(s=state()) {
  const ids=catalogIds(s),read=new Set(s.history.filter(h=>h.action==='read').map(h=>h.paperId));
  let list=s.papers.filter(p=>!p.archivedAt);
  if(ui.topic==='我的导入')list=list.filter(p=>isImported(p,ids));
  else if(ui.topic==='最新入库')list=list.filter(p=>ids.has(p.id)||p.addedAt);
  else if(ui.topic!=='全部')list=list.filter(p=>topicMatches(p,ui.topic));
  list.sort((a,b)=>{
    const recent=addedTime(b)-addedTime(a),unread=Number(read.has(a.id))-Number(read.has(b.id));
    return (ui.topic==='最新入库'?recent||unread:unread||recent)||hashString(dayKey()+a.id)-hashString(dayKey()+b.id);
  });
  return list;
}
function saveBrowsed() { try { sessionStorage.setItem('yanli.browsed',JSON.stringify({day:dayKey(),ids:[...ui.browsed].slice(-20000)})); } catch {} }
function advanceCard() { const id=ui.deck[ui.index];if(id){ui.browsed.add(id);saveBrowsed();ui.index++;render();} }
function buildDeck({repeat=false}={}) {
  const s=state(),list=candidatePapers(s);
  if(repeat){for(const p of list)ui.browsed.delete(p.id);saveBrowsed();}
  const remaining=list.filter(p=>!ui.browsed.has(p.id));
  ui.deck=remaining.slice(0,Number(s.settings.dailyGoal)||3).map(p=>p.id);ui.index=0;
}
function formatAdded(value) {
  const date=new Date(value);return Number.isNaN(date.getTime())?'':date.toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
}
function readingLabel(p) {
  if(p.sourceLabel?.startsWith('个人编辑')||p.sourceLevel==='user')return '个人整理';
  if(p.readingLevel==='metadata'||p.sourceLevel==='metadata')return '仅书目信息';
  if(p.readingLevel==='curated')return '中文导读';
  if(p.readingLevel==='abstract-guide')return '摘要导读';
  if(p.sourceLevel==='abstract')return /[\u3400-\u9fff]/.test(p.summary||'')?'摘要导读':'摘要索引';
  return p.sourceLevel==='project'?'作者项目导读':'全文材料';
}
function readingHeading(p) {
  if(p.sourceLevel==='metadata')return '阅读线索';
  if(p.sourceLevel==='user')return '我的材料摘录';
  return p.problem&&p.method&&p.result?`${readingLabel(p)} · 记住一句`:`${readingLabel(p)} · 内容预览`;
}
function paperDates(p) {
  const publication=/^\d{4}-\d{2}-\d{2}/.test(p.publicationDate||'')?p.publicationDate.slice(0,10):p.year?`${p.year} 年`:'';
  const added=formatAdded(p.addedAt);
  return [publication?`发表：${publication}`:'',added?`入库：${added}`:''].filter(Boolean).join(' · ');
}
function catalogStatusMarkup() {
  const s=state(),meta=s.catalog||{},latest=ui.catalogUpdates[0],total=meta.loaded?meta.total:s.papers.length;
  let detail='正在检查公共论文库更新';
  if(latest)detail=`最近入库 ${latest.added} 篇 · ${formatAdded(latest.at)}`;
  else if(meta.updatedAt)detail=`目录更新于 ${formatAdded(meta.updatedAt)}`;
  else if(ui.catalogStatus!=='loading')detail='当前可用材料，联网后更新公共论文库';
  return `<section class="catalog-status" aria-label="论文库更新状态"><div><p class="catalog-title">${meta.loaded?'公共论文库':'当前材料'} <strong>${Number(total).toLocaleString('zh-CN')}</strong> 篇</p><p class="catalog-meta">${esc(detail)}</p>${ui.catalogError?`<p class="catalog-error" role="status">${esc(ui.catalogError)}</p>`:''}</div><button class="text-button catalog-refresh" type="button" data-action="refresh-catalog" ${ui.catalogStatus==='loading'?'disabled':''}>${icon('repeat')}${ui.catalogStatus==='loading'?'更新中':'刷新'}</button></section>`;
}
function refreshCatalogUi() {
  if(ui.view==='discover')render();
  else if(ui.view==='shelf'&&$('#shelf-results'))$('#shelf-results').innerHTML=renderShelfResults();
  updateStorageWarning();
}
async function fetchCatalogJson(path,signal) {
  const response=await fetch(new URL(path,import.meta.url),{cache:'no-store',signal});
  if(!response.ok)throw new Error('目录暂时不可用');
  const text=await response.text();if(text.length>30*1024*1024)throw new Error('目录文件过大');
  return JSON.parse(text);
}
async function syncCatalog({manual=false}={}) {
  if(ui.catalogPromise)return ui.catalogPromise;
  if(!manual&&Date.now()-ui.lastCatalogAttempt<30000)return;
  ui.lastCatalogAttempt=Date.now();ui.catalogStatus='loading';ui.catalogError='';refreshCatalogUi();
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),18000);
  ui.catalogPromise=(async()=>{
    try{
      const [catalogResult,updatesResult]=await Promise.allSettled([fetchCatalogJson('./data/catalog.json',controller.signal),fetchCatalogJson('./data/updates.json',controller.signal)]);
      if(catalogResult.status!=='fulfilled')throw catalogResult.reason;
      const data=catalogResult.value;if(!data||data.schemaVersion!==1||!Array.isArray(data.papers))throw new Error('目录格式不正确');
      const result=store.syncCatalog(data.papers,{schemaVersion:data.schemaVersion,updatedAt:data.updatedAt,total:data.total});
      if(updatesResult.status==='fulfilled'&&Array.isArray(updatesResult.value?.updates))ui.catalogUpdates=updatesResult.value.updates.filter(e=>e&&Number.isInteger(e.added)&&e.added>=0&&Number.isFinite(Date.parse(e.at))).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
      ui.catalogStatus='ready';
      if(!ui.deck.length||(!ui.browsed.size&&ui.index===0))buildDeck();
      refreshCatalogUi();
      if(manual)announce(result.added?`论文库已更新，新增 ${result.added} 篇。`:'已检查，当前论文库是最新版本。');
      return result;
    }catch(error){ui.catalogStatus='error';ui.catalogError='更新暂未完成，现有论文和学习记录仍可使用。';refreshCatalogUi();if(manual)announce(ui.catalogError,5000);return null;}
    finally{clearTimeout(timer);ui.catalogPromise=null;}
  })();
  return ui.catalogPromise;
}
function flushNote() {
  clearTimeout(ui.noteTimer);
  if (!ui.pendingNote) return true;
  const pending = ui.pendingNote; ui.pendingNote = null;
  try { store.saveNote(pending.id, pending.text); const label = $('#note-status'); if (label) { label.textContent = store.storageError ? '保存受限，请导出备份' : '已保存到此浏览器'; label.classList.toggle('error', Boolean(store.storageError)); } }
  catch (error) { ui.pendingNote = pending; const label = $('#note-status'); if (label) { label.textContent = '保存失败，请重试或备份'; label.classList.add('error'); } showError(error); }
  updateStorageWarning();
  return !ui.pendingNote;
}
function navigate(view, id = null) {
  if (!flushNote()) return; ui.view = view;
  if (['discover','review','shelf'].includes(view)) { ui.tab = view; ui.from = view; }
  if (id) ui.paperId = id;
  render(); window.scrollTo({top:0, behavior:'instant'});
  const heading = $('#main h1'); if (heading) { heading.tabIndex = -1; heading.focus({preventScroll:true}); }
}
function openPaper(id) { if (!paper(id)) return; ui.from = ['discover','review','shelf'].includes(ui.view) ? ui.view : ui.tab; navigate('detail',id); }
function navMarkup() {
  const count = duePapers().length;
  return [['discover','layers','发现'],['review','repeat','复习'],['shelf','shelf','书架']].map(([key,i,label]) => `<button type="button" class="nav-item" data-action="nav" data-view="${key}" ${ui.tab === key ? 'aria-current="page"' : ''}>${icon(i)}<span>${label}</span>${key === 'review' && count ? `<span class="nav-count">${count}</span>` : ''}</button>`).join('');
}
function heading(title, subtitle, right = '', eyebrow = 'A LITTLE, EVERY DAY') { return `<div class="page-heading"><div><div class="eyebrow">${esc(eyebrow)}</div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div>${right}</div>`; }
function empty(title, description, controls = '', symbol = 'sprout') { return `<section class="empty-state"><div class="empty-art">${icon(symbol)}</div><h2>${esc(title)}</h2><p>${description}</p><div class="inline-actions">${controls}</div></section>`; }
function sourceMeta(p) { return [p.venue, p.year?`${p.year} 年发表`:''].filter(Boolean).join(' · ') || '个人阅读材料'; }
function figure(p) {
  const ocean = `${p.title} ${p.topics.join(' ')}`.match(/羽流|海|沉积|采矿/);
  return `<div class="paper-figure"><svg viewBox="0 0 400 130" role="img" aria-label="${ocean ? '近底羽流与悬浮输运的概念示意' : '研究问题、证据与理解的概念示意'}">${ocean ? '<path d="M20 104 Q110 98 210 104 T380 104" fill="none" stroke="currentColor" stroke-width="1" opacity=".3"/><path d="M35 98 Q60 53 114 69 Q148 64 182 98Z" fill="currentColor" opacity=".16"/><path d="M65 98 Q115 30 172 66 Q215 70 258 98Z" fill="currentColor" opacity=".1"/><path d="M80 88 Q130 56 183 83" fill="none" stroke="currentColor" stroke-width="1" opacity=".3"/><circle cx="252" cy="52" r="3" fill="currentColor" opacity=".4"/><circle cx="285" cy="37" r="2.5" fill="currentColor" opacity=".35"/><circle cx="316" cy="51" r="3" fill="currentColor" opacity=".3"/><circle cx="345" cy="29" r="2" fill="currentColor" opacity=".4"/><text x="55" y="35" font-size="15" fill="currentColor">近底过程</text><text x="257" y="85" font-size="15" fill="currentColor">悬浮输运</text>' : '<path d="M100 58H155M245 58H300" fill="none" stroke="currentColor" stroke-width="1" opacity=".3"/><rect x="25" y="29" width="85" height="57" rx="16" fill="currentColor" opacity=".08"/><rect x="157" y="29" width="85" height="57" rx="16" fill="currentColor" opacity=".12"/><rect x="290" y="29" width="85" height="57" rx="16" fill="currentColor" opacity=".08"/><text x="67" y="64" text-anchor="middle" font-size="15" fill="currentColor">问题</text><text x="200" y="64" text-anchor="middle" font-size="15" fill="currentColor">证据</text><text x="332" y="64" text-anchor="middle" font-size="15" fill="currentColor">理解</text>'}</svg><span class="figure-caption">概念示意，非原文数据</span></div>`;
}
function sidePanel() {
  const s = state(), n = duePapers().length;
  return `<aside class="right-sidebar" aria-label="学习概览"><section class="side-panel"><div class="eyebrow">TODAY, AT YOUR PACE</div><div class="side-stat"><span class="quiet-number">${readToday()}</span><span class="meta">篇论文<br>今天标记已读</span></div><p>读完一个有用的点，就已经有所收获。</p></section><section class="side-panel"><h3>${n ? `有 ${n} 张卡等你回忆` : '让发现再出现一次'}</h3><p>${n ? '先想一想，再打开答案。下一次遇见它，会更熟悉一点。' : '在解读页把值得记住的内容加入复习。收藏和复习分别管理。'}</p><button class="text-button" type="button" data-action="nav" data-view="review">打开复习</button></section><section class="side-panel"><h3>属于你的研究书架</h3><p>${s.bookmarks.length} 篇收藏 · ${Object.values(s.notes).filter(n=>n.text?.trim()).length} 条笔记<br>回到原文，也回到自己的想法。</p><button class="text-button" type="button" data-action="nav" data-view="shelf">整理书架</button></section></aside>`;
}
function localTip() { return ui.tipDismissed ? '' : `<div class="local-tip">${icon('shield')}<span>笔记和复习记录保存在当前浏览器。换设备前，可到设置导出备份。</span><button type="button" data-action="dismiss-tip" aria-label="收起本次提示">×</button></div>`; }
function renderDiscover() {
  const s=state(),p=s.papers.find(item=>item.id===ui.deck[ui.index]),total=ui.deck.length,pool=candidatePapers(s),remaining=pool.filter(item=>!ui.browsed.has(item.id)).length;
  const chips = ['全部','最新入库','羽流','PINN','神经算子','湍流','颗粒输运','我的导入'].map(t => `<button type="button" class="topic-pill" data-action="topic" data-topic="${t}" aria-pressed="${ui.topic === t}">${t === '羽流' ? '深海羽流' : t}</button>`).join('');
  let content;
  if (!pool.length) content = empty('这里还没有论文','添加一篇论文，或换个主题开始今天的阅读。',button('添加论文','import','primary') + button('查看全部','topic','','data-topic="全部"'),'book');
  else if (!total) content = empty('这个主题，已浏览一遍',`共 ${pool.length} 篇材料。<br>可以换个主题，或重新挑选值得深入的论文。`,button('重新浏览此主题','restart-catalog','primary') + button('去复习','nav','','data-view="review"'));
  else if (!p) content = empty('这一组，读到这里',`本轮 ${total} 张卡片已浏览。${remaining?`本主题还有 ${remaining} 篇待浏览。`:'本主题已浏览一遍。'}<br>翻过卡片不会标记已读，深入读完后可以自己标记。`,button(remaining?'继续下一组':'重新浏览此主题',remaining?'next-group':'restart-catalog','primary') + button('去复习','nav','','data-view="review"') + button('再看本轮','restart') + `<button type="button" class="text-button" data-action="previous">撤销最后一次划过</button>`);
  else {
    const saved = s.bookmarks.includes(p.id);
    content = `<div class="progress-track" aria-label="本轮第 ${ui.index + 1} 张，共 ${total} 张">${ui.deck.map((_,i)=>`<span class="${i <= ui.index ? 'current' : ''}"></span>`).join('')}</div><article class="paper-card" data-swipe><div class="paper-card-body"><div class="paper-meta"><span class="tag">${esc(p.topics[0] || '我的论文')}</span><span class="meta">${esc(sourceMeta(p))}</span></div><h2 class="card-title">${esc(p.title)}</h2>${figure(p)}<div class="key-label">${icon('light')}${esc(readingHeading(p))}</div><p class="key-finding">${esc(truncate(p.summary || p.result || '资料已收进书架。补充摘要或阅读笔记后，可以整理自己的学习卡。', 200))}</p><div class="boundary">${esc(p.limitations || '当前材料未提供完整适用条件，深入使用前请回到原文核对。')}</div></div><footer class="card-footer">${icon('source')}<span>${esc(readingLabel(p))} · ${esc(p.sourceLabel || '用户提供材料')}${p.addedAt?`<span class="card-added">入库 ${esc(formatAdded(p.addedAt))}</span>`:''}</span></footer></article><div class="card-controls">${button('下一张','next')}${button(`${icon('book')}读一读`,'read','primary',`data-id="${esc(p.id)}"`)}${button(`${icon('bookmark')}${saved ? '已收藏' : '收藏'}`,'bookmark',saved ? 'soft' : '',`data-id="${esc(p.id)}" aria-pressed="${saved}"`)}</div><div class="sub-controls"><span class="meta">左划下一张 · 右划返回</span><button type="button" class="text-button" data-action="previous" ${ui.index === 0 ? 'disabled' : ''}>${icon('undo')}上一张</button></div>${localTip()}`;
  }
  return heading('在间隙里，读懂一点', '一次小小的阅读，一点真实的积累。', total && p ? `<div class="edition">${ui.index + 1}<small>/ ${total}</small></div>` : '') + `<div class="reading-layout"><div class="reading-column">${catalogStatusMarkup()}<div class="topic-row" aria-label="发现主题">${chips}</div>${content}</div>${sidePanel()}</div>`;
}
function section(label, text, symbol='book', cls='') { return text?.trim() ? `<section class="detail-section ${cls}"><h2 class="section-label">${icon(symbol)}${label}</h2><p class="detail-copy">${esc(text)}</p></section>` : ''; }
function renderDetail() {
  const p = paper(ui.paperId); if (!p) return empty('这张卡片暂时找不到','请回到书架查看其他论文。',button('返回书架','nav','primary','data-view="shelf"'));
  const s = state(), bookmarked = s.bookmarks.includes(p.id), queued = Boolean(s.reviews[p.id]), note = ui.pendingNote?.id === p.id ? ui.pendingNote.text : s.notes[p.id]?.text || '', url = safeUrl(p.url), recall = validRecall(p);
  return `<div class="detail-container"><button class="text-button back-button" type="button" data-action="back">${icon('back')}返回${ui.from === 'shelf' ? '书架' : ui.from === 'review' ? '复习' : '发现'}</button><article class="detail-hero"><div class="paper-meta"><span class="tag">${esc(p.topics[0] || '我的论文')}</span><span class="meta">${esc(sourceMeta(p))}</span><span class="tag">${esc(readingLabel(p))}</span></div><h1>${esc(p.title)}</h1>${p.originalTitle && p.originalTitle !== p.title ? `<p class="original-title">${esc(p.originalTitle)}</p>` : ''}<p class="detail-byline">${esc(p.authors || '')}${p.doi ? `<br>DOI：${esc(p.doi)}` : ''}</p>${paperDates(p)?`<p class="paper-dates">${esc(paperDates(p))}</p>`:''}${p.sourceLevel === 'metadata' ? '<div class="notice warm" style="margin-top:20px">目前只有论文信息。补充摘要、核心结论或自己的解读后，才能建立有内容的学习卡。</div>' : ''}${section(readingHeading(p),p.summary,'light')}${section('研究问题',p.problem,'help')}${section('采用的方法',p.method,'layers')}${section(p.sourceLevel === 'metadata' ? '阅读提示' : '材料中的结果',p.result && p.result !== p.summary ? p.result : '','book')}${section('适用边界',p.limitations,'shield','detail-boundary')}${section('研究启发 · 请独立验证',p.insight,'sprout')}<section class="detail-section"><h2 class="section-label">${icon('source')}回到证据</h2><p class="detail-source-label">${esc(p.sourceLabel || '个人阅读材料')}</p>${(p.evidence || []).map(e=>`<div class="evidence-item"><strong>${esc(e.label || '来源材料')}</strong><p>${esc(e.text)}</p>${safeUrl(e.url) ? `<a href="${esc(safeUrl(e.url))}" target="_blank" rel="noopener noreferrer">查看出处 ${icon('external')}</a>` : ''}</div>`).join('')}${url ? `<a class="button small" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('external')}打开原始来源</a>` : '<p class="meta">这份材料尚未附上原始链接，可在编辑卡片中补充。</p>'}</section>${p.sourceText ? `<details class="source-disclosure"><summary>查看导入的原始文字</summary><div class="source-text">${esc(p.sourceText)}</div></details>` : ''}</article><div class="detail-tools">${button(`${icon('bookmark')}${bookmarked ? '已收藏' : '收藏'}`,'bookmark',bookmarked?'soft':'',`data-id="${esc(p.id)}" aria-pressed="${bookmarked}"`)}${button(`${icon('repeat')}${queued ? '已加入复习' : '加入复习'}`,'queue',queued?'soft':'',`data-id="${esc(p.id)}"`)}${button(`${icon('light')}回忆一下`,'quiz','primary',`data-id="${esc(p.id)}" data-practice="true"`)}${button('标记已读','mark-read','',`data-id="${esc(p.id)}"`)}</div>${!recall.length ? `<div class="notice">这张卡片还没有回忆题。整理一个问题和答案，就可以开始复习。<br><button class="text-button" type="button" data-action="edit" data-id="${esc(p.id)}">补充学习卡</button></div>` : ''}<section class="notes-box"><div class="notes-heading"><h2>留一点自己的想法</h2><span class="save-status" id="note-status">${note ? '已保存到此浏览器' : '写下后自动保存'}</span></div><label class="sr-only" for="paper-note">这篇论文的个人笔记</label><textarea id="paper-note" maxlength="20000" data-paper-id="${esc(p.id)}" placeholder="它与我的研究有什么联系？\n下一步想验证什么？">${esc(note)}</textarea><div class="notes-help"><p>个人笔记保存在当前浏览器。</p><button type="button" class="text-button" data-action="save-note">保存笔记</button></div></section><div class="sub-controls"><button type="button" class="text-button" data-action="edit" data-id="${esc(p.id)}">${icon('note')}编辑学习卡</button><button type="button" class="text-button" data-action="export-notes">${icon('download')}导出笔记</button></div></div>`;
}
function listCard(p, type='shelf', s=state()) {
  const r = s.reviews[p.id], note = s.notes[p.id]?.text;
  const meta = type === 'review' ? `${dateLabel(r?.dueAt)}${r?.lastReviewedAt ? ` · 已回忆 ${r.repetitions || 0} 次` : ' · 尚未回忆'}` : `${sourceMeta(p)} · ${readingLabel(p)}${p.addedAt?` · 入库 ${formatAdded(p.addedAt)}`:''}`;
  return `<article class="list-card"><div class="list-card-main"><span class="tag">${esc(p.topics[0] || '我的论文')}</span><h3>${esc(p.title)}</h3><p class="meta">${esc(meta)}</p>${type === 'shelf' && note?.trim() ? `<p class="saved-note-preview">我的笔记：${esc(truncate(note,100))}</p>` : ''}</div><div class="list-card-actions">${button(type === 'review' ? '开始回忆' : '打开卡片',type === 'review' ? 'quiz' : 'read','small',`data-id="${esc(p.id)}" ${type === 'review' && new Date(r?.dueAt) > new Date() ? 'data-practice="true"' : ''}`)}${type === 'review' ? `<button class="text-button" type="button" data-action="unqueue" data-id="${esc(p.id)}">暂停复习</button>` : `<button class="text-button" type="button" data-action="bookmark" data-id="${esc(p.id)}" aria-pressed="${s.bookmarks.includes(p.id)}">${icon('bookmark')}${s.bookmarks.includes(p.id) ? '已收藏' : '收藏'}</button>`}</div></article>`;
}
function renderReview() {
  const s = state(), all = s.papers.filter(p=>s.reviews[p.id] && !p.archivedAt), due = all.filter(p=>new Date(s.reviews[p.id].dueAt) <= new Date()), upcoming = all.filter(p=>new Date(s.reviews[p.id].dueAt) > new Date()).sort((a,b)=>new Date(s.reviews[a.id].dueAt)-new Date(s.reviews[b.id].dueAt));
  let body;
  if (!all.length) body = empty('让一个发现，留下来','在论文解读页点击“加入复习”。<br>只复习你真正想记住的内容。',button('去发现论文','nav','primary','data-view="discover"'),'repeat');
  else body = `<section class="review-summary"><span class="quiet-number">${due.length}</span><div><h2 style="font-size:1.08rem">张卡片，现在可复习</h2><p class="meta">先回忆，再翻开答案。</p></div>${due.length ? button('开始一张','quiz','primary',`data-id="${esc(due[0].id)}"`) : ''}</section>${due.length ? `<div class="list-heading"><h2>这一轮，想起来</h2><span class="meta">${due.length} 张</span></div><div class="paper-list">${due.map(p=>listCard(p,'review')).join('')}</div>` : '<div class="notice">这一轮已经完成。下一次复习时间到了，卡片会再次出现在这里。</div>'}${upcoming.length ? `<div class="list-heading"><h2>接下来会遇见</h2><span class="meta">提前练习不改变日期</span></div><div class="paper-list">${upcoming.map(p=>listCard(p,'review')).join('')}</div>` : ''}<p class="quiz-footnote">复习结果记录的是你的自评。跨天再回忆几次，才能判断是否真正记住；它不等于已经掌握整篇论文。关闭网页时不会发送提醒。</p>`;
  return heading('把发现，变成记忆','今天回忆一点，明天少忘一点。','', 'RECALL, THEN REMEMBER')+body;
}
function shelfPapers(s=state()) {
  const q=ui.search.trim().toLocaleLowerCase(),ids=catalogIds(s);
  return s.papers.filter(p=>!p.archivedAt).filter(p=>ui.shelfMode==='saved'?s.bookmarks.includes(p.id):ui.shelfMode==='notes'?s.notes[p.id]?.text?.trim():ui.shelfMode==='imported'?isImported(p,ids):true).filter(p=>ui.shelfTopic==='全部'||topicMatches(p,ui.shelfTopic)).filter(p=>!q||`${p.title} ${p.originalTitle} ${p.authors} ${p.doi} ${p.topics.join(' ')} ${s.notes[p.id]?.text||''}`.toLocaleLowerCase().includes(q)).sort((a,b)=>addedTime(b)-addedTime(a));
}
function renderShelfResults() {
  const s=state(),found=shelfPapers(s),shown=found.slice(0,ui.shelfLimit);
  return `<p class="shelf-results" aria-live="polite">${found.length} 篇论文${found.length>shown.length?` · 已显示 ${shown.length} 篇`:''}${ui.search ? ` · 搜索“${esc(ui.search)}”` : ''}</p>${found.length ? `<div class="paper-list">${shown.map(p=>listCard(p,'shelf',s)).join('')}</div>${found.length>shown.length?`<div class="shelf-pagination">${button(`再看 ${Math.min(20,found.length-shown.length)} 篇`,'load-more')}<p class="meta">还可以继续加载 ${found.length-shown.length} 篇</p></div>`:''}` : empty('暂时没有找到','试试其他关键词，或把新论文收进来。',button('添加论文','import','primary'),'search')}`;
}
function renderShelf() {
  const topics = [...new Set(['羽流','PINN','神经算子','湍流','颗粒输运',...state().papers.flatMap(p=>p.topics)])];
  return heading('留给下一次深入','找到读过的论文，也找到当时的想法。','', 'YOUR RESEARCH SHELF')+`<label class="search-bar">${icon('search')}<span class="sr-only">搜索论文、DOI 或个人笔记</span><input id="shelf-search" type="search" placeholder="搜索论文、DOI 或我的笔记" value="${esc(ui.search)}" autocomplete="off"></label><div class="shelf-filters"><label><span class="sr-only">书架范围</span><select id="shelf-mode">${[['all','全部论文'],['saved','我的收藏'],['notes','有笔记'],['imported','我的导入']].map(([v,t])=>`<option value="${v}" ${ui.shelfMode===v?'selected':''}>${t}</option>`).join('')}</select></label><label><span class="sr-only">论文主题</span><select id="shelf-topic"><option value="全部">全部主题</option>${topics.map(t=>`<option ${ui.shelfTopic===t?'selected':''}>${esc(t)}</option>`).join('')}</select></label></div><div id="shelf-results">${renderShelfResults()}</div>`;
}
function startQuiz(id, practice=false) {
  const p = paper(id), items = validRecall(p); if (!p) return;
  if (!items.length) { openEditor(id); announce('先补充一个回忆问题和答案。'); return; }
  flushNote(); const repetitions = state().reviews[id]?.repetitions || 0;
  ui.quiz = {id, question:items[repetitions % items.length], revealed:false, graded:false, practice, returnView:ui.view}; ui.paperId=id;
  navigate('quiz',id);
}
function renderQuiz() {
  const q = ui.quiz, p = paper(q?.id); if (!q || !p) return renderReview();
  return `<div class="quiz-container"><button class="text-button back-button" type="button" data-action="quiz-back">${icon('back')}返回</button>${heading('合上答案，想一想',q.practice?'这次是自由练习，不改变复习日期。':'用自己的话说出来，再核对关键点。','', 'A MOMENT TO REMEMBER')}<article class="quiz-card"><div class="paper-meta"><span class="tag">${esc(p.topics[0]||'主动回忆')}</span><span class="meta">${esc(sourceMeta(p))}</span></div><h2 class="quiz-question">${esc(q.question.question)}</h2><p class="think-hint">先在心里回答，或轻声说给自己听。</p>${q.revealed ? `<section class="quiz-answer"><h3 class="section-label">${icon('check')}对照答案</h3><p>${esc(q.question.answer)}</p>${q.question.checkpoints?.length ? `<ul class="checkpoints">${q.question.checkpoints.map(c=>`<li>${esc(c)}</li>`).join('')}</ul>` : ''}</section><div class="rating-row">${button('没想起<small>需要重新学习</small>','grade','rating-button','data-rating="again"')}${button('有印象<small>再巩固一下</small>','grade','rating-button','data-rating="hard"')}${button('能解释<small>下次再检验</small>','grade','rating-button primary','data-rating="good"')}</div>` : button('想好了，翻开答案','reveal','primary block')}</article><p class="quiz-context">来自：${esc(p.title)}</p><p class="quiz-footnote">${q.practice ? '本次自评只帮助你检查理解。要持续记忆，可以在论文页加入复习。' : '按这次真实感受选择。系统会调整下次出现时间，不会把一次自评当成已经掌握。'}</p><button class="text-button" type="button" data-action="read" data-id="${esc(p.id)}">回到解读与来源</button></div>`;
}
function render() {
  renderSnapshot=store.getState();
  try{
    applyTheme(); const nav = navMarkup(); $('#desktop-nav').innerHTML=nav; $('#mobile-nav').innerHTML=nav;
    $('#main').innerHTML = ui.view === 'detail' ? renderDetail() : ui.view === 'quiz' ? renderQuiz() : ui.view === 'review' ? renderReview() : ui.view === 'shelf' ? renderShelf() : renderDiscover();
    updateStorageWarning();
  }finally{renderSnapshot=null;}
}

function openModal(title, content) {
  flushNote(); lastFocus=document.activeElement; $('#modal-title').textContent=title; $('#modal-body').innerHTML=content;
  if (!modal.open) modal.showModal();
}
function closeModal() { ui.importController?.abort(); ui.importController=null; modal.close(); if (lastFocus?.isConnected) lastFocus.focus(); }
modal.addEventListener('cancel', ()=>{ui.importController?.abort();ui.importController=null;});
modal.addEventListener('click', event => { if (event.target === modal) { const r=modal.getBoundingClientRect(); if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom) closeModal(); } });
function importTabs() { return `<div class="dialog-tabs" role="tablist" aria-label="导入方式">${[['doi','论文 DOI'],['text','文字与链接'],['file','学习卡文件']].map(([v,t])=>`<button type="button" role="tab" aria-selected="${ui.importMode===v}" data-action="import-tab" data-mode="${v}">${t}</button>`).join('')}</div>`; }
function openImport(mode='doi') {
  ui.importController?.abort();ui.importController=null;ui.importMode=mode;ui.importDraft=null;
  let body;
  if (mode==='doi') body=`<p class="field-help">填写 DOI，读取论文题名、作者和可用摘要。没有摘要时，会先保存为阅读线索。</p><form id="doi-form"><div class="field"><label for="doi-input">论文 DOI 或 DOI 链接</label><input class="input" id="doi-input" required placeholder="10.1126/sciadv.abn1219" autocomplete="off" spellcheck="false" maxlength="500"></div><button class="button primary block" id="doi-submit" type="submit">查找论文</button><div id="import-error" class="form-error" role="alert"></div><div id="doi-result"></div></form><p class="compact-note" style="margin-top:18px">只在你查询时连接 Crossref。公众号链接可使用“文字与链接”导入，并补充摘要。</p>`;
  else if(mode==='text') body=`<p class="field-help">把论文摘要、公众号中的相关段落或自己的解读放进来。原文会被保留，之后可编辑成学习卡。</p><form id="text-form"><div class="field"><label for="text-title">论文或卡片标题</label><input id="text-title" class="input" required maxlength="300" placeholder="用一个问题，概括这篇论文"></div><div class="field"><label for="text-source">摘要或阅读材料</label><textarea id="text-source" maxlength="120000" rows="6" placeholder="粘贴原文摘要、相关段落或你自己的阅读整理"></textarea><p class="field-help">保留材料摘录，不会自动生成未经核对的 AI 结论。</p></div><div class="field"><label for="text-url">原始链接 <span class="muted">（可选）</span></label><input id="text-url" class="input" type="url" maxlength="3000" placeholder="https://…"></div><div class="field"><label for="text-topic">主题 <span class="muted">（可选）</span></label><input id="text-topic" class="input" maxlength="80" placeholder="例如：深海羽流 / PINN"></div><div id="import-error" class="form-error" role="alert"></div><button class="button primary block" type="submit">收进书架</button></form>`;
  else body=`<div class="notice">可导入研粒备份，或按模板整理的论文学习卡 JSON。资料保留在当前浏览器；恢复时会合并记录。</div><div class="backup-buttons">${button(`${icon('download')}选择 JSON 文件`,'restore','primary')}${button('下载卡片模板','card-template')}</div><p class="compact-note" style="margin-top:18px">支持含 papers 数组的学习卡文件。摘要、结论、回忆题和来源都可以预先整理好。当前版本暂不自动解析 PDF。</p><div id="import-error" class="form-error" role="alert"></div>`;
  openModal('把看到的，留下来',importTabs()+body);
}
function renderImportResult(p, existing=false) {
  const result=$('#doi-result');if(!result)return;
  ui.importDraft=p;
  result.innerHTML=`<div class="import-result"><span class="tag">${existing?'书架中已有这篇论文':esc(p.sourceLabel||'论文信息')}</span><h3>${esc(p.title)}</h3><p>${esc([p.authors,sourceMeta(p)].filter(Boolean).join(' · '))}</p><p>${esc(truncate(p.summary||'暂未取得摘要。可以先收进书架，再补充阅读材料。',260))}</p>${button(existing?'打开已有卡片':'确认，收进书架','save-import','primary block',`style="margin-top:17px" ${existing?'data-existing="true"':''}`)}</div>`;
}
async function handleDoi(event) {
  event.preventDefault(); const input=$('#doi-input').value.trim(), error=$('#import-error'), submit=$('#doi-submit'), doi=normalizeDoi(input);
  error.textContent='';$('#doi-result').innerHTML='';
  if(!doi){error.textContent='请填写有效的 DOI，例如 10.1126/sciadv.abn1219。';return;}
  const existing=state().papers.find(p=>normalizeDoi(p.doi)===doi);if(existing){renderImportResult(existing,true);return;}
  const controller=new AbortController();ui.importController=controller;submit.disabled=true;submit.textContent='正在查找论文…';
  try { const result=await lookupDoi(doi,{signal:controller.signal}); if(!controller.signal.aborted&&modal.open&&ui.importMode==='doi')renderImportResult(result); }
  catch(e){if(!controller.signal.aborted&&modal.open&&ui.importMode==='doi')error.textContent=(e?.message||'查询未完成。')+' 也可以切换到“文字与链接”，直接粘贴摘要。';}
  finally{if(submit.isConnected){submit.disabled=false;submit.textContent='查找论文';}if(ui.importController===controller)ui.importController=null;}
}
function handleText(event) {
  event.preventDefault(); const title=$('#text-title').value.trim(),text=$('#text-source').value.trim(),url=$('#text-url').value.trim(),topic=$('#text-topic').value.trim();
  try {
    if(!text&&!url)throw new Error('请至少粘贴一段材料或填写原始链接。');
    if(url&&!safeUrl(url))throw new Error('原始链接需要以 https:// 或 http:// 开头。');
    const p=text?paperFromText({title,text,url,topic}):validatePaper({title,originalTitle:title,authors:'',year:null,venue:'',doi:'',url,topics:topic?[topic]:['阅读线索'],sourceLevel:'metadata',sourceLabel:'链接线索 · 待补材料',summary:'已保存原始链接。补充摘要或阅读整理后，可以建立学习卡。',problem:'',method:'',result:'',limitations:'尚未获取原文内容。',insight:'',evidence:[],recall:[],isSeed:false});
    const saved=store.upsertPaper(p);closeModal();ui.from='shelf';ui.tab='shelf';navigate('detail',saved.id);announce('已收进书架，可以继续补充学习卡。');
  }catch(e){$('#import-error').textContent=e.message||String(e);updateStorageWarning();}
}
function openEditor(id) {
  const p=paper(id);if(!p)return;const r=validRecall(p)[0]||{question:'',answer:''};
  const field=(label,name,value,area=false,help='')=>`<div class="field"><label for="edit-${name}">${label}</label>${area?`<textarea id="edit-${name}" name="${name}" rows="3" maxlength="20000">${esc(value)}</textarea>`:`<input class="input" id="edit-${name}" name="${name}" value="${esc(value)}" maxlength="${name==='url'?3000:500}">`}${help?`<p class="field-help">${help}</p>`:''}</div>`;
  openModal('整理自己的学习卡',`<p class="field-help">用自己的话整理，保留原文来源。修改后的卡片会标注为“个人编辑”。</p><form id="edit-form" data-id="${esc(id)}">${field('卡片标题','title',p.title)}${field('主题（用逗号分隔）','topics',p.topics.join('，'))}${field('一句话总结 / 材料摘录','summary',p.summary,true)}${field('研究问题','problem',p.problem,true)}${field('采用的方法','method',p.method,true)}${field('关键发现','result',p.result,true)}${field('适用边界 / 尚待确认','limitations',p.limitations,true)}${field('我的研究启发','insight',p.insight,true)}${field('原始链接','url',p.url)}<hr><h3>为自己留一个回忆问题</h3>${field('问题','question',r.question,true)}${field('答案 / 核对要点','answer',r.answer,true,'先写出能从材料中找到依据的答案，再加入复习。')}<div id="edit-error" class="form-error" role="alert"></div><div class="form-actions">${button('取消','close-modal')}<button class="button primary" type="submit">保存学习卡</button></div></form>`);
}
function handleEdit(event) {
  event.preventDefault();const form=event.target,p=paper(form.dataset.id);if(!p)return;
  const value=name=>form.elements[name].value.trim();
  try{
    if(!value('title'))throw new Error('请给学习卡填写一个标题。');
    if(value('url')&&!safeUrl(value('url')))throw new Error('来源链接需要以 https:// 或 http:// 开头。');
    const question=value('question'),answer=value('answer');if(Boolean(question)!==Boolean(answer))throw new Error('回忆问题和答案需要一起填写，也可以暂时都留空。');
    const recall=question?[{question,answer,checkpoints:[]},...validRecall(p).slice(1)]:[];
    store.upsertPaper({...p,title:value('title'),topics:value('topics').split(/[,，、]/).map(s=>s.trim()).filter(Boolean),summary:value('summary'),problem:value('problem'),method:value('method'),result:value('result'),limitations:value('limitations'),insight:value('insight'),url:value('url'),recall,isSeed:false,sourceLabel:p.sourceLabel?.startsWith('个人编辑')?p.sourceLabel:`个人编辑 · ${p.sourceLabel||'阅读材料'}`});
    closeModal();render();announce('学习卡已保存。');
  }catch(e){$('#edit-error').textContent=e.message||String(e);updateStorageWarning();}
}
function openSettings() {
  const s=state();
  openModal('按自己的节奏',`<section class="settings-group"><h3>阅读偏好</h3><div class="two-fields"><div class="field"><label for="setting-goal">每轮发现卡片</label><select id="setting-goal"><option value="3" ${s.settings.dailyGoal===3?'selected':''}>3 张，轻轻开始</option><option value="5" ${s.settings.dailyGoal===5?'selected':''}>5 张，多读一点</option></select></div><div class="field"><label for="setting-theme">外观</label><select id="setting-theme">${[['system','跟随系统'],['light','浅色'],['dark','深色']].map(([v,t])=>`<option value="${v}" ${s.settings.theme===v?'selected':''}>${t}</option>`).join('')}</select></div></div></section><section class="settings-group"><h3>把积累好好保存</h3><p class="compact-note">目前有 ${s.papers.length} 篇论文、${s.bookmarks.length} 篇收藏、${Object.values(s.notes).filter(n=>n.text?.trim()).length} 条笔记。个人收藏、笔记和复习记录保存在当前设备的这个浏览器；微信与系统浏览器的记录可能各自独立。清理浏览器数据前，请先备份。</p><div class="backup-buttons">${button(`${icon('download')}完整备份`,'backup','primary')}${button('恢复备份','restore')}${button('导出笔记','export-notes')}</div><p class="compact-note" style="margin-top:12px">换手机时：在旧设备导出 JSON，再在新设备导入。恢复会合并已有记录。</p></section><section class="settings-group"><h3>论文与内容说明</h3><p class="compact-note">公共论文注明了原始来源和材料范围，摘要导读与仅有书目信息的卡片会分别标注。新导入的文字保留为材料摘录；你可以编辑成自己的问题与答案。当前版本没有自动 AI 全文解读，也不会读取微信收藏。</p><p class="compact-note" style="margin-top:10px">打开网页或回到前台时会检查公共论文库更新；查询 DOI 时连接 Crossref。个人笔记和复习记录不会上传到 GitHub 仓库。</p></section><section class="settings-group"><h3>放到手机桌面</h3><p class="compact-note">可在支持的系统浏览器中使用“添加到主屏幕”。微信内通常需要先选择“在浏览器打开”。离线时可使用已缓存的页面和本机学习记录；完整公共论文库更新和 DOI 查询需要网络。</p></section><div class="meta" style="text-align:center">研粒 · 让发现慢慢生长</div>`);
}
function download(filename,content,type='application/json') {
  const blob=new Blob([content],{type:type+';charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),15000);
}
function backup() {
  flushNote(); let text=store.exportBackup();
  if(ui.pendingNote){const data=JSON.parse(text);data.state.notes[ui.pendingNote.id]={text:ui.pendingNote.text,updatedAt:new Date().toISOString()};text=JSON.stringify(data,null,2);}
  download(`研粒备份-${new Date().toISOString().slice(0,10)}.json`,text);announce('已发起下载。请确认文件已保存，微信内可在系统浏览器操作。',5000);
}
function template() {
  const p={title:'论文学习卡标题',originalTitle:'Original paper title',authors:'作者',year:null,venue:'期刊 / 会议',doi:'',url:'https://example.com/paper',topics:['我的主题'],sourceLevel:'user',sourceLabel:'个人整理',summary:'一句话概括你从材料中读到的内容。',problem:'研究解决什么问题？',method:'采用了什么方法？',result:'关键结果是什么？',limitations:'哪些条件和限制需要保留？',insight:'自己的研究启发，请与原文结论区分。',evidence:[{label:'原文位置',text:'简短证据摘录或定位说明。',url:'https://example.com/paper'}],recall:[{question:'你想在几天后记住什么？',answer:'填写可核对的答案。',checkpoints:[]}],isSeed:false};
  download('研粒学习卡模板.json',JSON.stringify({papers:[p]},null,2));
}
async function restoreFile(file) {
  if(!file)return;
  try{
    if(file.size>8*1024*1024)throw new Error('文件超过 8 MB，请拆分学习卡后重试。');
    const text=await file.text();let parsed;try{parsed=JSON.parse(text);}catch{throw new Error('文件不是有效的 JSON，请选择研粒备份或学习卡模板文件。');}
    if(!parsed||typeof parsed!=='object')throw new Error('文件内容需要是研粒备份对象或论文卡片数组。');
    let payload=text;
    if(Array.isArray(parsed)||(!parsed.format&&Array.isArray(parsed.papers))){const list=Array.isArray(parsed)?parsed:parsed.papers;if(list.length>500)throw new Error('每次最多导入 500 张学习卡。');const validated=list.map(validatePaper);payload=JSON.stringify({format:'yanli-backup',version:1,exportedAt:new Date().toISOString(),state:{version:1,papers:validated,bookmarks:[],reviews:{},notes:{},history:[],settings:state().settings}});}
    const result=store.importBackup(payload);buildDeck();if(modal.open)closeModal();navigate('shelf');announce(`导入完成。书架中现有 ${state().papers.length} 篇论文。`,4500);updateStorageWarning();
  }catch(e){if(modal.open&&$('#import-error'))$('#import-error').textContent=e.message||String(e);else showError(e);}
  finally{$('#restore-file').value='';}
}

document.addEventListener('click',event=>{
  const target=event.target.closest('[data-action]');if(!target||target.disabled)return;const a=target.dataset.action,id=target.dataset.id;
  try{
    if(a==='nav'){navigate(target.dataset.view);}
    else if(a==='topic'){flushNote();ui.topic=target.dataset.topic;buildDeck();navigate('discover');}
    else if(a==='next'){advanceCard();}
    else if(a==='next-group'){buildDeck();navigate('discover');}
    else if(a==='restart-catalog'){buildDeck({repeat:true});navigate('discover');}
    else if(a==='refresh-catalog'){syncCatalog({manual:true});}
    else if(a==='load-more'){ui.shelfLimit+=20;$('#shelf-results').innerHTML=renderShelfResults();}
    else if(a==='previous'){if(ui.index>0){ui.index--;render();}}
    else if(a==='restart'){ui.index=0;render();}
    else if(a==='read'){openPaper(id);}
    else if(a==='back'){navigate(ui.from);}
    else if(a==='bookmark'){flushNote();const added=store.toggleBookmark(id);render();announce(added?'已收藏到书架。':'已取消收藏。');}
    else if(a==='queue'){const p=paper(id);if(!validRecall(p).length){openEditor(id);announce('先补充回忆问题和答案，再加入复习。');}else{store.addReview(id);render();announce('已加入复习，已有复习日期不会重置。');}}
    else if(a==='unqueue'){store.removeReview(id);render();announce('已暂停复习，收藏与笔记仍保留。');}
    else if(a==='mark-read'){store.markRead(id);render();announce('已标记今天读过这篇论文。');}
    else if(a==='quiz'){startQuiz(id,target.dataset.practice==='true');}
    else if(a==='reveal'){if(ui.quiz){ui.quiz.revealed=true;render();}}
    else if(a==='quiz-back'){const v=ui.quiz?.returnView||'review';navigate(v==='quiz'?'review':v,ui.quiz?.id);}
    else if(a==='grade'){const q=ui.quiz;if(!q||!q.revealed||q.graded)return;q.graded=true;try{if(q.practice){const v=q.returnView==='quiz'?'review':q.returnView;navigate(v,q.id);announce('本次练习完成，复习日期未改变。');}else{store.gradeReview(q.id,target.dataset.rating);const due=state().reviews[q.id]?.dueAt;navigate('review');announce(`已记录自评，下次复习：${dateLabel(due)}。`);}}catch(error){q.graded=false;throw error;}}
    else if(a==='edit'){openEditor(id);}
    else if(a==='save-note'){const area=$('#paper-note');if(area)ui.pendingNote={id:area.dataset.paperId,text:area.value};flushNote();if(!store.storageError)announce('笔记已保存。');}
    else if(a==='import'){openImport();}
    else if(a==='import-tab'){openImport(target.dataset.mode);}
    else if(a==='save-import'){if(!ui.importDraft)return;const saved=target.dataset.existing?ui.importDraft:store.upsertPaper(ui.importDraft);closeModal();ui.tab='shelf';ui.from='shelf';navigate('detail',saved.id);announce(target.dataset.existing?'已打开已有卡片。':'论文已收进书架。');}
    else if(a==='close-modal'){closeModal();}
    else if(a==='settings'){openSettings();}
    else if(a==='backup'){backup();}
    else if(a==='restore'){$('#restore-file').click();}
    else if(a==='card-template'){template();}
    else if(a==='export-notes'){flushNote();const snapshot=state();if(ui.pendingNote)snapshot.notes[ui.pendingNote.id]={text:ui.pendingNote.text,updatedAt:new Date().toISOString()};download(`研粒阅读笔记-${new Date().toISOString().slice(0,10)}.md`,exportNotesMarkdown(snapshot),'text/markdown');announce('已发起笔记下载，请确认文件保存成功。');}
    else if(a==='dismiss-tip'){ui.tipDismissed=true;try{sessionStorage.setItem('yanli.tip.dismissed','1');}catch{}render();}
  }catch(error){showError(error);}
});
document.addEventListener('submit',event=>{if(event.target.id==='doi-form')handleDoi(event);else if(event.target.id==='text-form')handleText(event);else if(event.target.id==='edit-form')handleEdit(event);});
document.addEventListener('input',event=>{
  if(event.target.id==='paper-note'){ui.pendingNote={id:event.target.dataset.paperId,text:event.target.value};const label=$('#note-status');if(label)label.textContent='正在保存…';clearTimeout(ui.noteTimer);ui.noteTimer=setTimeout(flushNote,600);}
  if(event.target.id==='shelf-search'){ui.search=event.target.value;ui.shelfLimit=20;$('#shelf-results').innerHTML=renderShelfResults();}
});
document.addEventListener('change',event=>{
  try{
    if(event.target.id==='shelf-mode'){ui.shelfMode=event.target.value;ui.shelfLimit=20;$('#shelf-results').innerHTML=renderShelfResults();}
    if(event.target.id==='shelf-topic'){ui.shelfTopic=event.target.value;ui.shelfLimit=20;$('#shelf-results').innerHTML=renderShelfResults();}
    if(event.target.id==='setting-theme'){store.updateSettings({theme:event.target.value});applyTheme();updateStorageWarning();}
    if(event.target.id==='setting-goal'){store.updateSettings({dailyGoal:Number(event.target.value)});buildDeck();render();announce('下一轮卡片数量已更新。');}
    if(event.target.id==='restore-file'){restoreFile(event.target.files?.[0]);}
  }catch(error){showError(error);}
});
let swipeStart=null;
document.addEventListener('pointerdown',event=>{if(event.target.closest('[data-swipe]')&&!event.target.closest('button,a,input,textarea'))swipeStart={x:event.clientX,y:event.clientY,id:event.pointerId};});
document.addEventListener('pointerup',event=>{if(!swipeStart||event.pointerId!==swipeStart.id)return;const dx=event.clientX-swipeStart.x,dy=event.clientY-swipeStart.y;swipeStart=null;if(ui.view==='discover'&&Math.abs(dx)>70&&Math.abs(dy)<65){if(dx<0)advanceCard();else if(dx>0&&ui.index>0){ui.index--;render();}}});
document.addEventListener('pointercancel',()=>{swipeStart=null;});
document.querySelector('.brand').addEventListener('click',event=>{event.preventDefault();navigate('discover');});
window.addEventListener('beforeunload',event=>{if(!flushNote()){event.preventDefault();event.returnValue='';}});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flushNote();else if(document.visibilityState==='visible')syncCatalog();});
window.addEventListener('storage',event=>{if(event.key==='yanli.v1')announce('另一个标签页更新了记录。刷新此页面后可查看最新内容。',6000);});
buildDeck();render();syncCatalog();
