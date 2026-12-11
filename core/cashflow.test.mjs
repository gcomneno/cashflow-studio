import test from "node:test";
import assert from "node:assert/strict";
import {
    forecast, importJSON, exportJSON
} from "./cashflow.mjs";

const base = {
    version: 1,
    start: "2026-12-01",
    end: "2026-12-03",
    initial: 10000,
    daily: 100,
    events: []
};

test("Saldo finale esatto", () => {
    assert.equal(forecast(base).final, 9700);
});

test("Intervallo inclusivo", () => {
    assert.equal(forecast(base).days.length, 3);
});

test("Entrate e uscite nella stessa giornata", () => {
    const result = forecast({
        ...base,
        events: [
            {date: base.start, label: "Entrata", amount: 2000},
            {date: base.start, label: "Uscita", amount: -3000}
        ]
    });
    assert.equal(result.final, 8700);
});

test("Crisi temporanea con saldo finale positivo", () => {
    const result = forecast({
        ...base,
        events: [
            {date: "2026-12-02", label: "Spesa", amount: -12000},
            {date: "2026-12-03", label: "Entrata", amount: 5000}
        ]
    });
    assert.equal(result.final, 2700);
    assert.equal(result.minimum, -2200);
    assert.equal(result.firstDeficit, "2026-12-02");
    assert.equal(result.requiredLiquidity, 2200);
    assert.equal(result.baselineFeasible, false);
});

test("Budget sostenibile al centesimo", () => {
    const result = forecast(base);
    assert.equal(result.sustainableDaily, 3333);
    assert.equal(
        forecast({...base, daily: 3333}).final, 1
    );
    assert.equal(
        forecast({...base, daily: 3334}).final, -2
    );
});

test("Il budget rispetta anche le scadenze intermedie", () => {
    const result = forecast({
        ...base,
        events: [
            {date: base.start, label: "Spesa", amount: -9900},
            {date: base.end, label: "Entrata", amount: 50000}
        ]
    });
    assert.equal(result.sustainableDaily, 50);
});

test("Simulazione non distruttiva", () => {
    const before = JSON.stringify(base);
    forecast({...base, daily: 500});
    assert.equal(JSON.stringify(base), before);
});

test("Roundtrip JSON", () => {
    assert.deepEqual(importJSON(exportJSON(base)), base);
});

test("Versione JSON sconosciuta", () => {
    assert.throws(() => importJSON('{"version":99}'));
});

test("JSON malformato", () => {
    assert.throws(() => importJSON("{"));
});

test("Importi frazionari rifiutati", () => {
    assert.throws(() => forecast({...base, initial: 10.5}));
});

test("Budget negativo rifiutato", () => {
    assert.throws(() => forecast({...base, daily: -1}));
});

test("Data inesistente rifiutata", () => {
    assert.throws(() => forecast({...base, start: "2026-02-30"}));
});

test("Movimenti fuori periodo conservati ma esclusi", () => {
    const data = {
        ...base,
        events: [
            {date:"2026-11-30",label:"Precedente",amount:-5000},
            {date:"2026-12-02",label:"Corrente",amount:-1000},
            {date:"2026-12-04",label:"Futuro",amount:2000}
        ]
    };

    const before = JSON.stringify(data);

    assert.equal(forecast(data).final, 8700);
    assert.deepEqual(importJSON(exportJSON(data)), data);

    assert.equal(
        forecast({...data,end:"2026-12-04"}).final,
        10600
    );

    assert.equal(JSON.stringify(data), before);
});

test("Movimenti fuori periodo comunque validati", () => {
    assert.throws(() => forecast({
        ...base,
        events: [
            {date:"2027-01-01",label:"",amount:-100}
        ]
    }));
});

test("Overflow aritmetico rifiutato", () => {
    assert.throws(() => forecast({
        ...base,
        initial: Number.MAX_SAFE_INTEGER,
        events: [
            {date: base.start, label: "Entrata", amount: 1}
        ]
    }));
});
