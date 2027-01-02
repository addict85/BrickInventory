/** The Italian mail texts (Swiss usage), typed against the German catalog. */
import type { MAIL_DE, NoticeFacts } from './mailDe';

const q = (s: string) => `«${s}»`;

export const MAIL_IT: typeof MAIL_DE = {
  hello: 'Ciao',
  signature: 'BrickInventory Manager',
  automatic: 'e-mail generata automaticamente',
  copyLink: 'Oppure copia questo link:',
  lockButton: 'Non sono stato io – blocca l’account',

  takeoverWhat: {
    password: 'impostare una nuova password',
    second_factor: 'rimuovere il secondo fattore',
    deactivate: 'disattivare l’account',
    revoke_role: 'revocare i diritti di amministratore',
    delete: 'eliminare l’account',
  },
  and: ' e ',

  sideEffects: {
    household: (names: string[]) =>
      `il collegamento con ${names.map(q).join(', ')} (questi account potevano vedere la tua collezione)`,
    address: (address: string) => `la modifica in sospeso del tuo indirizzo e-mail in ${address}`,
    invitations: (n: number) => `${n} invito/i al nucleo domestico aperto/i`,
    shares: (n: number) => `${n} condivisione/i attiva/e in sola lettura`,
    lead: (parts: string) => ` Rimosso anche: ${parts}.`,
  },

  notice: {
    takeover_announced: (f: NoticeFacts) =>
      `l’amministratore ${q(f.actor)} vuole ${f.what} per il tuo account. La modifica avrà effetto il ${f.until}. Se non lo desideri, accedi entro quella data (basta uscire e accedere di nuovo) o apri il link qui sotto; la modifica verrà annullata. Se l’hai chiesta tu, non devi fare nulla.`,
    admin_takeover_announced: (f: NoticeFacts) =>
      `${q(f.actor)} vuole ${f.what} per l’account ${q(f.account)}, con effetto il ${f.until}, a meno che ${q(f.account)} non acceda prima.`,
    admin_takeover_cancelled: (f: NoticeFacts) =>
      `${q(f.account)} ha effettuato l’accesso o ha annullato tramite il link nell’e-mail; la modifica annunciata (${f.what}) è annullata.`,
    admin_action_performed: (f: NoticeFacts) =>
      `la modifica annunciata dall’amministratore ${q(f.actor)} è entrata in vigore: ${f.what}.`,
    admin_action_received: (f: NoticeFacts) =>
      `la modifica dell’account amministratore ${q(f.account)} annunciata da ${q(f.actor)} è entrata in vigore: ${f.what}.`,
    login_release: (f: NoticeFacts) =>
      `il tuo account ha raggiunto il limite di tentativi di accesso falliti. L’accesso con la password da un nuovo luogo (indirizzo ${f.address}) è bloccato per ora. Se eri tu, apri il link qui sotto: consente di nuovo l’accesso da quell’indirizzo. Altrimenti ignora questa e-mail.`,
    passkey_added: (f: NoticeFacts) => `una nuova passkey (${q(f.passkey)}) è stata aggiunta al tuo account.`,
    password_changed: () => 'la password del tuo account è stata cambiata.',
    password_reset: (f: NoticeFacts) =>
      `la password del tuo account è stata ripristinata via e-mail. Tutti gli accessi, i token dell’app e le passkey sono stati terminati.${f.removed}`,
    token_added: (f: NoticeFacts) => `è stato creato un nuovo token dell’app (${q(f.passkey)}) per il tuo account.`,
    qr_access_added: () => 'è stato creato un codice QR per collegare l’app al tuo account.',
    second_factor_removed: (f: NoticeFacts) =>
      `l’amministratore ${q(f.actor)} ha rimosso il secondo fattore del tuo account.`,
    admin_appointed: (f: NoticeFacts) => `${q(f.actor)} ha reso l’account ${q(f.account)} amministratore.`,
    admin_factor_removed: (f: NoticeFacts) =>
      `${q(f.actor)} ha rimosso il secondo fattore dell’account ${q(f.account)}.`,
    password_by_admin: (f: NoticeFacts) =>
      `l’amministratore ${q(f.actor)} ha impostato una nuova password per il tuo account. Tutti gli accessi e i token dell’app sono stati terminati.`,
    admin_password_set: (f: NoticeFacts) =>
      `${q(f.actor)} ha impostato una nuova password per l’account ${q(f.account)}.`,
    second_factor_enabled: () =>
      'è stato configurato un secondo fattore (app di autenticazione) per il tuo account. Tutti gli altri accessi e i token dell’app sono stati terminati.',
    second_factor_disabled: () => 'il secondo fattore del tuo account è stato disattivato.',
    passkey_only_enabled: () => 'il tuo account ora è «solo passkey»: la password non lo apre più.',
    passkey_only_disabled: () => '«solo passkey» è stato disattivato per il tuo account: la password lo apre di nuovo.',
    account_locked: (f: NoticeFacts) =>
      `il tuo account è stato bloccato tramite il link di un’e-mail di avviso: tutti gli accessi, i token dell’app e le passkey sono stati terminati e la password non funziona più. Imposta una nuova password tramite «Password dimenticata».${f.removed}`,
    login_throttled: () =>
      'ci sono stati diversi tentativi di accesso falliti per il tuo account; i tentativi successivi sono rallentati per ora.',
    login_daily_limit: () =>
      'ci sono stati 50 tentativi di accesso falliti per il tuo account in 24 ore. Per ora l’accesso con la password funziona solo insieme al secondo fattore; una passkey o «Password dimenticata» funzionano come prima. Cambia la password se potrebbe essere nota.',
    second_factor_locked: () =>
      'qualcuno ha inserito la password corretta del tuo account, ma molti codici errati del secondo fattore. Per al massimo 24 ore l’accesso funziona solo con un codice di recupero o una passkey. Cambia la password: probabilmente è nota.',
    confirmation_throttled: () =>
      'in una sessione connessa o in un’app del tuo account, la password o il codice sono stati inseriti più volte in modo errato durante una conferma; i tentativi successivi sono rallentati per ora.',
    share_created: (f: NoticeFacts) =>
      `per il tuo account è stata creata una condivisione in sola lettura verso ${f.address}. Chi ha il link e il codice vede parti della tua collezione finché la condivisione non termina. Se non eri tu, blocca l’account: così vengono revocate anche tutte le condivisioni.`,
    share_extended: (f: NoticeFacts) =>
      `la condivisione in sola lettura verso ${f.address} è stata prolungata. Se non eri tu, blocca l’account: così vengono revocate anche tutte le condivisioni.`,
    voucher_revealed: (f: NoticeFacts) =>
      `numeri di carta e PIN dei buoni del tuo account sono stati mostrati per la prima volta nell’accesso ${q(f.passkey || 'Browser')}. Se non eri tu, blocca l’account e cambia la password.`,
    settings_changed: (f: NoticeFacts) =>
      `${q(f.actor)} ha modificato impostazioni rilevanti per la sicurezza: ${f.account}.`,
    access_ended: (f: NoticeFacts) =>
      `il token dell’app ${q(f.passkey)} del tuo account è stato disconnesso da un altro dispositivo.`,
    session_ended: (f: NoticeFacts) =>
      `l’accesso dal browser ${q(f.passkey || 'Browser')} del tuo account è stato disconnesso da un altro dispositivo.`,
    accesses_ended: () => 'tutti gli altri accessi e i token dell’app del tuo account sono stati terminati.',
    token_reused: (f: NoticeFacts) =>
      `un token dell’app già sostituito (${q(f.passkey)}) è stato usato di nuovo: qualcuno ne ha quindi una copia. Tutti i token di quel dispositivo sono stati terminati; accedi di nuovo nell’app.`,
  },

  noticeMail: {
    subject: 'BrickInventory Manager — Modifica al tuo account',
    title: 'Account modificato',
    note: 'Se non eri tu, ripristina la password tramite «Password dimenticata», controlla Altro → Account e impostazioni e Altro → Nucleo domestico — oppure chiedi all’amministratore.',
    cancelButton: 'Annulla la modifica',
    releaseButton: 'Consenti questo accesso',
    household: (names: string) => `Questi account possono vedere e modificare la tua collezione: ${names}.`,
  },

  reset: (url: string) => ({
    subject: 'BrickInventory Manager — Ripristina la password',
    text: `Ciao,\n\nRipristina la tua password:\n${url}\n\nValido per 1 ora.\n\nBrickInventory Manager`,
    title: 'Ripristina password',
    preheader: 'Ripristina la tua password di BrickInventory Manager.',
    greetHtml: `<p style="margin:0 0 8px">Ciao,</p>
       <p style="margin:0 0 20px">hai chiesto di ripristinare la password. Clicca sul pulsante per sceglierne una nuova.</p>`,
    btn: '🔑  Ripristina password',
    box: 'Il link è valido per <strong>1 ora</strong> e può essere usato una sola volta.',
    note: `Se non hai chiesto il ripristino, puoi ignorare questa e-mail senza problemi.<br>
           La tua password resta invariata.`,
  }),

  smtpTest: {
    subject: 'BrickInventory Manager — Test SMTP',
    text: 'Questa e-mail conferma che la tua configurazione SMTP funziona.',
    html: '<div style="font-family:Arial,sans-serif;padding:20px"><h2>✅ Test SMTP riuscito</h2><p>La tua configurazione SMTP funziona.</p></div>',
  },

  signIn: {
    subject: 'BrickInventory Manager — Nuovo accesso al tuo account',
    title: 'Nuovo accesso',
    said: (several: boolean) =>
      several
        ? 'nuovi dispositivi hanno effettuato l’accesso al tuo account:'
        : 'un nuovo dispositivo ha effettuato l’accesso al tuo account:',
    note: 'Se eri tu, non devi fare nulla. Altrimenti blocca l’account con il pulsante e poi imposta una nuova password tramite «Password dimenticata».',
    label: (label: string) => ` ${q(label)}`,
  },

  verification: (url: string, addressChange: boolean) => ({
    subject: 'BrickInventory Manager — Conferma il tuo indirizzo e-mail',
    text: `Ciao,\n\nconferma il tuo indirizzo e-mail:\n${url}\n\nIl link è valido per 24 ore.\n\nBrickInventory Manager`,
    title: 'Conferma indirizzo e-mail',
    preheader: 'Conferma il tuo indirizzo e-mail.',
    greetHtml: `<p style="margin:0 0 8px">Ciao,</p>
       <p style="margin:0 0 20px">${
         addressChange
           ? 'questo indirizzo deve diventare il nuovo indirizzo e-mail di un account BrickInventory Manager. Ha effetto solo dopo la tua conferma.'
           : 'benvenuto/a in BrickInventory Manager! Conferma il tuo indirizzo e-mail per attivare il tuo account.'
       }</p>`,
    btn: '✓  Conferma indirizzo e-mail',
    multiple:
      'Diverse registrazioni indicano questo indirizzo. Prima della conferma, la pagina mostra il nome utente a cui appartiene questo link: conferma solo se è il tuo.',
    note: `<p style="margin:0;font-size:13px;color:#6b7280">
         Il link è valido per <strong>24 ore</strong>.<br>
         ${addressChange ? 'Se non l’hai richiesto, ignora questa e-mail; non cambia nulla.' : 'Se non ti sei registrato/a, puoi ignorare questa e-mail senza problemi.'}
       </p>`,
  }),

  emailChanged: (newAddress: string, newAddressHtml: string, withButton: boolean) => ({
    subject: 'BrickInventory Manager — Richiesto un nuovo indirizzo e-mail',
    title: 'Richiesta modifica dell’indirizzo e-mail',
    said: `è stata richiesta la modifica dell’indirizzo e-mail del tuo account in ${newAddress}. Ha effetto una volta confermata lì; fino ad allora resta valido questo indirizzo.`,
    saidHtml: `è stata richiesta la modifica dell’indirizzo e-mail del tuo account in <strong>${newAddressHtml}</strong>. Ha effetto una volta confermata lì; fino ad allora resta valido questo indirizzo.`,
    button: 'Non sono stato io',
    note: withButton
      ? 'Se non eri tu, usa il pulsante: annulla la modifica e disconnette tutti i dispositivi. Poi cambia la password.'
      : 'Se non eri tu, accedi e cambia la password — oppure chiedi all’amministratore.',
  }),

  registrationAttempt: {
    address: {
      subject: 'BrickInventory Manager — Il tuo indirizzo e-mail in un altro account',
      title: 'Indirizzo e-mail inserito altrove',
      said: 'qualcuno ha provato a sostituire l’indirizzo e-mail di un altro account con il tuo. Il tuo account lo mantiene; non è stato modificato nulla.',
      note: 'Non devi fare nulla.',
      noteInText: false,
    },
    registration: {
      subject: 'BrickInventory Manager — Registrazione con il tuo indirizzo e-mail',
      title: 'Tentativo di registrazione',
      said: 'qualcuno ha provato a registrare un nuovo account con il tuo indirizzo e-mail. Hai già un account; non è stato modificato nulla.',
      note: 'Se hai dimenticato la password, usa «Password dimenticata» nella pagina di accesso.',
      noteInText: true,
    },
  },

  usernameTaken: {
    subject: 'BrickInventory Manager — Nome utente già in uso',
    title: 'Nome utente in uso',
    said: 'qualcuno ha provato a registrare un account con questo indirizzo e-mail con un nome utente già esistente; non è stato creato alcun account.',
    note: 'Se eri tu, registrati di nuovo con un altro nome utente.',
    retry: (base: string) => `Se eri tu, registrati di nuovo con un altro nome utente: ${base}`,
  },

  householdLinked: {
    subject: 'BrickInventory Manager — Il tuo account è entrato in un nucleo domestico',
    title: 'Nucleo domestico collegato',
    said: (main: string) =>
      `il tuo account è ora un sotto-account di ${main}. Quell’account può vedere e modificare la tua collezione.`,
    note: 'Se non lo vuoi più, scollega in Altro → Nucleo domestico. Se non eri tu, accedi, cambia la password ed esci dal nucleo domestico — oppure chiedi all’amministratore.',
    leave: 'Apri il nucleo domestico per scollegare',
  },

  share: {
    invite: {
      subject: (owner: string) => `${owner} condivide una collezione con te`,
      title: 'Visualizza una collezione',
      said: (owner: string, views: string, until: string) =>
        `${owner} ha condiviso con te una parte della sua collezione in BrickInventory Manager (${views}). Puoi consultarla fino al ${until}; non puoi modificare nulla.`,
      button: 'Apri la collezione',
      note: 'La prima volta che la apri su un dispositivo, inviamo un codice a questo indirizzo. Non inoltrare il link: è destinato a te.',
    },
    code: {
      subject: 'Il tuo codice per la collezione condivisa',
      title: 'Codice di accesso',
      said: (owner: string) => `qualcuno vuole aprire la collezione che ${owner} condivide con te. Il tuo codice:`,
      note: 'Il codice è valido per 15 minuti. Se non hai appena aperto il link, ignora questa e-mail; senza il codice il link non apre nulla.',
    },
    views: {
      sets: 'set',
      parts: 'pezzi',
      minifigs: 'minifigure',
      wanted: 'lista dei desideri',
      finances: 'finanze',
    } as Record<string, string>,
  },

  alert: {
    hello: 'Ciao',
    marketPrice: 'Prezzo di mercato',
    yourThreshold: 'La tua soglia',
    used: 'usato',
    new: 'nuovo',
    below: 'sotto',
    above: 'sopra',
    title: 'Avviso di prezzo',
    subject: (setNumber: string, direction: string, threshold: string) =>
      `Avviso di prezzo: ${setNumber} è ${direction} ${threshold}`,
    preheader: (setNumber: string, direction: string, threshold: string) => `${setNumber} è ${direction} ${threshold}.`,
    text: (setNumber: string, condition: string, price: string, direction: string, threshold: string) =>
      `il prezzo di mercato per ${setNumber} (${condition}) è ${price}, ` +
      `quindi ${direction} la tua soglia di ${threshold}.\n\n` +
      `Ricevi questo messaggio una volta per ogni superamento: l’avviso può scattare di nuovo solo ` +
      `dopo che il prezzo è tornato dall’altra parte.\n`,
    introHtml: (titleHtml: string, detailHtml: string, directionHtml: string) =>
      `il prezzo di mercato per <strong>${titleHtml}</strong>
          (${detailHtml}) è <strong>${directionHtml}</strong> la tua soglia.`,
    notice:
      'Ricevi questo messaggio <strong>una volta per ogni superamento</strong>. L’avviso può scattare di nuovo solo dopo che il prezzo è tornato dall’altra parte.',
    button: '🔔  Visualizza set',
    why: 'Ricevi questa e-mail perché hai creato un avviso di prezzo per questo set.',
  },
};
