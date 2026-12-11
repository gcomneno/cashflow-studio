# GiadaWare — CashFlow Studio

Personal & Family Cash Flow Simulator

**Born from real life. Built for real life.**

## Stato

- Fondazione: 2026-12-05
- Versione: 0.3 — KISS Edition
- Fase: FIELD VALIDATION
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

Aprire CashFlow-0.3.html nel browser.

- Gestione di più conti.
- Previsione individuale e consolidata.
- Budget giornaliero e grafico interattivo.
- Modifica dei movimenti.
- Importazione JSON V1/V2, CSV, TSV e Markdown.
- Esportazione JSON e CSV.
- Salvataggio locale esplicito.

Conservare sempre un backup JSON.

## Sviluppo

- core/: motore matematico canonico e test.
- CashFlow.template.html: sorgente dell'interfaccia.
- build.py: generazione dell'applicazione autonoma.
- CashFlow-0.3.html: applicazione distribuibile.
- CashFlow.html: Christmas Edition 0.1 preservata.

Test:

    node --test core/*.test.mjs

Generazione:

    python3 build.py

Verifica della riproducibilità:

    python3 build.py --check

## Validazione

- 23 test automatici del motore superati.
- Collaudo funzionale nel browser superato.
- Previsioni basate sui saldi a fine giornata.
- Validazione commerciale ancora aperta.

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
