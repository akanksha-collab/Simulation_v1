import { MongoClient, GridFSBucket, type Db, type Collection } from "mongodb";
import { config } from "./config.js";
import { logger } from "./logger.js";
import type { RunDocument } from "./runs.js";

// Singleton client/db so we open one connection pool for the process. Persistence
// is best-effort: if Mongo is unreachable we log and let callers degrade
// gracefully rather than crashing the persona pipeline.
let client: MongoClient | null = null;
let db: Db | null = null;
let connecting: Promise<Db> | null = null;

export async function connectDb(): Promise<Db> {
  if (db) return db;
  if (connecting) return connecting;

  connecting = (async () => {
    const c = new MongoClient(config.mongoUri, {
      serverSelectionTimeoutMS: 5000,
    });
    await c.connect();
    client = c;
    db = c.db(config.mongoDbName);

    // Index for the history list, which orders by most-recent first.
    await db
      .collection("runs")
      .createIndex({ createdAt: -1 })
      .catch((err) => logger.warn({ err }, "[db] createIndex failed"));

    logger.info(`[db] connected to MongoDB (db=${config.mongoDbName})`);
    return db;
  })();

  try {
    return await connecting;
  } finally {
    connecting = null;
  }
}

export async function getRunsCollection(): Promise<Collection<RunDocument>> {
  const database = await connectDb();
  return database.collection<RunDocument>("runs");
}

// Cached GridFS bucket for uploaded media (videos/images/docs). Stored in
// GridFS rather than inline on the run doc because files can be up to 100MB,
// well over the 16MB BSON document limit.
let filesBucket: GridFSBucket | null = null;

export async function getFilesBucket(): Promise<GridFSBucket> {
  const database = await connectDb();
  if (!filesBucket) {
    filesBucket = new GridFSBucket(database, { bucketName: "uploads" });
  }
  return filesBucket;
}
