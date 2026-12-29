(function(){
'use strict';
var App = window.App;

/* ---------- DOM ---------- */
function el(tag, props){
  var n = document.createElement(tag), i, k;
  if (props) for (k in props){
    if (props[k] == null || props[k] === false) continue;
    if (k === 'text') n.textContent = props[k];
    else if (k === 'cls') n.className = props[k];
    else if (k.slice(0,2) === 'on') n.addEventListener(k.slice(2), props[k]);
    else n.setAttribute(k, props[k] === true ? '' : props[k]);
  }
  for (i = 2; i < arguments.length; i++){
    var c = arguments[i];
    if (c == null || c === false) continue;
    (Array.isArray(c) ? c : [c]).forEach(function(x){ if (x) n.append(x); });
  }
  return n;
}
function list(items){ return el('ul', {cls:'bul'}, items.map(function(t){ return el('li', {text:t}); })); }
function $(id){ return document.getElementById(id); }

/* ---------- dates (local) ---------- */
var MONTHS = ['січня','лютого','березня','квітня','травня','червня','липня','серпня','вересня','жовтня','листопада','грудня'];
var WEEK = ['нд','пн','вт','ср','чт','пт','сб'];
function pad(n){ return (n < 10 ? '0' : '') + n; }
function iso(d){ return d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate()); }
function parts(s){ return s.split('-').map(Number); }
function dayNum(s){ var p = parts(s); return Date.UTC(p[0], p[1]-1, p[2]) / 864e5; }
function human(s){ var p = parts(s); return p[2] + ' ' + MONTHS[p[1]-1]; }
function weekday(s){ var p = parts(s); return WEEK[new Date(p[0], p[1]-1, p[2]).getDay()]; }
function plural(n, a, b, c){
  var m = n % 10, h = n % 100;
  return (m === 1 && h !== 11) ? a : (m >= 2 && m <= 4 && (h < 12 || h > 14)) ? b : c;
}

/* ---------- store: one document per item ---------- */
var db = null, docs = {}, resolveReady, U = {};
var ready = new Promise(function(r){ resolveReady = r; });
var LS = 'rob:p:';

function localGet(path){
  try { var v = localStorage.getItem(LS + path); return v ? JSON.parse(v) : null; } catch(e){ return null; }
}
function localSet(path, data){
  try { localStorage.setItem(LS + path, JSON.stringify(data)); return true; } catch(e){ return false; }
}
function ref(path){
  var p = path.split('/');
  return typeof db.doc === 'function' ? db.doc(path) : db.collection(p[0]).doc(p[1]);
}
function note(t){ $('savenote').textContent = t; }
var SAVE_FAIL = 'Не збереглося. Зміна лишилась на цьому пристрої.';
function pendingSet(path, patch){
  if (Object.keys(patch).length) localSet('pending:' + path, patch);
  else { try { localStorage.removeItem(LS + 'pending:' + path); } catch(e){} }
}
/* changes that did not reach the database before the page was closed */
function resendPending(){
  var list = [];
  try {
    for (var i = 0; i < localStorage.length; i++){
      var k = localStorage.key(i);
      if (k.indexOf(LS + 'pending:') === 0) list.push(k.slice((LS + 'pending:').length));
    }
  } catch(e){}
  list.forEach(function(path){ var p = localGet('pending:' + path); if (p) save(path, p); });
}
addEventListener('online', function(){ Object.keys(docs).forEach(function(p){ if (Object.keys(docs[p].patch).length) flushDoc(p, docs[p]); }); });

/* data = last known from the store, patch = own changes not saved yet */
var COLS = {}, READ_FAIL = 'Не вдалося прочитати збережене. Онови сторінку.';
function view(d){ return Object.assign({}, d.data, d.patch); }
function emit(d){ var v = view(d); d.subs.forEach(function(fn){ fn(v); }); }
function col(name){
  if (COLS[name]) return COLS[name];
  return COLS[name] = ready.then(function(){
    return new Promise(function(done){
      try {
        db.collection(name).onSnapshot(function(q){
          q.docs.forEach(function(snap){
            var path = name + '/' + snap.id, d = docs[path] || (docs[path] = {data:{}, patch:{}, subs:[], busy:false});
            d.data = snap.data() || {};
            emit(d);
          });
          changed(name);
          if (!(q.metadata && q.metadata.fromCache)) done();
        }, function(){ note(READ_FAIL); });
      } catch(e){ note(READ_FAIL); }
    });
  });
}
function entry(path){
  var d = docs[path];
  if (!d) d = docs[path] = {data:{}, patch:{}, subs:[], busy:false};
  if (!d.open){
    d.open = true;
    col(path.split('/')[0]);
  }
  return d;
}
var scope = null, WATCH = {};
function watch(name, fn){ (WATCH[name] = WATCH[name] || []).push(fn); }
function changed(name){ (WATCH[name] || []).forEach(function(f){ f(); }); }
function bind(path, fn){
  var d = entry(path); d.subs.push(fn);
  if (scope) scope.push(function(){ var i = d.subs.indexOf(fn); if (i > -1) d.subs.splice(i, 1); });
  fn(view(d));
}
/* full replace of one document, with a result the caller can wait for */
function write(path, full){
  var name = path.split('/')[0];
  return col(name).then(function(){
    return ref(path).set(full);
  }).then(function(){
    var d = docs[path] || (docs[path] = {data:{}, patch:{}, subs:[], busy:false});
    d.data = full;
    emit(d);
    changed(name);
  });
}
function save(path, patch){
  var d = entry(path);
  Object.assign(d.patch, patch);
  pendingSet(path, d.patch);
  emit(d);
  flushDoc(path, d);
}
function flushDoc(path, d){
  if (d.busy) return;
  d.busy = true;
  var sent;
  col(path.split('/')[0]).then(function(){
    var full = view(d);
    sent = Object.assign({}, d.patch);
    return ref(path).set(full).then(function(){ note(''); return full; });
  }).then(function(full){
    d.data = full;
    Object.keys(sent).forEach(function(k){ if (d.patch[k] === sent[k]) delete d.patch[k]; });
    d.busy = false;
    pendingSet(path, d.patch);
    if (Object.keys(d.patch).length) flushDoc(path, d);
  }).catch(function(){ d.busy = false; note(SAVE_FAIL); });
}
function initStore(api){
  db = api;
  resolveReady();
}

/* ---------- controls ---------- */
var STATUS = ['не почато','знято','змонтовано','опубліковано'];
var TYPES = {reel:'Рілс', carousel:'Карусель', story:'Сторіз'};
var GOLD_END = '';
var FLUSH = [];

function flushAll(){ FLUSH.slice().forEach(function(f){ f(); }); }
addEventListener('pagehide', flushAll);
document.addEventListener('visibilitychange', function(){ if (document.hidden) flushAll(); });

/* redraw a part of the page: drop old subscriptions, keep opened blocks, wait if the user is typing there */
function draw(box, fn){
  var act = document.activeElement;
  if (box.contains(act) && /^(TEXTAREA|INPUT|SELECT)$/.test(act.tagName) && act.type !== 'checkbox'){
    box._next = fn;
    if (!box._wait){
      box._wait = true;
      act.addEventListener('blur', function(){ setTimeout(function(){ box._wait = false; draw(box, box._next); }, 250); }, {once:true});
    }
    return;
  }
  var open = {};
  box.querySelectorAll('details[data-k]').forEach(function(d){ open[d.getAttribute('data-k')] = d.open; });
  (box._off || []).forEach(function(f){ f(); });
  var prev = scope;
  scope = box._off = [];
  var frag = fn();
  scope = prev;
  box.replaceChildren.apply(box, [].concat(frag).filter(Boolean));
  box.querySelectorAll('details[data-k]').forEach(function(d){ var k = d.getAttribute('data-k'); if (k in open) d.open = open[k]; });
}
function details(key, title, content, cls){
  return el('details', {'data-k':key, cls:cls}, el('summary', {text:title}), content);
}
function btn(text, fn, cls){ return el('button', {type:'button', cls:cls, text:text, onclick:fn}); }

function copyBtn(label, text, target){
  var msg = el('span', {cls:'msg', role:'status'});
  var timer;
  var b = btn(label, function(){
    function ok(){ say('Скопійовано'); }
    function fail(){
      say('Не вийшло. Виділи текст і скопіюй вручну.');
      if (target){ var r = document.createRange(); r.selectNodeContents(target); var s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    }
    try { navigator.clipboard.writeText(text).then(ok, fail); } catch(e){ fail(); }
  });
  function say(t){ msg.textContent = t; clearTimeout(timer); timer = setTimeout(function(){ msg.textContent = ''; }, 4000); }
  return [b, msg];
}

function segmented(path, key, options, def, label, cls){
  var buttons = options.map(function(o){
    return el('button', {type:'button', role:'radio', text:o[1], onclick:function(){ var p = {}; p[key] = o[0]; save(path, p); }});
  });
  var box = el('div', {cls:'seg' + (cls ? ' ' + cls : ''), role:'radiogroup', 'aria-label':label}, buttons);
  bind(path, function(data){
    var v = data[key] === undefined ? def : data[key];
    options.forEach(function(o, i){ buttons[i].setAttribute('aria-checked', String(o[0] === v)); });
  });
  return box;
}
function checkbox(path, key, text){
  var input = el('input', {type:'checkbox', onchange:function(){ var p = {}; p[key] = input.checked; save(path, p); }});
  bind(path, function(data){ input.checked = !!data[key]; });
  return el('label', {cls:'check'}, input, el('span', {text:text}));
}

/* text field that never overwrites what is being typed */
function field(path, key, label, props, multiline){
  var input = el(multiline ? 'textarea' : 'input', props || {});
  var dirty = false, timer;
  function flush(){
    if (!dirty) return;
    clearTimeout(timer); dirty = false;
    var p = {}; p[key] = input.value; save(path, p);
  }
  input.addEventListener('input', function(){ dirty = true; clearTimeout(timer); timer = setTimeout(flush, 700); });
  input.addEventListener('blur', flush);
  FLUSH.push(flush);
  if (scope) scope.push(function(){ flush(); FLUSH.splice(FLUSH.indexOf(flush), 1); });
  bind(path, function(data){
    if (dirty || document.activeElement === input) return;
    var v = data[key] == null ? '' : String(data[key]);
    if (input.value !== v) input.value = v;
  });
  return el('label', {cls:'field'}, el('span', {text:label}), input);
}

/* ---------- content documents: cards/<id> and docs/<id> ---------- */
var P;
/*map*/
function str(v){ return typeof v === 'string' ? v : v == null ? '' : String(v); }
function strs(v){ return Array.isArray(v) ? v.map(str) : []; }
function objs(v, keys){
  return (Array.isArray(v) ? v : []).map(function(o){
    var r = {};
    keys.forEach(function(k){ r[k] = k === 'choice' ? !!(o && o[k]) : str(o && o[k]); });
    return r;
  });
}
var TEXT_KEYS = ['date','time','type','format','title','hook','note','reminder','lead','caption','final','action','stop','photosTitle','choiceTitle','choiceHint','countTitle'];
var LIST_KEYS = ['bones','slides','stories','shots','howto','count','countNote','photos','after'];
var OBJ_KEYS = {script:['when','frame','voice','screen','choice'], options:['id','label','text'], verify:['id','text'], checks:['id','text'], comments:['when','text']};
function normCard(c){
  c = c || {};
  var r = {};
  TEXT_KEYS.forEach(function(k){ r[k] = str(c[k]); });
  LIST_KEYS.forEach(function(k){ r[k] = strs(c[k]); });
  Object.keys(OBJ_KEYS).forEach(function(k){ r[k] = objs(c[k], OBJ_KEYS[k]); });
  ['peak','spare','keep','archived'].forEach(function(k){ r[k] = !!c[k]; });
  r.order = Number(c.order) || 0;
  if (!TYPE_IDS[r.type]) r.type = 'reel';
  return r;
}
var TYPE_IDS = {reel:1, carousel:1, story:1};
function fromDay(day, i){
  var s = day.script || {}, ch = s.choice || {};
  return normCard({
    date:day.date, time:day.time, type:day.type, format:day.format, title:day.title, hook:day.hook,
    note:day.note, reminder:day.reminder, final:day.final, action:day.action, stop:day.stop,
    peak:day.peak, spare:day.spare, keep:day.keep, order:(i + 1) * 10,
    bones:day.bones, shots:day.frames, stories:day.story ? [day.story] : [],
    lead:s.lead, howto:s.howto, script:s.scenes, slides:s.slides, caption:s.caption,
    choiceTitle:ch.title, choiceHint:ch.hint, options:ch.options,
    countTitle:s.countTitle, count:s.count, countNote:s.countNote,
    verify:s.verify, photosTitle:s.photosTitle, photos:s.photos,
    checks:(s.checks || []).map(function(t, n){ return {id:day.id + '-check-' + n, text:t}; }),
    after:s.after, comments:s.comments
  });
}
/*endmap*/
function normDoc(d){
  d = d || {};
  if (d.items && (d.kind === 'month' || d.month != null))
    return {kind:'month', month:str(d.month), from:str(d.from), goal:str(d.goal), note:str(d.note), extra:str(d.extra), items:objs(d.items, ['when','what'])};
  return {kind:'shoot', title:str(d.title), date:str(d.date), dateTo:str(d.dateTo), note:str(d.note), items:objs(d.items, ['id','text'])};
}
/* stable comparison: the database may reorder keys */
function canon(v){
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function(k){ return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
function copy(v){ return JSON.parse(JSON.stringify(v)); }
function norm(path, v){ return path.indexOf('cards/') === 0 ? normCard(v) : normDoc(v); }
var PLAN = {};  /* read-only base from plan.json: path -> content */
function has(o){ return o && Object.keys(o).length > 0; }
function content(path){
  var d = docs[path];
  if (d && has(d.data)) return norm(path, view(d));
  return PLAN[path] ? copy(PLAN[path]) : null;
}
function allCards(){
  var paths = {};
  Object.keys(PLAN).concat(Object.keys(docs)).forEach(function(p){ if (p.indexOf('cards/') === 0) paths[p] = 1; });
  return Object.keys(paths).map(function(p){
    var c = content(p);
    if (c) c.id = p.slice(6);
    return c;
  }).filter(Boolean).sort(function(a, b){
    return a.date.localeCompare(b.date) || a.order - b.order || a.id.localeCompare(b.id);
  });
}
function liveCards(){ return allCards().filter(function(c){ return !c.archived; }); }
function newId(prefix){ return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

function fresh(path){
  var name = path.split('/')[0];
  return col(name).then(function(){
    if (typeof ref(path).get === 'function'){
      return ref(path).get().then(function(snap){
        return snap.exists ? norm(path, snap.data()) : (PLAN[path] ? copy(PLAN[path]) : null);
      });
    }
    return content(path);
  });
}
var MAX_BYTES = 60000;
/* save a full document; the previous content goes to history first.
   base = what the user started from; resolves {conflict} if someone changed it meanwhile */
function commit(path, next, base){
  var id = path.split('/')[1], make = next;
  return fresh(path).then(function(cur){
    next = norm(path, typeof make === 'function' ? make(cur) : make);
    if (base && cur && canon(cur) !== canon(base) && canon(cur) !== canon(next)) return {conflict:cur};
    if (cur && canon(cur) === canon(next)) return {ok:true};
    if (new Blob([JSON.stringify(next)]).size > MAX_BYTES) throw new Error('big');
    var at = Date.now();
    var hist = cur ? write('history/' + id + '-' + at, {cardId:id, at:at, card:cur}) : Promise.resolve();
    return hist.then(function(){ return write(path, next); }).then(function(){ prune(id); return {ok:true}; });
  });
}
function errorText(e){
  return e && e.message === 'big' ? 'Текст завеликий для однієї картки. Скороти його.' : 'Не збереглося. Перевір інтернет і натисни ще раз.';
}
function versions(id){
  return Object.keys(docs).filter(function(p){ return p.indexOf('history/') === 0 && docs[p].data.cardId === id; })
    .map(function(p){ return {path:p, at:docs[p].data.at, card:docs[p].data.card}; })
    .sort(function(a, b){ return b.at - a.at; });
}
function prune(id){
  versions(id).slice(20).forEach(function(v){
    ref(v.path).delete().catch(function(){});
    delete docs[v.path];
  });
}
function quick(card, patch, say){
  var path = 'cards/' + card.id;
  return commit(path, function(cur){ return Object.assign({}, cur, patch); }).then(function(){ note(say || ''); }, function(e){ note(errorText(e)); });
}

/* ---------- card view ---------- */
function reelLinks(cardId){
  return Object.keys(docs).filter(function(p){ return p.indexOf('reelmeta/') === 0 && docs[p].data.cardId === cardId; }).map(function(p){
    var id = p.slice(9);
    return el('p', {style:'margin-top:10px'}, el('a', {cls:'btn', href:'montazh.html#' + encodeURIComponent(id), text:'Рілс у монтажі'}));
  });
}
function part(title, body){ return el('div', null, el('p', {cls:'dt', text:title}), body); }
function sub(title, body){ return el('div', null, el('h3', {text:title}), body); }
function copyable(text, label){
  var t = el('p', {cls:'pre', text:text});
  return [t, el('div', {cls:'row'}, copyBtn(label, text, t))];
}
function nonEmpty(a){ return a.filter(function(x){ return x.trim(); }); }
function texts(a){ return a.filter(function(x){ return x.text.trim(); }); }
function choiceBlock(c){
  var path = 'posts/' + c.id;
  var buttons = c.options.map(function(o){
    return el('button', {type:'button', role:'radio', cls:'option', onclick:function(){ save(path, {feeling:o.id}); }},
      el('b', {text:o.label}), el('span', {text:o.text}));
  });
  bind(path, function(data){
    c.options.forEach(function(o, i){ buttons[i].setAttribute('aria-checked', String(data.feeling === o.id)); });
  });
  return sub(c.choiceTitle || 'Обери варіант', el('div', null, el('p', {cls:'small muted', text:c.choiceHint}),
    el('div', {role:'radiogroup', 'aria-label':c.choiceTitle || 'Варіанти'}, buttons),
    field('notes/' + c.id + '-words', 'text', 'Своїми словами', {rows:3, maxlength:2000}, true)));
}
function scriptBlock(c){
  var box = el('div', {cls:'script'});
  if (c.lead) box.append(el('p', {cls:'muted small', text:c.lead}));
  if (c.count.length) box.append(sub(c.countTitle || 'Спершу порахуй', el('div', null,
    el('ol', {cls:'bul'}, c.count.map(function(t){ return el('li', {text:t}); })),
    c.countNote.map(function(t){ return el('p', {cls:'small muted', style:'margin-top:8px', text:t}); }))));
  if (c.howto.length) box.append(sub('Як знімати', list(c.howto)));
  if (c.script.length){
    var voice = nonEmpty(c.script.filter(function(x){ return !x.choice; }).map(function(x){ return x.voice; })).join('\n');
    box.append(sub(c.script[0].when ? 'Сценарій по секундах' : 'Сценарій по кадрах', el('div', null,
      el('ul', {cls:'plain'}, c.script.map(function(s){
        return el('li', null,
          el('p', {cls:'small muted', text:nonEmpty([s.when, s.frame]).join(' · ')}),
          s.choice ? el('p', {cls:'voice need', text:'Твої відчуття: обери варіант нижче і скажи своїми словами'}) : el('p', {cls:'voice pre', text:s.voice}),
          s.screen ? el('p', {cls:'small muted', text:'Напис: ' + s.screen}) : null);
      })),
      voice ? el('div', {cls:'row'}, copyBtn(c.options.length ? 'Скопіювати слова без відчуттів' : 'Скопіювати слова', voice)) : null)));
  }
  if (c.options.length) box.append(choiceBlock(c));
  if (c.slides.length) box.append(sub('Слайди', el('div', null,
    el('ol', {cls:'bul'}, c.slides.map(function(t){ return el('li', {cls:'pre', text:t}); })),
    el('div', {cls:'row'}, copyBtn('Скопіювати текст слайдів', c.slides.join('\n\n'))))));
  if (texts(c.verify).length) box.append(sub('Перевір ці місця', el('div', null, texts(c.verify).map(function(v){
    return checkbox('notes/' + v.id, 'done', v.text); }))));
  if (c.photos.length) box.append(sub(c.photosTitle || 'Фото', list(c.photos)));
  if (c.caption) box.append(sub('Підпис під постом', el('div', null, copyable(c.caption, 'Скопіювати підпис'))));
  if (texts(c.checks).length) box.append(sub('Перед публікацією', el('div', null, texts(c.checks).map(function(v){
    return checkbox('notes/' + v.id, 'done', v.text); }))));
  if (c.after.length) box.append(sub('Після публікації', list(c.after)));
  if (c.comments.length) box.append(sub('Якщо напишуть у коментарях', el('ul', {cls:'plain'}, c.comments.map(function(m){
    return el('li', null, el('p', {cls:'small muted', text:m.when}), copyable(m.text, 'Скопіювати відповідь')); }))));
  return box.childNodes.length ? details(c.id + '-script', 'Сценарій і тексти', box, 'scriptbox') : null;
}
function dayDetails(c){
  var d = el('div', {cls:'dl'});
  if (c.bones.length) d.append(part(c.type === 'carousel' ? 'Слайди' : 'Кістяк', list(c.bones)));
  if (c.shots.length) d.append(part(c.type === 'carousel' ? 'Фото' : 'Кадри', list(c.shots)));
  if (c.final) d.append(part('Фінал', el('p', {cls:'pre', text:c.final})));
  if (c.action) d.append(part('Що має зробити глядач', el('p', {text:c.action})));
  if (c.stop) d.append(part('Стоп', el('p', {cls:'stop pre', text:c.stop})));
  return d;
}
function storyBlock(c){
  return el('div', null, c.stories.map(function(t){ return el('p', {cls:'pre', text:t}); }),
    checkbox('posts/' + c.id, 'story', 'Сторіз виставлено, 2–4 кадри'));
}
function statusControl(c){
  return segmented('posts/' + c.id, 'status', STATUS.map(function(s, i){ return [i, s]; }), 0, 'Статус: ' + c.title);
}

/* "what to change": written here, read and answered in chat */
function requestBlock(c){
  var path = 'requests/' + c.id, key = LS + 'req:' + c.id;
  var input = el('textarea', {rows:2, maxlength:2000, 'aria-label':'Що змінити'});
  try { input.value = localStorage.getItem(key) || ''; } catch(e){}
  input.addEventListener('input', function(){ try { localStorage.setItem(key, input.value); } catch(e){} });
  var state = el('p', {cls:'reqstate', role:'status'}), asked = el('p', {cls:'small muted pre'}), answer = el('p', {cls:'pre'});
  bind(path, function(d){
    state.textContent = d.status === 'new' ? 'Чекає' : d.status === 'done' ? 'Зроблено' : '';
    asked.textContent = d.text ? 'Твоє прохання: ' + d.text : '';
    answer.textContent = d.status === 'done' && d.answer ? 'Відповідь: ' + d.answer : '';
  });
  var send = btn('Записати', function(){
    var t = input.value.trim();
    if (!t){ input.focus(); return; }
    save(path, {text:t, status:'new', answer:''});
    input.value = '';
    try { localStorage.removeItem(key); } catch(e){}
  });
  return el('div', {cls:'request'}, el('h3', {text:'Що змінити'}), state, asked, answer, input,
    el('div', {cls:'row', style:'margin-top:8px'}, send),
    el('p', {cls:'small muted', text:U.askHint}));
}

function historyBlock(c){
  var box = el('div');
  function render(){
    var v = versions(c.id).slice(0, 10);
    box.replaceChildren();
    if (!v.length) box.append(el('p', {cls:'small muted', text:'Попередніх версій ще немає.'}));
    v.forEach(function(x){
      var d = new Date(x.at), old = normCard(x.card);
      box.append(el('div', {cls:'version'},
        el('p', {cls:'small muted', text:d.getDate() + ' ' + MONTHS[d.getMonth()] + ', ' + pad(d.getHours()) + ':' + pad(d.getMinutes())}),
        el('p', {text:old.hook || old.title}),
        el('details', null, el('summary', {text:'Увесь текст'}), el('p', {cls:'small pre', text:FIELDS.map(function(f){ return old[f.k] && canon(old[f.k]) !== '[]' ? f.label + ': ' + plain(old[f.k]) : ''; }).filter(Boolean).join('\n\n')})),
        btn('Повернути цю', function(){ quick(c, old, 'Повернув попередню версію.'); })));
    });
  }
  var det = details(c.id + '-history', 'Повернути попередню версію', box);
  var loaded = false;
  function load(){
    if (!det.open || loaded) return;
    loaded = true;
    box.textContent = 'Завантажую…';
    col('history').then(render);
  }
  det.addEventListener('toggle', load);
  return det;
}

function cardActions(c){
  var date = el('input', {type:'date', value:c.date, min:U.dateMin, max:U.dateMax, 'aria-label':'Нова дата'});
  return el('div', {cls:'actions'},
    el('div', {cls:'row'},
      btn('Редагувати', function(){ openEditor('cards/' + c.id); }, 'primary'),
      btn('Дублювати', function(){ duplicate(c); })),
    details(c.id + '-move', 'Перенести або прибрати', el('div', null,
      el('div', {cls:'move'}, date, btn('Перенести', function(){
        if (date.value) quick(c, {date:date.value, order:Date.now() / 1000 | 0}, 'Перенесено на ' + human(date.value) + '.');
        else date.focus();
      })),
      el('div', {cls:'row'},
        c.date ? btn('В ідеї без дати', function(){ quick(c, {date:''}, 'Тепер в «Ідеях».'); }) : null,
        c.archived ? btn('Дістати з архіву', function(){ quick(c, {archived:false}, 'Повернув з архіву.'); })
                   : btn('В архів', function(){ quick(c, {archived:true}, 'В архіві. Він унизу екрана «Ідеї».'); })))),
    historyBlock(c));
}
function duplicate(c){
  var id = newId('c-');
  var n = copy(content('cards/' + c.id));
  n.title = (n.title || n.hook) + ' (копія)';
  n.order = Date.now() / 1000 | 0;
  n.peak = false;
  ['checks','verify'].forEach(function(k){ n[k] = n[k].map(function(x, i){ return {id:id + '-' + k + i, text:x.text}; }); });
  commit('cards/' + id, n).then(function(){ note('Копію створено.'); }, function(e){ note(errorText(e)); });
}

function cardNode(c, storyOnly){
  var label = el('span', {cls:'status-label'}), badge = el('span', {cls:'badge'});
  bind('posts/' + c.id, function(data){
    var s = data.status || 0;
    label.textContent = STATUS[s] || STATUS[0]; label.setAttribute('data-s', s);
  });
  bind('requests/' + c.id, function(d){
    badge.textContent = d.status === 'new' ? 'прохання чекає' : d.status === 'done' ? 'прохання зроблено' : '';
  });
  var tags = nonEmpty([c.time, c.format || TYPES[c.type]]);
  if (c.peak) tags.push('пік');
  if (c.spare) tags.push('запасний');
  if (c.keep && !c.spare) tags.push('не прибирати');
  if (c.archived) tags.push('в архіві');

  var body = el('div', {cls:'body'});
  if (storyOnly){
    body.append(el('div', {cls:'dl'}, part('Сторіз цього дня', storyBlock(c))));
  } else {
    var hook = el('p', {cls:'hook', text:c.hook});
    body.append(hook, el('div', {cls:'row'}, copyBtn('Скопіювати хук', c.hook, hook)));
    [scriptBlock(c), dayDetails(c)].forEach(function(n){ if (n) body.append(n); });
    body.append(el('div', {cls:'dl'}, part('Статус', statusControl(c)),
      c.stories.length ? part('Сторіз цього дня', storyBlock(c)) : null));
  }
  if (c.note) body.append(el('p', {cls:'small muted pre', text:c.note}));
  reelLinks(c.id).forEach(function(n){ body.append(n); });
  body.append(requestBlock(c), cardActions(c));

  return el('article', {cls:'day' + (c.peak ? ' peak' : '') + (c.spare ? ' spare' : ''), id:'card-' + c.id},
    el('details', {'data-k':c.id},
      el('summary', null,
        el('span', {cls:'date', text:c.date ? String(parts(c.date)[2]) : ''},
          el('small', {text:c.date ? weekday(c.date) + ', ' + MONTHS[parts(c.date)[1]-1].slice(0,3) : 'без дати'})),
        el('span', {cls:'head'},
          el('strong', {text:storyOnly ? c.stories.join(' ') : c.title || c.hook || 'Без назви'}),
          el('span', {cls:'meta', text:storyOnly ? 'Сторіз' : tags.join(' · ')}),
          storyOnly ? null : label, badge)),
      body));
}

/* ---------- editor ---------- */
var FIELDS = [
  {k:'title', label:'Назва'}, {k:'date', label:'Дата', kind:'date'}, {k:'time', label:'Час'},
  {k:'type', label:'Тип', kind:'type'}, {k:'format', label:'Формат (підпис на картці)'},
  {k:'peak', label:'Пік тижня', kind:'bool'}, {k:'spare', label:'Запасна', kind:'bool'}, {k:'keep', label:'Не прибирати', kind:'bool'},
  {k:'hook', label:'Хук', kind:'area'},
  {k:'script', label:'Сценарій по кадрах', one:'кадр', kind:'objs', cols:[['when','Секунди'],['frame','Кадр'],['voice','Слова'],['screen','Напис на екрані']]},
  {k:'slides', label:'Слайди', one:'слайд', kind:'list', count:true},
  {k:'caption', label:'Підпис під постом', kind:'area', count:2200},
  {k:'bones', label:'Кістяк', one:'тезу', kind:'list'},
  {k:'shots', label:'Кадри й фото, які зняти', one:'кадр', kind:'list'},
  {k:'final', label:'Фінал', kind:'area'},
  {k:'stop', label:'Стоп', kind:'area'},
  {k:'stories', label:'Сторіз', one:'сторіз', kind:'list'},
  {k:'comments', label:'Відповіді на коментарі', one:'відповідь', kind:'objs', cols:[['when','Що напишуть'],['text','Відповідь']]},
  {k:'action', label:'Що має зробити глядач', kind:'area', more:true},
  {k:'note', label:'Примітка', kind:'area', more:true},
  {k:'reminder', label:'Нагадування в день публікації', kind:'area', more:true},
  {k:'lead', label:'Коротко про ролик', kind:'area', more:true},
  {k:'howto', label:'Як знімати', one:'крок', kind:'list', more:true},
  {k:'choiceTitle', label:'Заголовок вибору', more:true},
  {k:'choiceHint', label:'Підказка до вибору', kind:'area', more:true},
  {k:'options', label:'Варіанти на вибір', one:'варіант', kind:'objs', cols:[['label','Літера'],['text','Варіант']], more:true},
  {k:'countTitle', label:'Заголовок підрахунку', more:true},
  {k:'count', label:'Кроки підрахунку', one:'крок', kind:'list', more:true},
  {k:'countNote', label:'Пояснення до підрахунку', one:'абзац', kind:'list', more:true},
  {k:'verify', label:'Перевірити', one:'пункт', kind:'objs', cols:[['text','Пункт']], more:true},
  {k:'checks', label:'Перед публікацією', one:'пункт', kind:'objs', cols:[['text','Пункт']], more:true},
  {k:'photosTitle', label:'Заголовок списку фото', more:true},
  {k:'photos', label:'Яке фото куди', one:'рядок', kind:'list', more:true},
  {k:'after', label:'Після публікації', one:'крок', kind:'list', more:true}
];
var DOC_FIELDS = {
  month:[{k:'month', label:'Місяць'}, {k:'goal', label:'Мета', kind:'area'}, {k:'note', label:'Важливо', kind:'area'},
    {k:'items', label:'Що публікуєш', one:'рядок', kind:'objs', cols:[['when','Коли'],['what','Що']]}, {k:'extra', label:'Ще', kind:'area'}],
  shoot:[{k:'title', label:'Назва блоку'}, {k:'date', label:'Дата', kind:'date'}, {k:'note', label:'Примітка', kind:'area'},
    {k:'items', label:'Що зняти', one:'пункт', kind:'objs', cols:[['text','Пункт']]}]
};
function plain(v){
  if (Array.isArray(v)) return v.map(function(x){ return typeof x === 'string' ? x : nonEmpty([x.when, x.frame, x.voice, x.screen, x.label, x.text, x.what].map(str)).join(' · '); }).join('\n');
  return typeof v === 'boolean' ? (v ? 'так' : 'ні') : str(v);
}

var editing = null;
var DRAFT = LS + 'draft';
function fieldsFor(path, doc){ return path.indexOf('cards/') === 0 ? FIELDS : DOC_FIELDS[doc.kind]; }
function keepDraft(){
  if (!editing) return;
  try { localStorage.setItem(DRAFT, JSON.stringify({path:editing.path, base:editing.base, draft:editing.draft})); } catch(e){}
}
function dropDraft(){ try { localStorage.removeItem(DRAFT); } catch(e){} }
function readDraft(){ try { return JSON.parse(localStorage.getItem(DRAFT)); } catch(e){ return null; } }
function dirty(){ return editing && canon(editing.draft) !== canon(editing.base); }

function grow(t){ t.style.height = 'auto'; t.style.height = (t.scrollHeight + 2) + 'px'; }
function input(value, onset, o){
  o = o || {};
  var one = o.type === 'date';
  var n = el(one ? 'input' : 'textarea', {type:one ? 'date' : null, rows:one ? null : 1, maxlength:one ? null : 4000, 'aria-label':o.label, cls:one ? null : 'grow'});
  n.value = value;
  var count = o.count ? el('p', {cls:'counter'}) : null;
  function upd(){
    if (!count) return;
    var len = n.value.length;
    count.textContent = len + ' ' + plural(len, 'знак', 'знаки', 'знаків') + (o.count > 1 ? ' з ' + o.count : '');
    count.classList.toggle('over', o.count > 1 && len > o.count);
  }
  n.addEventListener('input', function(){ onset(n.value); if (!one) grow(n); upd(); keepDraft(); });
  upd();
  return count ? [n, count] : n;
}
function listEditor(f, draft){
  var box = el('div');
  var isObj = f.kind === 'objs';
  function blank(){
    if (!isObj) return '';
    var o = {};
    OBJ_KEYS[f.k] ? OBJ_KEYS[f.k].forEach(function(k){ o[k] = ''; }) : f.cols.forEach(function(c){ o[c[0]] = ''; });
    if (f.k === 'script') o.choice = false;
    if (f.k === 'checks' || f.k === 'verify' || (f.k === 'items' && f.cols.length === 1)) o.id = newId('x-');
    if (f.k === 'options'){ o.id = newId('o-'); }
    return o;
  }
  function move(i, d, which){
    var a = draft[f.k];
    a.splice(i + d, 0, a.splice(i, 1)[0]);
    render(); keepDraft();
    var b = box.querySelectorAll('.item-row')[i + d].querySelector('[data-a="' + which + '"]');
    if (b) b.focus();
  }
  function render(){
    var a = draft[f.k];
    box.replaceChildren();
    a.forEach(function(v, i){
      var name = f.label + ', ' + (i + 1);
      var row = el('div', {cls:'item-row'});
      if (isObj) f.cols.forEach(function(c){
        if (v.choice && c[0] === 'voice') return;
        row.append(el('div', {cls:'field'}, el('span', {text:c[1]}), input(v[c[0]], function(x){ v[c[0]] = x; }, {label:name + ', ' + c[1]})));
      });
      else row.append(el('div', {cls:'field'}, input(v, function(x){ a[i] = x; }, {label:name, count:f.count ? 1 : 0})));
      var up = btn('Вгору', function(){ move(i, -1, 'up'); }), down = btn('Вниз', function(){ move(i, 1, 'down'); });
      up.setAttribute('data-a', 'up'); down.setAttribute('data-a', 'down');
      up.disabled = i === 0; down.disabled = i === a.length - 1;
      row.append(el('div', {cls:'row'}, up, down, btn('Прибрати', function(){ a.splice(i, 1); render(); keepDraft(); })));
      box.append(row);
    });
    box.append(btn('Додати ' + f.one, function(){
      a.push(blank()); render(); keepDraft();
      var rows = box.querySelectorAll('.item-row'), t = rows[rows.length - 1].querySelector('textarea');
      if (t) t.focus();
    }));
    box.querySelectorAll('textarea').forEach(grow);
  }
  render();
  return box;
}
function fieldEditor(f, draft){
  if (f.kind === 'list' || f.kind === 'objs') return el('fieldset', null, el('legend', {text:f.label}), listEditor(f, draft));
  if (f.kind === 'bool'){
    var c = el('input', {type:'checkbox', onchange:function(){ draft[f.k] = c.checked; keepDraft(); }});
    c.checked = !!draft[f.k];
    return el('label', {cls:'check flag'}, c, el('span', {text:f.label}));
  }
  if (f.kind === 'type'){
    var s = el('select', {onchange:function(){ draft[f.k] = s.value; keepDraft(); }},
      Object.keys(TYPES).map(function(k){ return el('option', {value:k, text:TYPES[k]}); }));
    s.value = draft[f.k];
    return el('label', {cls:'field'}, el('span', {text:f.label}), s);
  }
  return el('div', {cls:'field'}, el('span', {text:f.label}),
    input(draft[f.k], function(v){ draft[f.k] = v; }, {type:f.kind === 'date' ? 'date' : null, label:f.label, count:f.count}));
}

function openEditor(path, saved){
  var base = saved ? norm(path, saved.base) : content(path);
  if (!base) return;
  editing = {path:path, base:base, draft:saved ? norm(path, saved.draft) : copy(base)};
  keepDraft();
  renderEditor(saved ? 'Відновив чернетку, яку ти не зберіг.' : '');
}
function renderEditor(message){
  var d = editing.draft, fields = fieldsFor(editing.path, d);
  var status = el('p', {cls:'msg', role:'status', id:'edmsg', text:message || ''});
  var panel = el('div', {id:'edpanel'});
  var main = fields.filter(function(f){ return !f.more; }), more = fields.filter(function(f){ return f.more; });
  var form = el('div', {cls:'wrap'},
    el('h2', {tabindex:'-1', id:'edtitle', text:'Редагування: ' + (d.title || d.month || 'картка')}),
    el('p', {cls:'small stop', id:'edremote'}),
    main.map(function(f){ return fieldEditor(f, d); }),
    more.length ? el('details', null, el('summary', {text:'Додаткові поля'}), el('div', null, more.map(function(f){ return fieldEditor(f, d); }))) : null);
  var bar = el('div', {cls:'edbar'}, el('div', {cls:'wrap'}, status, panel,
    el('div', {cls:'row', id:'edbuttons'}, btn('Зберегти', saveEditor, 'primary'), btn('Скасувати', askCancel))));
  var ed = $('editor');
  ed.replaceChildren(form, bar);
  ed.hidden = false;
  document.body.classList.add('locked');
  $('main').inert = true; App.lock(true);
  ed.querySelectorAll('textarea').forEach(grow);
  ed.querySelectorAll('details').forEach(function(x){ x.addEventListener('toggle', function(){ x.querySelectorAll('textarea').forEach(grow); }); });
  $('edtitle').focus({preventScroll:true});
  remoteNotice();
}
function remoteNotice(){
  if (!editing) return;
  var now = content(editing.path), n = $('edremote');
  if (n) n.textContent = now && canon(now) !== canon(editing.base) && canon(now) !== canon(editing.draft) ? 'Цю картку змінили, поки ти редагував. Коли збережеш, покажу обидва варіанти.' : '';
}
function closeEditor(){
  editing = null;
  dropDraft();
  $('editor').hidden = true;
  $('editor').replaceChildren();
  document.body.classList.remove('locked');
  $('main').inert = false; App.lock(false);
}
function askCancel(){
  if (!dirty()){ closeEditor(); return; }
  var p = $('edpanel');
  p.replaceChildren(el('div', {cls:'ask'}, el('p', {text:'Є незбережені зміни. Відкинути їх?'}),
    el('div', {cls:'row'}, btn('Відкинути', closeEditor), btn('Лишитись', function(){ p.replaceChildren(); $('edbuttons').hidden = false; }, 'primary'))));
  $('edbuttons').hidden = true;
}
function saveEditor(){
  var job = editing;
  if (!job || job.saving) return;
  job.saving = true;
  $('edmsg').textContent = 'Зберігаю…';
  var out = copy(job.draft);
  Object.keys(out).forEach(function(k){
    if (!Array.isArray(out[k])) return;
    out[k] = out[k].filter(function(x){
      return typeof x === 'string' ? x.trim() : x.choice || Object.keys(x).some(function(n){ return n !== 'id' && n !== 'choice' && str(x[n]).trim(); });
    });
  });
  var slow = setTimeout(function(){ if (editing === job) $('edmsg').textContent = 'Ще зберігаю. Чернетка лишається на цьому пристрої.'; }, 8000);
  commit(job.path, out, job.base).then(function(res){
    clearTimeout(slow); job.saving = false;
    if (editing !== job) return;
    if (res.conflict) return showConflict(res.conflict, out);
    closeEditor();
    note('Збережено.');
  }, function(e){
    clearTimeout(slow); job.saving = false;
    if (editing === job) $('edmsg').textContent = errorText(e);
  });
}
/* three-way: fields changed on one side are merged, fields changed on both are chosen by the user */
function showConflict(theirs, mine){
  var base = editing.base, merged = copy(theirs), pick = {};
  var fields = fieldsFor(editing.path, mine), both = [], only = [];
  Object.keys(mine).forEach(function(k){
    var m = canon(mine[k]), b = canon(base[k]), t = canon(theirs[k]);
    if (m === b || m === t) return;
    if (t === b) merged[k] = mine[k]; else both.push(k);
  });
  Object.keys(theirs).forEach(function(k){ if (canon(theirs[k]) !== canon(base[k]) && both.indexOf(k) < 0) only.push(k); });
  function label(k){ var f = fields.filter(function(x){ return x.k === k; })[0]; return f ? f.label : k; }
  var go = btn('Зберегти вибране', function(){
    both.forEach(function(k){ merged[k] = pick[k] === 'mine' ? mine[k] : theirs[k]; });
    editing.base = theirs; editing.draft = merged; keepDraft();
    renderEditor('');
    saveEditor();
  }, 'primary');
  go.disabled = both.length > 0;
  var rows = both.map(function(k){
    var buttons = [['mine','Лишити моє', mine[k]], ['theirs','Лишити нове з бази', theirs[k]]].map(function(o){
      var b = el('button', {type:'button', cls:'option', 'aria-pressed':'false', onclick:function(){
        pick[k] = o[0];
        buttons.forEach(function(x){ x.setAttribute('aria-pressed', String(x === b)); });
        go.disabled = Object.keys(pick).length < both.length;
      }}, el('span', null, el('strong', {text:o[1]}), el('span', {cls:'pre clash', text:plain(o[2]) || '(порожньо)'})));
      return b;
    });
    return el('div', null, el('h3', {text:label(k)}), buttons);
  });
  $('edmsg').textContent = '';
  $('edbuttons').hidden = true;
  $('edpanel').replaceChildren(el('div', {cls:'ask conflict', role:'alertdialog', 'aria-label':'Картку змінили'},
    el('h3', {text:'Картку змінили, поки ти редагував'}),
    only.length ? el('p', {cls:'small muted', text:'Нове з бази, яке додам: ' + only.map(label).join(', ') + '.'}) : null,
    rows,
    el('div', {cls:'row'}, go, btn('Назад до редагування', function(){ $('edpanel').replaceChildren(); $('edbuttons').hidden = false; }))));
}

/* ---------- content screen ---------- */
var filter = 'all', view_ = 'week', week = 0, WEEKS = [], adding = null;
function addDays(s, n){ var p = parts(s); return iso(new Date(p[0], p[1]-1, p[2] + n)); }
function buildWeeks(){
  WEEKS = [{from:P.weekStart, to:GOLD_END, title:U.goldTitle}];
  for (var from = addDays(GOLD_END, 1); from <= P.concert; from = addDays(from, 7)){
    var to = addDays(from, 6), a = parts(from), b = parts(to);
    WEEKS.push({from:from, to:to, title:a[1] === b[1] ? a[2] + '–' + human(to) : human(from) + ' – ' + human(to)});
  }
}
function weekOf(date){
  for (var i = 0; i < WEEKS.length; i++) if (date <= WEEKS[i].to) return i;
  return WEEKS.length - 1;
}
function monthNow(date){
  var docsM = P.months.map(function(m){ return content('docs/' + m.id); });
  return docsM.filter(function(m){ return m.from.slice(0,7) === date.slice(0,7); })[0];
}
function addForm(){
  var w = WEEKS[week];
  var date = el('input', {type:'date', value:view_ === 'ideas' ? '' : w.from, min:U.dateMin, max:U.dateMax});
  var type = el('select', null, Object.keys(TYPES).map(function(k){ return el('option', {value:k, text:TYPES[k]}); }));
  var hook = el('textarea', {rows:2, maxlength:4000});
  var msg = el('p', {cls:'msg', role:'status'});
  var go = btn('Створити', function(){
    if (!hook.value.trim()){ msg.textContent = 'Напиши хук.'; hook.focus(); return; }
    go.disabled = true; msg.textContent = 'Створюю…';
    var id = newId('c-'), d = date.value;
    commit('cards/' + id, {date:d, type:type.value, hook:hook.value.trim(), title:hook.value.trim().slice(0, 60), order:Date.now() / 1000 | 0}).then(function(){
      adding = null;
      if (d){ view_ = 'week'; week = weekOf(d); } else view_ = 'ideas';
      filter = 'all';
      document.activeElement.blur();
      redrawContent();
      var card = $('card-' + id);
      if (card){ card.querySelector('details').open = true; card.scrollIntoView({block:'start'}); }
      note('Картку створено.');
    }, function(e){ go.disabled = false; msg.textContent = errorText(e); });
  }, 'primary');
  return el('div', {cls:'panel addform'},
    el('label', {cls:'field'}, el('span', {text:'Дата (порожньо, якщо це ідея)'}), date),
    el('label', {cls:'field'}, el('span', {text:'Формат'}), type),
    el('label', {cls:'field'}, el('span', {text:'Хук'}), hook),
    msg, el('div', {cls:'row'}, go, btn('Не додавати', function(){ adding = null; document.activeElement.blur(); redrawContent(); })));
}
function redrawContent(){
  draw($('content'), function(){
    var w = WEEKS[week], ideas = view_ === 'ideas', gold = !ideas && week === 0;
    var out = [];
    var prev = btn('Назад', function(){ week--; redrawContent(); }), next = btn('Вперед', function(){ week++; redrawContent(); });
    prev.disabled = week === 0; next.disabled = week === WEEKS.length - 1;
    out.push(el('div', {cls:'filters', role:'group', 'aria-label':'Що показати'},
      [['week','Тижні'],['ideas','Ідеї']].map(function(v){
        var b = btn(v[1], function(){ view_ = v[0]; redrawContent(); });
        b.setAttribute('aria-pressed', String(view_ === v[0]));
        return b;
      })));
    if (!ideas) out.push(el('div', {cls:'weeknav'}, prev, el('h2', {text:w.title, 'aria-live':'polite'}), next));
    if (gold) out.push(el('p', {cls:'muted small', text:U.goldNote}));
    out.push(el('div', {cls:'filters', role:'group', 'aria-label':'Фільтр'},
      [['all','Усе'],['reel','Рілси'],['carousel','Каруселі'],['story','Сторіз']].map(function(n){
        var b = btn(n[1], function(){ filter = n[0]; redrawContent(); });
        b.setAttribute('aria-pressed', String(filter === n[0]));
        return b;
      })));
    out.push(adding || el('p', {style:'margin-bottom:12px'}, btn('Додати публікацію', function(){ adding = addForm(); redrawContent(); }, 'primary')));

    var mine = liveCards().filter(function(c){ return ideas ? !c.date : c.date && weekOf(c.date) === week; });
    var shown = mine.filter(function(c){ return filter === 'all' || (filter === 'story' ? c.stories.length || c.type === 'story' : c.type === filter); });
    shown.forEach(function(c){ out.push(cardNode(c, filter === 'story' && c.stories.length > 0)); });
    if (!shown.length){
      out.push(el('p', {cls:'muted', text:ideas ? 'Ідей без дати ще немає.' : mine.length ? 'З таким фільтром тут порожньо.' : 'На цей тиждень карток ще немає.'}));
      var m = !ideas && !mine.length && monthNow(w.from);
      if (m) out.push(el('div', {cls:'panel', style:'margin-top:12px'}, el('h3', {text:'План на місяць: ' + m.goal}),
        el('ul', {cls:'plain'}, m.items.map(function(i){ return el('li', null, el('p', {cls:'small muted', text:i.when}), el('p', {text:i.what})); }))));
    }
    if (gold) out.push(el('p', {cls:'small muted', text:U.goldLess}));
    if (ideas){
      var old = allCards().filter(function(c){ return c.archived; });
      if (old.length) out.push(details('archive', 'Архів: ' + old.length, el('div', null, old.map(function(c){ return cardNode(c); }))));
    }
    return out;
  });
}
function openCard(id){
  var c = content('cards/' + id);
  view_ = c.date ? 'week' : 'ideas';
  if (c.date) week = weekOf(c.date);
  filter = 'all';
  redrawContent();
  var card = $('card-' + id);
  if (!card) return;
  card.querySelector('details').open = true;
  location.hash = 'kontent';
  setTimeout(function(){ card.scrollIntoView({block:'start'}); }, 30);
}

/* ---------- today ---------- */
function shootBlocks(){ return P.shooting.map(function(b){ var d = content('docs/' + b.id); d.id = b.id; return d; }); }
function shootingFor(date){
  return shootBlocks().filter(function(b){ return b.date && date >= b.date && date <= (b.dateTo || b.date); });
}
function shootList(block){
  return texts(block.items).map(function(it){ return checkbox('shootings/' + it.id, 'done', it.text); });
}
function todayPost(c){
  var pub = el('section', {cls:'panel'});
  var hook = el('p', {cls:'hook', text:c.hook});
  if (c.type === 'story') pub.append(el('h2', {text:'Сьогодні тільки сторіз'}));
  else pub.append(el('p', {cls:'muted small', text:nonEmpty(['Публікація' + (c.time ? ' о ' + c.time : ''), c.format || TYPES[c.type], c.peak ? 'пік тижня' : '', c.spare ? 'запасна' : '']).join(' · ')}),
    el('h2', {text:c.title}));
  pub.append(hook, el('div', {cls:'row'}, copyBtn('Скопіювати хук', c.hook, hook)));
  if (c.note) pub.append(el('p', {cls:'small muted pre', text:c.note}));
  var s = scriptBlock(c);
  if (s) pub.append(s);
  pub.append(details(c.id + '-kistiak', 'Кістяк, кадри, фінал і стоп', dayDetails(c)),
    el('p', {cls:'dt', text:'Статус'}), statusControl(c),
    el('p', {style:'margin-top:10px'}, btn('Відкрити картку, щоб змінити', function(){ openCard(c.id); })));
  reelLinks(c.id).forEach(function(n){ pub.append(n); });
  var out = [c.reminder ? el('p', {cls:'panel', text:c.reminder}) : null, pub];
  if (c.stories.length) out.push(el('section', {cls:'panel'}, el('h2', {text:'Сторіз'}), storyBlock(c)));
  return out;
}
function repliesPanel(){
  return el('section', {cls:'panel'}, details('replies', U.repliesTitle, el('div', null,
    el('ul', {cls:'plain'}, P.replies.map(function(r){
      var t = el('p', {text:r.text});
      return el('li', null, el('p', {cls:'small muted', text:r.when}), t, el('div', {cls:'row'}, copyBtn('Скопіювати', r.text, t)));
    })),
    el('p', {cls:'small muted', text:U.repliesNote}))));
}
function shootPanel(b, title){
  return el('section', {cls:'panel'}, el('h2', {text:title}), el('p', {cls:'small muted pre', text:b.note}), shootList(b));
}
function redrawToday(){
  draw($('today'), function(){
    var today = iso(new Date()), cards = liveCards().filter(function(c){ return c.date; });
    var out = [el('p', {cls:'when', text:'Сьогодні ' + human(today) + ', ' + weekday(today)})];
    var mine = cards.filter(function(c){ return c.date === today; });
    var next = cards.filter(function(c){ return c.date > today; })[0];
    function nextPanel(){
      if (!next) return null;
      return el('section', {cls:'panel'}, el('p', {cls:'muted small', text:(next.date === addDays(today, 1) ? 'Завтра' : human(next.date)) + ': ' + (next.format || TYPES[next.type])}),
        el('h3', {text:next.title}), el('p', {style:'margin-top:10px'}, btn('Відкрити', function(){ openCard(next.id); })));
    }
    function shoots(){ return shootingFor(today).map(function(b){ return shootPanel(b, 'Що зняти сьогодні'); }); }

    if (mine.length){
      mine.forEach(function(c){ out = out.concat(todayPost(c)); });
      out = out.concat(shoots(), nextPanel());
      if (today <= U.repliesUntil) out.push(repliesPanel());
      return out;
    }
    if (today < P.weekStart){
      out.push(el('section', {cls:'panel'}, el('h2', {text:'Сьогодні готуєшся'}),
        P.prep.map(function(t){ return checkbox('notes/' + t.id, 'done', t.text); })));
      if (next){
        var hook = el('p', {cls:'hook', text:next.hook});
        out.push(el('section', {cls:'panel'},
          el('p', {cls:'muted small', text:'Перша публікація: ' + human(next.date) + (next.time ? ' о ' + next.time : '') + ' · ' + (next.format || TYPES[next.type])}),
          el('h2', {text:next.title}), hook, el('div', {cls:'row'}, copyBtn('Скопіювати хук', next.hook, hook)), scriptBlock(next),
          el('p', {style:'margin-top:8px'}, btn('Відкрити картку', function(){ openCard(next.id); }))));
        shootingFor(next.date).forEach(function(b){ out.push(shootPanel(b, 'Знімаєш ' + b.title)); });
      }
      out.push(repliesPanel());
      return out;
    }
    if (today >= P.concert){
      out.push(el('section', {cls:'panel'}, el('h2', {text:today === P.concert ? U.afterDayTitle : U.afterTitle}),
        el('p', {text:today === P.concert ? U.afterDayText : U.afterText})));
      return out.concat(shoots());
    }
    var months = P.months.map(function(m){ return content('docs/' + m.id); });
    var m = months.filter(function(x){ return x.from <= today; }).pop() || months[0];
    if (today === U.reviewDay) out.push(el('p', {cls:'panel'}, 'Сьогодні розбір тижня. ', el('a', {href:'#rezultaty', text:'Відкрити цифри'})));
    out.push(el('section', {cls:'panel'}, el('p', {cls:'muted small', text:'Сьогодні публікації за планом немає'}),
      el('h2', {text:m.month + ': ' + m.goal}),
      m.note ? el('p', {cls:'stop pre', style:'margin-top:8px', text:m.note}) : null,
      el('ul', {cls:'plain'}, m.items.filter(function(i){ return i.when !== U.monthSkip; }).map(function(i){
        return el('li', null, el('p', {cls:'small muted', text:i.when}), el('p', {text:i.what}));
      }))));
    return out.concat(shoots(), nextPanel());
  });
}
function countdown(){
  var left = dayNum(P.concert) - dayNum(iso(new Date())), count = $('count');
  if (left > 0) count.replaceChildren(el('b', {text:String(left)}), ' ' + plural(left,'день','дні','днів') + ' ' + U.countSuffix);
  else count.textContent = left === 0 ? U.countDay : U.countPast;
}

/* ---------- shooting, road, concert, results ---------- */
function redrawShoot(){
  draw($('shoot'), function(){
    var out = shootBlocks().map(function(b){
      var items = texts(b.items), state = {};
      var count = el('p', {cls:'muted small'});
      var bar = el('progress', {max:items.length || 1, value:0, 'aria-label':'Прогрес: ' + b.title});
      items.forEach(function(it){
        bind('shootings/' + it.id, function(data){
          state[it.id] = !!data.done;
          var n = items.filter(function(x){ return state[x.id]; }).length;
          bar.value = n; count.textContent = 'Знято ' + n + ' з ' + items.length;
        });
      });
      return el('section', {cls:'block panel'}, el('h2', {text:b.title}),
        b.note ? el('p', {cls:'small muted pre', text:b.note}) : null, count, bar, shootList(b),
        el('p', {style:'margin-top:10px'}, btn('Редагувати список', function(){ openEditor('docs/' + b.id); })));
    });
    out.push(el('p', {cls:'small muted', style:'margin-top:16px', text:U.shootHint}));
    return out;
  });
}
function redrawRoad(){
  draw($('road'), function(){
    var today = iso(new Date());
    var months = P.months.map(function(m){ var d = content('docs/' + m.id); d.id = m.id; return d; });
    var current = months.filter(function(x){ return x.from.slice(0,7) === today.slice(0,7); })[0];
    var ol = el('ol', {cls:'road'});
    months.forEach(function(m){
      var now = m === current;
      var d = details(m.id, 'Що публікуєш', el('div', null,
        el('ul', {cls:'plain'}, m.items.map(function(i){
          return el('li', null, el('p', {cls:'small muted', text:i.when}), el('p', {text:i.what}));
        })),
        m.extra ? el('p', {cls:'small muted pre', text:m.extra}) : null));
      d.open = now || (!current && m.id === 'm-01');
      ol.append(el('li', {cls:now ? 'now' : null},
        el('h2', {text:m.month}, now ? el('em', {text:'зараз'}) : null),
        el('p', {cls:'goal', text:m.goal}),
        m.note ? el('p', {cls:'small stop pre', text:m.note}) : null,
        d, btn('Редагувати місяць', function(){ openEditor('docs/' + m.id); })));
    });
    ol.append(el('li', {cls:'end'}, el('h2', {text:U.endTitle}), el('p', {cls:'goal', text:U.endText})));
    return ol;
  });
}
function buildGig(){
  var root = $('gig');
  var items = el('section', {cls:'block'}, el('h2', {text:'Що вже є'}));
  var summary = el('p', {cls:'muted small', style:'margin-bottom:10px'});
  var states = {};
  function upd(){
    var n = P.concertItems.filter(function(c){ return states[c.id] === 'yes'; }).length;
    summary.textContent = 'Є ' + n + ' з ' + P.concertItems.length;
  }
  items.append(summary);
  P.concertItems.forEach(function(c){
    var path = 'concert/' + c.id;
    items.append(el('div', {cls:'panel item', style:'margin-bottom:10px'}, el('h3', {text:c.name}),
      segmented(path, 'state', [['no','немає'],['talk','домовляюсь'],['yes','є']], c['default'], c.name, 'three')));
    bind(path, function(data){ states[c.id] = data.state || c['default']; upd(); });
  });
  root.append(items);

  var qs = el('section', {cls:'block'}, el('h2', {text:'Чекає твого рішення'}));
  P.questions.forEach(function(q){
    var path = 'notes/' + q.id;
    qs.append(el('div', {cls:'panel', style:'margin-bottom:10px'},
      q.due ? el('p', {cls:'small muted', text:q.due}) : null,
      el('p', {text:q.text}),
      field(path, 'text', 'Нотатка', {rows:2, maxlength:2000, 'aria-label':'Нотатка: ' + q.text}, true),
      checkbox(path, 'done', 'Вирішено')));
  });
  root.append(qs);
}
function buildResultsHelp(){
  var R = P.results;
  var how = $('how');
  R.checks.forEach(function(c){
    how.append(el('div', {cls:'panel'}, el('details', null, el('summary', {text:'Що робити ' + c.title}),
      c.intro ? el('p', {cls:'small muted', text:c.intro}) : null, list(c.rules))));
  });
  how.append(el('div', {cls:'panel'}, el('details', null, el('summary', {text:'Як читати цифри'}), list(R.how))));
}
function redrawResults(){
  var R = P.results;
  draw($('res'), function(){
    var cards = liveCards().filter(function(c){ return c.type !== 'story' && c.date; });
    var published = el('p', {cls:'muted small'}), done = {};
    var out = [el('h2', {text:'Публікації'}), published];
    cards.forEach(function(d){
      var path = 'results/' + d.id;
      var good = el('p', {cls:'good', role:'status'});
      var nums = el('div', {cls:'nums'}, [['views','Перегляди'],['shares','Шери'],['follows','Підписки']].map(function(f){
        return field(path, f[0], f[1], {type:'text', inputmode:'numeric', maxlength:9, autocomplete:'off'});
      }));
      bind(path, function(data){
        var t = [];
        if (Number(data.shares) >= R.good.shares) t.push('шерів достатньо');
        if (Number(data.follows) >= R.good.follows) t.push('підписки йдуть');
        good.textContent = t.length ? 'Добрий знак: ' + t.join(', ') : '';
      });
      bind('posts/' + d.id, function(data){
        done[d.id] = data.status === 3;
        published.textContent = 'Опубліковано ' + cards.filter(function(c){ return done[c.id]; }).length + ' з ' + cards.length;
      });
      out.push(el('div', {cls:'panel', style:'margin-bottom:10px'},
        el('p', {cls:'small muted', text:human(d.date) + ' · ' + TYPES[d.type]}), el('h3', {text:d.title}), nums, good));
    });
    return out;
  });
}

/* ---------- navigation ---------- */
var SCREENS = ['sohodni','kontent','zniomka','doroha','kontsert','rezultaty'];
function route(focus){
  var h = location.hash.slice(1);
  if (h.indexOf('card-') === 0){
    if (P && content('cards/' + h.slice(5))){ openCard(h.slice(5)); return; }
    h = 'kontent';
  }
  if (h === 'tyzhden') h = 'kontent';
  if (SCREENS.indexOf(h) < 0) h = 'sohodni';
  SCREENS.forEach(function(s){ $('s-' + s).classList.toggle('on', s === h); });
  App.current(h);
  window.scrollTo(0, 0);
  if (focus === true) $('s-' + h).querySelector('h1').focus({preventScroll:true});
}

/* ---------- start ---------- */
var sig = {};
var linkSig = '';
function refresh(force){
  var links = canon(Object.keys(docs).filter(function(p){ return p.indexOf('reelmeta/') === 0; }).map(function(p){ return [p, docs[p].data.cardId || '']; }));
  if (links !== linkSig){ linkSig = links; force = true; }
  var c = canon(allCards()), d = canon(P.months.concat(P.shooting).map(function(x){ return content('docs/' + x.id); }));
  var cardsChanged = force || c !== sig.c, docsChanged = force || d !== sig.d;
  sig = {c:c, d:d};
  if (cardsChanged || docsChanged){ redrawToday(); redrawContent(); }
  if (cardsChanged) redrawResults();
  if (docsChanged){ redrawShoot(); redrawRoad(); }
  remoteNotice();
}
/* keep the draft across a reload of the page */
function hot(){
  try {
    var h = window.claude && window.claude.hot;
    if (!h) return;
    if (typeof h.snapshot === 'function') h.snapshot(function(){
      return editing ? {path:editing.path, base:editing.base, draft:editing.draft} : null;
    });
    var back = function(s){ if (s && s.path && !editing) openEditor(s.path, s); };
    if (typeof h.ready === 'function') h.ready(back);
    else if (h.ready && h.ready.then) h.ready.then(back);
  } catch(e){}
}
function load(){
  $('loading').hidden = false;
  $('loading').textContent = 'Відкриваю…';
  Promise.all([App.db.doc('content/plan').get(), App.db.doc('content/ui').get()]).then(function(r){
    if (!r[0].exists || !r[1].exists) throw new Error('empty');
    P = r[0].data(); U = r[1].data();
    GOLD_END = U.goldEnd;
    texts_();
    P.days.forEach(function(day, i){ PLAN['cards/' + day.id] = fromDay(day, i); });
    P.months.forEach(function(m){ PLAN['docs/' + m.id] = normDoc(Object.assign({kind:'month'}, m)); });
    P.shooting.forEach(function(b){ PLAN['docs/' + b.id] = normDoc(b); });
    buildWeeks();
    var today = iso(new Date());
    week = today > GOLD_END ? weekOf(today) : 0;
    countdown(); buildGig(); buildResultsHelp(); refresh(true);
    $('loading').hidden = true;
    var queued = false;
    function later(){ if (queued) return; queued = true; setTimeout(function(){ queued = false; refresh(); }, 0); }
    ['cards','docs','reelmeta'].forEach(function(name){ watch(name, later); });
    col('reelmeta');
    var restored = false;
    function restore(){
      var s = readDraft();
      if (!restored && s && s.path && !editing && content(s.path)){ restored = true; openEditor(s.path, s); }
    }
    hot();
    restore();
    Promise.all([col('cards'), col('docs')]).then(function(){ resendPending(); refresh(); restore(); });
    var builtOn = today;
    document.addEventListener('visibilitychange', function(){
      if (!document.hidden && !editing && iso(new Date()) !== builtOn) location.reload();
    });
    if (location.hash.indexOf('#card-') === 0) route();
  }).catch(function(e){
    $('loading').textContent = e && e.message === 'empty' ? 'Зміст ще не залито в базу. ' : 'План не завантажився. Перевір інтернет. ';
    $('loading').append(el('button', {type:'button', text:'Спробувати ще раз', onclick:load}));
  });
}

function texts_(){
  $('herotitle').textContent = U.heroTitle;
  $('roadtitle').textContent = U.roadTitle;
  $('giglead').textContent = U.gigLead;
  App.media('img/hero.jpg').then(function(url){ $('heroimg').src = url; $('heroimg').alt = U.heroAlt; $('heroimg').hidden = false; }, function(){});
}
App.start(function(){
  initStore(App.db);
  addEventListener('hashchange', function(){ route(true); });
  route();
  load();
});
})();
