import type { DatabaseSync } from 'node:sqlite'

const DAY = 86_400_000
// All deadlines are absolute milliseconds. A missed cleanup tick or downtime
// must not restart either observation window. Never expire a captured active job.
export function cleanup(db: DatabaseSync, now: number) {
  db.prepare('DELETE FROM jobs WHERE completed <= ?').run(now - 14 * DAY)
  db.prepare(`UPDATE jobs SET state='blocked', reason='unobserved', lease=NULL, expires=NULL
    WHERE capture IS NULL AND state='pending_rpc' AND created <= ?
      AND (expires IS NULL OR expires <= ?)`).run(now - DAY, now)
  db.prepare(`DELETE FROM jobs WHERE capture IS NULL AND reason='unobserved'
    AND created <= ?`).run(now - 2 * DAY)
}
