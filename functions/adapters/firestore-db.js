/* Connects the shared business rules (core/rules.js) to Firestore.
   Every rule runs inside one Firestore transaction: reads first, then writes, all or nothing. */
const crypto = require('crypto');

function firestoreDb(fs) {
  const ref = path => fs.doc(path);
  const snapToRow = s => (s.exists ? Object.assign({ id: s.id }, s.data()) : null);

  function buildQuery(coll, q = {}) {
    let query = fs.collection(coll);
    for (const [f, op, v] of q.where || []) query = query.where(f, op, v);
    for (const [f, dir] of q.orderBy || []) query = query.orderBy(f, dir || 'asc');
    if (q.limit) query = query.limit(q.limit);
    return query;
  }

  return {
    newId: () => crypto.randomBytes(10).toString('hex'),
    now: () => Date.now(),
    run(fn) {
      return fs.runTransaction(async tx => {
        const t = {
          async get(path) { return snapToRow(await tx.get(ref(path))); },
          async find(coll, q) { const snap = await tx.get(buildQuery(coll, q)); return snap.docs.map(d => Object.assign({ id: d.id }, d.data())); },
          set(path, data) { tx.set(ref(path), data); },
          // replaces only the named top-level fields, like the in-memory database does
          merge(path, data) { tx.set(ref(path), data, { mergeFields: Object.keys(data) }); },
          del(path) { tx.delete(ref(path)); },
        };
        return fn(t);
      });
    },
  };
}

module.exports = { firestoreDb };
