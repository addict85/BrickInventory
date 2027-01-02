// Texts of the setup part in it: loaded with the part (public/js/main.js), not with the
// page. The keys of setup/de.js define the area; scripts/generate/split-locales.js moves them out of it.js.
export default {
  'es.title': 'Verifica la configurazione',
  'es.intro': 'Questa pagina verifica cosa manca ancora per il funzionamento. Non mostra né account né chiavi.',
  'es.loading': 'Verifica…',
  'es.error': 'Non è stato possibile caricare lo stato. Controlla l’indirizzo del server.',
  'es.done': 'La configurazione è completa.',
  'es.open': 'La configurazione non è ancora completa — i punti aperti sono mostrati in rosso.',
  'es.recheck': 'Verifica di nuovo',
  'es.close': 'Chiudi',
  'es.ok': 'pronto',
  'es.missing': 'manca',
  'es.optional_missing': 'facoltativo, non configurato',
  'es.step.database': 'Database raggiungibile',
  'es.step.basis_url': 'APP_BASE_URL è impostato',
  'es.step.https': 'Raggiungibile tramite HTTPS',
  'es.step.ca': 'Certificato radice presente',
  'es.step.tls_proof': 'Rinnovo del certificato senza domande nell’app',
  'es.step.account': 'Account creato, password iniziale sostituita',
  'es.step.account_exists': 'Account creato',
  'es.step.source': 'Chiave Rebrickable salvata',
  'es.hint.database': 'PostgreSQL non è in esecuzione, oppure le credenziali non corrispondono.',
  'es.hint.basis_url':
    'Senza APP_BASE_URL le e-mail non contengono link; passkey e codice QR dell’app sono disattivati.',
  'es.hint.https': 'Senza TLS le password viaggiano in chiaro. Metti un reverse proxy con HTTPS davanti all’app.',
  'es.hint.ca':
    'CA_CERTIFICATE indica un percorso, ma lì non c’è alcun certificato leggibile. Metti lì il certificato radice della tua autorità di certificazione.',
  'es.hint.tls_proof':
    'Il server non trova un certificato valido per APP_BASE_URL all’indirizzo del reverse proxy. Senza questa prova l’app chiede conferma su ogni dispositivo appena il certificato viene rinnovato con una nuova chiave. Rimedio: TLS_PROOF_ADDRESS in .env, con un tunnel o una CDN «off».',
  'es.hint.account':
    'Il primo amministratore viene creato all’avvio; la password viene scritta una volta in keys/start-password/admin.txt e deve essere sostituita.',
  'es.hint.source':
    'Senza una chiave Rebrickable non vengono aggiunti nuovi set, pezzi o immagini. La chiave è gratuita.',
  'es.ca_title': 'Installa il certificato radice',
  'es.ca_hint':
    'Il server cifra con una propria autorità di certificazione. Perché browser e app se ne fidino, il suo certificato deve essere installato una volta per dispositivo.',
  'es.ca_fp':
    'Impronta SHA-256 del certificato. Prima dell’installazione confrontala con il valore mostrato dal dispositivo e con quello del file sul server.',
  'es.ca_none': 'Nessun certificato radice leggibile in CA_CERTIFICATE.',
  'es.ca_until': 'Valido fino al {date}.',
  'es.ca_download': 'Scarica il certificato',
  'es.platform_android': 'Dispositivo Android',
  'es.platform_ios': 'iPhone e iPad',
  'es.platform_windows': 'PC Windows',
  'es.platform_macos': 'Computer macOS',
  'es.platform_linux': 'Linux e Firefox',
  'es.how_android':
    'Impostazioni → Sicurezza → Crittografia e credenziali → Installa un certificato → Certificato CA, poi scegli il file. Android richiede un blocco schermo.',
  'es.how_ios':
    'Scarica il file in Safari, poi Impostazioni → Generali → VPN e gestione dispositivi → Installa profilo. Poi Impostazioni → Generali → Info → Impostazioni certificati → attiva l’attendibilità completa.',
  'es.how_windows':
    'Fai doppio clic sul file → Installa certificato → Computer locale → Colloca tutti i certificati nel seguente archivio → Autorità di certificazione radice attendibili.',
  'es.how_macos':
    'Fai doppio clic sul file, apri il certificato in Accesso Portachiavi e scegli «Fidati sempre» in Fidati.',
  'es.how_linux':
    'In Firefox o Chrome apri Impostazioni → Privacy e sicurezza → Certificati → Autorità, importa il file e consenti «identificare siti web».',
  'setup.title': 'Benvenuto — configura BrickInventory',
  'setup.currency_title': 'Valuta',
  'setup.currency_confirm': 'Salvare la valuta',
  'setup.currency_hint':
    'Prezzi d’acquisto e valori di mercato vengono mostrati in questa valuta. Vale per il tuo account e come predefinita per i nuovi account; puoi cambiarla più tardi in Account.',
  'setup.step': 'Passaggio {n} di {of}',
  'setup.pw_hint': 'La password iniziale si trovava in keys/start-password/admin.txt. Imposta ora la tua.',
  'setup.pw_set': 'Imposta password',
  'setup.pw_done': 'Password impostata',
  'setup.where_rb': 'Crea una chiave su rebrickable.com (Account → Settings → API)',
  'setup.where_bl': 'Registra un accesso su bricklink.com',
  'setup.where_bs': 'Richiedi una chiave su brickset.com',
  'setup.key': 'Chiave API',
  'setup.key_missing': 'Inserisci prima la chiave.',
  'setup.fields_missing': 'Compila tutti i campi contrassegnati.',
  'setup.first_hint': 'Quasi finito. Come deve entrare il primo set nella tua collezione?',
  'setup.first_number': 'Inserisci un numero di set',
  'setup.first_csv': 'Importa un elenco CSV',
  'setup.first_catalog': 'Sfoglia il catalogo',
  'setup.back': 'Indietro',
  'setup.next': 'Avanti',
  'setup.next_unchecked': 'Quanto inserito è salvato. Premi di nuovo «Avanti» per proseguire comunque.',
  'setup.finish': 'Fine',
  'setup.required': 'obbligatorio',
  'setup.optional': 'facoltativo',
  'setup.rb_hint':
    'Rebrickable fornisce set, pezzi e immagini. Senza questa chiave non vengono aggiunti nuovi set, pezzi o immagini. È gratuita.',
  'setup.bl_hint':
    'BrickLink fornisce i prezzi di mercato per le finanze e gli avvisi di prezzo. Servono quattro valori dell’accesso API. Preferisci Brick Owl? Basta una chiave: lascia vuoti i campi e scegli il servizio dei prezzi più tardi in Altro → Amministrazione server.',
  'setup.bs_hint': 'Brickset fornisce le istruzioni di montaggio.',
  'setup.check': 'Verifica chiave',
  'setup.check_bl': 'Verifica accesso',
  'setup.later': 'Più tardi',
};
