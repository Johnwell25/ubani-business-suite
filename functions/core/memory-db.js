/* A small in-memory database with the same shape the rules expect from Firestore.
   Used by the tests (Node) and by the Business Suite's practice mode (browser, saved in localStorage).
   Like Firestore, a transaction must do all its reads before its first write; breaking that throws,
   so a mistake shows up here before it shows up on the live database. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UbaniMemoryDb = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const field = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  const test = (v, op, x) => {
    switch (op) {
      case '==': return v === x;
      case '!=': return v !== x;
      case '<': return v < x;
      case '<=': return v <= x;
      case '>': return v > x;
      case '>=': return v >= x;
      case 'in': return Array.isArray(x) && x.includes(v);
      case 'array-contains': return Array.isArray(v) && v.includes(x);
      default: throw new Error(`Unsupported operator ${op}`);
    }
  };

  function create(opts = {}) {
    let docs = new Map(Object.entries(opts.initial || {}));   // 'collection/id' -> data
    const listeners = new Set();
    let clock = opts.clock || (() => Date.now());
    let seq = 0;
    const newId = () => (Date.now().toString(36) + (seq++).toString(36) + Math.random().toString(36).slice(2, 8));

    function query(source, coll, q = {}) {
      const out = [];
      for (const [path, data] of source) {
        const i = path.indexOf('/');
        if (path.slice(0, i) !== coll || path.indexOf('/', i + 1) !== -1) continue;
        const row = Object.assign({ id: path.slice(i + 1) }, clone(data));
        if ((q.where || []).every(([f, op, x]) => test(field(row, f), op, x))) out.push(row);
      }
      for (const [f, dir] of (q.orderBy || []).slice().reverse()) {
        out.sort((a, b) => { const x = field(a, f), y = field(b, f); const c = x < y ? -1 : x > y ? 1 : 0; return dir === 'desc' ? -c : c; });
      }
      return q.limit ? out.slice(0, q.limit) : out;
    }

    async function run(fn) {
      const writes = [];
      let wrote = false;
      const guard = what => { if (wrote) throw new Error(`Read after write (${what}): Firestore would refuse this transaction.`); };
      const t = {
        async get(path) { guard(path); const d = docs.get(path); return d === undefined ? null : Object.assign({ id: path.split('/').pop() }, clone(d)); },
        async find(coll, q) { guard(coll); return query(docs, coll, q); },
        set(path, data) { wrote = true; writes.push(['set', path, clone(data)]); },
        merge(path, data) { wrote = true; writes.push(['merge', path, clone(data)]); },
        del(path) { wrote = true; writes.push(['del', path]); },
      };
      const result = await fn(t);
      if (writes.length) {
        const changed = new Set();
        for (const [op, path, data] of writes) {
          if (op === 'del') docs.delete(path);
          else if (op === 'set') docs.set(path, data);
          else docs.set(path, Object.assign({}, docs.get(path) || {}, data));
          changed.add(path.split('/')[0]);
        }
        if (opts.onCommit) opts.onCommit(docs);
        listeners.forEach(l => { try { l(changed); } catch (e) { console.error(e); } });
      }
      return result;
    }

    return {
      run, newId,
      now: () => clock(),
      setClock(fn) { clock = fn; },
      // for screens and tests: read without a transaction
      all(coll, q) { return query(docs, coll, q); },
      doc(path) { const d = docs.get(path); return d === undefined ? null : Object.assign({ id: path.split('/').pop() }, clone(d)); },
      put(path, data) { docs.set(path, clone(data)); },
      onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
      dump() { return Object.fromEntries(docs); },
      load(obj) { docs = new Map(Object.entries(obj || {})); listeners.forEach(l => l(new Set(['*']))); },
    };
  }
  return { create };
});
