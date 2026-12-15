# GiadaWare — CashFlow Studio

Personal & Family Cash Flow Simulator

**Born from real life. Built for real life.**

## Stato

- Fondazione: 2026-12-05
- Versione: 0.3 — KISS Edition
- Fase: M003-E — build deterministica e CSP qualificate staticamente; browser rinviato a M003-F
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
- Esportazione JSON e CSV nell'edizione locale.
- Salvataggio e ripristino locale espliciti nell'edizione locale.

Nell'edizione locale conservare sempre un backup JSON.
Nell'edizione web ricaricare o chiudere la pagina può perdere il lavoro:
persistenza nel browser e download in chiaro non sono disponibili;
l'esportazione cifrata non è ancora implementata.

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

Un unico template e gli stessi tre moduli canonici producono entrambe le edizioni.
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
restano disponibili internamente, anche per futuri export cifrati.
La restrizione riguarda i download in chiaro controllati dall'applicazione;
non impedisce di copiare dati visualizzati o ispezionarli negli strumenti browser.

Non sono aggiunti altri sistemi di persistenza, trasmissione finanziaria,
scritture nella clipboard o dipendenze. Non si dichiara cancellazione forense
della memoria. Cifratura rinviata a M004; M003-E aggiunge CSP, metadati di
sicurezza e controlli della build descritti sotto. Qualificazione browser a
M003-F. Gli HTML generati non vanno modificati a mano.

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
elencati in `build.py`. Rifiuta altri token autonomi `import`/`export` e gli
escape Unicode nei moduli, anche in commenti o stringhe: è un contratto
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

**M003-F deve ancora verificare in browser nativi** l'enforcement CSP,
l'avvio offline/file e HTTP, gli handler, gli attributi SVG, i dialog e i
form, gli import file/clipboard, i download Blob JSON/CSV locali, lo storage
locale, l'isolamento web, il grafico e lo slider. Non è stata eseguita
automazione browser. Ispezione statica, hash corretti e VM Node non dimostrano
l'enforcement browser. Nessuna cifratura ancora; M004 resta rinviata.

## Contratto documentale condiviso — M003-B / M003-C

`core/document.mjs` è un modulo puro, senza dipendenze esterne, utilizzabile
da Node.js e integrato nella build HTML locale autonoma. Non accede a DOM,
storage, filesystem, rete, clipboard, download o API crittografiche.
M003-B implementa il contratto; M003-C lo riusa nel template e nella build per
importazioni JSON da file e clipboard, ripristino iniziale ed esplicito,
esportazione JSON e salvataggio esplicito. La chiave localStorage rimane
`giadaware.cashflow.v2`; i documenti V1/V2 esistenti restano leggibili.
CSV, TSV e Markdown mantengono il percorso Smart Import con anteprima e aggiunta
al conto attivo. I limiti degli envelope cifrati sono rinviati a M004.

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
- Il harness esegue l'intero script di produzione e i tre moduli canonici in una
  VM Node con DOM minimo. Include handler di file, clipboard, salvataggio,
  ripristino, cambio conto e form; gli errori di rendering sono iniettati.
  Le poche regole di sanitizzazione dei controlli nel DOM stub sono un modello,
  **non una verifica browser**. Nessuna automazione browser eseguita.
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
- Qualificazione browser nativo rinviata a **M003-F**.
- Previsioni basate sui saldi a fine giornata; validazione commerciale aperta.

Eseguire la suite:

    node --test core/*.test.mjs

Per ottenere anche i conteggi dei singoli casi negli ambienti in cui il runner
riporta soltanto i file come sottotest:

    node core/cashflow.test.mjs
    node core/multi-account.test.mjs
    node core/document.test.mjs
    node core/presentation.test.mjs

Non introdurre dati finanziari personali nel repository.

## Principio operativo

KEEP IT SIMPLER!


## KISS Edition 0.3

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


## Download

https://github.com/gcomneno/cashflow-studio/releases

## Licenza

MIT — Copyright 2026 Giancarlo Cicellyn Comneno.

CashFlow Studio è uno strumento di simulazione sperimentale.
Non sostituisce la contabilità o la consulenza finanziaria professionale.
