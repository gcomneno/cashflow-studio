import test from "node:test";
import assert from "node:assert/strict";
import { forecastAccounts } from "./multi-account.mjs";

const base = {
    version: 1,
    start: "2026-12-30",
    end: "2027-01-02",
    initial: 10000,
    daily: 100,
    events: []
};

const accounts = [
    {
        name: "Conto 1",
        data: {
            ...base,
            events: [{
                date: "2026-12-31",
                label: "Bolletta",
                amount: -12000
            }]
        }
    },
    {
        name: "Conto 2",
        data: {
            ...base,
            events: [{
                date: "2027-01-01",
                label: "Pensione",
                amount: 50000
            }]
        }
    }
];

test("Saldo consolidato", () => {
    assert.equal(forecastAccounts(accounts).final, 57200);
});

test("Disponibilità minima consolidata", () => {
    assert.equal(forecastAccounts(accounts).minimum, 7600);
});

test("Deficit individuale con totale positivo", () => {
    const r = forecastAccounts(accounts);
    assert.equal(r.firstDeficit, null);
    assert.deepEqual(r.accountDeficits, [{
        name: "Conto 1",
        date: "2026-12-31",
        requiredLiquidity: 2400
    }]);
});

test("Previsione a cavallo di due anni", () => {
    assert.equal(forecastAccounts(accounts).days.length, 4);
});

test("Simulazione non distruttiva", () => {
    const before = JSON.stringify(accounts);
    forecastAccounts(accounts);
    assert.equal(JSON.stringify(accounts), before);
});

test("Nessun conto disponibile", () => {
    assert.throws(() => forecastAccounts([]));
});

test("Periodi incompatibili", () => {
    assert.throws(() => forecastAccounts([
        accounts[0],
        {
            name: "Altro",
            data: {...base, end: "2027-01-03"}
        }
    ]));
});
