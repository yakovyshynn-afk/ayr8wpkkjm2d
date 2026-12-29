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
function $(id){ return document.getElementById(id); }
function btn(text, fn, cls){ return el('button', {type:'button', cls:cls, text:text, onclick:fn}); }
function str(v){ return typeof v === 'string' ? v : v == null ? '' : String(v); }
function num(v){ return typeof v === 'number' && isFinite(v) ? v : null; }
function arr(v){ return Array.isArray(v) ? v : []; }

/* ---------- store: one document per item ---------- */
var db = null, docs = {}, resolveReady;
var ready = new Promise(function(r){ resolveReady = r; });
var LS = 'rob:m:';
var U = {};

function localGet(path){
  try { var v = localStorage.getItem(LS + path); return v ? JSON.parse(v) : null; } catch(e){ return null; }
}
function localSet(path, data){
  try { localStorage.setItem(LS + path, JSON.stringify(data)); return true; } catch(e){ return false; }
}
function localDel(path){ try { localStorage.removeItem(LS + path); } catch(e){} }
function ref(path){
  var p = path.split('/');
  return typeof db.doc === 'function' ? db.doc(path) : db.collection(p[0]).doc(p[1]);
}
function note(t){ $('savenote').textContent = t; }
var SAVE_FAIL = 'Не збереглося. Правка лишилась на цьому пристрої, перевір інтернет.';
var READ_FAIL = 'Не вдалося прочитати збережене. Онови сторінку.';

/* data = last known from the store, patch = own changes not saved yet */
var COLS = {};
function doc(path){ return docs[path] || (docs[path] = {data:{}, patch:{}, busy:false, seen:false}); }
function view(d){ return Object.assign({}, d.data, d.patch); }
var drawQueued = false;
function changed(){
  if (drawQueued) return;
  drawQueued = true;
  setTimeout(function(){ drawQueued = false; redraw(); }, 0);
}
/* one subscription per collection */
function col(name){
  if (COLS[name]) return COLS[name];
  return COLS[name] = ready.then(function(){
    return new Promise(function(done){
      try {
        db.collection(name).onSnapshot(function(q){
          var here = {}, cache = q.metadata && q.metadata.fromCache;
          q.docs.forEach(function(snap){
            var path = name + '/' + snap.id, d = doc(path);
            here[path] = 1; d.seen = true;
            d.data = snap.data() || {};
          });
          if (!cache) Object.keys(docs).forEach(function(p){
            if (p.indexOf(name + '/') === 0 && !here[p] && docs[p].seen){ docs[p].data = {}; docs[p].patch = {}; docs[p].seen = false; localDel('pending:' + p); }
          });
          changed();
          if (!cache) done();
        }, function(){ note(READ_FAIL); done(); });
      } catch(e){ note(READ_FAIL); done(); }
    });
  });
}
function save(path, patch){
  var d = doc(path);
  Object.assign(d.patch, patch);
  localSet('pending:' + path, d.patch);
  changed();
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
    if (Object.keys(d.patch).length) flushDoc(path, d);
    else localDel('pending:' + path);
    changed();
  }).catch(function(e){ d.busy = false; note(e && e.message === 'conflict' ? 'Це змінили на іншому пристрої. Збережи ще раз, щоб записати своє.' : SAVE_FAIL); });
}
/* changes that did not reach the store before the page was closed */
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
function retryUnsent(){
  Object.keys(docs).forEach(function(p){ if (Object.keys(docs[p].patch).length) flushDoc(p, docs[p]); });
}
addEventListener('online', retryUnsent);
function remove(path){
  var d = doc(path), before = {data:d.data, patch:d.patch, seen:d.seen};
  d.data = {}; d.patch = {}; d.seen = false;
  localDel('pending:' + path);
  changed();
  col(path.split('/')[0]).then(function(){
    return ref(path).delete();
  }).catch(function(){
    d.data = before.data; d.patch = before.patch; d.seen = before.seen;
    changed();
    note('Не видалилось. Перевір інтернет і спробуй ще раз.');
  });
}
function initStore(){
  db = App.db;
  resolveReady();
  col('notes'); col('reels');
  resendPending();
}

/* ---------- data ---------- */
var REELS = [];
var KINDS = {cut:'різати', subs:'субтитри', music:'музика', sound:'звук', frame:'кадр', color:'колір', text:'текст', other:'інше'};
var QUICK = [['довго','cut'],['різко','cut'],['субтитр не той','subs'],['гучніше музику','music'],['тихіше музику','music'],['залишити так','other']];
var STATUS = {draft:'чернетка', review:'чекає твоїх правок', sent:'надіслано', fixing:'правлю', done:'готово'};
var NOTE_STATUS = {'new':'нова', done:'зроблено', question:'питання'};
var FPS = 30;

