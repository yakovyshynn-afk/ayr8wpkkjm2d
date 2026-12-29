/* Кешується лише оболонка з цього ж сайту. Зміст, відео й запити до бази сюди не потрапляють. */
var CACHE = 'shell-1798564371';
var FILES = ['./','index.html','montazh.html','shell.css','plan.css','montazh.css','config.js','db.js','shell.js','plan.js','montazh.js','vendor/supabase.js','manifest.webmanifest',
  'icons/icon-180.png','icons/icon-192.png','icons/icon-512.png','fonts/Montserrat-VF.ttf',
  'fonts/inter-cyrillic-400.woff2','fonts/inter-cyrillic-500.woff2','fonts/inter-cyrillic-600.woff2','fonts/inter-latin-400.woff2','fonts/inter-latin-500.woff2','fonts/inter-latin-600.woff2'];
var ALLOWED = FILES.map(function(f){ return new URL(f, self.location).href; });
self.addEventListener('install', function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){ return Promise.all(FILES.map(function(f){ return c.add(f).catch(function(){}); })); }));
  self.skipWaiting();
});
self.addEventListener('activate', function(e){
  e.waitUntil(caches.keys().then(function(k){ return Promise.all(k.filter(function(n){ return n.indexOf('shell-') === 0 && n !== CACHE; }).map(function(n){ return caches.delete(n); })); }).then(function(){ return self.clients.claim(); }));
});
self.addEventListener('fetch', function(e){
  var url = e.request.url.split('#')[0].split('?')[0];
  if (e.request.method !== 'GET' || ALLOWED.indexOf(url) < 0) return;
  e.respondWith(fetch(e.request).then(function(r){
    if (r.ok){ var copy = r.clone(); caches.open(CACHE).then(function(c){ c.put(url, copy); }); }
    return r;
  }).catch(function(){ return caches.match(url); }));
});
