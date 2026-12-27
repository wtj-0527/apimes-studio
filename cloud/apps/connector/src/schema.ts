import { existsSync, readdirSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

export const SCHEMA_VERSION = 4

// Index i takes a database from version i to i + 1.
const STEPS = [
  `CREATE TABLE hosts(account TEXT,machine TEXT,rev INTEGER,first INTEGER,hello TEXT,PRIMARY KEY(account,machine));
 CREATE TABLE deliveries(account TEXT,machine TEXT,id TEXT,expires INTEGER,body TEXT,state TEXT DEFAULT 'queued',lease INTEGER DEFAULT 0,result TEXT,PRIMARY KEY(account,machine,id));
 CREATE INDEX expiry ON deliveries(expires);
 CREATE INDEX pending ON deliveries(account,machine,state,lease);`,
  `ALTER TABLE hosts ADD COLUMN plan_until INTEGER;
 ALTER TABLE hosts ADD COLUMN plan_at INTEGER;`,
  `CREATE TABLE plans(account TEXT PRIMARY KEY,plan_until INTEGER,plan_at INTEGER NOT NULL);
 INSERT INTO plans SELECT account,plan_until,plan_at FROM (
 SELECT account,plan_until,plan_at,row_number() OVER (
 PARTITION BY account ORDER BY plan_at DESC,plan_until ASC) AS position
 FROM hosts WHERE plan_at IS NOT NULL) WHERE position=1;`,
  // ready: not handed out before this. merge_key: a newer one replaces one still waiting.
  // lane: handed out one at a time, in order. share_keys.offered: its host let the device in. sharing: the host's last hello could share bots.
  `ALTER TABLE deliveries ADD COLUMN ready INTEGER NOT NULL DEFAULT 0;
 ALTER TABLE deliveries ADD COLUMN merge_key TEXT;
 ALTER TABLE deliveries ADD COLUMN lane TEXT;
 CREATE INDEX merging ON deliveries(account,machine,merge_key) WHERE merge_key IS NOT NULL;
 CREATE INDEX lanes ON deliveries(account,machine,lane) WHERE lane IS NOT NULL;
 ALTER TABLE hosts ADD COLUMN sharing INTEGER NOT NULL DEFAULT 0;
 CREATE TABLE shares(id TEXT PRIMARY KEY,account TEXT NOT NULL,machine TEXT NOT NULL,bot TEXT NOT NULL,email TEXT,guest TEXT,declined INTEGER NOT NULL DEFAULT 0,accepted INTEGER NOT NULL DEFAULT 0,guest_name TEXT,card TEXT);
 CREATE INDEX share_hosts ON shares(account,machine);
 CREATE INDEX share_guests ON shares(guest);
 CREATE INDEX share_emails ON shares(email);
 CREATE TABLE share_offers(share TEXT,device_key TEXT,sealed TEXT,at INTEGER,PRIMARY KEY(share,device_key));
 CREATE TABLE share_devices(hash TEXT PRIMARY KEY,share TEXT NOT NULL,device TEXT NOT NULL,UNIQUE(share,device));
 CREATE TABLE share_keys(share TEXT,device_key TEXT,offered INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(share,device_key));
 CREATE TABLE share_held(share TEXT,sender TEXT,message TEXT,delivery TEXT,at INTEGER,PRIMARY KEY(share,sender,message));
 CREATE TRIGGER share_removed AFTER DELETE ON shares BEGIN
 DELETE FROM share_offers WHERE share=OLD.id;
 DELETE FROM share_devices WHERE share=OLD.id;
 DELETE FROM share_keys WHERE share=OLD.id;
 DELETE FROM share_held WHERE share=OLD.id;
 DELETE FROM deliveries WHERE account=OLD.account AND machine=OLD.machine AND lane=OLD.id;
 END;
 CREATE TABLE computers(id TEXT PRIMARY KEY,account TEXT NOT NULL,machine TEXT NOT NULL,name TEXT,platform TEXT,public_key TEXT,unavailable TEXT,last_active INTEGER,UNIQUE(account,machine));
 CREATE TABLE computer_phones(computer TEXT,session TEXT,at INTEGER,ended INTEGER,PRIMARY KEY(computer,session));
 CREATE TRIGGER computer_removed AFTER DELETE ON computers BEGIN
 DELETE FROM computer_phones WHERE computer=OLD.id;
 END;
 CREATE TABLE telegram_pairings(id TEXT PRIMARY KEY,account TEXT NOT NULL,machine TEXT NOT NULL,username TEXT NOT NULL UNIQUE,expires INTEGER NOT NULL,sealed BLOB);
 CREATE INDEX telegram_owners ON telegram_pairings(account);`
]

/** Copies the database beside itself, keeping only the newest copy of its version. */
function backUp(db: DatabaseSync, file: string, version: number) {
  let at = Date.now()
  // Never an earlier copy's name: a failure below removes this one.
  while (existsSync(`${file}.v${version}-${at}.bak`)) {
    at++
  }
  const copy = `${file}.v${version}-${at}.bak`
  try {
    db.prepare('VACUUM INTO ?').run(copy)
  } catch (error) {
    rmSync(copy, { force: true })
    throw error
  }
  const prefix = `${basename(file)}.v${version}-`
  for (const name of readdirSync(dirname(file))) {
    const old = name.startsWith(prefix) && /^\d+\.bak$/.test(name.slice(prefix.length))
    if (old && name !== basename(copy)) {
      rmSync(join(dirname(file), name))
    }
  }
}

/** Upgrades one version at a time, after copying a database an older build may need again. */
export function migrate(db: DatabaseSync, file: string) {
  const version = () => Number(db.prepare('PRAGMA user_version').get()?.user_version)
  const from = version()
  if (from > SCHEMA_VERSION) {
    throw new Error('unsupported schema')
  }
  if (from > 0 && from < SCHEMA_VERSION && file !== ':memory:') {
    backUp(db, file, from)
  }
  for (let next = from; next < SCHEMA_VERSION; next++) {
    db.exec('BEGIN IMMEDIATE')
    try {
      // Another process may have taken this step while this one waited for the lock.
      if (version() === next) {
        db.exec(`${STEPS[next]} PRAGMA user_version=${next + 1};`)
      }
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}
