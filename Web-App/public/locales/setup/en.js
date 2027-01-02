// Texts of the setup part in en: loaded with the part (public/js/main.js), not with the
// page. The keys of setup/de.js define the area; scripts/generate/split-locales.js moves them out of en.js.
export default {
  'es.title': 'Check the setup',
  'es.intro': 'This page checks what is still missing for operation. It shows no accounts and no keys.',
  'es.loading': 'Checking…',
  'es.error': 'The status could not be loaded. Please check the server address.',
  'es.done': 'The setup is complete.',
  'es.open': 'The setup is not complete yet — open items are shown in red.',
  'es.recheck': 'Check again',
  'es.close': 'Close',
  'es.ok': 'ready',
  'es.missing': 'missing',
  'es.optional_missing': 'optional, not set up',
  'es.step.database': 'Database reachable',
  'es.step.basis_url': 'APP_BASE_URL is set',
  'es.step.https': 'Reachable over HTTPS',
  'es.step.ca': 'Root certificate present',
  'es.step.tls_proof': 'Certificate renewal without a question in the app',
  'es.step.account': 'Account created, initial password replaced',
  'es.step.account_exists': 'Account created',
  'es.step.source': 'Rebrickable key stored',
  'es.hint.database': 'PostgreSQL is not running, or the credentials do not match.',
  'es.hint.basis_url': 'Without APP_BASE_URL, emails contain no links; passkeys and the app QR code are off.',
  'es.hint.https': 'Without TLS, passwords travel in clear text. Put a reverse proxy with HTTPS in front of the app.',
  'es.hint.ca':
    'CA_CERTIFICATE names a path, but there is no readable certificate. Put the root certificate of your own certificate authority there.',
  'es.hint.tls_proof':
    'The server finds no valid certificate for APP_BASE_URL at the reverse proxy’s address. Without this proof the app asks on every device as soon as the certificate is renewed with a new key. Remedy: TLS_PROOF_ADDRESS in .env, with a tunnel or CDN “off”.',
  'es.hint.account':
    'The first administrator is created at start-up; the password is written once to keys/start-password/admin.txt and must be replaced.',
  'es.hint.source': 'Without a Rebrickable key no new sets, parts or images are added. The key is free.',
  'es.ca_title': 'Install the root certificate',
  'es.ca_hint':
    'The server encrypts with its own certificate authority. For browsers and the app to trust it, its certificate must be installed once per device.',
  'es.ca_fp':
    'SHA-256 fingerprint of the certificate. Before installing, compare it with the value your device shows and with that of the file on the server.',
  'es.ca_none': 'No readable root certificate at CA_CERTIFICATE.',
  'es.ca_until': 'Valid until {date}.',
  'es.ca_download': 'Download the certificate',
  'es.platform_android': 'Android device',
  'es.platform_ios': 'iPhone and iPad',
  'es.platform_windows': 'Windows PC',
  'es.platform_macos': 'macOS computer',
  'es.platform_linux': 'Linux and Firefox',
  'es.how_android':
    'Settings → Security → Encryption and credentials → Install a certificate → CA certificate, then choose the file. Android requires a screen lock.',
  'es.how_ios':
    'Download the file in Safari, then Settings → General → VPN and Device Management → Install profile. Then Settings → General → About → Certificate Trust Settings → enable full trust.',
  'es.how_windows':
    'Double-click the file → Install certificate → Local machine → Place all certificates in the following store → Trusted Root Certification Authorities.',
  'es.how_macos':
    'Double-click the file, open the certificate in Keychain Access, and choose “Always Trust” under Trust.',
  'es.how_linux':
    'In Firefox or Chrome open Settings → Privacy and security → Certificates → Authorities, import the file and allow “identify websites”.',
  'setup.title': 'Welcome — set up BrickInventory',
  'setup.currency_title': 'Currency',
  'setup.currency_confirm': 'Save currency',
  'setup.currency_hint':
    'Purchase prices and market values are shown in this currency. It applies to your account and as the default for new accounts; you can change it later under Account.',
  'setup.step': 'Step {n} of {of}',
  'setup.pw_hint': 'The initial password was in keys/start-password/admin.txt. Please set your own now.',
  'setup.pw_set': 'Set password',
  'setup.pw_done': 'Password set',
  'setup.where_rb': 'Create a key at rebrickable.com (Account → Settings → API)',
  'setup.where_bl': 'Register access at bricklink.com',
  'setup.where_bs': 'Request a key at brickset.com',
  'setup.key': 'API key',
  'setup.key_missing': 'Please enter the key first.',
  'setup.fields_missing': 'Please fill in all marked fields.',
  'setup.first_hint': 'Almost done. How should the first set get into your collection?',
  'setup.first_number': 'Enter a set number',
  'setup.first_csv': 'Import a CSV list',
  'setup.first_catalog': 'Browse the catalogue',
  'setup.back': 'Back',
  'setup.next': 'Next',
  'setup.next_unchecked': 'Your input is saved. Press “Next” again to go on anyway.',
  'setup.finish': 'Done',
  'setup.required': 'required',
  'setup.optional': 'optional',
  'setup.rb_hint':
    'Rebrickable supplies sets, parts and images. Without this key no new sets, parts or images are added. It is free.',
  'setup.bl_hint':
    'BrickLink supplies the market prices for finances and price alerts. It needs four values from the API access. Prefer Brick Owl? It needs a single key: leave the fields empty and choose the price service later under More → Server administration.',
  'setup.bs_hint': 'Brickset supplies the building instructions.',
  'setup.check': 'Check key',
  'setup.check_bl': 'Check access',
  'setup.later': 'Later',
};
