import { MAIL_DE } from '../i18n/mailDe';
import { MAIL_EN } from '../i18n/mailEn';
import { MAIL_FR } from '../i18n/mailFr';
import { MAIL_IT } from '../i18n/mailIt';
import { asLanguage, type Language } from '../infra/errorTexts';

const MAILS: Record<Language, typeof MAIL_DE> = { de: MAIL_DE, en: MAIL_EN, fr: MAIL_FR, it: MAIL_IT };

/** The catalog in the recipient's language; an unknown language reads German, as before. */
export const mailTexts = (lang: string | undefined) => MAILS[asLanguage(lang)];
export type MailTexts = ReturnType<typeof mailTexts>;
