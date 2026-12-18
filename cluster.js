// cluster.js - starts a full sharded MongoDB cluster with ONE command: node cluster.js
//
//   config server (cfgRS)  : 27031
//   mongos (router)        : 27030   <- the app connects here
//   shard 1 (s1RS)         : 27032
//   shard 2 (s2RS)         : 27033
//
// Safe to run again later: already-initiated steps are skipped and data is kept in ./data

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');

// If "mongod" is not on your PATH, set MONGO_BIN to the folder that contains it, e.g.
//   Windows: set MONGO_BIN=C:\Program Files\MongoDB\Server\8.0\bin
//   Mac:     export MONGO_BIN=/opt/homebrew/bin
const BIN = process.env.MONGO_BIN ? process.env.MONGO_BIN + path.sep : '';
const EXT = process.platform === 'win32' ? '.exe' : '';
const DATA = path.join(__dirname, 'data');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const children = [];
let shuttingDown = false;

function run(name, bin, args) {
  const p = spawn(BIN + bin + EXT, args, { stdio: 'ignore' });
  p.on('error', e => {
    console.error(`\nCannot start ${bin}: ${e.message}`);
    console.error('Install MongoDB Community Server, or set MONGO_BIN to its bin folder (see README).');
    process.exit(1);
  });
  p.on('exit', code => {
    if (!shuttingDown) {
      console.error(`\n${name} stopped (exit code ${code}). Open data/${name}.log to see why.`);
      console.error('Most common cause: that port is already in use by another program.');
    }
  });
  children.push(p);
}

function mongod(name, role, rs, port) {
  const dir = path.join(DATA, name);
  fs.mkdirSync(dir, { recursive: true });
  run(name, 'mongod', [
    role, '--replSet', rs, '--port', String(port), '--bind_ip', 'localhost',
    '--dbpath', dir, '--logpath', path.join(DATA, name + '.log')
  ]);
}

async function connect(port) {
  for (let i = 0; i < 40; i++) {
    const c = new MongoClient(`mongodb://localhost:${port}/?directConnection=true`,
      { serverSelectionTimeoutMS: 1500 });
    try { await c.connect(); await c.db('admin').command({ ping: 1 }); return c; }
    catch (e) { await c.close().catch(() => {}); await sleep(1000); }
  }
  throw new Error(`Port ${port} did not come up. Check the logs in the data folder.`);
}

async function initReplicaSet(port, config) {
  const c = await connect(port);
  try {
    await c.db('admin').command({ replSetInitiate: config });
    console.log(`  replica set ${config._id} initiated`);
  } catch (e) {
    if (e.code === 23 || e.codeName === 'AlreadyInitialized') console.log(`  replica set ${config._id} already initiated`);
    else throw e;
  }
  for (let i = 0; i < 40; i++) {                       // wait until it elects a primary
    const h = await c.db('admin').command({ hello: 1 });
    if (h.isWritablePrimary) break;
    await sleep(1000);
  }
  await c.close();
}

async function retry(label, fn) {
  for (let i = 0; i < 10; i++) {
    try { return await fn(); }
    catch (e) { if (i === 9) throw e; await sleep(2000); }
  }
}

async function main() {
  console.log('1/4 Starting config server and 2 shards...');
  mongod('cfg', '--configsvr', 'cfgRS', 27031);
  mongod('s1', '--shardsvr', 's1RS', 27032);
  mongod('s2', '--shardsvr', 's2RS', 27033);

  console.log('2/4 Initiating replica sets...');
  await initReplicaSet(27031, { _id: 'cfgRS', configsvr: true, members: [{ _id: 0, host: 'localhost:27031' }] });
  await initReplicaSet(27032, { _id: 's1RS', members: [{ _id: 0, host: 'localhost:27032' }] });
  await initReplicaSet(27033, { _id: 's2RS', members: [{ _id: 0, host: 'localhost:27033' }] });

  console.log('3/4 Starting mongos router...');
  run('mongos', 'mongos', [
    '--configdb', 'cfgRS/localhost:27031', '--port', '27030', '--bind_ip', 'localhost',
    '--logpath', path.join(DATA, 'mongos.log')
  ]);
  const router = await connect(27030);
  const admin = router.db('admin');

  console.log('4/4 Adding shards and sharding the collection...');
  const existing = await admin.command({ listShards: 1 });
  const shardNames = existing.shards.map(s => s._id);
  if (!shardNames.includes('s1RS')) {
    await retry('addShard s1', () => admin.command({ addShard: 's1RS/localhost:27032' }));
  } else console.log('  shard s1RS already added');
  if (!shardNames.includes('s2RS')) {
    await retry('addShard s2', () => admin.command({ addShard: 's2RS/localhost:27033' }));
  } else console.log('  shard s2RS already added');

  try { await admin.command({ enableSharding: 'libraryDB' }); } catch (e) {
    if (e.codeName !== 'AlreadyInitialized' && e.codeName !== 'NamespaceExists') throw e;
  }
  const alreadySharded = await router.db('config').collection('collections')
    .findOne({ _id: 'libraryDB.borrowRecords', dropped: { $ne: true } });
  if (!alreadySharded) {
    await retry('shardCollection', () => admin.command({
      shardCollection: 'libraryDB.borrowRecords', key: { memberId: 'hashed' }
    }));
  } else console.log('  borrowRecords already sharded');
  await router.db('libraryDB').collection('borrowRecords')
    .createIndex({ memberId: 1, issueDate: -1 });
  await router.close();

  console.log('\n==============================================');
  console.log(' Sharded cluster is READY');
  console.log('   mongos (use this): mongodb://localhost:27030');
  console.log(' Keep this window open. Press Ctrl+C to stop.');
  console.log('==============================================\n');
}

function shutdown() {
  shuttingDown = true;
  console.log('\nStopping cluster...');
  children.forEach(p => p.kill());
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main().catch(e => {
  console.error('\nSetup failed: ' + e.message);
  shuttingDown = true;
  children.forEach(p => p.kill());
  process.exit(1);
});
