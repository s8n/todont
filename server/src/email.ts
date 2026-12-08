// Email-to-task. With Cloudflare Email Routing pointing an address at this
// Worker, mail to  anything+<token>@your-domain  becomes a task in the
// token owner's inbox: the subject is the task (Quick Add markers work), the
// body its description.

import PostalMime from 'postal-mime';
import type { Env } from './env';
import { sha256 } from './db';
import { addTasks, loadWorld } from './service';

export function tokenFromAddress(address: string): string | null {
  const local = address.split('@')[0] ?? '';
  const tagged = local.includes('+') ? local.slice(local.indexOf('+') + 1) : local;
  return /^tdm_[\w-]{20,}$/.test(tagged) ? tagged : null;
}

export async function handleEmail(message: ForwardableEmailMessage, env: Env, ctx: ExecutionContext): Promise<void> {
  const token = tokenFromAddress(message.to);
  const row = token
    ? await env.DB.prepare("SELECT userId FROM sessions WHERE hash = ?1 AND scope = 'email'").bind(await sha256(token)).first<{ userId: string }>()
    : null;
  if (!row) {
    message.setReject('Unknown address');
    return;
  }
  const mail = await PostalMime.parse(message.raw);
  const subject = (mail.subject ?? '').trim() || '(no subject)';
  const body = (mail.text ?? '').trim().slice(0, 8000);
  const from = mail.from?.address ? `From ${mail.from.address}` : '';
  const w = await loadWorld(env, row.userId);
  await addTasks(env, ctx, w, [{ title: subject, quick: true, description: [body, from].filter(Boolean).join('\n\n') }]);
}