/* reels.json may use either the key or the Ukrainian label */
function statusKey(s){
  if (STATUS[s]) return s;
  var k = Object.keys(STATUS).filter(function(x){ return STATUS[x] === s; })[0];
  return k || 'draft';
}
function normReel(r){
  r = r || {};
  var versions = arr(r.versions).map(function(x){
    return {
      v:Number(x.v) || 1, file:str(x.file), duration:Number(x.duration) || 0, created:str(x.created), poster:str(x.poster),
      changes:arr(x.changes).map(str),
      transcript:arr(x.transcript).map(function(l){ return {s:Number(l.s) || 0, e:Number(l.e) || 0, text:str(l.text)}; }),
      cuts:arr(x.cuts).map(Number).filter(isFinite)
    };
  }).sort(function(a, b){ return a.v - b.v; });
  return {id:str(r.id), title:str(r.title) || str(r.id), date:str(r.date), cardId:str(r.cardId), status:statusKey(r.status), versions:versions};
}
function last(reel){ return reel.versions[reel.versions.length - 1]; }
function playable(reel){ return reel.versions.filter(function(x){ return x.file; }); }
/* a status saved for an older version gives way to reels.json once a new version appears */
function statusOf(reel){
  var d = docs['reels/' + reel.id], s = d ? view(d) : {};
  if (!STATUS[s.status]) return {key:reel.status, at:0};
  if (s.v && last(reel) && last(reel).v > s.v) return {key:reel.status, at:0};
  return {key:s.status, at:Number(s.at) || 0};
}
function notesOf(reelId){
  return Object.keys(docs).filter(function(p){ return p.indexOf('notes/') === 0; }).map(function(p){
    var n = view(docs[p]);
    if (n.reelId !== reelId || n.deleted) return null;
    return {path:p, reelId:reelId, v:Number(n.v) || 1, t:num(n.t), tEnd:num(n.tEnd), kind:KINDS[n.kind] ? n.kind : 'other', text:str(n.text),
      x:num(n.x), y:num(n.y), status:NOTE_STATUS[n.status] ? n.status : 'new', answer:str(n.answer), at:Number(n.at) || 0};
  }).filter(Boolean).sort(function(a, b){
    return (a.t === null ? -1 : a.t) - (b.t === null ? -1 : b.t) || a.at - b.at;
  });
}
function fmt(t){
  var x = Math.floor(Math.max(0, t || 0) * 10 + 0.001), m = Math.floor(x / 600), s = Math.floor(x / 10) % 60;
  return m + ':' + (s < 10 ? '0' : '') + s + ',' + (x % 10);
}
function range(t, tEnd){ return t === null ? 'Загальна' : fmt(t) + (tEnd === null ? '' : ' – ' + fmt(tEnd)); }
function bytes(n){ return n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' МБ' : Math.round(n / 1024) + ' КБ'; }
function plural(n, a, b, c){
  var m = n % 10, h = n % 100;
  return (m === 1 && h !== 11) ? a : (m >= 2 && m <= 4 && (h < 12 || h > 14)) ? b : c;
}

/* ---------- state ---------- */
var reel = null, ver = null, video = $('video');
var loop = {a:null, b:null, on:false};
var aiming = false, form = null, selected = null, askDelete = null, askApprove = false, sig = '';

/* ---------- list ---------- */
function drawList(){
  var box = $('reels');
  var had = document.activeElement && box.contains(document.activeElement) ? document.activeElement.getAttribute('data-id') : null;
  box.replaceChildren();
  if (!REELS.length) box.append(el('li', {cls:'muted', text:'Чернеток ще немає.'}));
  REELS.slice().sort(function(a, b){ return b.date.localeCompare(a.date); }).forEach(function(r){
    var v = last(r), st = statusOf(r);
    var fresh = notesOf(r.id).filter(function(n){ return n.status === 'new'; }).length;
    var thumb = el('span', {cls:'thumb'});
    if (v){
      if (v.poster) (function(box){
        App.media(v.poster).then(function(url){ box.append(el('img', {src:url, alt:''})); }, function(){});
      })(thumb);
    }
    var sub = [r.date, v ? 'v' + v.v : 'без відео', fresh ? fresh + ' ' + plural(fresh, 'нова правка', 'нові правки', 'нових правок') : ''].filter(Boolean).join(' · ');
    var b = el('button', {type:'button', cls:'reel', 'data-id':r.id, onclick:function(){ location.hash = r.id; }}, thumb,
      el('span', {cls:'txt'}, el('strong', {text:r.title}), el('span', {cls:'sub', text:sub}), el('span', {cls:'status', 'data-s':st.key, text:STATUS[st.key]})));
    box.append(el('li', null, b));
    if (had === r.id) b.focus();
  });
}

/* ---------- video: fetch to a blob so that seeking works ---------- */
var BLOBS = {}, loading = null, pendingSeek = null, pendingPlay = false;
function showLoad(text, frac, retry){
  $('load').hidden = false;
  $('loadtext').textContent = text;
  if (frac === null) $('loadbar').removeAttribute('value'); else $('loadbar').value = frac;
  $('loadbar').hidden = !!retry;
  $('retry').hidden = !retry;
}
function stopLoading(){ if (loading){ loading.abort(); loading = null; } }
function attach(url){
  video.src = url;
  video.load();
}
function loadVideo(at, play){
  stopLoading();
  video.pause();
  pendingSeek = at || 0; pendingPlay = !!play;
  var file = ver.file;
  if (!file){ video.removeAttribute('src'); video.load(); showLoad('Відео цієї версії видалено. Правки лишились.', 0, true); $('retry').hidden = true; return; }
  if (BLOBS[file]){ showLoad('Відкриваю…', 1); attach(BLOBS[file]); return; }
  video.removeAttribute('src'); video.load();
  var ctl = loading = new AbortController();
  showLoad('Завантажую відео…', null);
  App.signed(file).then(function(url){ return fetch(url, {signal:ctl.signal}); }).then(function(r){
    if (!r.ok) throw new Error('http');
    var total = Number(r.headers.get('content-length')) || 0;
    if (!r.body || !r.body.getReader) return r.blob();
    var reader = r.body.getReader(), chunks = [], got = 0;
    return (function next(){
      return reader.read().then(function(x){
        if (x.done) return new Blob(chunks, {type:'video/mp4'});
        chunks.push(x.value); got += x.value.length;
        var frac = total ? Math.min(1, got / total) : null;
        if (ctl === loading) showLoad('Завантажую відео: ' + bytes(got) + (total ? ' з ' + bytes(Math.max(total, got)) + ', ' + Math.round(frac * 100) + '%' : ''), frac);
        return next();
      });
    })();
  }).then(function(blob){
    if (ctl !== loading) return;
    loading = null;
    BLOBS[file] = URL.createObjectURL(blob.type === 'video/mp4' ? blob : new Blob([blob], {type:'video/mp4'}));
    attach(BLOBS[file]);
  }).catch(function(e){
    if (ctl !== loading || e.name === 'AbortError') return;
    loading = null;
    showLoad('Відео не завантажилось. Перевір інтернет.', 0, true);
  });
}
video.addEventListener('loadedmetadata', function(){
  $('load').hidden = true;
  video.playbackRate = rate;
  if (pendingSeek !== null){ seek(pendingSeek); pendingSeek = null; }
  if (pendingPlay){ pendingPlay = false; play(); }
  drawLine(); tick();
});
video.addEventListener('error', function(){ if (video.getAttribute('src')) showLoad('Браузер не зміг відкрити це відео.', 0, true); });
$('retry').addEventListener('click', function(){ delete BLOBS[ver.file]; loadVideo(pendingSeek || 0, false); });

