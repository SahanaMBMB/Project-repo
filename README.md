# Library Management System with MongoDB Sharding

NoSQL open-ended project. Members borrow and return books; the app analyses borrowing patterns.
Data is stored in a **sharded MongoDB cluster** (config server + 2 shards + mongos router).
No Docker needed. The whole cluster starts with one command.

## What you need (one time)

1. **MongoDB Community Server 6.0 or higher** (mongodb.com/try/download/community). Windows: choose the MSI installer.
2. **Node.js 18 or higher** (nodejs.org).
3. **MongoDB Shell (mongosh)** (mongodb.com/try/download/shell). Only needed for the proof commands in Step 5.

Check in a terminal (Command Prompt on Windows):

```
mongod --version
mongos --version
node --version
```

If `mongod` or `mongos` is "not recognized", set the MongoDB bin folder for this terminal:

- Windows: `set MONGO_BIN=C:\Program Files\MongoDB\Server\8.0\bin` (change 8.0 to your version)
- Mac/Linux: `export MONGO_BIN=/opt/homebrew/bin` (or wherever mongod is)

## Architecture

```
Browser -> Node/Express app (3000) -> mongos router (27030)
                                         |-> Config server cfgRS (27031)   metadata
                                         |-> Shard 1 s1RS (27032)          data
                                         |-> Shard 2 s2RS (27033)          data
```

Ports are chosen to avoid 27017, which a normally installed MongoDB service already uses.

**Collection:** `libraryDB.borrowRecords` (sharded)

```
{ memberId: 101, bookId: 14, title: 'Clean Code', category: 'Technology',
  issueDate, dueDate, returnDate: null, fine: 0 }
```

**Shard key: `{ memberId: 'hashed' }`**. Every desk action (issue, return, history) is for one member, so it goes to one shard. Hashing spreads members evenly.

`books` and `members` are small lookup collections and stay unsharded. Book title and category are copied into each borrow record (denormalised), so analysis needs no cross-shard join.

## Step 1: Install and open the project folder

Unzip the project, open a terminal in the folder, then run:

```
npm install
```

## Step 2: Start the cluster (Terminal 1)

```
node cluster.js
```

Wait about 30 to 60 seconds until you see **Sharded cluster is READY**. Keep this window open for the whole demo.

## Step 3: Load the data (Terminal 2, same folder)

```
node seed.js
```

This inserts 30 books, 500 members and 100,000 borrow records (under a minute).

## Step 4: Start the app (Terminal 2)

```
node server.js
```

Open **http://localhost:3000**.

## Step 5: Prove sharding in mongosh (Terminal 3)

```
mongosh --port 27030
```

```js
use libraryDB
db.borrowRecords.getShardDistribution()                 // about 50% on each shard
sh.status()                                             // shards, chunks, shard key
db.borrowRecords.find({ memberId: 101 }).explain()      // stage: SINGLE_SHARD
db.borrowRecords.find({ category: 'Fiction' }).explain()// stage: SHARD_MERGE (both shards)
```

Take screenshots of these as backup.

Bonus (impressive): add a third shard live. Open a new terminal and run:

```
mkdir data\s3          (Mac/Linux: mkdir -p data/s3)
mongod --shardsvr --replSet s3RS --port 27023 --bind_ip localhost --dbpath data/s3
```

In another terminal:

```
mongosh --port 27023
rs.initiate({ _id: 's3RS', members: [{ _id: 0, host: 'localhost:27023' }] })
exit
mongosh --port 27030
sh.addShard('s3RS/localhost:27023')
```

After a minute, `db.borrowRecords.getShardDistribution()` shows three shards. The balancer moved chunks while the app kept running.

## Demo script (about 8 minutes)

| Step | Action | What to say |
|---|---|---|
| 1 | Show the architecture block above | App talks only to mongos. Config server holds metadata. Shards hold data. |
| 2 | `sh.status()` | Two shards, collection sharded on hashed memberId. |
| 3 | `getShardDistribution()` | 100,000 records split almost evenly. |
| 4 | `explain()` for memberId 101 | SINGLE_SHARD: a targeted query. |
| 5 | `explain()` for category Fiction | SHARD_MERGE: no shard key, so all shards are asked. |
| 6 | Open the web app, member 101 | Shard badge shows which shard served this member. |
| 7 | Change member ID a few times | Badge switches between s1RS and s2RS. |
| 8 | Issue a book, then Return it | Insert and update go to one shard because memberId is in the filter. |
| 9 | Show analysis panels | Aggregation: $group, $sort, $month, $cond. Library-wide ones are scatter-gather. |
| 10 | Bonus: add third shard | Balancer redistributes automatically. |

## Viva questions

**What is sharding?** Splitting data across servers so one machine is not the limit. Horizontal scaling.

**Sharding vs replication?** Replication copies the same data for availability. Sharding splits different data for scale. Each shard is itself a replica set.

**Roles of mongos, config server, shard?** mongos routes queries, config server stores chunk metadata, shards store data.

**Why memberId as shard key?** The desk queries are per member (targeted), and many members means high cardinality.

**Why hashed?** Member IDs increase over time, so a ranged key would send new members to one shard (hotspot). Hashing spreads them evenly. Trade-off: range queries on memberId become scatter-gather.

**Why not shard by issueDate?** Dates only increase, so all new writes land on one shard.

**Targeted vs scatter-gather?** Targeted includes the shard key and hits one shard. Scatter-gather has no shard key, so mongos asks all shards and merges.

**What is a chunk and the balancer?** A chunk is a range of shard key values. The balancer moves chunks to keep shards even.

**Why is the return filter `{ _id, memberId }`?** Updates on a sharded collection need the shard key (or _id) so mongos can find the right shard.

**Why copy title and category into each record?** MongoDB avoids joins. Denormalising keeps analysis on one collection with no cross-shard lookup.

**What if a shard fails?** In this demo each shard has one member, so its data is unavailable. In production each shard has 3 members and a new primary is elected.

**Limitations and future scope?** Single machine, one-member replica sets. Future: 3-member replica sets on separate machines, login, reservations, email reminders.

## Troubleshooting

| Problem | Fix |
|---|---|
| `Cannot start mongod` | Set MONGO_BIN to the MongoDB bin folder (see top). |
| `cfg stopped` or `s1 stopped` with a port message | Another program uses that port. Close old terminals running cluster.js, or stop old mongod processes in Task Manager. |
| Setup failed or hangs at replica sets | Press Ctrl+C, delete the `data` folder, run `node cluster.js` again. |
| App says cannot connect to mongos | The cluster is not READY yet, or Terminal 1 was closed. Start `node cluster.js` and wait for READY. |
| `seed.js` says already has data | Fine, the data is loaded. To start fresh, stop the cluster and delete the `data` folder. |
| `getShardDistribution` shows one shard only | Wait a minute and run it again while the balancer finishes. |
| Distribution panel in the app is empty | Use mongosh `getShardDistribution()` during the demo instead. |

## Stop and reset

Press **Ctrl+C** in the cluster window to stop. To reset everything, stop the cluster, delete the `data` folder, and start again from Step 2.
