/* Той самий API, що db у claude.ai, поверх Supabase: таблиця rob_docs, запис через rob_save з перевіркою rev. */
(function(){
'use strict';

function canon(v){
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function(k){ return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
function copy(v){ return v == null ? v : JSON.parse(JSON.stringify(v)); }

window.RobDB = function(client){
  var cache = {};   /* col -> id -> {rev, data}; data === null means deleted */
  var subs = {};    /* col -> [{ok, fail}] */
  var loaded = {};
  var queue = {};

  function bag(col){ return cache[col] || (cache[col] = {}); }
  function apply(col, id, data, rev){
    var cur = bag(col)[id];
    if (cur && cur.rev > rev) return false;
    if (cur && cur.rev === rev) return false;
    bag(col)[id] = {rev:rev, data:data};
    return true;
  }
  function snapshot(col){
    var b = bag(col);
    return {metadata:{fromCache:false}, docs:Object.keys(b).filter(function(id){ return b[id].data !== null; }).sort().map(function(id){
      var data = copy(b[id].data);
      return {id:id, exists:true, data:function(){ return data; }};
    })};
  }
  function emit(col){
    if (!loaded[col]) return;
    (subs[col] || []).slice().forEach(function(s){ s.ok(snapshot(col)); });
  }
  function fetchCol(col){
    var from = 0, rows = [];
    function page(){
      return client.from('rob_docs').select('id,data,rev').eq('col', col).order('id').range(from, from + 499).then(function(r){
        if (r.error) throw r.error;
        rows = rows.concat(r.data);
        if (r.data.length === 500){ from += 500; return page(); }
        var changed = !loaded[col];
        rows.forEach(function(x){ if (apply(col, x.id, x.data, Number(x.rev))) changed = true; });
        loaded[col] = true;
        if (changed) emit(col);
      });
    }
    return page().catch(function(e){
      (subs[col] || []).forEach(function(s){ if (s.fail) s.fail(e); });
    });
  }
  function refresh(){ Object.keys(subs).forEach(fetchCol); }

  function getRow(col, id){
    return client.from('rob_docs').select('data,rev').eq('col', col).eq('id', id).maybeSingle().then(function(r){
      if (r.error) throw r.error;
      if (r.data && apply(col, id, r.data.data, Number(r.data.rev))) emit(col);
      return bag(col)[id] || {rev:0, data:null};
    });
  }

  /* base and rev = what the caller's object was built from; keys I did not touch keep the newer value */
  function write(col, id, data, base, rev, tries){
    return client.rpc('rob_save', {p_col:col, p_id:id, p_data:data, p_rev:rev}).then(function(r){
      if (r.error) throw r.error;
      var res = r.data;
      if (res.ok){ bag(col)[id] = {rev:Number(res.rev), data:copy(data)}; emit(col); return; }
      var theirs = res.data, newRev = Number(res.rev);
      apply(col, id, theirs, newRev);
      var next = data, clash = false;
      if (data !== null && theirs !== null){
        next = copy(theirs);
        var keys = {};
        Object.keys(data).concat(Object.keys(base || {})).forEach(function(k){ keys[k] = 1; });
        Object.keys(keys).forEach(function(k){
          var mine = canon(data[k]), was = canon((base || {})[k]), now = canon(theirs[k]);
          if (mine === was || mine === now) return;
          if (now !== was) clash = true;
          else if (data[k] === undefined) delete next[k];
          else next[k] = data[k];
        });
      }
      if (clash || tries > 2){ emit(col); throw new Error('conflict'); }
      return write(col, id, next, theirs, newRev, tries + 1);
    });
  }
  function change(col, id, data){
    var path = col + '/' + id;
    var seen = bag(col)[id];
    var start = seen ? Promise.resolve(seen) : getRow(col, id);
    var run = (queue[path] || Promise.resolve()).catch(function(){}).then(function(){ return start; }).then(function(s){
      /* our own earlier write is not someone else's change */
      var from = s;
      var last = queue['last:' + path];
      if (last && last.rev > s.rev) from = last;
      return write(col, id, data, from.data, from.rev, 0).then(function(){ queue['last:' + path] = bag(col)[id]; });
    });
    queue[path] = run;
    return run;
  }

  function doc(path){
    var p = path.split('/'), col = p[0], id = p[1];
    return {
      get:function(){
        return getRow(col, id).then(function(s){
          var data = copy(s.data);
          return {id:id, exists:data !== null, data:function(){ return data === null ? undefined : data; }};
        });
      },
      set:function(data){ return change(col, id, copy(data)); },
      delete:function(){ return change(col, id, null); }
    };
  }

  client.channel('rob_docs')
    .on('postgres_changes', {event:'*', schema:'public', table:'rob_docs'}, function(m){
      var x = m.new;
      if (!x || !x.col) return;
      if (x.data === undefined){ fetchCol(x.col); return; }
      if (apply(x.col, x.id, x.data, Number(x.rev))) emit(x.col);
    })
    .subscribe(function(status){ if (status === 'SUBSCRIBED') refresh(); });
  document.addEventListener('visibilitychange', function(){ if (!document.hidden) refresh(); });
  addEventListener('online', refresh);

  return {
    doc:doc,
    collection:function(col){
      return {
        doc:function(id){ return doc(col + '/' + id); },
        onSnapshot:function(ok, fail){
          var s = {ok:ok, fail:fail};
          (subs[col] = subs[col] || []).push(s);
          if (loaded[col]) setTimeout(function(){ ok(snapshot(col)); }, 0); else fetchCol(col);
          return function(){ subs[col] = subs[col].filter(function(x){ return x !== s; }); };
        }
      };
    }
  };
};
})();