function duration(){ return isFinite(video.duration) && video.duration > 0 ? video.duration : (ver ? ver.duration : 0); }
function now(){ return pendingSeek !== null ? pendingSeek : video.currentTime || 0; }
function seek(t){
  t = Math.max(0, Math.min(t, Math.max(0, duration() - 0.001)));
  if (video.readyState < 1) pendingSeek = t; else video.currentTime = t;
  tick();
}
function play(){ var p = video.play(); if (p && p.catch) p.catch(function(){}); }
function toggle(){ if (video.paused) play(); else video.pause(); }
function step(frames){
  video.pause();
  var f = Math.floor(now() * FPS + 0.01);
  seek((f + frames + 0.5) / FPS);
}
var rate = 1;
function setRate(r){
  rate = r; video.playbackRate = r;
  $('speed').querySelectorAll('button').forEach(function(b){ b.setAttribute('aria-checked', String(Number(b.getAttribute('data-r')) === r)); });
}
function frameLoop(){
  if (loop.on && loop.b !== null && (video.currentTime >= loop.b || video.ended)){ video.currentTime = loop.a || 0; if (video.paused) play(); }
  tick();
  if (!video.paused) requestAnimationFrame(frameLoop);
}
video.addEventListener('play', function(){ $('play').textContent = 'Пауза'; requestAnimationFrame(frameLoop); });
video.addEventListener('pause', function(){ $('play').textContent = 'Грати'; tick(); });
video.addEventListener('ended', function(){ if (loop.on){ video.currentTime = loop.a || 0; play(); } });
video.addEventListener('seeked', tick);
video.addEventListener('timeupdate', tick);

