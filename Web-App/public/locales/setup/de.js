// Texts of the setup part in de: loaded with the part (public/js/main.js), not with the
// page. The keys of setup/de.js define the area; scripts/generate/split-locales.js moves them out of de.js.
export default {
  'es.title': 'Einrichtung prüfen',
  'es.intro': 'Diese Seite prüft, was für den Betrieb noch fehlt. Sie zeigt keine Konten und keine Schlüssel.',
  'es.loading': 'Wird geprüft…',
  'es.error': 'Der Stand liess sich nicht abrufen. Bitte die Adresse des Servers prüfen.',
  'es.done': 'Die Einrichtung ist abgeschlossen.',
  'es.open': 'Die Einrichtung ist noch nicht abgeschlossen — offene Punkte sind rot.',
  'es.recheck': 'Erneut prüfen',
  'es.close': 'Schliessen',
  'es.ok': 'bereit',
  'es.missing': 'fehlt',
  'es.optional_missing': 'optional, nicht eingerichtet',
  'es.step.database': 'Datenbank erreichbar',
  'es.step.basis_url': 'APP_BASE_URL gesetzt',
  'es.step.https': 'Über HTTPS erreichbar',
  'es.step.ca': 'Wurzelzertifikat vorhanden',
  'es.step.tls_proof': 'Zertifikatswechsel ohne Rückfrage der App',
  'es.step.account': 'Konto angelegt, Startpasswort ersetzt',
  'es.step.account_exists': 'Konto angelegt',
  'es.step.source': 'Rebrickable-Schlüssel hinterlegt',
  'es.hint.database': 'PostgreSQL läuft nicht oder die Zugangsdaten stimmen nicht.',
  'es.hint.basis_url': 'Ohne APP_BASE_URL enthalten Mails keine Links; Passkeys und QR-Code der App sind aus.',
  'es.hint.https': 'Ohne TLS reisen Passwörter im Klartext. Stelle einen Reverse-Proxy mit HTTPS vor die App.',
  'es.hint.ca':
    'In CA_CERTIFICATE steht ein Pfad, aber dort liegt kein lesbares Zertifikat. Lege das Wurzelzertifikat deiner eigenen Zertifizierungsstelle dorthin.',
  'es.hint.tls_proof':
    'Der Server sieht an der Adresse des Reverse-Proxys kein gültiges Zertifikat für APP_BASE_URL. Ohne diesen Nachweis fragt die App auf jedem Gerät nach, sobald das Zertifikat mit neuem Schlüssel erneuert wird. Abhilfe: TLS_PROOF_ADDRESS in .env, bei Tunnel oder CDN «off».',
  'es.hint.account':
    'Der erste Administrator entsteht beim Start; sein Passwort steht einmalig in keys/start-password/admin.txt und muss ersetzt werden.',
  'es.hint.source': 'Ohne Rebrickable-Schlüssel kommen keine neuen Sets, Teile und Bilder dazu. Er ist kostenlos.',
  'es.ca_title': 'Wurzelzertifikat installieren',
  'es.ca_hint':
    'Der Server verschlüsselt mit einer eigenen Zertifizierungsstelle. Damit Browser und App ihm vertrauen, muss ihr Zertifikat einmal je Gerät installiert werden.',
  'es.ca_fp':
    'SHA-256-Fingerabdruck des Zertifikats. Vor dem Installieren mit dem Wert vergleichen, den das Gerät zeigt, und mit dem der Datei auf dem Server.',
  'es.ca_none': 'Unter CA_CERTIFICATE liegt kein lesbares Wurzelzertifikat.',
  'es.ca_until': 'Gültig bis {date}.',
  'es.ca_download': 'Zertifikat herunterladen',
  'es.platform_android': 'Android-Gerät',
  'es.platform_ios': 'iPhone und iPad',
  'es.platform_windows': 'Windows-Rechner',
  'es.platform_macos': 'macOS-Gerät',
  'es.platform_linux': 'Linux und Firefox',
  'es.how_android':
    'Einstellungen → Sicherheit → Verschlüsselung und Anmeldedaten → Zertifikat installieren → CA-Zertifikat, dann die Datei wählen. Android verlangt eine Bildschirmsperre.',
  'es.how_ios':
    'Datei in Safari laden, dann Einstellungen → Allgemein → VPN und Geräteverwaltung → Profil installieren. Danach Einstellungen → Allgemein → Info → Zertifikatsvertrauen → vollständiges Vertrauen einschalten.',
  'es.how_windows':
    'Datei doppelklicken → Zertifikat installieren → Lokaler Computer → Alle Zertifikate in folgendem Speicher ablegen → Vertrauenswürdige Stammzertifizierungsstellen.',
  'es.how_macos':
    'Datei doppelklicken, in der Schlüsselbundverwaltung das Zertifikat öffnen und unter Vertrauen «Immer vertrauen» wählen.',
  'es.how_linux':
    'In Firefox oder Chrome: Einstellungen des Browsers → Datenschutz und Sicherheit → Zertifikate → Zertifizierungsstellen; die Datei importieren und «Websites identifizieren» erlauben.',
  'setup.title': 'Willkommen — BrickInventory einrichten',
  'setup.currency_title': 'Währung',
  'setup.currency_confirm': 'Währung speichern',
  'setup.currency_hint':
    'In dieser Währung stehen Kaufpreise und Marktwerte. Sie gilt für dein Konto und als Vorgabe für neue Konten; ändern lässt sie sich später unter Konto.',
  'setup.step': 'Schritt {n} von {of}',
  'setup.pw_hint': 'Das Startpasswort stand in keys/start-password/admin.txt. Bitte jetzt ein eigenes setzen.',
  'setup.pw_set': 'Passwort setzen',
  'setup.pw_done': 'Passwort gesetzt',
  'setup.where_rb': 'Schlüssel bei rebrickable.com anlegen (Konto → Einstellungen → API)',
  'setup.where_bl': 'Zugang bei bricklink.com registrieren',
  'setup.where_bs': 'Schlüssel bei brickset.com anfordern',
  'setup.key': 'API-Schlüssel',
  'setup.key_missing': 'Bitte zuerst den Schlüssel eintragen.',
  'setup.fields_missing': 'Bitte alle markierten Felder ausfüllen.',
  'setup.first_hint': 'Fast fertig. Wie kommt das erste Set in die Sammlung?',
  'setup.first_number': 'Setnummer eingeben',
  'setup.first_csv': 'Liste als CSV importieren',
  'setup.first_catalog': 'Im Katalog stöbern',
  'setup.back': 'Zurück',
  'setup.next': 'Weiter',
  'setup.next_unchecked': 'Gespeichert ist die Eingabe. Nochmals «Weiter» geht trotzdem zum nächsten Schritt.',
  'setup.finish': 'Fertig',
  'setup.required': 'notwendig',
  'setup.optional': 'freiwillig',
  'setup.rb_hint':
    'Rebrickable liefert Sets, Teile und Bilder. Ohne diesen Schlüssel kommen keine neuen Sets, Teile und Bilder dazu. Er ist kostenlos.',
  'setup.bl_hint':
    'BrickLink liefert die Marktpreise für Finanzen und Preisalarme. Dafür braucht es vier Werte aus dem API-Zugang. Lieber Brick Owl? Dafür reicht ein Schlüssel: Lass die Felder leer und wähle den Preisdienst später unter Mehr → Server-Verwaltung.',
  'setup.bs_hint': 'Brickset liefert die Bauanleitungen.',
  'setup.check': 'Schlüssel prüfen',
  'setup.check_bl': 'Zugang prüfen',
  'setup.later': 'Später',
};
