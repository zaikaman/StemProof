import type postgres from 'postgres'
import { digest, secret } from './auth.ts'

// Only a hash survives the SMTP attempt. A retried invitation rotates the link.
export async function dispatch(
  sql: postgres.Sql,
  origin: string,
  mail: (to: string, text: string) => Promise<void>,
) {
  for (let count = 0; count < 25; count++) {
    const worked = await sql.begin(async (tx) => {
      const [job] = await tx`select id from notification_jobs where sent is null and due<=now()
        and expires>now() order by due limit 1 for update skip locked`
      if (!job) return false
      const [invite] = await tx`select * from invites where job=${job.id} and expires>now() for update`
      let email: string, text: string
      if (invite) {
        const token = secret()
        await tx`update invites set digest=${digest(token)} where job=${job.id}`
        email = invite.email
        text =
          'Sign in with your invited address to join StemProof as ' +
          invite.role +
          (invite.part ? ' for ' + invite.part : '') +
          '. This invitation expires at ' +
          invite.expires.toISOString() +
          '. ' +
          origin +
          '/#join/' +
          token
      } else {
        const [recipient] = await tx`select i.email,c.space,p.project from parcels p join identities i on i.id=p.recipient
          join campaigns c on c.id=p.project join members m on m.space=c.space and m.principal=i.id
          where p.id=${job.id} and not p.revoked and p.expires>now() and i.notifications
          and (m.project is null or m.project=p.project)`
        if (!recipient) {
          await tx`delete from notification_jobs where id=${job.id}`
          return true
        }
        email = recipient.email
        text = 'An encrypted file is ready in your StemProof inbox. ' + origin + '/?space=' + recipient.space + '&project=' + recipient.project + '#team'
      }
      try {
        await mail(email, text)
      } catch {
        await tx`update notification_jobs set attempts=attempts+1,
          due=now()+make_interval(secs=>least(3600,30*power(2,least(attempts,7)))) where id=${job.id}`
        return true
      }
      await tx`update notification_jobs set sent=now() where id=${job.id}`
      return true
    })
    if (!worked) return
  }
}
