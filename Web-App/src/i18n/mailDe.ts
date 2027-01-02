/** The German mail texts. mailEn.ts has the same keys, typed against this file: a mail without its
 * English text does not compile. Values with markup are inserted into the mail's HTML as they are;
 * the caller escapes what comes from outside (`…Html` parameters). */

/** What the notice sentences may name. */
export interface NoticeFacts {
  actor: string;
  account: string;
  /** The device or token label; empty for a browser without one. */
  passkey: string;
  what: string;
  until: string;
  address: string;
  /** The sentence about what a reset or lock also removed (sideEffects), or ''. */
  removed: string;
}

const q = (s: string) => `«${s}»`;

export const MAIL_DE = {
  hello: 'Hallo',
  signature: 'BrickInventory Manager',
  automatic: 'automatisch generierte E-Mail',
  copyLink: 'Oder kopiere diesen Link:',
  lockButton: 'Das war ich nicht – Konto sperren',

  takeoverWhat: {
    password: 'ein neues Passwort setzen',
    second_factor: 'den zweiten Faktor entfernen',
    deactivate: 'das Konto deaktivieren',
    revoke_role: 'die Administratorrechte entziehen',
    delete: 'das Konto löschen',
  } as Record<string, string>,
  and: ' und ',

  sideEffects: {
    household: (names: string[]) =>
      `die Verknüpfung mit ${names.map(q).join(', ')} (diese Konten sahen deine Sammlung)`,
    address: (address: string) => `die ausstehende Änderung deiner E-Mail-Adresse auf ${address}`,
    invitations: (n: number) => `${n} offene Haushaltseinladung(en)`,
    shares: (n: number) => `${n} aktive Freigabe(n) zum Ansehen`,
    lead: (parts: string) => ` Ausserdem aufgehoben: ${parts}.`,
  },

  notice: {
    takeover_announced: (f: NoticeFacts) =>
      `der Administrator ${q(f.actor)} will für dein Konto ${f.what}. Das gilt ab ${f.until}. Willst du das nicht, melde dich vorher an (ab- und wieder anmelden genügt) oder öffne den Link unten; dann entfällt die Änderung. Hast du selbst darum gebeten, musst du nichts tun.`,
    admin_takeover_announced: (f: NoticeFacts) =>
      `${q(f.actor)} will für das Konto ${q(f.account)} ${f.what}, wirksam ab ${f.until}, wenn sich ${q(f.account)} bis dahin nicht anmeldet.`,
    admin_takeover_cancelled: (f: NoticeFacts) =>
      `${q(f.account)} hat sich angemeldet oder über den Link in der Mail abgebrochen; die angekündigte Änderung (${f.what}) entfällt.`,
    admin_action_performed: (f: NoticeFacts) =>
      `die angekündigte Änderung des Administrators ${q(f.actor)} ist wirksam: ${f.what}.`,
    admin_action_received: (f: NoticeFacts) =>
      `die von ${q(f.actor)} angekündigte Änderung am Administratorkonto ${q(f.account)} ist wirksam: ${f.what}.`,
    login_release: (f: NoticeFacts) =>
      `für dein Konto ist die Grenze der Fehlversuche erreicht. Mit dem Passwort ist die Anmeldung von einem neuen Ort (Adresse ${f.address}) vorerst gesperrt. Warst du das, öffne den Link unten: Er schaltet die Anmeldung von dieser Adresse wieder frei. Sonst ignoriere diese Mail.`,
    passkey_added: (f: NoticeFacts) => `deinem Konto wurde ein neuer Passkey (${q(f.passkey)}) hinzugefügt.`,
    password_changed: () => 'das Passwort deines Kontos wurde geändert.',
    password_reset: (f: NoticeFacts) =>
      `das Passwort deines Kontos wurde per E-Mail zurückgesetzt. Alle Anmeldungen, App-Zugänge und Passkeys wurden beendet.${f.removed}`,
    token_added: (f: NoticeFacts) => `für dein Konto wurde ein neuer App-Zugang (${q(f.passkey)}) erzeugt.`,
    qr_access_added: () => 'für dein Konto wurde ein QR-Code zur Anmeldung der App erzeugt.',
    second_factor_removed: (f: NoticeFacts) =>
      `der Administrator ${q(f.actor)} hat den zweiten Faktor deines Kontos entfernt.`,
    admin_appointed: (f: NoticeFacts) => `${q(f.actor)} hat das Konto ${q(f.account)} zum Administrator gemacht.`,
    admin_factor_removed: (f: NoticeFacts) =>
      `${q(f.actor)} hat den zweiten Faktor des Kontos ${q(f.account)} entfernt.`,
    password_by_admin: (f: NoticeFacts) =>
      `der Administrator ${q(f.actor)} hat ein neues Passwort für dein Konto gesetzt. Alle Anmeldungen und App-Zugänge wurden beendet.`,
    admin_password_set: (f: NoticeFacts) =>
      `${q(f.actor)} hat ein neues Passwort für das Konto ${q(f.account)} gesetzt.`,
    second_factor_enabled: () =>
      'für dein Konto wurde ein zweiter Faktor (Authenticator-App) eingerichtet. Alle anderen Anmeldungen und App-Zugänge wurden beendet.',
    second_factor_disabled: () => 'der zweite Faktor deines Kontos wurde abgeschaltet.',
    passkey_only_enabled: () => 'für dein Konto gilt jetzt «Nur Passkey»: Das Passwort öffnet es nicht mehr.',
    passkey_only_disabled: () => '«Nur Passkey» wurde für dein Konto abgeschaltet: Das Passwort öffnet es wieder.',
    account_locked: (f: NoticeFacts) =>
      `dein Konto wurde über den Link in einer Hinweis-Mail gesperrt: Alle Anmeldungen, App-Zugänge und Passkeys sind beendet, das Passwort gilt nicht mehr. Setze über «Passwort vergessen» ein neues.${f.removed}`,
    login_throttled: () =>
      'für dein Konto gab es mehrere fehlgeschlagene Anmeldeversuche; weitere Versuche werden vorerst gebremst.',
    login_daily_limit: () =>
      'für dein Konto gab es 50 fehlgeschlagene Anmeldeversuche in 24 Stunden. Mit dem Passwort geht die Anmeldung vorerst nur zusammen mit dem zweiten Faktor; Passkey und «Passwort vergessen» gehen wie bisher. Ändere dein Passwort, falls es bekannt sein könnte.',
    second_factor_locked: () =>
      'für dein Konto wurde das richtige Passwort, aber vielfach ein falscher Code des zweiten Faktors eingegeben. Bis zu 24 Stunden geht die Anmeldung nur mit einem Wiederherstellungscode oder Passkey. Ändere dein Passwort: Es ist vermutlich bekannt.',
    confirmation_throttled: () =>
      'in einer angemeldeten Sitzung oder App deines Kontos wurde beim Bestätigen mehrmals ein falsches Passwort oder ein falscher Code eingegeben; weitere Versuche werden vorerst gebremst.',
    share_created: (f: NoticeFacts) =>
      `für dein Konto wurde eine Freigabe zum Ansehen an ${f.address} angelegt. Wer Link und Code hat, sieht damit Teile deiner Sammlung, bis die Freigabe endet. Warst du das nicht, sperre das Konto: Das widerruft auch alle Freigaben.`,
    share_extended: (f: NoticeFacts) =>
      `die Freigabe zum Ansehen an ${f.address} wurde verlängert. Warst du das nicht, sperre das Konto: Das widerruft auch alle Freigaben.`,
    voucher_revealed: (f: NoticeFacts) =>
      `in der Anmeldung ${q(f.passkey || 'Browser')} deines Kontos wurden zum ersten Mal Gutschein-Nummern und -PINs angezeigt. Warst du das nicht, sperre das Konto und ändere dein Passwort.`,
    settings_changed: (f: NoticeFacts) =>
      `${q(f.actor)} hat sicherheitsrelevante Einstellungen geändert: ${f.account}.`,
    access_ended: (f: NoticeFacts) =>
      `der App-Zugang ${q(f.passkey)} deines Kontos wurde von einem anderen Gerät aus abgemeldet.`,
    session_ended: (f: NoticeFacts) =>
      `die Browser-Anmeldung ${q(f.passkey || 'Browser')} deines Kontos wurde von einem anderen Gerät aus abgemeldet.`,
    accesses_ended: () => 'alle anderen Anmeldungen und App-Zugänge deines Kontos wurden beendet.',
    token_reused: (f: NoticeFacts) =>
      `ein schon ersetzter App-Zugang (${q(f.passkey)}) wurde erneut benutzt, jemand hat also eine Kopie. Alle Zugänge dieses Geräts sind beendet; melde die App neu an.`,
  },

  noticeMail: {
    subject: 'BrickInventory Manager — Änderung an deinem Konto',
    title: 'Konto geändert',
    note: 'Warst du das nicht, setze dein Passwort über «Passwort vergessen» zurück und prüfe Mehr → Konto & Einstellungen und Mehr → Haushalt — oder wende dich an den Administrator.',
    cancelButton: 'Änderung abbrechen',
    releaseButton: 'Anmeldung freigeben',
    household: (names: string) => `Diese Konten sehen und ändern deine Sammlung: ${names}.`,
  },

  reset: (url: string) => ({
    subject: 'BrickInventory Manager — Passwort zurücksetzen',
    text: `Hallo,\n\nPasswort zurücksetzen:\n${url}\n\nGültig 1 Stunde.\n\nBrickInventory Manager`,
    title: 'Passwort zurücksetzen',
    preheader: 'Setze dein Passwort für BrickInventory Manager zurück.',
    greetHtml: `<p style="margin:0 0 8px">Hallo,</p>
       <p style="margin:0 0 20px">du hast eine Passwort-Rücksetzung angefordert. Klicke auf den Button um ein neues Passwort zu setzen.</p>`,
    btn: '🔑  Passwort zurücksetzen',
    box: 'Der Link ist <strong>1 Stunde</strong> gültig und kann nur einmal verwendet werden.',
    note: `Falls du keine Rücksetzung angefordert hast, kannst du diese E-Mail ignorieren.<br>
           Dein Passwort bleibt unverändert.`,
  }),

  smtpTest: {
    subject: 'BrickInventory Manager — SMTP Test',
    text: 'Diese E-Mail bestätigt, dass deine SMTP-Konfiguration korrekt funktioniert.',
    html: '<div style="font-family:Arial,sans-serif;padding:20px"><h2>✅ SMTP-Test erfolgreich</h2><p>Deine SMTP-Konfiguration funktioniert korrekt.</p></div>',
  },

  signIn: {
    subject: 'BrickInventory Manager — Neue Anmeldung bei deinem Konto',
    title: 'Neue Anmeldung',
    said: (several: boolean): string =>
      several
        ? 'bei deinem Konto haben sich neue Geräte angemeldet:'
        : 'bei deinem Konto hat sich ein neues Gerät angemeldet:',
    note: 'Warst du das, musst du nichts tun. Sonst sperre das Konto über den Button und setze danach über «Passwort vergessen» ein neues Passwort.',
    label: (label: string) => ` ${q(label)}`,
  },

  verification: (url: string, addressChange: boolean) => ({
    subject: 'BrickInventory Manager — E-Mail bestätigen',
    text: `Hallo,\n\nbitte bestätige deine E-Mail-Adresse:\n${url}\n\nDer Link ist 24 Stunden gültig.\n\nBrickInventory Manager`,
    title: 'E-Mail bestätigen',
    preheader: 'Bitte bestätige deine E-Mail-Adresse.',
    greetHtml: `<p style="margin:0 0 8px">Hallo,</p>
       <p style="margin:0 0 20px">${
         addressChange
           ? 'diese Adresse soll die neue E-Mail-Adresse eines Kontos bei BrickInventory Manager werden. Sie gilt erst, wenn du sie bestätigst.'
           : 'willkommen bei BrickInventory Manager! Bitte bestätige deine E-Mail-Adresse um dein Konto zu aktivieren.'
       }</p>`,
    btn: '✓  E-Mail bestätigen',
    multiple:
      'Mehrere Registrierungen nennen diese Adresse. Vor dem Bestätigen zeigt die Seite den Benutzernamen, zu dem dieser Link gehört: Bestätige nur, wenn es deiner ist.',
    note: `<p style="margin:0;font-size:13px;color:#6b7280">
         Der Link ist <strong>24 Stunden</strong> gültig.<br>
         ${addressChange ? 'Hast du das nicht veranlasst, ignoriere diese E-Mail; es ändert sich nichts.' : 'Falls du dich nicht registriert hast, kannst du diese E-Mail ignorieren.'}
       </p>`,
  }),

  emailChanged: (newAddress: string, newAddressHtml: string, withButton: boolean) => ({
    subject: 'BrickInventory Manager — Neue E-Mail-Adresse beantragt',
    title: 'Neue E-Mail-Adresse beantragt',
    said: `für dein Konto wurde die E-Mail-Adresse ${newAddress} beantragt. Sie gilt erst, wenn sie dort bestätigt ist; bis dahin bleibt diese Adresse eingetragen.`,
    saidHtml: `für dein Konto wurde die E-Mail-Adresse <strong>${newAddressHtml}</strong> beantragt. Sie gilt erst, wenn sie dort bestätigt ist; bis dahin bleibt diese Adresse eingetragen.`,
    button: 'Das war ich nicht',
    note: withButton
      ? 'Warst du das nicht, nimm die Änderung mit dem Knopf zurück: Er meldet auch alle Geräte ab. Ändere danach dein Passwort.'
      : 'Warst du das nicht, melde dich an und ändere dein Passwort — oder wende dich an den Administrator.',
  }),

  registrationAttempt: {
    address: {
      subject: 'BrickInventory Manager — Deine E-Mail-Adresse in einem anderen Konto',
      title: 'Adresse anderswo eingetragen',
      said: 'jemand hat versucht, die E-Mail-Adresse eines anderen Kontos auf deine zu ändern. Dein Konto behält sie; geändert wurde nichts.',
      note: 'Du musst nichts tun.',
      noteInText: false,
    },
    registration: {
      subject: 'BrickInventory Manager — Registrierung mit deiner E-Mail-Adresse',
      title: 'Registrierungsversuch',
      said: 'jemand hat versucht, mit deiner E-Mail-Adresse ein neues Konto anzulegen. Du hast schon eines; geändert wurde nichts.',
      note: 'Hast du dein Passwort vergessen, nutze «Passwort vergessen» auf der Anmeldeseite.',
      noteInText: true,
    },
  },

  usernameTaken: {
    subject: 'BrickInventory Manager — Benutzername schon vergeben',
    title: 'Benutzername vergeben',
    said: 'mit dieser E-Mail-Adresse wollte jemand ein Konto unter einem Benutzernamen anlegen, den es schon gibt; angelegt wurde nichts.',
    note: 'Warst du das, registriere dich mit einem anderen Benutzernamen.',
    retry: (base: string) => `Warst du das, registriere dich mit einem anderen Benutzernamen: ${base}`,
  },

  householdLinked: {
    subject: 'BrickInventory Manager — Dein Konto ist einem Haushalt beigetreten',
    title: 'Haushalt verknüpft',
    said: (main: string) =>
      `dein Konto ist jetzt Unterkonto von ${main}. Dieses Konto sieht und ändert deine Sammlung.`,
    note: 'Willst du das nicht mehr, löse die Verknüpfung unter Mehr → Haushalt. Warst du das nicht, melde dich an, ändere dein Passwort und verlasse den Haushalt — oder wende dich an den Administrator.',
    leave: 'Haushalt öffnen, um die Verknüpfung zu lösen',
  },

  share: {
    invite: {
      subject: (owner: string) => `${owner} teilt eine Sammlung mit dir`,
      title: 'Sammlung ansehen',
      said: (owner: string, views: string, until: string) =>
        `${owner} hat mit dir einen Teil der Sammlung bei BrickInventory Manager geteilt (${views}). Du kannst ihn bis ${until} ansehen, ändern kannst du nichts.`,
      button: 'Sammlung öffnen',
      note: 'Beim ersten Öffnen auf einem Gerät schicken wir dir einen Code an diese Adresse. Gib den Link nicht weiter: Er ist für dich bestimmt.',
    },
    code: {
      subject: 'Dein Code für die geteilte Sammlung',
      title: 'Code zum Ansehen',
      said: (owner: string) => `jemand möchte die Sammlung öffnen, die ${owner} mit dir teilt. Dein Code:`,
      note: 'Der Code gilt 15 Minuten. Hast du den Link nicht gerade geöffnet, ignoriere diese E-Mail; ohne den Code öffnet der Link nichts.',
    },
    views: {
      sets: 'Sets',
      parts: 'Teile',
      minifigs: 'Minifiguren',
      wanted: 'Merkliste',
      finances: 'Finanzen',
    } as Record<string, string>,
  },

  alert: {
    hello: 'Hallo',
    marketPrice: 'Marktpreis',
    yourThreshold: 'Deine Schwelle',
    used: 'gebraucht',
    new: 'neu',
    below: 'unter',
    above: 'über',
    title: 'Preisalarm',
    subject: (setNumber: string, direction: string, threshold: string) =>
      `Preisalarm: ${setNumber} liegt ${direction} ${threshold}`,
    preheader: (setNumber: string, direction: string, threshold: string) =>
      `${setNumber} liegt ${direction} ${threshold}.`,
    text: (setNumber: string, condition: string, price: string, direction: string, threshold: string) =>
      `der Marktpreis für ${setNumber} (${condition}) liegt bei ${price} ` +
      `und damit ${direction} deiner Schwelle von ${threshold}.\n\n` +
      `Diese Meldung kommt einmal je Übergang: Erst wenn der Preis wieder auf ` +
      `die andere Seite wechselt, kann sie erneut ausgelöst werden.\n`,
    introHtml: (titleHtml: string, detailHtml: string, directionHtml: string) =>
      `der Marktpreis für <strong>${titleHtml}</strong>
          (${detailHtml}) liegt <strong>${directionHtml}</strong> deiner Schwelle.`,
    notice:
      'Diese Meldung kommt <strong>einmal je Übergang</strong>. Erst wenn der Preis wieder auf die andere Seite wechselt, kann sie erneut ausgelöst werden.',
    button: '🔔  Set ansehen',
    why: 'Du bekommst diese Mail, weil du für dieses Set einen Preisalarm gesetzt hast.',
  },
};
