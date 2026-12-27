/** Whether the mail library sends from this sender. A name without an address, a quoted address or an address as an
 * unquoted name (`b@y.ch <a@x.ch>`) gives it none, and then no mail goes out at all. The library answers itself,
 * so an update of its rules is followed here. An empty value is the default sender. */
import MimeNode from 'nodemailer/lib/mime-node';

export function senderUsable(from: string): boolean {
  if (!from.trim()) return true;
  return !!new MimeNode('text/plain').setHeader('from', from).getEnvelope().from;
}
