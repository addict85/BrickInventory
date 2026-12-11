import { MAIL_DE } from '../i18n/mailDe';
import { MAIL_EN } from '../i18n/mailEn';

/** The catalog in the recipient's language; anything but English reads German, as before. */
export const mailTexts = (lang: string | undefined) => (lang === 'en' ? MAIL_EN : MAIL_DE);
export type MailTexts = ReturnType<typeof mailTexts>;
