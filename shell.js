/* Спільна оболонка: вхід, нижня панель, файли із закритого сховища. */
(function(){
'use strict';
var BUCKET = 'rob-media';
var client = null, startFn = null, started = false, blobs = {};
var page = /montazh\.html$/.test(location.pathname) ? 'montazh' : 'index';

function $(id){ return document.getElementById(id); }
function el(tag, text, cls){ var n = document.createElement(tag); if (text) n.textContent = text; if (cls) n.className = cls; return n; }

var App = window.App = {
  db:null,
  start:function(fn){ startFn = fn; },
  signed:function(path){
    return client.storage.from(BUCKET).createSignedUrl(path, 3600).then(function(r){
      if (r.error) throw r.error;
      return r.data.signedUrl;
    });
  },
  media:function(path){
    if (blobs[path]) return blobs[path];
    return blobs[path] = App.signed(path).then(function(u){ return fetch(u); }).then(function(r){
      if (!r.ok) throw new Error('http');
      return r.blob();
    }).then(function(b){ return URL.createObjectURL(b); }).catch(function(e){ delete blobs[path]; throw e; });
  },
  upload:function(path, file, type){
    return client.storage.from(BUCKET).upload(path, file, {contentType:type, upsert:false}).then(function(r){ if (r.error) throw r.error; });
  },
  removeFiles:function(paths){
    return client.storage.from(BUCKET).remove(paths).then(function(r){
      if (r.error) throw r.error;
      paths.forEach(function(p){ delete blobs[p]; });
      return r.data || [];
    });
  },
  usage:function(){
    return Promise.all(['video','poster','img'].map(function(dir){
      return client.storage.from(BUCKET).list(dir, {limit:1000}).then(function(r){
        if (r.error) throw r.error;
        return r.data.reduce(function(n, f){ return n + ((f.metadata && f.metadata.size) || 0); }, 0);
      });
    })).then(function(a){ return a[0] + a[1] + a[2]; });
  },
  current:function(screen){
    var more = ['doroha','kontsert','rezultaty'].indexOf(screen) > -1;
    document.querySelectorAll('#navbar [data-s]').forEach(function(a){
      if (a.getAttribute('data-s') === screen || (more && a.getAttribute('data-s') === 'more')) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    closeSheet();
  },
  lock:function(on){ $('navbar').inert = on; }
};

/* ---------- navigation ---------- */
function href(screen){ return page === 'index' ? '#' + screen : 'index.html#' + screen; }
function link(screen, text, url){
  var a = el('a', text); a.href = url || href(screen); a.setAttribute('data-s', screen); return a;
}
function closeSheet(){
  var s = $('sheet'), b = $('morebtn');
  if (s){ s.hidden = true; b.setAttribute('aria-expanded', 'false'); }
}
function pendingKeys(){
  var a = [];
  try { for (var i = 0; i < localStorage.length; i++){ var k = localStorage.key(i); if (k.indexOf('rob:') === 0) a.push(k); } } catch(e){}
  return a;
}
function logout(){
  pendingKeys().forEach(function(k){ try { localStorage.removeItem(k); } catch(e){} });
  client.auth.signOut({scope:'local'}).catch(function(){}).then(function(){ location.href = 'index.html'; });
}
function buildNav(){
  var nav = $('navbar'), ul = el('ul');
  var sheet = el('div'); sheet.id = 'sheet'; sheet.hidden = true;
  var more = el('button', 'Ще'); more.type = 'button'; more.id = 'morebtn'; more.setAttribute('data-s', 'more');
  more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-controls', 'sheet');
  more.addEventListener('click', function(){ sheet.hidden = !sheet.hidden; more.setAttribute('aria-expanded', String(!sheet.hidden)); ask.hidden = true; });
  var out = el('button', 'Вийти'); out.type = 'button'; out.id = 'logout';
  var ask = el('div'); ask.id = 'logoutask'; ask.hidden = true;
  var yes = el('button', 'Вийти все одно'); yes.type = 'button'; yes.addEventListener('click', logout);
  var no = el('button', 'Лишитись'); no.type = 'button'; no.addEventListener('click', function(){ ask.hidden = true; });
  ask.append(el('p', 'Є незбережене або чернетки. Після виходу вони зникнуть з цього пристрою.'), yes, no);
  out.addEventListener('click', function(){ if (pendingKeys().length) ask.hidden = false; else logout(); });
  sheet.append(link('doroha','Дорога'), link('kontsert','Концерт'), link('rezultaty','Цифри'), out, ask);
  [link('sohodni','Сьогодні'), link('kontent','Контент'), link('zniomka','Зйомка'), link('montazh','Монтаж','montazh.html'), more].forEach(function(n){
    var li = el('li'); li.append(n); ul.append(li);
  });
  nav.replaceChildren(sheet, ul);
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape') closeSheet(); });
  if (page === 'montazh') App.current('montazh');
}

/* ---------- login ---------- */
function gate(mode, message){
  $('app').hidden = true;
  $('gate').hidden = false;
  $('loginform').hidden = mode !== 'login';
  $('retryload').hidden = mode !== 'offline';
  $('gatetitle').textContent = mode === 'offline' ? 'Немає інтернету' : 'Вхід';
  $('gatemsg').textContent = message || '';
}
function run(){
  if (started) return;
  started = true;
  App.db = window.RobDB(client);
  $('gate').hidden = true;
  $('app').hidden = false;
  buildNav();
  if (startFn) startFn();
}
var OFFLINE = 'Підключись і спробуй ще раз. Недописане лишається на цьому пристрої.';
function check(){
  return client.rpc('rob_is_owner').then(function(r){
    if (r.error) return gate('offline', OFFLINE);
    if (r.data !== true){
      return client.auth.signOut({scope:'local'}).then(function(){ gate('login', 'Цей обліковий запис не має доступу.'); });
    }
    run();
  }, function(){ gate('offline', OFFLINE); });
}
function boot(){
  var c = window.CONFIG;
  if (!c || /PROJECT\.supabase/.test(c.url) || !window.supabase){
    gate('none', !window.supabase ? 'Сторінка неповна: немає vendor/supabase.js.' : 'Ще не налаштовано.');
    return;
  }
  client = window.supabase.createClient(c.url, c.key, {auth:{persistSession:true, autoRefreshToken:true, detectSessionInUrl:false, storageKey:'rob-auth'}});
  client.auth.onAuthStateChange(function(event){ if (event === 'SIGNED_OUT' && started) location.href = 'index.html'; });
  client.auth.getSession().then(function(r){
    if (r.data && r.data.session) return check();
    if (!navigator.onLine) return gate('offline', OFFLINE);
    gate('login');
  }).catch(function(){ gate('offline', OFFLINE); });
}
$('loginform').addEventListener('submit', function(e){
  e.preventDefault();
  var go = $('loginbtn'), email = $('email').value.trim(), password = $('password').value;
  if (!email || !password){ $('gatemsg').textContent = 'Впиши пошту й пароль.'; return; }
  go.disabled = true; $('gatemsg').textContent = 'Входжу…';
  client.auth.signInWithPassword({email:email, password:password}).then(function(r){
    go.disabled = false;
    if (r.error){
      $('gatemsg').textContent = r.error.status ? 'Не вдалося увійти. Перевір пошту й пароль.' : 'Немає зв\'язку. Спробуй ще раз.';
      return;
    }
    $('password').value = ''; $('gatemsg').textContent = '';
    return check();
  }).catch(function(){ go.disabled = false; $('gatemsg').textContent = 'Немає зв\'язку. Спробуй ще раз.'; });
});
$('retryload').addEventListener('click', function(){ location.reload(); });
function net(){ $('offline').hidden = navigator.onLine; }
addEventListener('online', net); addEventListener('offline', net); net();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function(){});
/* the page script registers App.start right after this file */
document.addEventListener('DOMContentLoaded', boot);
})();
