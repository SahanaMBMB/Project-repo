// seed.js - loads 30 books, 500 members and 100,000 borrow records through mongos
// Run after the cluster is ready:  node seed.js

const { MongoClient } = require('mongodb');

const books = [
  ['The Alchemist', 'Fiction'], ['Pride and Prejudice', 'Fiction'], ['To Kill a Mockingbird', 'Fiction'],
  ['The Kite Runner', 'Fiction'], ['Life of Pi', 'Fiction'],
  ['A Brief History of Time', 'Science'], ['Cosmos', 'Science'], ['The Selfish Gene', 'Science'],
  ['Silent Spring', 'Science'], ['Surely You Are Joking Mr Feynman', 'Science'],
  ['Clean Code', 'Technology'], ['Introduction to Algorithms', 'Technology'], ['Database System Concepts', 'Technology'],
  ['MongoDB The Definitive Guide', 'Technology'], ['Designing Data-Intensive Applications', 'Technology'],
  ['Sapiens', 'History'], ['Guns Germs and Steel', 'History'], ['India After Gandhi', 'History'],
  ['The Discovery of India', 'History'], ['The Silk Roads', 'History'],
  ['Wings of Fire', 'Biography'], ['Long Walk to Freedom', 'Biography'], ['Steve Jobs', 'Biography'],
  ['The Story of My Experiments with Truth', 'Biography'], ['Becoming', 'Biography'],
  ['Atomic Habits', 'Self-Help'], ['Deep Work', 'Self-Help'], ['Ikigai', 'Self-Help'],
  ['Think and Grow Rich', 'Self-Help'], ['The 7 Habits of Highly Effective People', 'Self-Help']
].map((b, i) => ({ bookId: i + 1, title: b[0], category: b[1] }));

const TOTAL = 100000, MEMBERS = 500, DAY = 86400000;
const rnd = n => Math.floor(Math.random() * n);

async function main() {
  const client = new MongoClient('mongodb://localhost:27030');
  await client.connect();
  const db = client.db('libraryDB');

  await db.collection('books').deleteMany({});
  await db.collection('books').insertMany(books);

  await db.collection('members').deleteMany({});
  await db.collection('members').insertMany(
    Array.from({ length: MEMBERS }, (_, i) => ({ memberId: i + 1, name: 'Member ' + (i + 1) })));

  const col = db.collection('borrowRecords');
  if (await col.estimatedDocumentCount() > 0) {
    console.log('borrowRecords already has data, skipping. (Delete the data folder to start fresh.)');
    return client.close();
  }

  console.log('Inserting ' + TOTAL + ' borrow records...');
  let batch = [], inserted = 0;
  for (let i = 0; i < TOTAL; i++) {
    const b = books[rnd(books.length)];
    const issueDate = new Date(2026, rnd(11), rnd(28) + 1);
    const dueDate = new Date(issueDate.getTime() + 14 * DAY);
    let returnDate = null, fine = 0;
    if (Math.random() < 0.95) {                                  // 95% returned
      const days = 1 + rnd(25);
      returnDate = new Date(issueDate.getTime() + days * DAY);
      fine = Math.max(0, days - 14) * 2;                         // Rs 2 per late day
    }
    batch.push({ memberId: rnd(MEMBERS) + 1, bookId: b.bookId, title: b.title,
                 category: b.category, issueDate, dueDate, returnDate, fine });
    if (batch.length === 5000) {
      await col.insertMany(batch, { ordered: false });
      inserted += batch.length; batch = [];
      console.log('  ' + inserted + ' inserted');
    }
  }
  if (batch.length) await col.insertMany(batch, { ordered: false });
  console.log('Done. Total borrow records: ' + await col.countDocuments());
  await client.close();
}

main().catch(e => { console.error('Seed failed: ' + e.message); process.exit(1); });
