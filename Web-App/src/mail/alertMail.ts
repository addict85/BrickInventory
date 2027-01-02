/** The price alert mail: numbers and words in the recipient's language, rendered through the
 * shared template so it carries the theme. */
import type { MailContext } from './context';
import { hintWithoutBaseUrl } from '../infra/baseUrl';
import { esc, emailTemplate, emailBtn, infoBox, DIVIDER, mailTheme } from './template';
import { mailTexts, type MailTexts } from './texts';

// Through emailTemplate() like the other mails, so it carries the theme.
export interface AlertMailData {
  username: string;
  /** The RECIPIENT's language, not the server's. */
  lang: string;
  setNumber: string;
  /** If missing, the mail shows the number. */
  setName?: string | null;
  condition: string;
  direction: 'below' | 'above';
  threshold: number;
  price: number;
  currency: string;
}

/** Market price and threshold side by side in large type — the only question of this mail.
 * A table instead of flex because of Outlook. */
function alertNumbers(theme: Awaited<ReturnType<typeof mailTheme>>, L: MailTexts, price: string, threshold: string) {
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="margin:0 0 20px;table-layout:fixed">
    <tr>
      <td width="44%" style="width:44%;background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;
                 padding:14px 16px;font-family:Arial,Helvetica,sans-serif">
        <div style="font-size:12px;color:#6b7280;margin-bottom:4px">${L.alert.marketPrice}</div>
        <div style="font-size:22px;font-weight:700;color:${theme.primary}">${esc(price)}</div>
      </td>
      <td width="12%" style="width:12%;font-size:0;line-height:0">&nbsp;</td>
      <td width="44%" style="width:44%;background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;
                 padding:14px 16px;font-family:Arial,Helvetica,sans-serif">
        <div style="font-size:12px;color:#6b7280;margin-bottom:4px">${L.alert.yourThreshold}</div>
        <div style="font-size:22px;font-weight:700;color:${theme.text}">${esc(threshold)}</div>
      </td>
    </tr>
  </table>`;
}

// Without APP_BASE_URL the mail says why the button is missing.
function alertWords(d: AlertMailData, L: MailTexts): { condition: string; direction: string } {
  return {
    condition: d.condition === 'U' ? L.alert.used : L.alert.new,
    direction: d.direction === 'below' ? L.alert.below : L.alert.above,
  };
}

/** The link is OPTIONAL: the price run has no request; without APP_BASE_URL
 * the mail goes out without a button instead of pointing at a guessed host. */
function alertUrl(base: string | null, setNumber: string): string {
  if (!base)
    hintWithoutBaseUrl(
      'mailer',
      'the price alert mail goes out WITHOUT the “view set” button: the price run has no request to derive the host from, and without the variable there would only be a guessed link.',
    );
  return base ? `${base}/?set=${encodeURIComponent(setNumber)}` : '';
}

export async function buildAlertMail(
  k: MailContext,
  d: AlertMailData,
): Promise<{ subject: string; text: string; html: string; link?: string }> {
  const theme = await mailTheme(k);
  const L = mailTexts(d.lang);
  const money = (n: number) => `${d.currency} ${n.toFixed(2)}`;
  const { condition, direction } = alertWords(d, L);
  const title = d.setName || d.setNumber;
  const url = alertUrl(k.config.appBaseUrl, d.setNumber);
  const subject = L.alert.subject(d.setNumber, direction, money(d.threshold));
  // The plain text goes along as text/plain; some clients show only that.
  const text =
    `${L.alert.hello} ${d.username},\n\n` +
    L.alert.text(d.setNumber, condition, money(d.price), direction, money(d.threshold));
  const numbers = alertNumbers(theme, L, money(d.price), money(d.threshold));
  const intro = `<p style="margin:0 0 8px">${L.alert.hello} <strong>${esc(d.username)}</strong>,</p>
       <p style="margin:0 0 20px">${L.alert.introHtml(esc(title), `${esc(d.setNumber)}, ${esc(condition)}`, esc(direction))}</p>`;
  return {
    subject,
    text,
    ...(url ? { link: url } : {}),
    html: emailTemplate(
      L.alert.title,
      L.alert.preheader(d.setNumber, direction, money(d.threshold)),
      `${intro}
       ${numbers}
       ${url ? emailBtn(url, L.alert.button, theme, d.lang) : ''}
       ${infoBox(L.alert.notice, theme)}
       ${DIVIDER}
       <p style="margin:0;font-size:13px;color:#6b7280">
         ${L.alert.why}
       </p>`,
      theme,
      d.lang,
    ),
  };
}

/** First the connection, then a probe to `to`; subject and text belong to sending, not to the route. */
