/** The French mail texts (Swiss usage), typed against the German catalog. */
import type { MAIL_DE, NoticeFacts } from './mailDe';

const q = (s: string) => `« ${s} »`;

export const MAIL_FR: typeof MAIL_DE = {
  hello: 'Bonjour',
  signature: 'BrickInventory Manager',
  automatic: 'e-mail généré automatiquement',
  copyLink: 'Ou copie ce lien :',
  lockButton: 'Ce n’était pas moi – verrouiller le compte',

  takeoverWhat: {
    password: 'définir un nouveau mot de passe',
    second_factor: 'supprimer le deuxième facteur',
    deactivate: 'désactiver le compte',
    revoke_role: 'retirer les droits d’administrateur',
    delete: 'supprimer le compte',
  },
  and: ' et ',

  sideEffects: {
    household: (names: string[]) =>
      `le lien avec ${names.map(q).join(', ')} (ces comptes pouvaient voir ta collection)`,
    address: (address: string) => `le changement en attente de ton adresse e-mail vers ${address}`,
    invitations: (n: number) => `${n} invitation(s) de ménage ouverte(s)`,
    shares: (n: number) => `${n} partage(s) actif(s) en lecture seule`,
    lead: (parts: string) => ` Également supprimé : ${parts}.`,
  },

  notice: {
    takeover_announced: (f: NoticeFacts) =>
      `l’administrateur ${q(f.actor)} veut ${f.what} pour ton compte. Cela prend effet le ${f.until}. Si tu ne le souhaites pas, connecte-toi d’ici là (se déconnecter et se reconnecter suffit) ou ouvre le lien ci-dessous ; la modification est alors abandonnée. Si tu l’as demandée toi-même, tu n’as rien à faire.`,
    admin_takeover_announced: (f: NoticeFacts) =>
      `${q(f.actor)} veut ${f.what} pour le compte ${q(f.account)}, avec effet le ${f.until}, sauf si ${q(f.account)} se connecte d’ici là.`,
    admin_takeover_cancelled: (f: NoticeFacts) =>
      `${q(f.account)} s’est connecté ou a annulé via le lien de l’e-mail ; la modification annoncée (${f.what}) est abandonnée.`,
    admin_action_performed: (f: NoticeFacts) =>
      `la modification annoncée par l’administrateur ${q(f.actor)} a pris effet : ${f.what}.`,
    admin_action_received: (f: NoticeFacts) =>
      `la modification du compte administrateur ${q(f.account)} annoncée par ${q(f.actor)} a pris effet : ${f.what}.`,
    login_release: (f: NoticeFacts) =>
      `ton compte a atteint la limite de tentatives de connexion échouées. La connexion avec le mot de passe depuis un nouvel endroit (adresse ${f.address}) est bloquée pour l’instant. Si c’était toi, ouvre le lien ci-dessous : il autorise à nouveau la connexion depuis cette adresse. Sinon, ignore cet e-mail.`,
    passkey_added: (f: NoticeFacts) => `une nouvelle clé d’accès (${q(f.passkey)}) a été ajoutée à ton compte.`,
    password_changed: () => 'le mot de passe de ton compte a été changé.',
    password_reset: (f: NoticeFacts) =>
      `le mot de passe de ton compte a été réinitialisé par e-mail. Toutes les connexions, tous les jetons d’app et toutes les clés d’accès ont été terminés.${f.removed}`,
    token_added: (f: NoticeFacts) => `un nouveau jeton d’app (${q(f.passkey)}) a été créé pour ton compte.`,
    qr_access_added: () => 'un code QR pour connecter l’app a été créé pour ton compte.',
    second_factor_removed: (f: NoticeFacts) =>
      `l’administrateur ${q(f.actor)} a supprimé le deuxième facteur de ton compte.`,
    admin_appointed: (f: NoticeFacts) => `${q(f.actor)} a fait du compte ${q(f.account)} un administrateur.`,
    admin_factor_removed: (f: NoticeFacts) => `${q(f.actor)} a supprimé le deuxième facteur du compte ${q(f.account)}.`,
    password_by_admin: (f: NoticeFacts) =>
      `l’administrateur ${q(f.actor)} a défini un nouveau mot de passe pour ton compte. Toutes les connexions et tous les jetons d’app ont été terminés.`,
    admin_password_set: (f: NoticeFacts) =>
      `${q(f.actor)} a défini un nouveau mot de passe pour le compte ${q(f.account)}.`,
    second_factor_enabled: () =>
      'un deuxième facteur (application d’authentification) a été configuré pour ton compte. Toutes les autres connexions et tous les jetons d’app ont été terminés.',
    second_factor_disabled: () => 'le deuxième facteur de ton compte a été désactivé.',
    passkey_only_enabled: () =>
      'ton compte est désormais en « clé d’accès uniquement » : le mot de passe ne l’ouvre plus.',
    passkey_only_disabled: () =>
      '« clé d’accès uniquement » a été désactivé pour ton compte : le mot de passe l’ouvre à nouveau.',
    account_locked: (f: NoticeFacts) =>
      `ton compte a été verrouillé via le lien d’un e-mail d’avis : toutes les connexions, tous les jetons d’app et toutes les clés d’accès ont été terminés et le mot de passe ne fonctionne plus. Définis un nouveau mot de passe via « Mot de passe oublié ».${f.removed}`,
    login_throttled: () =>
      'il y a eu plusieurs tentatives de connexion échouées pour ton compte ; les tentatives suivantes sont ralenties pour l’instant.',
    login_daily_limit: () =>
      'il y a eu 50 tentatives de connexion échouées pour ton compte en 24 heures. Pour l’instant, la connexion avec le mot de passe ne fonctionne qu’avec le deuxième facteur ; une clé d’accès ou « Mot de passe oublié » fonctionnent comme avant. Change ton mot de passe s’il pourrait être connu.',
    second_factor_locked: () =>
      'quelqu’un a saisi le bon mot de passe de ton compte, mais de nombreux codes erronés du deuxième facteur. Pendant 24 heures au plus, la connexion ne fonctionne qu’avec un code de récupération ou une clé d’accès. Change ton mot de passe : il est probablement connu.',
    confirmation_throttled: () =>
      'dans une session connectée ou une app de ton compte, le mot de passe ou le code a été saisi plusieurs fois de manière erronée lors d’une confirmation ; les tentatives suivantes sont ralenties pour l’instant.',
    share_created: (f: NoticeFacts) =>
      `un partage en lecture seule vers ${f.address} a été créé pour ton compte. Quiconque possède son lien et son code voit des parties de ta collection jusqu’à la fin du partage. Si ce n’était pas toi, verrouille le compte : cela révoque aussi tous les partages.`,
    share_extended: (f: NoticeFacts) =>
      `le partage en lecture seule vers ${f.address} a été prolongé. Si ce n’était pas toi, verrouille le compte : cela révoque aussi tous les partages.`,
    voucher_revealed: (f: NoticeFacts) =>
      `des numéros de carte et des PIN de bons de ton compte ont été affichés pour la première fois dans la connexion ${q(f.passkey || 'Navigateur')}. Si ce n’était pas toi, verrouille le compte et change ton mot de passe.`,
    settings_changed: (f: NoticeFacts) =>
      `${q(f.actor)} a modifié des paramètres importants pour la sécurité : ${f.account}.`,
    access_ended: (f: NoticeFacts) =>
      `le jeton d’app ${q(f.passkey)} de ton compte a été déconnecté depuis un autre appareil.`,
    session_ended: (f: NoticeFacts) =>
      `la connexion de navigateur ${q(f.passkey || 'Navigateur')} de ton compte a été déconnectée depuis un autre appareil.`,
    accesses_ended: () => 'toutes les autres connexions et tous les jetons d’app de ton compte ont été terminés.',
    token_reused: (f: NoticeFacts) =>
      `un jeton d’app déjà remplacé (${q(f.passkey)}) a été réutilisé : quelqu’un en possède donc une copie. Tous les jetons de cet appareil ont été terminés ; reconnecte-toi dans l’app.`,
  },

  noticeMail: {
    subject: 'BrickInventory Manager — Modification de ton compte',
    title: 'Compte modifié',
    note: 'Si ce n’était pas toi, réinitialise ton mot de passe via « Mot de passe oublié », vérifie Plus → Compte et paramètres et Plus → Ménage — ou demande à l’administrateur.',
    cancelButton: 'Annuler la modification',
    releaseButton: 'Autoriser cette connexion',
    household: (names: string) => `Ces comptes peuvent voir et modifier ta collection : ${names}.`,
  },

  reset: (url: string) => ({
    subject: 'BrickInventory Manager — Réinitialiser ton mot de passe',
    text: `Bonjour,\n\nRéinitialise ton mot de passe :\n${url}\n\nValable 1 heure.\n\nBrickInventory Manager`,
    title: 'Réinitialiser le mot de passe',
    preheader: 'Réinitialise ton mot de passe BrickInventory Manager.',
    greetHtml: `<p style="margin:0 0 8px">Bonjour,</p>
       <p style="margin:0 0 20px">tu as demandé à réinitialiser ton mot de passe. Clique sur le bouton pour en choisir un nouveau.</p>`,
    btn: '🔑  Réinitialiser le mot de passe',
    box: 'Le lien est valable <strong>1 heure</strong> et ne peut être utilisé qu’une seule fois.',
    note: `Si tu n’as pas demandé de réinitialisation, tu peux ignorer cet e-mail sans crainte.<br>
           Ton mot de passe reste inchangé.`,
  }),

  smtpTest: {
    subject: 'BrickInventory Manager — Test SMTP',
    text: 'Cet e-mail confirme que ta configuration SMTP fonctionne.',
    html: '<div style="font-family:Arial,sans-serif;padding:20px"><h2>✅ Test SMTP réussi</h2><p>Ta configuration SMTP fonctionne.</p></div>',
  },

  signIn: {
    subject: 'BrickInventory Manager — Nouvelle connexion à ton compte',
    title: 'Nouvelle connexion',
    said: (several: boolean) =>
      several
        ? 'de nouveaux appareils se sont connectés à ton compte :'
        : 'un nouvel appareil s’est connecté à ton compte :',
    note: 'Si c’était toi, il n’y a rien à faire. Sinon, verrouille le compte avec le bouton, puis définis un nouveau mot de passe via « Mot de passe oublié ».',
    label: (label: string) => ` ${q(label)}`,
  },

  verification: (url: string, addressChange: boolean) => ({
    subject: 'BrickInventory Manager — Confirme ton adresse e-mail',
    text: `Bonjour,\n\nconfirme ton adresse e-mail :\n${url}\n\nLe lien est valable 24 heures.\n\nBrickInventory Manager`,
    title: 'Confirmer l’adresse e-mail',
    preheader: 'Confirme ton adresse e-mail.',
    greetHtml: `<p style="margin:0 0 8px">Bonjour,</p>
       <p style="margin:0 0 20px">${
         addressChange
           ? 'cette adresse doit devenir la nouvelle adresse e-mail d’un compte BrickInventory Manager. Elle ne prend effet qu’une fois confirmée.'
           : 'bienvenue dans BrickInventory Manager ! Confirme ton adresse e-mail pour activer ton compte.'
       }</p>`,
    btn: '✓  Confirmer l’adresse e-mail',
    multiple:
      'Plusieurs inscriptions indiquent cette adresse. Avant la confirmation, la page affiche le nom d’utilisateur auquel ce lien appartient : ne confirme que s’il est le tien.',
    note: `<p style="margin:0;font-size:13px;color:#6b7280">
         Le lien est valable <strong>24 heures</strong>.<br>
         ${addressChange ? 'Si tu ne l’as pas demandé, ignore cet e-mail ; rien ne change.' : 'Si tu ne t’es pas inscrit·e, tu peux ignorer cet e-mail sans crainte.'}
       </p>`,
  }),

  emailChanged: (newAddress: string, newAddressHtml: string, withButton: boolean) => ({
    subject: 'BrickInventory Manager — Nouvelle adresse e-mail demandée',
    title: 'Changement d’adresse e-mail demandé',
    said: `un changement de l’adresse e-mail de ton compte vers ${newAddress} a été demandé. Il prend effet une fois confirmé à cette adresse ; d’ici là, cette adresse-ci reste valable.`,
    saidHtml: `un changement de l’adresse e-mail de ton compte vers <strong>${newAddressHtml}</strong> a été demandé. Il prend effet une fois confirmé à cette adresse ; d’ici là, cette adresse-ci reste valable.`,
    button: 'Ce n’était pas moi',
    note: withButton
      ? 'Si ce n’était pas toi, utilise le bouton : il annule le changement et déconnecte tous les appareils. Change ensuite ton mot de passe.'
      : 'Si ce n’était pas toi, connecte-toi et change ton mot de passe — ou demande à l’administrateur.',
  }),

  registrationAttempt: {
    address: {
      subject: 'BrickInventory Manager — Ton adresse e-mail dans un autre compte',
      title: 'Adresse e-mail saisie ailleurs',
      said: 'quelqu’un a essayé de remplacer l’adresse e-mail d’un autre compte par la tienne. Ton compte la conserve ; rien n’a été modifié.',
      note: 'Tu n’as rien à faire.',
      noteInText: false,
    },
    registration: {
      subject: 'BrickInventory Manager — Inscription avec ton adresse e-mail',
      title: 'Tentative d’inscription',
      said: 'quelqu’un a essayé d’inscrire un nouveau compte avec ton adresse e-mail. Tu as déjà un compte ; rien n’a été modifié.',
      note: 'Si tu as oublié ton mot de passe, utilise « Mot de passe oublié » sur la page de connexion.',
      noteInText: true,
    },
  },

  usernameTaken: {
    subject: 'BrickInventory Manager — Nom d’utilisateur déjà pris',
    title: 'Nom d’utilisateur pris',
    said: 'quelqu’un a essayé d’inscrire un compte avec cette adresse e-mail sous un nom d’utilisateur qui existe déjà ; aucun compte n’a été créé.',
    note: 'Si c’était toi, inscris-toi à nouveau avec un autre nom d’utilisateur.',
    retry: (base: string) => `Si c’était toi, inscris-toi à nouveau avec un autre nom d’utilisateur : ${base}`,
  },

  householdLinked: {
    subject: 'BrickInventory Manager — Ton compte a rejoint un ménage',
    title: 'Ménage lié',
    said: (main: string) =>
      `ton compte est désormais un sous-compte de ${main}. Ce compte peut voir et modifier ta collection.`,
    note: 'Si tu ne le veux plus, délie sous Plus → Ménage. Si ce n’était pas toi, connecte-toi, change ton mot de passe et quitte le ménage — ou demande à l’administrateur.',
    leave: 'Ouvrir le ménage pour délier',
  },

  share: {
    invite: {
      subject: (owner: string) => `${owner} partage une collection avec toi`,
      title: 'Voir une collection',
      said: (owner: string, views: string, until: string) =>
        `${owner} a partagé avec toi une partie de sa collection dans BrickInventory Manager (${views}). Tu peux la consulter jusqu’au ${until} ; tu ne peux rien modifier.`,
      button: 'Ouvrir la collection',
      note: 'La première fois que tu l’ouvres sur un appareil, nous envoyons un code à cette adresse. Ne transmets pas le lien : il t’est destiné.',
    },
    code: {
      subject: 'Ton code pour la collection partagée',
      title: 'Code de consultation',
      said: (owner: string) => `quelqu’un veut ouvrir la collection que ${owner} partage avec toi. Ton code :`,
      note: 'Le code est valable 15 minutes. Si tu n’as pas ouvert le lien à l’instant, ignore cet e-mail ; sans le code, le lien n’ouvre rien.',
    },
    views: {
      sets: 'sets',
      parts: 'pièces',
      minifigs: 'minifigurines',
      wanted: 'liste de souhaits',
      finances: 'finances',
    } as Record<string, string>,
  },

  alert: {
    hello: 'Bonjour',
    marketPrice: 'Prix du marché',
    yourThreshold: 'Ton seuil',
    used: 'occasion',
    new: 'neuf',
    below: 'sous',
    above: 'au-dessus de',
    title: 'Alerte de prix',
    subject: (setNumber: string, direction: string, threshold: string) =>
      `Alerte de prix : ${setNumber} est ${direction} ${threshold}`,
    preheader: (setNumber: string, direction: string, threshold: string) =>
      `${setNumber} est ${direction} ${threshold}.`,
    text: (setNumber: string, condition: string, price: string, direction: string, threshold: string) =>
      `le prix du marché pour ${setNumber} (${condition}) est de ${price}, ` +
      `soit ${direction} ton seuil de ${threshold}.\n\n` +
      `Tu reçois ce message une fois par franchissement : l’alerte ne peut se déclencher à nouveau ` +
      `qu’après que le prix est repassé de l’autre côté.\n`,
    introHtml: (titleHtml: string, detailHtml: string, directionHtml: string) =>
      `le prix du marché pour <strong>${titleHtml}</strong>
          (${detailHtml}) est <strong>${directionHtml}</strong> ton seuil.`,
    notice:
      'Tu reçois ce message <strong>une fois par franchissement</strong>. L’alerte ne peut se déclencher à nouveau qu’après que le prix est repassé de l’autre côté.',
    button: '🔔  Voir le set',
    why: 'Tu reçois cet e-mail parce que tu as créé une alerte de prix pour ce set.',
  },
};
