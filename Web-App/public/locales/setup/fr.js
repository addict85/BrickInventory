// Texts of the setup part in fr: loaded with the part (public/js/main.js), not with the
// page. The keys of setup/de.js define the area; scripts/generate/split-locales.js moves them out of fr.js.
export default {
  'es.title': 'Vérifier la configuration',
  'es.intro': 'Cette page vérifie ce qui manque encore pour l’exploitation. Elle n’affiche ni comptes ni clés.',
  'es.loading': 'Vérification…',
  'es.error': 'Le statut n’a pas pu être chargé. Vérifie l’adresse du serveur.',
  'es.done': 'La configuration est complète.',
  'es.open': 'La configuration n’est pas encore complète — les points ouverts sont affichés en rouge.',
  'es.recheck': 'Vérifier à nouveau',
  'es.close': 'Fermer',
  'es.ok': 'prêt',
  'es.missing': 'manque',
  'es.optional_missing': 'facultatif, non configuré',
  'es.step.database': 'Base de données joignable',
  'es.step.basis_url': 'APP_BASE_URL est défini',
  'es.step.https': 'Joignable en HTTPS',
  'es.step.ca': 'Certificat racine présent',
  'es.step.tls_proof': 'Renouvellement du certificat sans question de l’app',
  'es.step.account': 'Compte créé, mot de passe initial remplacé',
  'es.step.account_exists': 'Compte créé',
  'es.step.source': 'Clé Rebrickable enregistrée',
  'es.hint.database': 'PostgreSQL ne tourne pas, ou les identifiants ne correspondent pas.',
  'es.hint.basis_url':
    'Sans APP_BASE_URL, les e-mails ne contiennent pas de liens ; les clés d’accès et le code QR de l’app sont désactivés.',
  'es.hint.https':
    'Sans TLS, les mots de passe circulent en clair. Place un proxy inverse avec HTTPS devant l’application.',
  'es.hint.ca':
    'CA_CERTIFICATE indique un chemin, mais aucun certificat lisible ne s’y trouve. Places-y le certificat racine de ta propre autorité de certification.',
  'es.hint.tls_proof':
    'Le serveur ne trouve aucun certificat valable pour APP_BASE_URL à l’adresse du reverse proxy. Sans cette preuve, l’app pose la question sur chaque appareil dès que le certificat est renouvelé avec une nouvelle clé. Remède : TLS_PROOF_ADDRESS dans .env, avec un tunnel ou un CDN « off ».',
  'es.hint.account':
    'Le premier administrateur est créé au démarrage ; le mot de passe est écrit une fois dans keys/start-password/admin.txt et doit être remplacé.',
  'es.hint.source': 'Sans clé Rebrickable, aucun nouveau set, aucune pièce ni image n’est ajouté. La clé est gratuite.',
  'es.ca_title': 'Installer le certificat racine',
  'es.ca_hint':
    'Le serveur chiffre avec sa propre autorité de certification. Pour que les navigateurs et l’app lui fassent confiance, son certificat doit être installé une fois par appareil.',
  'es.ca_fp':
    'Empreinte SHA-256 du certificat. Avant l’installation, compare-la avec la valeur affichée par ton appareil et avec celle du fichier sur le serveur.',
  'es.ca_none': 'Aucun certificat racine lisible à l’emplacement CA_CERTIFICATE.',
  'es.ca_until': 'Valable jusqu’au {date}.',
  'es.ca_download': 'Télécharger le certificat',
  'es.platform_android': 'Appareil Android',
  'es.platform_ios': 'iPhone et iPad',
  'es.platform_windows': 'PC Windows',
  'es.platform_macos': 'Ordinateur macOS',
  'es.platform_linux': 'Linux et Firefox',
  'es.how_android':
    'Paramètres → Sécurité → Chiffrement et identifiants → Installer un certificat → Certificat CA, puis choisis le fichier. Android exige un verrouillage d’écran.',
  'es.how_ios':
    'Télécharge le fichier dans Safari, puis Réglages → Général → VPN et gestion de l’appareil → Installer le profil. Ensuite Réglages → Général → Informations → Réglages des certificats → activer la confiance totale.',
  'es.how_windows':
    'Double-clique sur le fichier → Installer le certificat → Ordinateur local → Placer tous les certificats dans le magasin suivant → Autorités de certification racines de confiance.',
  'es.how_macos':
    'Double-clique sur le fichier, ouvre le certificat dans Trousseau d’accès et choisis « Toujours approuver » sous Se fier.',
  'es.how_linux':
    'Dans Firefox ou Chrome, ouvre Paramètres → Vie privée et sécurité → Certificats → Autorités, importe le fichier et autorise « identifier des sites web ».',
  'setup.title': 'Bienvenue — configurer BrickInventory',
  'setup.currency_title': 'Devise',
  'setup.currency_confirm': 'Enregistrer la devise',
  'setup.currency_hint':
    'Les prix d’achat et les valeurs marchandes sont affichés dans cette devise. Elle vaut pour ton compte et par défaut pour les nouveaux comptes ; tu peux la changer plus tard sous Compte.',
  'setup.step': 'Étape {n} sur {of}',
  'setup.pw_hint':
    'Le mot de passe initial se trouvait dans keys/start-password/admin.txt. Définis maintenant le tien.',
  'setup.pw_set': 'Définir le mot de passe',
  'setup.pw_done': 'Mot de passe défini',
  'setup.where_rb': 'Crée une clé sur rebrickable.com (Account → Settings → API)',
  'setup.where_bl': 'Enregistre un accès sur bricklink.com',
  'setup.where_bs': 'Demande une clé sur brickset.com',
  'setup.key': 'Clé API',
  'setup.key_missing': 'Saisis d’abord la clé.',
  'setup.fields_missing': 'Remplis tous les champs marqués.',
  'setup.first_hint': 'Presque terminé. Comment le premier set doit-il arriver dans ta collection ?',
  'setup.first_number': 'Saisir un numéro de set',
  'setup.first_csv': 'Importer une liste CSV',
  'setup.first_catalog': 'Parcourir le catalogue',
  'setup.back': 'Retour',
  'setup.next': 'Suivant',
  'setup.next_unchecked':
    'Ta saisie est enregistrée. Appuie encore une fois sur « Suivant » pour continuer quand même.',
  'setup.finish': 'Terminé',
  'setup.required': 'obligatoire',
  'setup.optional': 'facultatif',
  'setup.rb_hint':
    'Rebrickable fournit les sets, les pièces et les images. Sans cette clé, aucun nouveau set, aucune pièce ni image n’est ajouté. Elle est gratuite.',
  'setup.bl_hint':
    'BrickLink fournit les prix du marché pour les finances et les alertes de prix. Il faut quatre valeurs de l’accès API. Tu préfères Brick Owl ? Une seule clé suffit : laisse les champs vides et choisis le service de prix plus tard sous Plus → Administration du serveur.',
  'setup.bs_hint': 'Brickset fournit les notices de montage.',
  'setup.check': 'Vérifier la clé',
  'setup.check_bl': 'Vérifier l’accès',
  'setup.later': 'Plus tard',
};
