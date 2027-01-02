# GiadaWare — CashFlow Studio

Personal & Family Cash Flow Simulator

**Born from real life. Built for real life.**

[![CashFlow Studio 0.4 — KISS Edition](docs/images/cashflow-studio-0.4-cover.png)](https://github.com/gcomneno/cashflow-studio/releases/tag/v0.4.0)

## Stato

- Fondazione: 2026-12-05
- Versione candidata: 0.4.0 — KISS Edition
- Fase: M003 e M004 chiuse. Qualificazione tecnica della candidata 0.4.0 completata: 569/569 test automatici e 38 record PASS browser su Firefox/Linux. Pubblicazione in preparazione.
- Dipendenze applicative esterne: zero
- Infrastruttura: nessuna

## Missione

Comprendere la propria liquidità futura e anticipare
eventuali difficoltà finanziarie.

## I sei comandamenti

1. Semplicità assoluta.
2. Precisione matematica al centesimo.
3. Privacy dei dati finanziari.
4. Simulare senza alterare la realtà contabile.
5. Comprendere il proprio futuro economico con un colpo d'occhio.
6. Ogni nuova funzionalità deve guadagnarsi il diritto di esistere.

## Utilizzo

Generare e aprire `CashFlow-local.html` nel browser. La build locale funziona offline.
`CashFlow-web.html` è l'edizione web sperimentale, con workspace solo in memoria:
non è pronta per il rilascio e la pubblicazione non è autorizzata.
`CashFlow-0.3.html` resta il checkpoint storico M002, senza modifiche.

- Gestione di più conti.
- Previsione individuale e consolidata.
- Budget giornaliero e grafico interattivo.
- Modifica dei movimenti.
- Importazione JSON V1/V2, CSV, TSV e Markdown.
- Apri cifrato e Salva cifrato in entrambe le edizioni.
- Esportazione JSON e CSV nell'edizione locale.
- Salvataggio e ripristino locale espliciti nell'edizione locale.

Nell'edizione locale conservare sempre un backup JSON.
Nell'edizione web ricaricare o chiudere la pagina può perdere il lavoro:
persistenza nel browser e download in chiaro non sono disponibili.
Usare **Salva cifrato**, verificare il download e conservare il file `.cashflow.enc`
insieme alla password gestita separatamente. Il workspace aperto esiste in chiaro
nella memoria della pagina, anche dopo aver aperto un documento cifrato.

## Sviluppo

- core/: motori canonici, contratto documentale condiviso e test.
- CashFlow.template.html: sorgente dell'interfaccia.
- build.py: generazione dell'applicazione autonoma.
- CashFlow-local.html: applicazione locale autonoma generata dal template.
- CashFlow-web.html: applicazione web sperimentale autonoma generata dallo stesso template.
- build-security.json: metadati deterministici dei due artefatti correnti.
- tests/test_build.py: qualificazione della build con sola libreria standard Python.
- CashFlow-0.3.html: checkpoint storico M002 preservato.
- CashFlow-0.2.html: Papa's Edition preservata.
- CashFlow.html: Christmas Edition 0.1 preservata.

Test:

    node --test core/*.test.mjs
    python3 -B -m unittest discover -s tests -p 'test_build.py' -v

Generazione canonica delle due edizioni e dei metadati, senza rete o dipendenze:

    python3 -B build.py

Verifica di tutti e tre gli output, senza riscriverli, anche con Python ottimizzato:

    python3 -B build.py --check
    python3 -B -O build.py --check

Generare prima di eseguire i test di presentazione: il harness legge gli script
reali dei due HTML generati. Gli HTML storici non sono destinazioni della build.

## Capacità delle edizioni — M003-D

Un unico template e gli stessi quattro moduli canonici producono entrambe le edizioni.
La build inietta soltanto questa configurazione fissa:

| Edizione | `edition` | `plaintextStorage` | `plaintextExport` |
| --- | --- | --- | --- |
| Locale | `"local"` | `true` | `true` |
| Web | `"web"` | `false` | `false` |

Il runtime valida la combinazione prima dell'avvio e la rende immutabile con
`Object.freeze` e un binding `const`. Configurazioni mancanti, non valide o
edizioni sconosciute interrompono l'avvio. Hostname, parametri URL, frammenti,
storage, input utente e altre euristiche dell'ambiente non scelgono le capacità.
È un confine applicativo: non protegge da JavaScript arbitrario malevolo o
da una consegna HTML compromessa.

Nell'edizione locale restano la chiave `giadaware.cashflow.v2`, il ripristino
iniziale, Salva e Ripristina espliciti, la compatibilità V1/V2, gli errori
esistenti e i download JSON/CSV. Nessuna modifica o importazione salva da sola.

Nell'edizione web l'avvio salta completamente il ripristino. Salva e Ripristina
si fermano prima di valutare la proprietà `localStorage`; gli archivi esistenti
non vengono letti, ispezionati, modificati o cancellati. Gli handler JSON/CSV
si fermano prima di creare Blob, object URL o link di download, anche quando
invocati direttamente. I quattro controlli sono nascosti e disabilitati;
identità, istruzioni iniziali, backup e messaggi dopo l'importazione descrivono
il workspace in memoria e il rischio di perdita alla chiusura o ricarica.

Entrambe le edizioni mantengono import JSON V1/V2, Smart Import CSV/TSV/Markdown,
input dalla clipboard, validazione condivisa, sostituzione transazionale,
gestione conti e movimenti, previsioni individuali/consolidate, cursore budget
e grafico interattivi. La serializzazione documentale e gli helper CSV puri
restano disponibili internamente; Salva cifrato usa il contratto condiviso.
La restrizione riguarda i download in chiaro controllati dall'applicazione;
non impedisce di copiare dati visualizzati o ispezionarli negli strumenti browser.

Non sono aggiunti altri sistemi di persistenza, trasmissione finanziaria,
scritture nella clipboard o dipendenze. Non si dichiara cancellazione forense
della memoria. M003-E aggiunge CSP, metadati di sicurezza e controlli della
build descritti sotto; M003 è chiusa con cinque campagne Firefox/Linux
accettate. M004-B congela il contratto cifrato; M004-C implementa il motore nativo separato.
Gli HTML generati non vanno modificati a mano.

## Documenti cifrati nella UI — M004-D

In entrambe le edizioni **Apri cifrato** usa un selettore dedicato a `.cashflow.enc`.
La UI prenota l'unico slot documento prima del selettore e della lettura. Controlla
il limite di 6666855 byte prima di leggere una slice limitata, verifica la lunghezza
ricevuta, decodifica UTF-8 fatal conservando il BOM e chiama `parseEncryptedEnvelope()`.
BOM, UTF-8 non valido, rappresentazioni non canoniche e formati sconosciuti sono
rifiutati prima di chiedere la password. Non applica trim, rimozione fence o Smart Import.

Un solo dialogo nativo richiede una password per aprire il file. Dopo autenticazione,
`prepareDocument()` valida il candidato; una conferma esplicita autorizza la
sostituzione dell'intero workspace. Non c'è `await` fra conferma finale e
`commitPreparedDocument()`. Errori di password, autenticazione, decodifica,
documento o rendering e conferma rifiutata conservano il modello precedente e le
bozze. Il rollback esistente ripristina l'interfaccia; se anche il recupero fallisce,
il modello resta conservato e il blocco fail-closed richiede di ricaricare la pagina.
L'importazione non salva automaticamente e non riapre il dialogo per tentare di nuovo.

**Salva cifrato** richiede disponibilità applicata e workspace operativo, come gli
export esistenti. Prima di ogni attesa acquisisce uno snapshot coerente e distaccato
dell'intero workspace. Il medesimo dialogo chiede password e conferma esattamente
uguali; una differenza annulla l'operazione. `encryptDocument()` genera l'envelope
cifrato autenticato; solo quel testo diventa Blob, di tipo
`application/vnd.cashflow.encrypted+json`, con nome neutro `document.cashflow.enc`.
Link temporanei sono rimossi e gli object URL revocati anche sui percorsi di errore.
Il messaggio segnala download avviato: non dimostra persistenza nel filesystem;
l'utente deve verificare e conservare il file effettivamente scaricato.

Password manager e incolla sono consentiti. Non c'è `maxlength`, trim,
normalizzazione Unicode o troncamento. Spazi iniziali/finali e tab restano esatti.
Il contratto rifiuta CR/LF: poiché gli input password nativi li eliminerebbero,
la UI intercetta e rifiuta **l'intero incolla su più righe**, annullando l'operazione.
I limiti del motore restano autorevoli. I due campi vengono svuotati all'invio,
annullamento, chiusura e cleanup, inclusi errori e conferme non corrispondenti.
Gli invii duplicati non avviano altre derivazioni. Nessuna password o chiave è
memorizzata dall'applicazione; stringhe e copie interne del browser non consentono
cancellazione forense garantita. La UI invita a usare password forti e uniche e
chiarisce l'assenza di recupero password.

C'è **una sola operazione documento attiva, senza coda**. Anche import in chiaro,
clipboard, conferma Smart Import, export JSON/CSV e Salva/Ripristina locali usano
lo stesso confine. Durante il lavoro il workspace è inert; guardie negli handler
bloccano modifiche, cambio conto, simulazioni e altre operazioni anche se chiamati
direttamente. Dialogo password e annullamento restano fuori dal workspace inert.
Ogni ripresa asincrona ricontrolla proprietario e annullamento; il cleanup di un
vecchio proprietario non sblocca un'operazione nuova e non ne sovrascrive lo stato.
Il blocco persistente `workspaceBlocked` e l'inert del body non vengono rimossi.

**Annulla**, Escape e chiusura del dialogo invalidano l'operazione. La UI mostra
attesa password, lettura, cifratura/decifratura e annullamento. Web Crypto non è
necessariamente interrompibile: lo slot rimane occupato finché il lavoro nativo
pendente termina, anche se fallisce. Analogamente un selettore file già aperto deve
chiudersi con selezione o annullamento. Nessun completamento annullato può committare,
scaricare, salvare o mostrare un successo tardivo. Non esiste un retry implicito.

`encryptedDocumentsAvailable()` abilita i comandi solo se sono disponibili le
capacità native richieste, incluso un contesto sicuro negli ambienti browser.
In caso negativo i comandi cifrati sono disabilitati con spiegazione esplicita e
la simulazione resta utilizzabile. Un fallimento nativo dopo il controllo positivo
è comunque gestito: nessun fallback in chiaro. I requisiti del browser/file URL
sono qualificati nel perimetro Firefox/Linux delle evidenze M004-F riportate
in questo documento; non si promette compatibilità con altri ambienti sulla
sola base di Node o dei probe sincroni.

Locale mantiene import/export in chiaro e Salva/Ripristina espliciti alla chiave
esistente. La cifratura è un'azione separata: nessuna migrazione, cifratura o
cancellazione automatica dei vecchi dati in chiaro. Web non legge né scrive storage
in chiaro, non offre export in chiaro e non conserva automaticamente file cifrati,
password o chiavi. Il file cifrato scaricato è il percorso durevole controllato
dall'utente. Non sono introdotti rete, backend, vault, account o sincronizzazione;
le capacità fisse delle edizioni e la CSP restano invariate.

Gli errori delle operazioni cifrate usano esclusivamente messaggi definiti
dall'applicazione per la fase effettiva: selezione/lettura, envelope, password,
decifratura e validazione, preparazione finanziaria, conferma, transazione,
cifratura, download e cleanup. Non sono copiati testi arbitrari di eccezioni
in stato, alert o console, neppure durante il rollback. L'API congelata del
motore non distingue affidabilmente autenticazione e successiva validazione:
la UI usa un messaggio comune per questi errori, senza classificare il testo
né applicare redazioni per sottostringa. Errori di cleanup restano controllati;
se il recupero dell'interfaccia non è affidabile, il workspace resta bloccato.

Prenotare un'operazione documento termina drag e pressione attivi del grafico
e tenta il rilascio della cattura del puntatore. Up, cancel e perdita cattura
possono sempre pulire lo stato transitorio, anche durante il lock; la pulizia
non cambia budget né selezione del giorno. Dopo il rilascio serve un nuovo
pointerdown per iniziare un gesto. Le prove VM di implementazione non
costituiscono qualificazione browser; la successiva campagna M004-F4-C2
qualifica anche questo comportamento nel browser.

## Build e sicurezza — M003-E

`CashFlow.template.html` resta l'unico template. La build produce esattamente
`CashFlow-local.html`, `CashFlow-web.html` e `build-security.json`, in questo
ordine. Usa UTF-8, normalizzazione delle newline a LF, ordine locale/web fisso
e serializzazione JSON deterministica; nessun timestamp, percorso macchina,
input casuale o accesso di rete entra negli output.

Ogni marker previsto deve comparire esattamente una volta. Marker mancanti,
duplicati o irrisolti e configurazioni diverse dalle due combinazioni ammesse
interrompono la build. L'assemblaggio dei moduli ammette soltanto gli import
letterali e le dichiarazioni `export function` / `export const` attualmente
elencati in `build.py`, più i soli `export async function encryptDocument(`
e `export async function decryptDocument(`. Il modulo cifrato segue il modulo
documentale. Le dichiarazioni private reali sono state ispezionate: nessuna
collisione nello script appiattito, eseguito anche dal harness di produzione.
Rifiuta altri token autonomi `import`/`export` e gli escape Unicode nei moduli,
anche in commenti o stringhe, con una sola eccezione letterale: la riga esatta
del probe BOM nativo accettato, richiesta una volta e conservata nell'output.
Altri escape, anche un secondo `"\ufeff"`, restano vietati. È un contratto
letterale conservativo, senza parser JavaScript generico.

Tutti gli output sono assemblati e validati prima della sostituzione. Anche
la preparazione dei file temporanei termina prima della prima sostituzione.
Ogni file usa `os.replace` nella stessa directory; non è una transazione
atomica dell'intero gruppo. Un errore durante le sostituzioni può quindi
richiedere una nuova build. Errori di assemblaggio, validazione o preparazione
non troncano gli artefatti validi esistenti. `--check` confronta tutti e tre
gli output attesi byte per byte; file mancanti, obsoleti, malformati o alterati
causano stato nonzero con il nome dell'artefatto. Gli argomenti sconosciuti
sono rifiutati. Le verifiche di produzione non usano `assert`.

### Metadati

`build-security.json` contiene `schema_version: 1` e l'array `editions`, in
ordine locale/web. Le chiavi JSON sono ordinate; il file termina con LF.
Ogni voce contiene:

| Campo | Contenuto |
| --- | --- |
| `edition`, `artifact` | Identificatore e nome dell'HTML |
| `byte_length`, `sha256` | Lunghezza esatta in byte e digest SHA-256 esadecimale dell'intero HTML |
| `capabilities` | Configurazione esatta `edition`, `plaintextStorage`, `plaintextExport` |
| `script_csp_source` | Sorgente CSP SHA-256/base64 dello script inline |
| `stylesheet_csp_source` | Sorgente CSP SHA-256/base64 del foglio di stile inline |
| `meta_csp` | Policy inserita nel meta HTML |
| `http_header_csp` | Policy raccomandata per un futuro header HTTP |

Il manifest è evidenza della build. Non è una firma digitale né una prova
indipendente di autenticità. Non contiene documenti finanziari, chiavi,
identità utente o informazioni dell'ambiente.

### Content Security Policy

Ogni HTML ha un solo script e un solo foglio di stile inline. I rispettivi
hash includono il testo finale esatto fra i tag, comprese le newline iniziale
e finale, dopo tutte le sostituzioni e la normalizzazione. Il meta CSP segue
solo il charset, prima di script, stile e qualsiasi elemento con risorse.
La build controlla anche i confini raw-text HTML ed esclude NUL e sequenze
di escape HTML che renderebbero ambiguo il testo dello script.

La policy generata ha questa forma; i due hash reali sono nel manifest:

```text
default-src 'none';
script-src 'sha256-<hash-script-base64>';
script-src-attr 'none';
style-src 'sha256-<hash-stile-base64>';
style-src-attr 'none';
connect-src 'none';
base-uri 'none';
form-action 'none';
object-src 'none';
worker-src 'none';
frame-src 'none';
```

Non sono aggiunti sorgenti permissivi, nonce, reporting o telemetria.
Per un futuro hosting, usare il valore esatto `http_header_csp` dell'edizione
come header `Content-Security-Policy`: aggiunge `frame-ancestors 'none'`, che
non viene inserito nel meta. Nessun ambiente di hosting è configurato;
la pubblicazione non è autorizzata e l'edizione web non è pronta al rilascio.

L'ispezione del sorgente rileva handler assegnati come funzioni JavaScript
(`onclick`, `oninput`, ecc.), senza attributi HTML di evento o `style`.
Il grafico crea SVG con attributi di presentazione (`fill`, `stroke`, ecc.);
le altre mutazioni usano nodi DOM, `textContent`, classi e proprietà.
I form operativi chiamano `preventDefault`; i dialog usano `showModal`/`close`.
Clipboard in ingresso e `file.text()` alimentano gli import senza richieste
di rete. I download locali JSON/CSV conservano Blob, object URL e link con
`download`; non si aggiunge `blob:` alle sorgenti CSP sulla base di ipotesi.
La persistenza locale e il blocco di storage/export web restano confini
applicativi, verificati dai test VM, non funzioni offerte dalla CSP.

Quando applicata dal browser, la policy limita esecuzione di script e stili
ai contenuti autorizzati dagli hash e restringe caricamenti, connessioni e
invii di form. Non cifra i dati, non impedisce la lettura del workspace da
parte dello script autorizzato e non garantisce autenticità della consegna.
Chi compromette la consegna HTML può sostituire codice, hash, meta e manifest;
il manifest consegnato insieme all'HTML non elimina questo rischio.

**M003 è chiusa: cinque campagne native Firefox/Linux sono state accettate.**
Questo stato di qualificazione è evidenza fornita alla fase M004-B, che non
riesegue campagne browser. Ispezione statica, hash corretti e VM Node restano
evidenze distinte e non dimostrano da soli l'enforcement browser. Non si
estende la qualificazione ad altri browser o sistemi operativi. Il motore M004-C resta separato dalla qualificazione browser M003.

## Contratto documento cifrato V1 e motore nativo — M004-B / M004-C

`core/encrypted-document.mjs` implementa il contratto congelato V1 e il motore
Web Crypto nativo, senza dipendenze, rete, backend, DOM, storage o download.
L'API pubblica contiene esattamente:

```js
ENCRYPTED_DOCUMENT_LIMITS                 // limiti congelati
parseEncryptedEnvelope(text)              // nuovo envelope validato e congelato
encryptedDocumentsAvailable()             // booleano sincrono
async encryptDocument(document, password) // testo envelope canonico
async decryptDocument(envelope, password) // workspace V2 normalizzato e nuovo
```

Il parser non espone array decodificati mutabili. M004-D integra il modulo
nella build dopo `core/document.mjs`, senza modificarne i byte. La qualificazione
crittografica indipendente M004-E1 è PASS come evidenza di ingresso; quella
browser dell'integrazione appartiene alla fase M004-F; le evidenze
successivamente accettate sono riportate nella relativa sezione.

### Envelope e serializzazione byte per byte

La forma canonica esatta è questa; i tre segnaposto `BASE64URL` sono soltanto
esplicativi e vanno sostituiti dai valori canonici:

```json
{"format":"cashflow-encrypted","version":1,"suite":"PBKDF2-SHA256-A256GCM","iterations":600000,"salt":"BASE64URL","iv":"BASE64URL","ciphertext":"BASE64URL"}
```

JSON compatto ASCII, senza BOM, spazi fuori dalle stringhe o newline finale.
L'ordine obbligatorio è `format`, `version`, `suite`, `iterations`, `salt`,
`iv`, `ciphertext`. Nessun campo aggiuntivo, mancante o duplicato, chiave o
valore riscritto con escape, ordine alternativo o grafia numerica alternativa
è accettato. Il parser verifica tipo, dimensione e ASCII prima del nativo
`JSON.parse`, poi campi e parametri e infine l'uguaglianza esatta con una
ricostruzione a delimitatori letterali e ordine esplicito. Non esiste un
parser JSON personalizzato.

Gli unici valori ammessi sono `format = "cashflow-encrypted"`, `version = 1`,
`suite = "PBKDF2-SHA256-A256GCM"` e `iterations = 600000`. Suite implementata:
AES-256-GCM, tag di autenticazione di 128 bit, PBKDF2-HMAC-SHA-256 con
esattamente 600000 iterazioni, sale di 16 byte e IV di 12 byte. Il campo
`ciphertext` contiene `C || T`, cifrato seguito dal tag. Non sono previsti
suite alternative, downgrade, calibrazione o fallback di compatibilità.
Valori non supportati sono rifiutati prima della decodifica base64 e di
qualsiasi derivazione della chiave.

Base64url ammette esclusivamente `A-Z a-z 0-9 - _`, senza padding, whitespace
o sostituzioni con `+` e `/`. Le lunghezze impossibili e i bit finali inutilizzati
diversi da zero sono rifiutati. I limiti codificati e decodificati precedono
l'allocazione del risultato del nativo `atob`; la sua lunghezza viene poi
verificata. Il controllo dei bit finali, insieme ad alfabeto e lunghezza,
determina univocamente la codifica canonica; i test lo confrontano con una
ricodifica nativa su tutte le possibili sestine finali e i residui di lunghezza.
Non si espandono grandi array in liste di argomenti.

### AAD

I byte autenticati aggiuntivi sono esattamente:

```js
UTF8(JSON.stringify([
    "cashflow-encrypted", 1, "PBKDF2-SHA256-A256GCM", 600000, salt, iv
]))
```

Le righe del codice sopra sono solo presentazione: `JSON.stringify` non usa
indentazione e non aggiunge newline. `salt` e `iv` devono essere già canonici,
rispettivamente di 22 e 16 caratteri. Il risultato è esattamente **99 byte
ASCII**. Per esempio, con valori sintetici:

```text
["cashflow-encrypted",1,"PBKDF2-SHA256-A256GCM",600000,"AAECAwQFBgcICQoLDA0ODw","EBESExQVFhcYGRob"]
```

### Risorse e aritmetica

Tutti i massimi sono inclusivi; nulla viene troncato. Le proprietà del
contratto esportato sono:

| Proprietà | Limite |
| --- | ---: |
| `envelopeBytes`, `envelopeCodeUnits` | 6666855 ciascuno |
| `ciphertextCharacters` | 6666688 |
| `ciphertextBytes` (tag incluso) | 5000016 |
| `minimumCiphertextBytes` | 16 |
| `plaintextBytes`, `plaintextCodeUnits` | 5000000 ciascuno |
| `passwordCodeUnits`, `passwordBytes` | 1024 ciascuno |
| `accounts` | 256 |
| `iterations` | 600000 esattamente |
| `saltBytes`, `saltCharacters` | 16, 22 esattamente |
| `ivBytes`, `ivCharacters` | 12, 16 esattamente |
| `tagBytes` | 16 esattamente |
| `envelopeOverheadBytes` | 167 esattamente |
| `aadBytes` | 99 esattamente |

Per `n` byte, base64url senza padding occupa `ceil(4n/3)` caratteri.
`5000000 + 16 = 5000016` byte di `C || T` producono `6666688` caratteri.
I delimitatori, i campi fissi e sale/IV canonici occupano altri `167` byte:
`6666688 + 167 = 6666855`. Essendo ASCII, byte e unità UTF-16 dell'envelope
coincidono. Il minimo di 16 byte consente il solo tag a livello di trasporto;
il contenuto decifrato deve comunque essere un documento finanziario
valido. Questi limiti non introducono limiti negli import/export in chiaro
esistenti.

Il motore riusa gli helper privati accettati: conteggio UTF-8 limitato senza
copia codificata e con coppie surrogate corrette; serializzazione canonica
finanziaria limitata; parsing JSON decodificato limitato; quota conti prima di
`normalizeDocument()` e delle allocazioni previsionali; decodifica UTF-8
rigorosa; password esatte; costruzione AAD e serializzazione envelope.
`normalizeDocument()` e `serializeDocument()` restano autorevoli per centesimi
interi sicuri, V1/V2, aritmetica ordinata, etichette Unicode, conti/movimenti
duplicati e omissione dei campi sconosciuti. La grafia dei numeri finanziari
conserva la semantica `Number` esistente; la canonicalità lessicale più stretta
si applica all'envelope.

La serializzazione costruisce prima uno snapshot limitato dei soli campi
finanziari dichiarati: oggetti con prototipo Object/null, array ordinari e
valori primitivi propri. Legge una sola volta i descrittori dei campi e degli
indici; rifiuta gli accessor senza invocarli, senza usare iteratori o metodi
del chiamante. Campi sconosciuti, anche ciclici o con getter, sono ignorati
senza enumerazione o attraversamento. La lunghezza acquisita degli array limita
la copia prima di visitare gli indici: al massimo 256 conti e un limite
inferiore cumulativo di dimensione per strutture e stringhe dichiarate.
Quota autorevole e serializzazione operano sul medesimo snapshot distaccato,
prima delle allocazioni previsionali. Non si dichiara rilevamento affidabile di
Proxy arbitrari: le operazioni riflessive possono eseguirne i trap.
Poi usa il serializzatore finanziario autorevole e misura esattamente il risultato prima
della codifica UTF-8: il controllo preliminare non elimina tutte le
allocazioni di normalizzazione e `JSON.stringify`. Il testo decodificato è
controllato in unità UTF-16 e byte prima di `JSON.parse`. I byte decifrati
sono limitati prima di `TextDecoder("utf-8", { fatal: true, ignoreBOM: true })`:
`ignoreBOM: true` conserva U+FEFF, che viene rifiutato esplicitamente in testa.
UTF-8 malformato non viene sostituito silenziosamente.

### Password

Stringa non vuota di scalari Unicode, senza surrogate isolate, CR o LF.
Massimo preliminare di 1024 unità UTF-16 e poi massimo di 1024 byte UTF-8,
verificati prima della codifica. Nessun trim, normalizzazione o troncamento:
spazi iniziali/finali e tab restano esatti, anche una password di soli spazi
non è vuota, NFC e NFD rimangono distinti. Un BOM nella password è uno scalare
conservato; il divieto del BOM iniziale riguarda envelope e documento decifrato.

### Stato, sicurezza e limiti

**M004-E1: qualificazione crittografica indipendente PASS**, fornita come
evidenza di ingresso a questa remediation. Motore e suite crittografiche
restano byte-identici; sono rieseguiti i 96 test di contratto e i 58 test
crittografici, con Web Crypto reale di Node e dati sintetici. Roundtrip e VM
non qualificano da soli l'integrazione nel browser: alla fine di questa
fase storica M004-F era ancora necessaria.
La UI è verificata qui mediante test automatici VM/Node e build Python.

`encryptedDocumentsAvailable()` verifica sincronicamente contesto sicuro negli
ambienti browser, `crypto.getRandomValues`, `crypto.subtle.importKey`,
`deriveKey`, `encrypt`, `decrypt`, `TextEncoder`, decodifica UTF-8 fatal con
BOM conservato e helper nativi `atob`/`btoa`. Non richiede globali browser in
Node con Web Crypto nativo. Il controllo sincrono non può provare il supporto
asincrono di ogni algoritmo: anche le operazioni native vengono attese e
possono fallire con errori controllati. Nessun fallback in chiaro o primitiva
crittografica implementata a mano.

L'esportazione acquisisce lo snapshot V1/V2 e verifica la quota conti prima
delle allocazioni previsionali, normalizza e serializza in V2 prima del primo `await`,
verifica testo e byte UTF-8, genera sale e IV freschi tramite il generatore
nativo, autentica tutti i campi header con l'AAD esatto e valida il testo
finale col parser accettato. Il risultato deve rispettare anche il contratto
finanziario e i limiti del proprio import cifrato.

La decifratura accetta testo canonico oppure oggetti semplici con esattamente
sette proprietà proprie di dati primitivi; prototipi diversi da Object/null,
accessor e campi extra sono rifiutati. Anche oggetti congelati o restituiti dal
parser vengono ricostruiti e rivalidati senza chiamare `toJSON` o altri metodi
del chiamante. I valori primitivi sono distaccati prima del primo `await`;
modifiche successive del chiamante non cambiano l'operazione. Parametri e
limiti non validi falliscono prima del KDF. Il testo in chiaro viene decodificato
e parsato solo dopo il successo dell'autenticazione. BOM iniziale, UTF-8, JSON,
quota conti e documento finanziario sono verificati prima del ritorno di un
nuovo workspace V2. Nessun preprocessing Smart Import o commit della UI.

Un fallimento nativo dell'autenticazione AES-GCM (`OperationError`) produce
sempre **«Password errata o documento cifrato danneggiato.»** Non distingue
password errata e alterazione del cifrato. Errori di capacità, envelope,
decodifica e validazione documentale restano distinti; errori nativi non di
autenticazione non vengono mascherati con quel messaggio.

Ogni operazione importa la password come chiave PBKDF2 non estraibile con il
solo uso `deriveKey` e deriva una chiave AES-256-GCM non estraibile con il solo
uso `encrypt` oppure `decrypt`. Nessun `deriveBits`, cache o persistenza di
chiavi/password. I buffer di password e testo in chiaro posseduti dal modulo
sono azzerati al meglio in `finally`, dopo che le operazioni native che li
consumano si sono concluse, anche in caso di errore. I riferimenti sono
rilasciati appena possibile; oggetti del chiamante non sono modificati.
Stringhe JavaScript e copie interne del runtime non sono cancellabili in modo
garantito: non si dichiara cancellazione forense. Nessun log di segreti o dati.

Nome neutro usato dalla UI: `document.cashflow.enc`. Tipo media:
`application/vnd.cashflow.encrypted+json`.

La cifratura derivata da password non protegge password deboli dai tentativi
offline. La lunghezza del cifrato rivela la lunghezza in byte del testo in
chiaro (lunghezza decodificata meno i 16 byte del tag). Gli archivi locali
esistenti restano in chiaro; non vengono cifrati o migrati da questo lavoro.
Non è previsto recupero password. Non c'è protezione da una consegna
dell'applicazione compromessa né garanzia di cancellazione forense della memoria.

Le evidenze accettate delle fasi precedenti comprendono fattibilità Web Crypto
nativa Firefox 162.0, AES-256-GCM/PBKDF2 a 600000 iterazioni, chiavi native non
estraibili, rifiuto di password errata e modifiche a cifrato/tag/AAD,
roundtrip di 5000000 byte e compatibilità CSP. Non sono prove eseguite da
M004-B. Le misure PBKDF2 fornite sono 1291, 0 e 922 ms: **0 ms è anomalo e non
rappresenta le prestazioni**; non si deducono tempi garantiti.

Riferimenti di progetto: [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html),
[NIST SP 800-38D](https://csrc.nist.gov/pubs/sp/800/38/d/final),
[W3C Web Cryptography API](https://www.w3.org/TR/webcrypto-1/).
Le verifiche esterne della guida OWASP e dell'ambito GCM NIST sono evidenza
fornita dall'assistente supervisore; questa implementazione offline non ha
effettuato verifiche esterne indipendenti né qualificazione crittografica.

## Contratto documentale condiviso — M003-B / M003-C

`core/document.mjs` è un modulo puro, senza dipendenze esterne, utilizzabile
da Node.js e integrato nella build HTML locale autonoma. Non accede a DOM,
storage, filesystem, rete, clipboard, download o API crittografiche.
M003-B implementa il contratto; M003-C lo riusa nel template e nella build per
importazioni JSON da file e clipboard, ripristino iniziale ed esplicito,
esportazione JSON e salvataggio esplicito. La chiave localStorage rimane
`giadaware.cashflow.v2`; i documenti V1/V2 esistenti restano leggibili.
CSV, TSV e Markdown mantengono il percorso Smart Import con anteprima e aggiunta
al conto attivo. I limiti degli envelope cifrati sono definiti sopra in M004-B.

Formati accettati e ordine fisso dei campi dichiarati:

```js
// V1: documento di un singolo conto
{
    version: 1,
    start, end, initial, daily,
    events: [{ date, label, amount }]
}

// V2: workspace con almeno un conto, ciascuno con dati V1
{
    version: 2,
    accounts: [{ name, data: V1 }]
}
```

La normalizzazione restituisce sempre un nuovo workspace V2. Un documento V1
diventa un conto chiamato `Conto principale`. Versioni sconosciute e strutture
malformate producono errori. Nomi dei conti ed etichette dei movimenti devono
essere stringhe non vuote dopo il solo controllo con `trim()`; il valore
originale, inclusi spazi e Unicode, viene conservato integralmente.

È un **contratto dei campi dichiarati**, non una conservazione senza perdita
delle estensioni: i campi sconosciuti sono accettati e omessi a ogni livello
(workspace, conto, dati V1 e movimento). L'input non viene modificato e il
risultato non condivide riferimenti annidati mutabili con esso. Ordine dei
conti e dei movimenti, duplicati, importi zero e movimenti fuori periodo
vengono mantenuti. Nessun dato finanziario viene convertito, riordinato,
deduplicato, troncato o corretto automaticamente.

La serializzazione usa `JSON.stringify` con indentazione di due spazi, ordine
fisso dei campi e nessuna newline finale. Documenti equivalenti nei campi
dichiarati producono lo stesso JSON indipendentemente dall'ordine originale
delle chiavi; l'ordine degli array rimane significativo.

### Importi, date e compatibilità

Gli importi sono `Number` interi sicuri in centesimi, da
`-9007199254740991` a `9007199254740991`; `daily` deve essere non negativo.
Non viene serializzato alcun `BigInt`. La verifica usa `forecastAccounts`,
che richiama `forecast` e `validate`: applica le regole canoniche individuali
e consolidate, inclusi i rifiuti per overflow intermedi nell'ordine originale
dei movimenti e dei conti, anche quando una cancellazione successiva darebbe
un totale sicuro. La sola validità strutturale non basta. Non vengono aggiunti
vincoli sulle somme aggregate iniziali o sui budget oltre quelli dei motori.
Le API V1 `importJSON` e `exportJSON` in `core/cashflow.mjs` restano invariate.

La validazione opera sui **Number già parsati**, senza ispezionare la grafia
originale dei token numerici JSON. Per esempio `1.0` e `1e0` diventano `1`;
anche un token frazionario arrotondato da `JSON.parse` a un intero sicuro segue
questa semantica esistente. Non è introdotto un parser JSON personalizzato.
`-0` viene mantenuto nella normalizzazione e serializzato come `0`, secondo
il comportamento standard JSON.

Le date reali nel formato `YYYY-MM-DD` seguono la validazione del motore,
inclusi anni bisestili e anno `0000`. Il periodo deve avere `end >= start`
e al massimo 365 giorni di differenza: **366 giornate inclusive**. Tutti i
conti devono avere lo stesso periodo. I movimenti fuori periodo restano
validati e conservati, ma non entrano nella previsione corrente.
L'anno zero accettato dal motore è incompatibile con i controlli HTML nativi
`input type="date"`: il contratto puro e i motori ne conservano l'accettazione.
La UI rifiuta, prima della conferma o della sostituzione, un periodo con inizio
o fine nell'anno `0000`, con un errore italiano esplicito. Non modifica il
workspace corrente. I movimenti validi fuori periodo, anche con anno zero,
restano conservati ed esportabili.

La modifica di un movimento viene rifiutata esplicitamente se la sua data ha
anno zero oppure se l'etichetta contiene CR/LF o supera 200 unità UTF-16
(il `maxlength` esistente). Il movimento e l'eventuale bozza di modifica
corrente restano intatti. Le etichette modificabili mantengono Unicode e spazi
originali anche alla conferma; la UI non ridisegna i controlli data.

### API e limiti di trasporto

```js
import {
    normalizeDocument, parseDocument, serializeDocument,
    IMPORT_FILE_LIMIT_BYTES, IMPORT_TEXT_LIMIT_CODE_UNITS
} from "./core/document.mjs";

const workspace = normalizeDocument(document); // valida e restituisce V2 nuovo
const imported = parseDocument(text);           // JSON.parse + normalizzazione
const json = serializeDocument(workspace);      // valida e serializza V2 canonico

// Ripristini interni da localStorage: mantiene la semantica senza limite globale.
const restored = parseDocument(savedText, { textLimit: null });
```

- `IMPORT_FILE_LIMIT_BYTES = 5_000_000`: limite dei file nell'import interattivo
  esistente. Il chiamante verifica i byte prima della lettura; il modulo non
  legge file e non applica questo limite ai documenti.
- `IMPORT_TEXT_LIMIT_CODE_UNITS = 5_000_000`: limite predefinito di
  `parseDocument(text, { textLimit })`, misurato con `text.length` in unità
  UTF-16, indipendente dai byte. Il limite è inclusivo e viene verificato sul
  testo completo prima di `JSON.parse`; `textLimit` accetta un intero sicuro
  non negativo oppure `null` per disattivarlo esplicitamente.

`parseDocument` richiede una stringa JSON standard: non rimuove BOM, recinzioni
Markdown o altro testo come lo Smart Import della UI. Normalizzazione e
serializzazione non impongono limiti di trasporto, numero di conti o movimenti,
lunghezza di nomi o etichette. Nessun documento sovradimensionato viene
troncato: un'esportazione valida può superare i limiti dell'import interattivo.
Solo i ripristini interni da localStorage usano `textLimit: null` nella UI.
L'importazione interattiva verifica la lunghezza del testo originale prima
di rimuovere BOM, spazi e recinzioni Markdown; poi usa `parseDocument` sul JSON.
I file sono controllati in byte prima della lettura. I limiti sono inclusivi.

## Sostituzione del workspace — M003-C

`prepareDocument` usa `normalizeDocument` per validare il candidato completo,
comprese le verifiche aritmetiche individuali e consolidate, e verifica il
periodo rappresentabile dalla UI. Non modifica modello, controlli o storage.
JSON interattivo e ripristino esplicito preparano prima della conferma:
un candidato non valido non apre la conferma; Annulla conserva lo stato corrente.

`commitPreparedDocument` è il confine riusabile anche da futuri import cifrati.
Conserva direttamente conti, movimenti, conto selezionato, vista individuale o
consolidata, disponibilità applicata, bozze dei campi, modifica in corso,
giorno selezionato, previsione, interazione grafica e sessione Smart Import.
In caso di errore ricostruisce la presentazione dal modello precedente senza
richiamare il loader pubblico e senza serializzare lo stato transitorio.
Durante commit e recupero gli errori di rendering si propagano anche da
`calculate` e dal saldo iniziale. Il normale calcolo interattivo mantiene la
gestione degli errori esistente.

Se anche il recupero della presentazione fallisce, il modello precedente resta
autorevole in memoria; un errore esplicito segnala che il DOM non è stato
ripristinato. La pagina diventa inerte, gli eventi operativi sono bloccati e
i punti di accesso al modello rifiutano altre operazioni. Occorre ricaricare
la pagina: l'edizione locale riparte dall'ultimo salvataggio, quella web può
perdere il workspace in memoria. Il commit non scrive localStorage.
Questo è un confine specifico del loader, non un framework di transazioni.

La serializzazione JSON passa sempre da `serializeDocument`: campi dichiarati,
ordine originale di conti e movimenti, duplicati, Unicode e centesimi interi.
Il solo cambio di conto non modifica il JSON. M003-C non introduceva edizioni
web; M003-D aggiunge il confine descritto sopra. M003-C non includeva CSP o
cifratura; M003-E aggiunge la CSP senza dipendenze o cambiamenti alle API V1 legacy.

## Validazione

- Baseline M003-A: 49 test (23 dei motori e 26 di presentazione).
- M003-B: 30 test documentali; baseline complessiva 79 test.
- M003-C: 44 nuovi test di integrazione e transazione; 79 regressioni mantenute;
  totale **123 test automatici superati** (70 di presentazione).
- M003-D: **37 nuovi test** sulle edizioni e **123 regressioni mantenute**;
  totale **160 test automatici superati**: 16 motore individuale, 7 multi-conto,
  30 documentali e 107 di presentazione. La suite precedente resta sull'edizione
  locale; i nuovi casi esercitano entrambi i config senza duplicarla integralmente.
- M003-E: **160 test Node.js mantenuti** e **32 test Python della build**;
  totale **192 test automatici superati**. I test Python ricalcolano gli hash
  indipendentemente e provano i percorsi distruttivi solo su copie temporanee,
  inclusi errori prima della sostituzione, `--check` senza scritture, argomenti
  sconosciuti e controlli negativi con `-O`.
- M004-B: **73 nuovi test di contratto**, **160 regressioni Node.js** e
  **32 regressioni Python** superati; totale **265 test**. Verificati envelope
  canonico, limiti esatti e massimo più uno, base64url, AAD, password Unicode,
  documenti e quota conti prima della normalizzazione. Nessuna crittografia
  invocata. `build.py --check` passa anche con `-O`; builder e artefatti restano
  invariati. Il harness dei nuovi test carica i confini privati dal sorgente
  reale senza aggiungere API di produzione.
- M004-C chiusa: baseline accettata di **314 test Node.js e 32 Python**,
  **346 totali**, zero falliti, saltati o bloccati; accettazione indipendente
  della remediation PASS, tutti i finding M004-C noti risolti.
- M004-D: **104 nuovi test UI** sulle due edizioni e **7 nuovi test build**;
  **346 intenzioni di test preesistenti preservate**. Qualificazione M004-D:
  **418 Node.js e 39 Python, 457 totali**, zero falliti, saltati o bloccati.
  Le prove VM usano dati sintetici, Web Crypto nativo e promesse controllate
  per letture, derivazione e completamenti tardivi. Verificano autenticazione,
  snapshot export, blocco mutazioni, annullamento, proprietà del cleanup,
  rollback, password esatte e tripwire storage/download web. Build normale e
  ottimizzata, hash CSP, output deterministici e file protetti verificati.
  Sono evidenze automatiche di implementazione: **vettori indipendenti rinviati
  a M004-E, qualificazione browser rinviata a M004-F**; nessuna pubblicazione.
- Il harness esegue l'intero script di produzione e i quattro moduli canonici in una
  VM Node con DOM minimo. Include handler di file, clipboard, salvataggio,
  ripristino, cambio conto e form; gli errori di rendering sono iniettati.
  Le poche regole di sanitizzazione dei controlli nel DOM stub sono un modello,
  **non una verifica browser**. La qualificazione Firefox/Linux accettata è
  un'evidenza distinta dal harness Node.
- I test M003-D verificano config e immutabilità, rifiuto delle combinazioni
  non valide, compatibilità locale, getter storage che lanciano e contatori
  degli effetti, invocazione diretta dei quattro handler web, import e
  simulazione web, rollback e blocco dopo recupero fallito, risultati numerici
  condivisi, controlli e istruzioni. Tripwire VM e ispezione del sorgente
  verificano l'assenza di nuovi percorsi di rete e persistenza applicativa:
  sono evidenze VM/sorgente, non evidenze di un browser reale.
- Generazione UTF-8 e riproducibilità di `CashFlow-local.html` e
  `CashFlow-web.html` verificate con `python3 -B build.py --check` e doppia build
  in directory temporanea; il test verifica che `--check` rifiuti una differenza
  in ciascun artefatto. Gli HTML storici restano identici ai fingerprint SHA-256.
- Le impronte di tutti i 10 file protetti M003-E, inclusi `core/document.mjs` e
  `core/document.test.mjs` non tracciati, sono acquisite prima del lavoro e
  riverificate alla qualificazione. La patch cumulativa dalla baseline M003-A
  comprende solo template, build, README, test di presentazione, modulo e test
  documentali M003-B, i due HTML generati, `build-security.json` e `tests/test_build.py`.
- M003 chiusa: **cinque campagne Firefox/Linux accettate**, fornite come
  evidenza alla fase M004-B; nessuna nuova campagna browser eseguita qui.
- Previsioni basate sui saldi a fine giornata; validazione commerciale aperta.

### Remediation transazionale M004-E2-R1

Baseline acquisita all'inizio della missione, incluse le modifiche già presenti:
21 file, dei quali 15 protetti. Nessun `AGENTS.md` applicabile trovato.
M004-E1 indipendente è PASS come evidenza di ingresso e resta preservata:
nessun byte modificato nel motore cifrato, nelle sue due suite, negli altri
motori, nel contratto documentale, nel builder, nei test Python, negli HTML
storici o nella licenza. Anche il prefisso dei quattro motori incorporati
nei due HTML è identico alla baseline. Nessuna rete, installazione, dipendenza,
dato personale, commit, push o pubblicazione.

Riproduzioni prima della correzione, su copie temporanee della baseline:

- **F01:** AES-GCM nativo autentica il testo sintetico non JSON
  `SYNTHETIC_PRIVATE_BALANCE=12345`. In entrambe le edizioni lo stato mostra
  `Apertura cifrata non riuscita: Unexpected token 'S', "SYNTHETIC_"... is not valid JSON`.
  Modello e bozze restano conservati, ma il prefisso del segreto è esposto.
- **F02:** forzando il vero `webcrypto.subtle.decrypt` a lanciare
  `Error("unrelated")`, tutti e quattro i test originali di conferma rifiutata
  e rendering fallito continuano a passare: **4 PASS, 0 FAIL**.
- **F03:** documento sintetico con disponibilità 10000 e budget 100 centesimi;
  pointer 7, `pointerdown` a (45,20), prenotazione export, `pointercancel`
  oppure `lostpointercapture` durante il lock, annullamento, poi movimento a
  (45,60) senza nuovo down: il budget passa da **100 a 2575 centesimi**,
  in entrambe le edizioni.

Dopo la correzione, gli stessi percorsi non espongono il marker né suoi
prefissi in stato, altri nodi, alert o console. I documenti ostili sono
cifrati e autenticati realmente con Web Crypto: i contatori distinguono
l'ingresso in `decrypt` dal suo completamento riuscito. I test finanziari
mantengono modello, bozze, selezione, modifica movimento e previsioni;
soltanto il gesto transitorio viene intenzionalmente invalidato alla
prenotazione. Nessuna conferma inattesa, persistenza o download aggiuntivo.
Un errore dopo il click del download non può ritirare il download già avviato:
i test verificano esattamente quell'unico click e il solo payload cifrato.

I quattro test F02 ora richiedono autenticazione riuscita, preparazione
completata e conferma raggiunta una volta. Il rifiuto richiede zero commit e
lo stato esatto `Sostituzione annullata.`; il rendering fallito richiede
conferma accettata, fault consumato, ingresso nel commit, rendering effettivo
del rollback e ripristino delle bozze. Rafforzati anche recupero persistente,
annullamento alla conferma e casi adiacenti di restore/rollback. Ripetendo
la medesima mutazione nativa sulle nuove asserzioni: **0 PASS, 4 FAIL attesi**,
per autenticazione riuscita attesa 1, osservata 0. Le mutazioni restano
esclusivamente in copie temporanee e non nella produzione.

Le regressioni del grafico verificano drag e chart press, rilascio cattura,
up/cancel/lost capture durante lock, annullamento durante password e lavoro
nativo, settlement annullato e riuscito, movimento tardivo senza down e un
nuovo gesto normale. Il budget resta **100** dopo il movimento tardivo;
un nuovo drag produce correttamente **2575**. Un fault del rilascio cattura
non muta valori finanziari e non espone l'eccezione.

Qualificazione offline con i comandi canonici: tutte le sei suite Node,
eseguite anche singolarmente per i conteggi, tutti i test Python, generazione
tramite il solo `build.py`, `build.py --check` e `python3 -B -O build.py --check`.
Il runner aggregato di questo ambiente riporta sei file; i conteggi dei casi
sottostanti sono quelli delle esecuzioni dirette:

| Suite | Test superati |
| --- | ---: |
| `core/cashflow.test.mjs` | 16 |
| `core/multi-account.test.mjs` | 7 |
| `core/document.test.mjs` | 30 |
| `core/encrypted-document.test.mjs` | 96 |
| `core/encrypted-document.crypto.test.mjs` | 58 |
| `core/presentation.test.mjs` | 299 |
| Node.js totale | 506 |
| `tests/test_build.py` | 39 |
| Totale | 545 |

Le esecuzioni selettive per riproduzioni e mutazioni escludono gli altri casi
mediante filtro; queste esclusioni non sono test saltati della qualificazione
completa. I quattro fallimenti intenzionali della mutazione sono evidenza
positiva del controllo negativo e non fallimenti della suite di produzione.

| Gate | Esito | Evidenza |
| --- | --- | --- |
| ORIGINAL_SECRET_EXPOSURE_REPRODUCTION_GATE | PASS | Marker esposto prima, entrambe le edizioni |
| CONTROLLED_ERROR_BOUNDARY_GATE | PASS | Messaggi UI per fase; nessuna lettura del messaggio delle eccezioni iniettate |
| SECRET_STATUS_CONFIDENTIALITY_GATE | PASS | Nessun prefisso sintetico nei nodi o alert |
| SECRET_LOG_CONFIDENTIALITY_GATE | PASS | Tripwire console vuoto, inclusi eventi password e callback di download |
| AUTHENTICATED_INVALID_DOCUMENT_GATE | PASS | JSON e documento finanziario ostili con autenticazione nativa riuscita |
| WORKSPACE_PRESERVATION_GATE | PASS | Modello e bozze conservati, recupero fallito resta bloccato |
| ORIGINAL_FALSE_POSITIVE_REPRODUCTION_GATE | PASS | Quattro test originali passano con decrypt estraneo fallito |
| CONFIRMATION_PATH_SPECIFICITY_GATE | PASS | Preparazione completa, conferma una volta, decisione osservata |
| RENDER_FAULT_CONSUMPTION_GATE | PASS | Fault di commit e recupero contati |
| ROLLBACK_PATH_SPECIFICITY_GATE | PASS | Rendering sul modello precedente osservato; bozze ripristinate |
| NEGATIVE_TEST_MUTATION_GATE | PASS | La stessa mutazione nativa fa fallire tutti e quattro i test rafforzati |
| ORIGINAL_STALE_GESTURE_REPRODUCTION_GATE | PASS | 100 → 2575 senza nuovo down prima della correzione |
| GESTURE_INVALIDATION_GATE | PASS | Drag e press null alla prenotazione; cattura rilasciata |
| LOCKED_GESTURE_CLEANUP_GATE | PASS | Up/cancel/lost capture puliscono durante lock senza mutazioni finanziarie |
| POST_OPERATION_GESTURE_GATE | PASS | Nessuna ripresa dopo annullamento o settlement riuscito |
| NORMAL_GRAPH_COMPATIBILITY_GATE | PASS | Nuovi drag e click funzionano; simulazioni esistenti preservate |
| OPERATION_OWNERSHIP_GATE | PASS | Slot singolo, cancellazione e vecchi completamenti preservati |
| WEB_PRIVACY_GATE | PASS | Tripwire storage, download in chiaro e altre uscite invariati |
| PROTECTED_CRYPTO_GATE | PASS | Motore e due suite identici; 96 + 58 test superati |
| PROTECTED_FILES_GATE | PASS | SHA-256 dei 15 file protetti identici alla baseline di inizio missione |
| CSP_PRESERVATION_GATE | PASS | Permessi, capacità e foglio stile identici; aggiornato il solo hash script |
| BUILD_INTEGRITY_GATE | PASS | Artefatti canonici e deterministici, controlli normali e ottimizzati superati |
| EXISTING_REGRESSION_GATE | PASS | Tutte le 457 intenzioni originali preservate |
| PATCH_SCOPE_GATE | PASS | Soli tre sorgenti autorizzati e tre output canonici; nessun nuovo file |

```text
F01=RESOLVED
F02=RESOLVED
F03=RESOLVED
ORIGINAL_TEST_INTENTIONS_PRESERVED=457/457
NEW_REGRESSION_TESTS=88
NODE_TESTS_PASSED=506
PYTHON_TESTS_PASSED=39
TOTAL_TESTS_PASSED=545
TESTS_FAILED=0
TESTS_SKIPPED=0
TESTS_BLOCKED_BY_ENVIRONMENT=0
M004_E2_R1_IMPLEMENTATION=PASS
M004_E2_R2_READINESS=GO
```

Alla chiusura storica di M004-E2-R1, l'accettazione indipendente M004-E2-R2
restava obbligatoria. Il relativo checkpoint deve essere riconciliato.
Reachability e interazione in browser nativo erano allora **UNVERIFIED**,
riservate a M004-F, successivamente qualificata nel perimetro documentato;
non sono test bloccati della presente qualificazione automatica. Nessuna
pretesa di cancellazione forense della memoria o autorizzazione al rilascio.

Eseguire la suite:

    node --test core/*.test.mjs

Per ottenere anche i conteggi dei singoli casi negli ambienti in cui il runner
riporta soltanto i file come sottotest:

    node core/cashflow.test.mjs
    node core/multi-account.test.mjs
    node core/document.test.mjs
    node core/encrypted-document.test.mjs
    node core/encrypted-document.crypto.test.mjs
    node core/presentation.test.mjs

Non introdurre dati finanziari personali nel repository.

## Principio operativo

KEEP IT SIMPLER!


## KISS Edition 0.4 — candidata al rilascio

- Precisione monetaria al centesimo.
- Edizioni Locale e Web generate da un unico template.
- Apertura e salvataggio di documenti cifrati autenticati.
- Interoperabilità documentale cifrata tra le due edizioni.
- Validazione consolidata dello Smart Import.
- Sostituzione transazionale del workspace e rollback.
- Contenimento delle eccezioni e isolamento delle operazioni.
- Build riproducibile e metadati CSP deterministici.

La distribuzione autonoma dell'edizione Locale ha superato
la qualificazione tecnica prevista per la release 0.4.0.

Evidenze: [qualificazione della release](docs/qualification/v0.4.0/qualification.md).

L'edizione Web rimane sperimentale. La distribuzione online
richiede la verifica dell'effettiva consegna HTTPS e degli
header HTTP CSP.

La qualificazione browser è circoscritta a Firefox/Linux.
Non si garantisce la cancellazione forense della memoria.
La perdita della password può rendere irrecuperabile il documento;
password deboli espongono a tentativi di decifrazione offline.

## KISS Edition 0.3 — storico

- Identità visiva GiadaWare.
- Calendario con giorni della settimana e giornata corrente.
- Aggiornamento esplicito della disponibilità.
- Periodo previsionale dinamico e non distruttivo.
- Dettaglio giornaliero interattivo dal grafico.
- Smart Import con associazione colonne e anteprima.
- Supporto JSON, CSV, TSV e Markdown.
- Importazione da clipboard.
- Funzionamento offline, senza dipendenze esterne.

Le versioni precedenti sono conservate:
- CashFlow.html — Christmas Edition 0.1.
- CashFlow-0.2.html — Papa's Edition 0.2.
- CashFlow-0.3.html — KISS Edition 0.3.


## Download

https://github.com/gcomneno/cashflow-studio/releases

## Licenza

MIT — Copyright 2026 Giancarlo Cicellyn Comneno.

CashFlow Studio è uno strumento di simulazione sperimentale.
Non sostituisce la contabilità o la consulenza finanziaria professionale.

## Qualificazione browser M004-F — evidenze accettate

Checkpoint del 20 dicembre 2026.

### Interoperabilità cifrata M004-F3

PASS in entrambe le direzioni Local → Web e Web → Local, mediante
download nativo, importazione con password, conferma nativa della
sostituzione, confronto esatto dei documenti, valori finanziari e ordine
dei movimenti preservati, cleanup delle password e degli artefatti.

### Sicurezza comportamentale M004-F4

Ambiente qualificato: Firefox/Linux, GeckoDriver, Web Crypto nativo,
profili browser isolati, dati esclusivamente sintetici.

| Campagna | Scenari | Gate accettati |
|---|---:|---:|
| M004-F4-C1-R14 — sicurezza documentale | 32 | 327/327 |
| M004-F4-C2-C1 — ownership asincrona | 16 | 117/117 |
| M004-F4-C2-D1 — gesti grafici | 28 | 200/200 |
| M004-F4-C3-B4 — privacy | 2 | 23/23 |
| Totale | 78 | 667/667 |

Nelle campagne accettate: zero gate falliti e zero gate non eseguiti.

C1 qualifica importazioni cifrate positive e negative, conferme,
annullamenti, cleanup e riutilizzo dell'interfaccia, con percorsi non
strumentati e strumentati.

C2 qualifica ownership esclusiva, assenza di accodamento, annullamento
durante lettura e crittografia, risultati tardivi, rilascio del blocco
e invalidazione dei gesti grafici. La consegna dei risultati nativi
è controllata nei test asincroni strumentati.

C3 qualifica CSP, separazione delle capacità Local/Web, storage
all'avvio, blocco delle operazioni Web in chiaro, importazione
JSON e Smart Import, esportazione/importazione cifrata e reload.

La prova clipboard C3 utilizza un evento sintetico con payload
esplicito: verifica il vero handler applicativo, non la clipboard
fisica del sistema. Il recupero della strumentazione B4 ha preservato
i 23 gate originali. Analogamente, le correzioni della strumentazione
C1-R14 non costituiscono modifiche dei sorgenti applicativi.

### Limiti e stato di rilascio

- Le evidenze browser sono distinte dai test automatici Node/Python.
- Non si estende la qualificazione ad altri browser o sistemi operativi.
- Non si dichiara cancellazione forense della memoria.
- Non sono stati utilizzati dati finanziari personali.
- Nessuna nuova dipendenza applicativa o infrastruttura.
- La pubblicazione non è autorizzata da queste sole evidenze.
- Il checkpoint M004-E2-R2 è riconciliato mediante accettazione
  sostitutiva autorizzata, documentata nella chiusura R3.
- Gli harness della campagna storica erano strumenti esterni
  temporanei. Il tester R3 è conservato nel repository.

```text
M004_F3_GATE=PASS
M004_F4_C1_GATE=PASS
M004_F4_C2_ASYNC_GATE=PASS
M004_F4_C2_GRAPH_GATE=PASS
M004_F4_C3_GATE=PASS
QUALIFIED_BROWSER_CASES=78
QUALIFIED_BROWSER_GATES=667/667
CLIPBOARD_EVIDENCE=SYNTHETIC_EVENT
PHYSICAL_CLIPBOARD=NOT_TESTED
RELEASE_AUTHORIZED=NO
```

## Chiusura M004 — qualificazione R3

Checkpoint del 27 dicembre 2026.

Questa sezione documenta la baseline M004 precedente
all'aggiornamento della versione applicativa a 0.4.
Gli artefatti qualificati sono conservati nel commit `f5946ea`.
I risultati seguenti non costituiscono automaticamente
qualificazione degli artefatti rigenerati per la release.

### Correzioni e qualificazione attuale

- Validazione aritmetica consolidata dello Smart Import, sia in
  anteprima sia alla conferma.
- Commit transazionale, rollback e recupero controllato.
- Contenimento delle eccezioni nelle operazioni documentali.
- Isolamento delle risorse di download e delle operazioni concorrenti.

| Evidenza | Risultato |
|---|---|
| Test Node | 530/530 |
| Test Python | 39/39 |
| Totale regressione automatica | 569/569 |
| Record PASS distinti della campagna browser R3 | 38 |
| Gate browser specifici R3 | 16 |
| Build riproducibile | PASS |
| Interoperabilità cifrata Local/Web | PASS |
| Audit indipendente finale | PASS |
| Security blocker identificati | 0 |
| Correctness blocker identificati | 0 |

I 38 record browser comprendono verifiche funzionali, controlli
di cleanup e verdetti aggregati: non rappresentano 38 scenari
indipendenti.

I risultati automatici provengono dalla precedente regressione
M004-R3-C1. L'audit finale ha riesaminato sorgenti, test ed evidenze
senza rieseguire la suite.

Le evidenze storiche M004-F (78 scenari, 667/667 gate) rimangono
distinte dalla qualificazione R3. Non è stabilita l'equivalenza
tra le due campagne, né l'identità dei rispettivi artefatti.

### Riconciliazione M004-E2-R2

L'accettazione indipendente storica non è stata recuperata.
Il readiness GO storico non costituisce accettazione.

Il 27 dicembre 2026 il responsabile del progetto ha autorizzato
un'accettazione sostitutiva, sulla base delle correzioni R3,
delle regressioni automatiche, della qualificazione browser
attuale e dell'audit indipendente finale.

Questa decisione riconcilia il checkpoint ai fini della chiusura
M004 senza attribuire retroattivamente un PASS all'audit storico.

### Evidenze riproducibili

- [Tester browser](tests/browser/browser_test.py)
- [Log della regressione](docs/qualification/M004/browser-regression.log)
- [Fingerprint degli artefatti](docs/qualification/M004/artifacts.sha256)
- [Audit indipendente](docs/qualification/M004/independent-audit.md)
- [Provenienza dell'audit](docs/qualification/M004/audit-provenance.txt)
- [Integrità delle evidenze](docs/qualification/M004/evidence.sha256)

Ambiente: Linux, Python 3.14.4, Firefox 162.0,
GeckoDriver 0.37.1. Nessuna dipendenza Python aggiuntiva.

Per riprodurre la qualificazione storica, utilizzare un checkout
separato del commit `f5946ea`, senza modificare il workspace corrente.

Dalla root di quel checkout, con le asserzioni Python abilitate:

```bash
sha256sum -c docs/qualification/M004/evidence.sha256
sha256sum -c docs/qualification/M004/artifacts.sha256
mkdir -p tests/harness
env -u PYTHONOPTIMIZE python3 -B tests/browser/browser_test.py
```

La directory tests/harness ospita le directory temporanee
del tester, rimosse al termine dell'esecuzione.
Il tester conservato è identico a quello qualificato.

### Perimetro e limitazioni

- Qualificazione browser attuale circoscritta a Firefox/Linux.
- Copertura browser parziale, complementare ai test Node/Python.
- Clipboard fisica e altri browser/sistemi operativi non qualificati.
- La campagna attuale non riproduce integralmente gli scenari
  asincroni e grafici storici.
- I fallimenti persistenti di rendering e la chiusura tardiva
  dei dialoghi dispongono di copertura VM.
- Le verifiche di storage riguardano le condizioni osservate
  e i metodi intercettati, non ogni possibile accesso.
- Le verifiche di contenimento non coprono ogni possibile sink
  diagnostico del browser.
- Nessuna garanzia di cancellazione forense della memoria.
- Hosting Web di produzione non qualificato: HTTPS effettivo
  e header HTTP CSP coerenti con il manifest devono essere
  verificati prima del relativo rilascio.
- Nessuna pubblicazione autorizzata dalla chiusura tecnica.

### Stato conclusivo

```text
M004_IMPLEMENTATION=PASS
KNOWN_R3_DEFECTS=RESOLVED
AUTOMATED_REGRESSION=569/569
TARGETED_BROWSER_CAMPAIGN=PASS
CURRENT_BROWSER_EVIDENCE=PARTIAL
HISTORICAL_EVIDENCE_EQUIVALENCE=NOT_ESTABLISHED
INDEPENDENT_AUDIT=PASS
HISTORICAL_E2_R2_ACCEPTANCE=NOT_ESTABLISHED
E2_R2_SUPERSEDING_ACCEPTANCE=AUTHORIZED
E2_R2_CHECKPOINT=RECONCILED
SECURITY_BLOCKERS_IDENTIFIED=0
CORRECTNESS_BLOCKERS_IDENTIFIED=0
QUALIFICATION_SCOPE=FIREFOX_LINUX
PRODUCTION_WEB_DEPLOYMENT=NOT_QUALIFIED
M004_STATE=CLOSED
RELEASE_AUTHORIZED=NO
```
