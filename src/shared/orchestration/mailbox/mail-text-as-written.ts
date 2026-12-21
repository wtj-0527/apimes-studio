// APIMes fork layer (docs/apimes/FORK.md): mail is in the app's name where it is written, so readers
// (CLI, mail cards, notifications) pass every mail's subject, body and payload on as stored.
import { applyApimesAgentBrand } from '../../branding/apimes-brand'

/** Mail the app itself writes, in its own name; verbatim() spans (titles, names, quotes people and
 *  bots wrote) stay as written. */
export function appMailInOwnName<T extends { subject: string; body: string }>(mail: T): T {
  return {
    ...mail,
    subject: applyApimesAgentBrand(mail.subject),
    body: applyApimesAgentBrand(mail.body)
  }
}
