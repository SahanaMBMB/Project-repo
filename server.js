// server.js - Library web app. It connects ONLY to mongos (port 27030).
const express = require('express');
const { MongoClient, ObjectId } = require('mongodb');

const app = express();
app.use(express.json());
app.use(express.static('public'));

const client = new MongoClient('mongodb://localhost:27030');
let db, col;
const DAY = 86400000;
const wrap = fn => (req, res) => fn(req, res).catch(e => res.status(500).json({ error: e.message }));
const mid = req => Number(req.params.memberId);

// ---------- Library desk (member-level: TARGETED to one shard) ----------

app.get('/api/books', wrap(async (req, res) => {
  res.json(await db.collection('books').find().sort({ title: 1 }).toArray());
}));

// Issue a book to a member
app.post('/api/issue', wrap(async (req, res) => {
  const memberId = Number(req.body.memberId);
  const book = await db.collection('books').findOne({ bookId: Number(req.body.bookId) });
  if (!book || !memberId) return res.status(400).json({ error: 'Enter a member ID and pick a book.' });
  const issueDate = new Date();
  await col.insertOne({ memberId, bookId: book.bookId, title: book.title, category: book.category,
    issueDate, dueDate: new Date(issueDate.getTime() + 14 * DAY), returnDate: null, fine: 0 });
  res.json({ ok: true });
}));

// Return a book (filter has memberId = shard key, so only one shard is touched)
app.post('/api/return', wrap(async (req, res) => {
  const rec = await col.findOne({ _id: new ObjectId(req.body.id), memberId: Number(req.body.memberId) });
  if (!rec || rec.returnDate) return res.status(400).json({ error: 'Record not found or already returned.' });
  const now = new Date();
  const lateDays = Math.max(0, Math.ceil((now - rec.dueDate) / DAY));
  await col.updateOne({ _id: rec._id, memberId: rec.memberId }, { $set: { returnDate: now, fine: lateDays * 2 } });
  res.json({ ok: true, fine: lateDays * 2 });
}));

// Borrow history of one member
app.get('/api/member/:memberId/history', wrap(async (req, res) => {
  res.json(await col.find({ memberId: mid(req) }).sort({ issueDate: -1 }).limit(8).toArray());
}));

// Summary of one member
app.get('/api/member/:memberId/summary', wrap(async (req, res) => {
  const [s] = await col.aggregate([
    { $match: { memberId: mid(req) } },
    { $group: { _id: null, borrowed: { $sum: 1 }, fines: { $sum: '$fine' },
                pending: { $sum: { $cond: [{ $eq: ['$returnDate', null] }, 1, 0] } } } }
  ]).toArray();
  const [fav] = await col.aggregate([
    { $match: { memberId: mid(req) } },
    { $group: { _id: '$category', n: { $sum: 1 } } },
    { $sort: { n: -1 } }, { $limit: 1 }
  ]).toArray();
  res.json({ borrowed: s ? s.borrowed : 0, fines: s ? s.fines : 0, pending: s ? s.pending : 0,
             favourite: fav ? fav._id : '-' });
}));

// ---------- Library-wide analysis (no shard key: SCATTER-GATHER across all shards) ----------

app.get('/api/analysis/top-books', wrap(async (req, res) => {
  res.json(await col.aggregate([
    { $group: { _id: '$title', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 5 }
  ]).toArray());
}));

app.get('/api/analysis/category', wrap(async (req, res) => {
  res.json(await col.aggregate([
    { $group: { _id: '$category', n: { $sum: 1 } } }, { $sort: { n: -1 } }
  ]).toArray());
}));

app.get('/api/analysis/monthly', wrap(async (req, res) => {
  res.json(await col.aggregate([
    { $group: { _id: { $month: '$issueDate' }, n: { $sum: 1 }, fines: { $sum: '$fine' } } },
    { $sort: { _id: 1 } }
  ]).toArray());
}));

app.get('/api/analysis/overdue', wrap(async (req, res) => {
  const rows = await col.find({ returnDate: null, dueDate: { $lt: new Date() } })
    .sort({ dueDate: 1 }).limit(8).toArray();
  res.json(rows.map(r => ({ memberId: r.memberId, title: r.title, dueDate: r.dueDate,
    daysLate: Math.floor((Date.now() - r.dueDate) / DAY) })));
}));

// ---------- Sharding proof ----------

// Which shard answers a query for this member?
app.get('/api/shard-info/:memberId', wrap(async (req, res) => {
  const plan = await col.find({ memberId: mid(req) }).explain('queryPlanner');
  const w = plan.queryPlanner.winningPlan;
  res.json({ stage: w.stage, shards: (w.shards || []).map(s => s.shardName) });
}));

// Same check for a query WITHOUT the shard key
app.get('/api/shard-info-all', wrap(async (req, res) => {
  const plan = await col.find({ category: 'Fiction' }).explain('queryPlanner');
  const w = plan.queryPlanner.winningPlan;
  res.json({ stage: w.stage, shards: (w.shards || []).map(s => s.shardName) });
}));

// Documents stored on each shard
app.get('/api/distribution', wrap(async (req, res) => {
  const r = await col.aggregate([{ $collStats: { storageStats: {} } }]).toArray();
  res.json(r.map(x => ({ shard: x.shard, count: x.storageStats.count })));
}));

client.connect().then(() => {
  db = client.db('libraryDB');
  col = db.collection('borrowRecords');
  app.listen(3000, () => console.log('Library app running at http://localhost:3000'));
}).catch(e => {
  console.error('Cannot connect to mongos on port 27030. Is "node cluster.js" running and READY?');
  console.error(e.message);
  process.exit(1);
});