/* ---------- timeline ---------- */
var headNode, playedNode;
function pct(t){ var d = duration(); return d ? Math.max(0, Math.min(100, t / d * 100)) + '%' : '0%'; }
function mark(cls, a, b){
  var n = el('i', {cls:cls});
  n.style.left = pct(a);
  if (b != null) n.style.width = 'calc(' + pct(b) + ' - ' + pct(a) + ')';
  return n;
}
function drawLine(){
  if (!ver) return;
  var line = $('line');
  playedNode = el('i', {cls:'played'}); headNode = el('i', {cls:'head'});
  var nodes = [el('i', {cls:'rail'}), playedNode];
  if (loop.a !== null || loop.b !== null) nodes.push(mark('loop', loop.a || 0, loop.b === null ? duration() : loop.b));
  ver.cuts.forEach(function(c){ nodes.push(mark('cut', c)); });
  notesOf(reel.id).forEach(function(n){
    if (n.v !== ver.v || n.t === null) return;
    var done = n.status === 'done' ? ' done' : '';
    if (n.tEnd !== null) nodes.push(mark('span' + done, n.t, n.tEnd));
    nodes.push(mark('mark' + done, n.t));
  });
  if (form && form.v === ver.v && form.t !== null){
    if (form.tEnd !== null) nodes.push(mark('span', form.t, form.tEnd));
    nodes.push(mark('mark', form.t));
  }
  nodes.push(headNode);
  line.replaceChildren.apply(line, nodes);
  line.setAttribute('aria-valuemax', duration().toFixed(1));
  tick();
}
var activeLine = -1;
function tick(){
  if (!ver) return;
  var t = now();
  $('now').textContent = fmt(t);
  $('dur').textContent = 'кадр ' + Math.floor(t * FPS + 0.01) + ' · усього ' + fmt(duration());
  if (headNode){ headNode.style.left = pct(t); playedNode.style.width = pct(t); }
  $('line').setAttribute('aria-valuenow', t.toFixed(1));
  $('line').setAttribute('aria-valuetext', fmt(t));
  var i = -1;
  ver.transcript.forEach(function(l, k){ if (t >= l.s - 0.02 && t < l.e) i = k; });
  if (i !== activeLine){
    var items = $('speech').children;
    if (items[activeLine]) items[activeLine].classList.remove('on');
    activeLine = i;
    if (items[i]){
      items[i].classList.add('on');
      var box = $('speech');
      if (items[i].offsetTop < box.scrollTop || items[i].offsetTop + items[i].offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = items[i].offsetTop - 8;
    }
  }
  drawPin(t);
}
(function(){
  var line = $('line'), drag = false, wasPlaying = false;
  function at(e){ var r = line.getBoundingClientRect(); seek((e.clientX - r.left) / r.width * duration()); }
  line.addEventListener('pointerdown', function(e){
    drag = true; wasPlaying = !video.paused; video.pause();
    try { line.setPointerCapture(e.pointerId); } catch(x){}
    at(e);
  });
  line.addEventListener('pointermove', function(e){ if (drag) at(e); });
  function end(){ if (drag && wasPlaying) play(); drag = false; }
  line.addEventListener('pointerup', end);
  line.addEventListener('pointercancel', end);
})();

/* ---------- point on the frame ---------- */
/* the picture may not fill the 9:16 box exactly, so percentages are of the picture */
function picture(){
  var w = $('frame').clientWidth, h = $('frame').clientHeight, vw = video.videoWidth || 9, vh = video.videoHeight || 16;
  var k = Math.min(w / vw, h / vh), pw = vw * k, ph = vh * k;
  return {x:(w - pw) / 2, y:(h - ph) / 2, w:pw, h:ph};
}
function drawPin(t){
  var p = null;
  if (form && form.v === ver.v && form.x !== null) p = form;
  else if (selected){
    var n = notesOf(reel.id).filter(function(x){ return x.path === selected; })[0];
    if (n && n.v === ver.v && n.x !== null && n.t !== null && t >= n.t - 0.3 && t <= (n.tEnd === null ? n.t : n.tEnd) + 0.3) p = n;
    else if (n && n.v === ver.v && n.x !== null && n.t === null) p = n;
  }
  var pin = $('pin');
  pin.hidden = !p;
  if (!p) return;
  var box = picture();
  pin.style.left = (box.x + box.w * p.x / 100) + 'px';
  pin.style.top = (box.y + box.h * p.y / 100) + 'px';
}
function setAim(on){
  aiming = on;
  $('frame').classList.toggle('aim', on);
  $('fpoint').setAttribute('aria-pressed', String(on));
  $('tap').setAttribute('aria-label', on ? 'Постав точку на кадрі' : 'Грати або пауза');
}
$('tap').addEventListener('click', function(e){
  if (!aiming || !form){ toggle(); return; }
  var r = $('frame').getBoundingClientRect(), box = picture();
  var x = e.detail ? (e.clientX - r.left - box.x) / box.w * 100 : 50, y = e.detail ? (e.clientY - r.top - box.y) / box.h * 100 : 50;
  form.x = Math.round(Math.max(0, Math.min(100, x)) * 10) / 10;
  form.y = Math.round(Math.max(0, Math.min(100, y)) * 10) / 10;
  setAim(false);
  keepForm(); drawForm(); tick();
  $('fmsg').textContent = 'Точку поставлено.';
});

/* ---------- form, the draft survives a reload ---------- */
function draftKey(id){ return 'draft:' + id; }
function hasText(){ return form && form.text.trim() !== '' && !(form.base && form.text === form.base.text && form.kind === form.base.kind && form.t === form.base.t && form.tEnd === form.base.tEnd && form.x === form.base.x); }
function keepForm(){ if (form) localSet(draftKey(reel.id), form); }
function openForm(data, focus){
  form = Object.assign({path:null, base:null, v:ver.v, t:null, tEnd:null, kind:'other', text:'', x:null, y:null}, data);
  keepForm(); setAim(false);
  $('fask').hidden = true; $('fmsg').textContent = '';
  $('form').hidden = false;
  drawForm(); drawLine();
  $('form').scrollIntoView({block:'nearest', behavior:'auto'});
  if (focus){ var t = $('ftext'); t.focus({preventScroll:true}); t.setSelectionRange(t.value.length, t.value.length); }
}
function closeForm(){
  if (reel) localDel(draftKey(reel.id));
  form = null; setAim(false);
  $('form').hidden = true;
  if (document.activeElement && $('form').contains(document.activeElement)) document.activeElement.blur();
  if (ver) drawLine();
}
/* never replace a half-written fix with a new one */
function busyForm(){
  if (!hasText()) return false;
  $('fmsg').textContent = 'Спершу збережи або скасуй цю правку. Секунду можна оновити кнопкою «Секунда = зараз».';
  $('form').scrollIntoView({block:'nearest'});
  $('ftext').focus({preventScroll:true});
  return true;
}
function newHere(){
  if (!ver) return;
  video.pause();
  if (busyForm()) return;
  openForm({t:Math.round(now() * 100) / 100});
}
function drawForm(){
  if (!form) return;
  $('ftitle').textContent = (form.path ? 'Зміна правки' : form.t === null ? 'Загальна правка' : 'Нова правка') + ' · v' + form.v;
  $('fwhen').textContent = range(form.t, form.tEnd);
  $('ftimes').hidden = form.t === null || form.v !== ver.v;
  $('fnoend').hidden = form.tEnd === null;
  $('fpointrow').hidden = form.v !== ver.v;
  $('fnopoint').hidden = form.x === null;
  $('fpoint').textContent = form.x === null ? 'Точка на кадрі' : 'Переставити точку';
  $('kinds').querySelectorAll('button').forEach(function(b){ b.setAttribute('aria-checked', String(b.getAttribute('data-k') === form.kind)); });
  if ($('ftext').value !== form.text) $('ftext').value = form.text;
  var remote = '';
  if (form.path){
    var d = docs[form.path], n = d && view(d);
    if (!n || !n.reelId) remote = 'Цю правку видалили на іншому пристрої. Збереження створить її знову.';
    else if (form.base && str(n.text) !== form.base.text && str(n.text) !== form.text) remote = 'Поки ти редагував, правку змінили: «' + str(n.text) + '». Збереження запише твій варіант.';
  }
  if (form.v !== ver.v) remote = (remote ? remote + ' ' : '') + 'Ця правка для v' + form.v + '. Щоб міняти секунди чи точку, перемкни на v' + form.v + '.';
  $('fremote').textContent = remote;
}
Object.keys(KINDS).forEach(function(k){
  $('kinds').append(el('button', {type:'button', role:'radio', 'data-k':k, text:KINDS[k], onclick:function(){ form.kind = k; keepForm(); drawForm(); }}));
});
QUICK.forEach(function(q){
  $('quick').append(btn(q[0], function(){
    var cur = form.text.trim();
    if (cur.indexOf(q[0]) < 0) form.text = cur ? cur + ', ' + q[0] : q[0];
    form.kind = q[1];
    keepForm(); drawForm();
    $('fmsg').textContent = '';
  }));
});
$('ftext').addEventListener('input', function(){ form.text = $('ftext').value; keepForm(); $('fmsg').textContent = ''; });
$('fnow').addEventListener('click', function(){
  video.pause();
  form.t = Math.round(now() * 100) / 100;
  if (form.tEnd !== null && form.tEnd <= form.t) form.tEnd = null;
  keepForm(); drawForm(); drawLine();
});
$('fend').addEventListener('click', function(){
  video.pause();
  var t = Math.round(now() * 100) / 100;
  if (Math.abs(t - form.t) < 0.05){ $('fmsg').textContent = 'Перемотай далі по відео і натисни «Кінець тут».'; return; }
  if (t < form.t){ form.tEnd = form.t; form.t = t; } else form.tEnd = t;
  $('fmsg').textContent = '';
  keepForm(); drawForm(); drawLine();
});
$('fnoend').addEventListener('click', function(){ form.tEnd = null; keepForm(); drawForm(); drawLine(); });
$('fpoint').addEventListener('click', function(){
  video.pause();
  if (!aiming && form.t !== null) seek(form.t);
  setAim(!aiming);
  $('fmsg').textContent = aiming ? 'Торкнись потрібного місця на кадрі.' : '';
  if (aiming) $('frame').scrollIntoView({block:'nearest'});
});
$('fnopoint').addEventListener('click', function(){ form.x = form.y = null; setAim(false); keepForm(); drawForm(); tick(); });
$('fcancel').addEventListener('click', function(){
  if (hasText()){ $('fask').hidden = false; $('fdrop').focus(); } else closeForm();
});
$('fdrop').addEventListener('click', closeForm);
$('fkeep').addEventListener('click', function(){ $('fask').hidden = true; $('ftext').focus(); });
$('form').addEventListener('submit', function(e){
  e.preventDefault();
  if (!form) return;
  var text = form.text.trim();
  if (!text){ $('fmsg').textContent = 'Напиши, що зробити, або натисни швидку кнопку.'; $('ftext').focus(); return; }
  var path = form.path || 'notes/' + reel.id + '-' + Date.now() + Math.random().toString(36).slice(2, 5);
  var fields = {reelId:reel.id, v:form.v, t:form.t, tEnd:form.tEnd, kind:form.kind, text:text, x:form.x, y:form.y};
  var cur = form.path && docs[path] ? view(docs[path]) : null;
  if (!cur || !cur.reelId) Object.assign(fields, {status:'new', answer:'', at:Date.now()});
  else {
    /* send only what the user changed; a changed fix is new again, the answer stays */
    Object.keys(fields).forEach(function(k){ if (form.base && k in form.base && form.base[k] === fields[k]) delete fields[k]; });
    delete fields.reelId; delete fields.v;
    if (!Object.keys(fields).length){ closeForm(); return; }
    fields.status = 'new';
  }
  selected = path;
  closeForm();
  save(path, fields);
});

/* ---------- transcript ---------- */
function drawSpeech(){
  var box = $('speech');
  box.replaceChildren();
  activeLine = -1;
  if (!ver.transcript.length){ box.append(el('li', {cls:'muted small', text:'Для цієї версії тексту ще немає.'})); activeLine = -1; return; }
  ver.transcript.forEach(function(l){
    box.append(el('li', null,
      el('button', {type:'button', onclick:function(){ seek(l.s + 0.001); }}, el('time', {text:fmt(l.s)}), el('span', {text:l.text})),
      el('button', {type:'button', cls:'fix', text:'Виправити слово', 'aria-label':'Виправити слово: ' + l.text, onclick:function(){
        video.pause(); seek(l.s + 0.001);
        if (busyForm()) return;
        openForm({t:l.s, tEnd:l.e > l.s ? l.e : null, kind:'subs', text:l.text}, true);
        $('fmsg').textContent = 'Виправ слово прямо в тексті й збережи.';
      }})));
  });
}

/* ---------- notes ---------- */
function showNote(n){
  selected = n.path;
  loop.on = false; $('lon').setAttribute('aria-pressed', 'false');
  if (n.tEnd !== null){ loop.a = n.t; loop.b = n.tEnd; } else loop.a = loop.b = null;
  video.pause();
  if (n.v !== ver.v && playable(reel).some(function(x){ return x.v === n.v; })) setVersion(n.v, n.t === null ? now() : n.t);
  else if (n.t !== null) seek(n.t + 0.001);
  drawLine();
  $('frame').scrollIntoView({block:'nearest'});
}
function noteNode(n, old){
  var meta = el('span', {cls:'meta'},
    el('b', {text:range(n.t, n.tEnd)}),
    el('span', {text:KINDS[n.kind]}),
    old ? el('span', {text:'з v' + n.v}) : null,
    el('span', {cls:'st', 'data-s':n.status, text:old && n.status === 'new' ? 'ще не зроблено' : NOTE_STATUS[n.status]}),
    n.x !== null ? el('span', {text:'є точка'}) : null,
    docs[n.path] && Object.keys(docs[n.path].patch).length ? el('span', {text:'ще не збережено'}) : null);
  var go = el('button', {type:'button', cls:'go', onclick:function(){ showNote(n); }}, meta, el('span', {cls:'pre', text:n.text, style:'display:block'}));
  var row;
  if (askDelete === n.path){
    row = el('div', {cls:'row'}, el('span', {cls:'small', text:'Видалити цю правку?'}),
      btn('Видалити', function(){
        askDelete = null;
        if (form && form.path === n.path) closeForm();
        remove(n.path);
      }),
      btn('Лишити', function(){ askDelete = null; drawNotes(true); }));
  } else {
    row = el('div', {cls:'row'},
      btn('Змінити', function(){
        if (form && form.path !== n.path && busyForm()) return;
        showNote(n);
        var f = {path:n.path, v:n.v, t:n.t, tEnd:n.tEnd, kind:n.kind, text:n.text, x:n.x, y:n.y};
        f.base = {v:n.v, t:n.t, tEnd:n.tEnd, kind:n.kind, text:n.text, x:n.x, y:n.y};
        openForm(f);
      }),
      btn('Видалити', function(){ askDelete = n.path; drawNotes(true); }));
  }
  return el('li', {cls:'note' + (n.status === 'done' ? ' done' : '')}, go,
    n.answer ? el('p', {cls:'answer pre', text:(U.answerPrefix || 'Відповідь: ') + n.answer}) : null, row);
}
function drawNotes(force){
  var all = notesOf(reel.id), st = statusOf(reel);
  var mine = all.filter(function(n){ return n.v === ver.v; }), old = all.filter(function(n){ return n.v < ver.v; }),
      later = all.filter(function(n){ return n.v > ver.v; });
  var next = JSON.stringify([ver.v, st, all, askDelete, askApprove, Object.keys(docs).filter(function(p){ return Object.keys(docs[p].patch).length; })]);
  $('status').textContent = STATUS[st.key]; $('status').setAttribute('data-s', st.key);
  if (next === sig && !force) return;
  sig = next;
  var out = [];
  if (ver.changes.length) out.push(el('div', {cls:'sect'}, el('h3', {text:'Що змінено у v' + ver.v}),
    el('ul', {cls:'changes small'}, ver.changes.map(function(c){ return el('li', {text:c}); }))));
  out.push(el('div', {cls:'sect'}, el('h3', {text:'До v' + ver.v + ': ' + mine.length}),
    mine.length ? el('ul', {cls:'cards'}, mine.map(function(n){ return noteNode(n); }))
      : el('p', {cls:'muted small', text:'Поки немає. Зупини відео там, де щось не так, і натисни «Правка тут».'})));
  if (old.length){
    var done = old.filter(function(n){ return n.status === 'done'; }).length;
    out.push(el('div', {cls:'sect'}, el('h3', {text:'З попередніх версій: зроблено ' + done + ' з ' + old.length}),
      el('ul', {cls:'cards'}, old.map(function(n){ return noteNode(n, true); }))));
  }
  if (later.length) out.push(el('p', {cls:'muted small sect', text:'Ще ' + later.length + ' ' + plural(later.length, 'правка', 'правки', 'правок') + ' у новішій версії.'}));
  $('notelist').replaceChildren.apply($('notelist'), out);
  drawSubmit(all, st);
  drawLine();
}
function setStatus(key){
  save('reels/' + reel.id, {status:key, v:last(reel).v, at:Date.now()});
}
function drawSubmit(all, st){
  var fresh = all.filter(function(n){ return n.status === 'new'; });
  var after = fresh.filter(function(n){ return st.at && n.at > st.at; });
  var text = '', buttons = [];
  if (st.key === 'done') text = 'Затверджено.';
  else if (st.key === 'sent') text = 'Статус «' + STATUS.sent + '». ' + (U.sentHint || 'Напиши в чат: глянь монтажну') + (after.length ? '. Після відправки є нові правки: ' + after.length + '.' : '');
  if (askApprove){
    text = 'Є нових правок: ' + fresh.length + '. Все одно затвердити?';
    buttons = [btn('Так, затвердити', function(){ askApprove = false; setStatus('done'); }), btn('Ні', function(){ askApprove = false; drawNotes(true); })];
  } else if (st.key === 'done'){
    buttons = [btn('Повернути на правки', function(){ setStatus('review'); })];
  } else {
    if (st.key !== 'sent' || after.length) buttons.push(btn('Відправити правки', function(){
      if (!fresh.length){ $('smsg').textContent = 'Нових правок ще немає.'; return; }
      if (hasText()){ $('smsg').textContent = 'Є недописана правка. Спершу збережи її або скасуй.'; return; }
      setStatus('sent');
    }, 'primary'));
    buttons.push(btn('Затверджую', function(){
      if (fresh.length){ askApprove = true; drawNotes(true); } else setStatus('done');
    }));
  }
  $('smsg').textContent = text;
  $('sbuttons').replaceChildren.apply($('sbuttons'), buttons);
}

/* ---------- versions and routing ---------- */
function drawVersions(){
  var box = $('versions');
  box.hidden = playable(reel).length < 2;
  box.replaceChildren.apply(box, playable(reel).map(function(x){
    return el('button', {type:'button', text:'v' + x.v, 'aria-pressed':String(x === ver), onclick:function(){
      if (x === ver) return;
      setVersion(x.v, now(), !video.paused);
      box.querySelector('[aria-pressed=true]').focus();
    }});
  }));
}
function setVersion(v, at, playing){
  ver = reel.versions.filter(function(x){ return x.v === v; })[0] || last(reel);
  sig = ''; headNode = null;
  setAim(false);
  drawVersions(); drawSpeech();
  loadVideo(at, playing);
  drawForm(); drawNotes(true); drawLine(); drawTools();
}
function openReel(r, keep){
  reel = r; selected = null; askDelete = null; askApprove = false;
  loop = {a:null, b:null, on:false}; $('lon').setAttribute('aria-pressed', 'false');
  $('title').textContent = r.title;
  $('smsg').textContent = '';
  $('boot').hidden = true; $('list').hidden = true; $('view').hidden = false;
  var draft = localGet(draftKey(r.id));
  var v = keep && keep.v ? keep.v : draft && draft.v ? draft.v : last(r).v;
  var t = keep && keep.t != null ? keep.t : draft && draft.t != null ? draft.t : 0;
  form = null; $('form').hidden = true;
  setVersion(v, t);
  if (draft){
    openForm(draft);
    $('fmsg').textContent = hasText() ? 'Відновив недописану правку.' : '';
  }
  window.scrollTo(0, 0);
  $('title').focus({preventScroll:true});
}
function route(keep){
  var h = location.hash.slice(1);
  var r = REELS.filter(function(x){ return x.id === h && x.versions.length; })[0];
  if (r){ openReel(r, keep && keep.id === r.id ? keep : null); return; }
  stopLoading(); video.pause();
  reel = ver = form = null;
  $('upload').hidden = true;
  $('view').hidden = true; $('boot').hidden = true; $('list').hidden = false;
  drawList();
  window.scrollTo(0, 0);
}
function redraw(){
  if (first || !REELS.length) return;
  if (!reel){ drawList(); return; }
  drawNotes();
  drawForm();
}

/* ---------- controls ---------- */
$('back').addEventListener('click', function(){ location.hash = ''; });
$('play').addEventListener('click', toggle);
$('here').addEventListener('click', newHere);
$('general').addEventListener('click', function(){
  video.pause();
  if (busyForm()) return;
  openForm({t:null}, true);
});
document.querySelectorAll('.steps button').forEach(function(b){
  b.addEventListener('click', function(){
    if (b.hasAttribute('data-f')) step(Number(b.getAttribute('data-f')));
    else seek(now() + Number(b.getAttribute('data-s')));
  });
});
$('speed').querySelectorAll('button').forEach(function(b){ b.addEventListener('click', function(){ setRate(Number(b.getAttribute('data-r'))); }); });
setRate(1);
function loopLabel(t){
  $('looplabel').textContent = t || 'Повтор відрізка' + (loop.a !== null || loop.b !== null ? ': ' + fmt(loop.a || 0) + ' – ' + fmt(loop.b === null ? duration() : loop.b) : '');
}
$('la').addEventListener('click', function(){ loop.a = now(); if (loop.b !== null && loop.b <= loop.a) loop.b = null; loopLabel(); drawLine(); });
$('lb').addEventListener('click', function(){ loop.b = now(); if (loop.a !== null && loop.a >= loop.b) loop.a = null; loopLabel(); drawLine(); });
$('lon').addEventListener('click', function(){
  if (!loop.on && loop.a === null && loop.b === null){ loopLabel('Спершу познач «Від цієї» чи «До цієї»'); return; }
  loop.on = !loop.on;
  $('lon').setAttribute('aria-pressed', String(loop.on));
  loopLabel();
  if (loop.on){ if (loop.b === null) loop.b = duration(); seek(loop.a || 0); play(); }
});
video.addEventListener('seeked', function(){ loopLabel(); });
$('zbtn').addEventListener('click', function(){
  var on = $('zones').hidden;
  $('zones').hidden = !on;
  $('zbtn').setAttribute('aria-pressed', String(on));
  $('zbtn').textContent = on ? 'Зони Instagram: видно (приблизно)' : 'Зони Instagram';
});
document.addEventListener('keydown', function(e){
  if (!ver || e.ctrlKey || e.metaKey || e.altKey) return;
  var t = e.target;
  if (/^(TEXTAREA|INPUT|SELECT)$/.test(t.tagName)){
    if (e.key === 'Escape') t.blur();
    return;
  }
  if (e.code === 'Space'){
    /* a button reached with Tab keeps its own Space */
    if (t.tagName === 'BUTTON' && t.id !== 'tap' && t.matches(':focus-visible')) return;
    e.preventDefault(); if (!e.repeat) toggle();
  }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight'){ e.preventDefault(); seek(now() + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 5 : 1)); }
  else if (e.code === 'Comma'){ e.preventDefault(); step(-1); }
  else if (e.code === 'Period'){ e.preventDefault(); step(1); }
  else if (e.code === 'KeyM'){ e.preventDefault(); newHere(); if (form) $('ftext').focus(); }
});
/* Space on a mouse-focused button must not also click it */
document.addEventListener('keyup', function(e){
  if (ver && e.code === 'Space' && e.target.tagName === 'BUTTON' && !e.target.matches(':focus-visible')) e.preventDefault();
});
addEventListener('resize', function(){ if (ver) tick(); });
addEventListener('hashchange', function(){ if (!first) route(); });

/* ---------- start ---------- */
/* ---------- files: new version, space used, deleting an old video ---------- */
var LIMIT = 50 * 1048576, TOTAL = 1024 * 1048576;
function drawUsage(){
  App.usage().then(function(n){
    $('usage').textContent = 'Файли займають ' + bytes(n) + ' з 1 ГБ (місце на весь проєкт спільне).' + (n > TOTAL * 0.8 ? ' Видали старі версії.' : '');
  }, function(){ $('usage').textContent = 'Не вдалося порахувати, скільки місця зайнято.'; });
}
var askVideo = 0;
function drawTools(){
  if (!reel) return;
  var out = [btn('Нова версія', function(){ openUpload(reel); })];
  if (reel.cardId) out.push(el('a', {cls:'btn', href:'index.html#card-' + encodeURIComponent(reel.cardId), text:'Картка в плані'}));
  playable(reel).filter(function(x){ return x !== last(reel); }).forEach(function(x){
    if (askVideo === x.v) out.push(el('span', {cls:'small', text:'Видалити відео v' + x.v + ' назавжди? Правки лишаться.'}),
      btn('Видалити', function(){ askVideo = 0; deleteVideo(x.v); }), btn('Лишити', function(){ askVideo = 0; drawTools(); }));
    else out.push(btn('Видалити відео v' + x.v, function(){ askVideo = x.v; drawTools(); }));
  });
  $('reeltools').replaceChildren.apply($('reeltools'), out);
}
function deleteVideo(v){
  var id = reel.id, path = 'reelmeta/' + id;
  note('Видаляю…');
  db.doc(path).get().then(function(snap){
    var meta = snap.data(), x = arr(meta.versions).filter(function(y){ return Number(y.v) === v; })[0];
    var files = [x.file, x.poster].filter(Boolean);
    return App.removeFiles(files).then(function(gone){
      if (files.length && !gone.length) throw new Error('denied');
      x.file = ''; x.poster = '';
      return db.doc(path).set(meta);
    });
  }).then(function(){ note('Відео v' + v + ' видалено.'); drawUsage(); }, function(){ note('Не видалилось. Спробуй ще раз.'); });
}
function openUpload(r){
  $('upload').reset();
  $('upid').value = r ? r.id : ''; $('upid').readOnly = !!r;
  $('upname').value = r ? r.title : ''; $('upcard').value = r ? r.cardId : '';
  $('uptitle').textContent = r ? 'Нова версія' : 'Новий рілс';
  $('upmsg').textContent = '';
  $('upload').hidden = false;
  $('upload').scrollIntoView({block:'start'});
  (r ? $('upvideo') : $('upid')).focus({preventScroll:true});
}
function sendUpload(e){
  e.preventDefault();
  function say(t){ $('upmsg').textContent = t; }
  var id = $('upid').value.trim(), file = $('upvideo').files[0], poster = $('upposter').files[0], data;
  if (!/^[a-z0-9-]{2,40}$/.test(id)) return say('Ім\'я: лише a-z, цифри й дефіс.');
  if (!file || file.type !== 'video/mp4') return say('Обери відео mp4.');
  if (file.size > LIMIT) return say('Відео більше за 50 МБ. Стисни його.');
  if (poster && !/^image\/(jpeg|png|webp)$/.test(poster.type)) return say('Постер: jpg, png або webp.');
  if (poster && poster.size > LIMIT) return say('Постер завеликий.');
  try { data = $('upjson').value.trim() ? JSON.parse($('upjson').value) : {}; } catch(x){ return say('JSON з таймінгами не читається. Перевір дужки й коми.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return say('JSON має бути об\'єктом { }.');
  var path = 'reelmeta/' + id, stamp = Date.now().toString(36), sent = [];
  $('upgo').disabled = true; say('Завантажую. Не закривай сторінку.');
  db.doc(path).get().then(function(snap){
    var meta = snap.exists ? snap.data() : {id:id, date:new Date().toISOString().slice(0, 10), versions:[]};
    var v = arr(meta.versions).reduce(function(n, x){ return Math.max(n, Number(x.v) || 0); }, 0) + 1;
    var video = 'video/' + id + '-v' + v + '-' + stamp + '.mp4';
    var image = poster ? 'poster/' + id + '-v' + v + '-' + stamp + '.' + {'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[poster.type] : '';
    return App.upload(video, file, 'video/mp4').then(function(){
      sent.push(video);
      if (image) return App.upload(image, poster, poster.type).then(function(){ sent.push(image); });
    }).then(function(){
      meta.title = $('upname').value.trim() || meta.title || id;
      meta.cardId = $('upcard').value.trim();
      meta.status = 'review';
      meta.versions = arr(meta.versions).concat({v:v, file:video, poster:image, duration:Number(data.duration) || 0,
        created:new Date().toISOString().slice(0, 10), changes:arr(data.changes), transcript:arr(data.transcript), cuts:arr(data.cuts)});
      return db.doc(path).set(meta);
    }).then(function(){ say('Версію v' + v + ' завантажено.'); $('upvideo').value = ''; $('upposter').value = ''; drawUsage(); });
  }).catch(function(){
    if (sent.length) App.removeFiles(sent).catch(function(){});
    say('Не завантажилось. Перевір інтернет і вільне місце, тоді спробуй ще раз.');
  }).then(function(){ $('upgo').disabled = false; });
}
$('upload').addEventListener('submit', sendUpload);
$('upcancel').addEventListener('click', function(){ $('upload').hidden = true; });
$('newreel').addEventListener('click', function(){ openUpload(null); });
$('back').addEventListener('click', function(){ $('upload').hidden = true; });

/* ---------- reels from the database ---------- */
var first = true;
function onReels(q){
  REELS = q.docs.map(function(d){ var r = d.data(); r.id = d.id; return normReel(r); })
    .filter(function(r){ return /^[A-Za-z0-9_-]+$/.test(r.id) && r.versions.length; });
  if (first){ first = false; route(); drawUsage(); return; }
  var found = reel && REELS.filter(function(r){ return r.id === reel.id; })[0];
  if (!found){ route(); return; }
  var was = ver, grew = last(found).v > last(reel).v;
  reel = found; $('title').textContent = reel.title;
  ver = reel.versions.filter(function(x){ return x.v === was.v; })[0] || last(reel);
  sig = '';
  if (ver.file !== was.file) setVersion(last(reel).v, now());
  else { drawVersions(); drawNotes(true); drawTools(); if (grew) note('Є нова версія: v' + last(reel).v + '.'); }
}
function load(){
  $('boottext').textContent = 'Відкриваю монтажну…';
  $('bootretry').hidden = true;
  db.doc('content/ui').get().then(function(s){
    if (s.exists) U = s.data();
    if (U.sentStatus) STATUS.sent = U.sentStatus;
  }).catch(function(){}).then(function(){
    db.collection('reelmeta').onSnapshot(onReels, function(){
      $('boottext').textContent = 'Список рілсів не завантажився. Перевір інтернет.';
      $('bootretry').hidden = false;
    });
  });
}
$('bootretry').addEventListener('click', function(){ location.reload(); });
App.start(function(){ initStore(); load(); });
})();
