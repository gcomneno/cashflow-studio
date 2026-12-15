import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const template = read("../CashFlow.template.html");
// Execute the complete production script with its actual canonical engines.
// The small DOM substitute tests application wiring, not browser behavior.
const source = template.match(/<script>([\s\S]*?)<\/script>/)[1]
    .replace("__CASHFLOW_CORE__", read("./cashflow.mjs").replaceAll("export function ", "function "))
    .replace("__MULTI_ACCOUNT_CORE__", read("./multi-account.mjs")
        .replace('import { forecast } from "./cashflow.mjs";', "")
        .replaceAll("export function ", "function "));

function application() {
    const nodes = new Map();
    class Element {
        constructor() {
            this.children = [];
            this.attributes = {};
            this.textContent = "";
            this.classList = { toggle() {} };
        }
        set id(value) { nodes.set(value, this); }
        set value(value) { this.inputValue = String(value); }
        get value() { return this.inputValue ?? ""; }
        get cells() { return this.children; }
        append(...children) { this.children.push(...children); }
        replaceChildren(...children) { this.children = children; }
        insertRow() { const row = new Element(); this.append(row); return row; }
        insertCell() { return this.insertRow(); }
        setAttribute(key, value) { this.attributes[key] = String(value); }
        addEventListener() {}
        focus() {}
        click() {}
        showModal() { this.open = true; }
        close() { this.open = false; this.onclose?.(); }
        setPointerCapture() {}
        getBoundingClientRect() { return { left: 0, width: 640, height: 220 }; }
        getScreenCTM() { return { inverse: () => ({}) }; }
        createSVGPoint() {
            return { x: 0, y: 0, matrixTransform() { return this; } };
        }
    }
    for (const [, id] of template.matchAll(/id="([^"]+)"/g))
        nodes.set(id, new Element());
    const slider = nodes.get("budgetSlider");
    const sliderHTML = template.match(/<input id="budgetSlider"[^>]+>/)[0];
    for (const [, key, value] of sliderHTML.matchAll(/(min|max|step|value)="([^"]+)"/g))
        slider[key] = value;

    const storage = new Map();
    const alerts = [];
    const downloads = [];
    const context = createContext({
        document: {
            getElementById: id => nodes.get(id),
            createElement: () => new Element(),
            createElementNS: () => new Element(),
            addEventListener() {}
        },
        Element,
        Option: class extends Element {
            constructor(text, value) { super(); this.textContent = text; this.value = value; }
        },
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, value)
        },
        alert: message => alerts.push(message),
        confirm: () => true,
        Blob,
        URL: {
            createObjectURL: blob => { downloads.push(blob); return "blob:synthetic"; },
            revokeObjectURL() {}
        },
        setTimeout: callback => callback()
    });
    runInContext(source, context);
    const run = script => runInContext(script, context);
    const api = run(`({money,euroInput,parseMoney,smartMoney,dailyDetailAmounts,
        graphBudgetCents,budgetSliderMaximum,loadWorkspace,readWorkspace,readData,
        forecast,forecastAccounts,exportCSV,parseCSV,editMovement})`);
    assert.deepEqual(alerts, []);
    assert.equal(nodes.get("message").className, "notice good");
    return { api, nodes, run, storage, alerts, downloads, slider };
}

const max = Number.MAX_SAFE_INTEGER;
const bigMax = BigInt(max);
const date = "2026-12-01";
const documentV1 = overrides => ({
    version: 1, start: date, end: date, initial: 0, daily: 0, events: [], ...overrides
});
const movement = (amount, label = "Sintetico", day = date) => ({ date: day, label, amount });
const documentV2 = data => ({
    version: 2, accounts: data.map((data, i) => ({ name: `Conto ${i + 1}`, data }))
});
const plain = value => JSON.parse(JSON.stringify(value));

function details(app, consolidated = false) {
    if (consolidated) app.nodes.get("toggleTotal").onclick();
    app.run(`selectedDay = "${date}"; renderDailyDetails();`);
    assert.equal(app.nodes.get("dailyDetails").hidden, false);
    assert.deepEqual(app.alerts, []);
    return app.nodes.get("dailyDetails").children.slice(1)
        .map(row => [row.children[0].textContent, row.children[1].textContent]);
}

test("Italian editable and currency formatting for ordinary signed cents", () => {
    const { api } = application();
    for (const [cents, editable, display] of [
        [1, "0,01", "0,01 €"], [99, "0,99", "0,99 €"],
        [100, "1,00", "1,00 €"], [105, "1,05", "1,05 €"],
        [1234567, "12345,67", "12.345,67 €"],
        [-1234567, "-12345,67", "-12.345,67 €"]
    ]) {
        assert.equal(api.euroInput(cents), editable);
        assert.equal(api.money(cents), display);
        assert.equal(api.parseMoney(editable), cents);
        assert.equal(api.smartMoney(display), cents);
    }
});

test("Both safe-integer boundaries retain every cent", () => {
    const { api } = application();
    assert.equal(api.euroInput(max), "90071992547409,91");
    assert.equal(api.money(-max), "-90.071.992.547.409,91 €");
    for (const cents of [max, max - 1, max - 2, -max, -max + 1, -max + 2]) {
        assert.equal(api.parseMoney(api.euroInput(cents)), cents);
        assert.equal(api.smartMoney(api.money(cents)), cents);
    }
});

test("Confirmed one-cent regression: 9007199254739993 cents", () => {
    const { api } = application();
    const cents = 9007199254739993;
    assert.equal(api.euroInput(cents), "90071992547399,93");
    assert.equal(api.money(cents), "90.071.992.547.399,93 €");
    assert.equal(api.parseMoney(api.euroInput(cents)), cents);
    assert.equal(api.parseMoney(api.euroInput(-cents)), -cents);
});

test("Zero and Number negative zero preserve their sign", () => {
    const { api } = application();
    for (const zero of [0, -0]) {
        const negative = Object.is(zero, -0);
        assert.equal(api.euroInput(zero), negative ? "-0,00" : "0,00");
        assert.equal(api.money(zero), negative ? "-0,00 €" : "0,00 €");
        assert.ok(Object.is(api.parseMoney(api.euroInput(zero)), zero));
    }
    assert.equal(api.money(0n), "0,00 €");
});

test("Transient BigInt formatting never truncates an unsafe aggregate", () => {
    const { api } = application();
    assert.equal(api.money(2n * bigMax + 1n), "180.143.985.094.819,83 €");
    assert.equal(api.euroInput(-2n * bigMax - 1n), "-180143985094819,83");
    assert.equal(api.money(10n ** 40n + 1n),
        "100.000.000.000.000.000.000.000.000.000.000.000.000,01 €");
});

test("Formatting rejects already unsafe or fractional Numbers", () => {
    const { api } = application();
    for (const value of [max + 1, -max - 1, 0.1, NaN, Infinity, -Infinity, "100"])
        for (const format of [api.money, api.euroInput])
            assert.throws(() => format(value), /centesimi/);
});

test("Parser grammar, signs, whitespace and range remain unchanged", () => {
    const { api } = application();
    for (const [input, cents] of [[" 001,2 ", 120], ["-1.23", -123], ["1", 100]])
        assert.equal(api.parseMoney(input), cents);
    assert.ok(Object.is(api.parseMoney("-0.00"), -0));
    for (const input of ["", "+1", "1e2", ".5", "1,", "1,234", "1.000,00", "1 €"])
        assert.throws(() => api.parseMoney(input), /importo valido/);
    for (const input of ["90071992547409,92", "-90071992547409,92"])
        assert.throws(() => api.parseMoney(input), /troppo grande/);
});

test("4096 deterministic randomized roundtrips across the full signed domain", () => {
    const { api } = application();
    let seed = 0x123456789abcdefn;
    for (let i = 0; i < 4096; i++) {
        seed = (seed * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n);
        const cents = Number(seed % (2n * bigMax + 1n) - bigMax);
        assert.equal(api.parseMoney(api.euroInput(cents)), cents);
        assert.equal(api.smartMoney(api.money(cents)), cents);
    }
});

test("Individual daily details use exact amounts and exclude other dates", () => {
    const app = application();
    app.api.loadWorkspace(documentV1({ initial: 10000, daily: 123, events: [
        movement(200, "Entrata"), movement(-50, "Uscita"),
        movement(max, "Fuori periodo", "2026-12-02")
    ] }));
    assert.deepEqual(details(app), [
        ["Disponibilità precedente", "100,00 €"], ["Entrata", "2,00 €"],
        ["Uscita", "-0,50 €"], ["Budget giornaliero", "-1,23 €"],
        ["Disponibilità a fine giornata", "100,27 €"]
    ]);
});

test("Consolidated movement aggregation beyond safe integers is exact", () => {
    const app = application();
    const data = [max, max, 1].map(amount => documentV1({
        initial: -amount, events: [movement(amount)]
    }));
    const input = JSON.stringify(data);
    app.api.loadWorkspace(documentV2(data));
    const amounts = app.api.dailyDetailAmounts(data, date, 0);
    assert.equal(amounts.net, 2n * bigMax + 1n);
    assert.equal(amounts.opening, -2n * bigMax - 1n);
    const rows = details(app, true);
    assert.equal(rows[0][1], "-180.143.985.094.819,83 €");
    assert.equal(rows.at(-1)[1], "0,00 €");
    assert.equal(JSON.stringify(data), input);
});

test("Movement intermediate overflow and cancellation retain the residual cent", () => {
    const app = application();
    const data = [max, max, 1, -max, -max].map(amount => documentV1({
        initial: -amount, events: [movement(amount)]
    }));
    app.api.loadWorkspace(documentV2(data));
    const amounts = app.api.dailyDetailAmounts(data, date, 0);
    assert.equal(amounts.net, 1n);
    assert.equal(amounts.opening, -1n);
    assert.equal(details(app, true)[0][1], "-0,01 €");
});

test("Individual opening reconstruction survives overflow before cancellation", () => {
    const app = application();
    const data = documentV1({ initial: -max + 1, daily: max, events: [movement(max)] });
    app.api.loadWorkspace(data);
    const result = app.api.forecast(data);
    assert.equal(app.api.dailyDetailAmounts([data], date, result.final).opening, -bigMax + 1n);
    assert.equal(details(app)[0][1], "-90.071.992.547.409,90 €");
});

test("Consolidated daily budgets and opening availability may exceed the safe domain", () => {
    const app = application();
    const data = [max, max, 1].map(daily => documentV1({ initial: daily, daily }));
    app.api.loadWorkspace(documentV2(data));
    const amounts = app.api.dailyDetailAmounts(data, date, 0);
    assert.equal(amounts.daily, 2n * bigMax + 1n);
    assert.equal(amounts.opening, 2n * bigMax + 1n);
    const rows = details(app, true);
    assert.equal(rows[0][1], "180.143.985.094.819,83 €");
    assert.equal(rows.at(-2)[1], "-180.143.985.094.819,83 €");
});

test("Detail arithmetic rejects unsafe operands before BigInt conversion", () => {
    const { api } = application();
    assert.throws(() => api.dailyDetailAmounts([documentV1({ daily: max + 1 })], date, 0));
    assert.throws(() => api.dailyDetailAmounts([documentV1({ events: [movement(max + 1)] })], date, 0));
    assert.throws(() => api.dailyDetailAmounts([], date, max + 1));
});

test("Slider stores cents, steps by one cent and keeps its previous monetary scale", () => {
    const app = application();
    app.api.loadWorkspace(documentV1({ initial: 10000, daily: 125 }));
    assert.equal(app.slider.min, "0");
    assert.equal(app.slider.step, "1");
    assert.equal(Number(app.slider.max), 20000);
    assert.equal(app.slider.value, "125");
    assert.equal(app.slider.attributes["aria-valuetext"], "1,25 €");
    app.slider.value = "126";
    app.slider.oninput();
    assert.equal(app.api.readData().daily, 126);
    assert.equal(app.nodes.get("daily").value, "1,26");
});

test("Slider updates retain boundary and regression cents without euro roundtrips", () => {
    const app = application();
    app.api.loadWorkspace(documentV1({ initial: max, daily: 9007199254739993 }));
    assert.equal(app.slider.value, "9007199254739993");
    assert.equal(Number(app.slider.max), max);
    for (const daily of [max, max - 1, 9007199254739993, 0]) {
        app.slider.value = String(daily);
        app.slider.oninput();
        assert.equal(app.api.readData().daily, daily);
        assert.equal(app.api.parseMoney(app.nodes.get("daily").value), daily);
    }
    assert.equal(app.api.budgetSliderMaximum(0, 0), 3000);
    assert.equal(app.api.budgetSliderMaximum(0, max), max);
});

test("Slider input rejects unsafe, fractional and non-finite monetary state", () => {
    const app = application();
    app.api.loadWorkspace(documentV1({ initial: max, daily: 123 }));
    for (const value of [String(max + 1), "123.5", "Infinity", "NaN"]) {
        app.slider.value = value;
        app.slider.oninput();
        assert.equal(app.api.readData().daily, 123);
    }
});

test("Graph displacement rounding is separate from exact monetary addition", () => {
    const { api } = application();
    assert.equal(api.graphBudgetCents(100, 2, 1.25), 103);
    assert.equal(api.graphBudgetCents(100, -2, 1.25), 98);
    assert.equal(api.graphBudgetCents(max - 1, 1, 0.5), max);
    assert.equal(api.graphBudgetCents(max, -1, 0.5), max);
    assert.equal(api.graphBudgetCents(max, 1, 0.49), max);
    assert.equal(api.graphBudgetCents(1, -2, 1), 0);
    assert.equal(api.graphBudgetCents(max, -max, 1), 0);
});

test("Graph monetary boundaries reject overflow and non-finite displacements", () => {
    const { api } = application();
    assert.equal(api.graphBudgetCents(max, 1, 1), null);
    assert.equal(api.graphBudgetCents(max - 1, 2, 1), null);
    assert.equal(api.graphBudgetCents(max + 1, 0, 1), null);
    for (const pixels of [max + 1, -max - 1, NaN, Infinity, -Infinity])
        assert.equal(api.graphBudgetCents(100, pixels, 1), null);
    assert.equal(api.graphBudgetCents(100, 1, Infinity), null);
});

test("Actual graph handlers preserve exact cents and reject unsafe movement", () => {
    const app = application();
    app.api.loadWorkspace(documentV1({ initial: max, daily: max - 1 }));
    const chart = app.nodes.get("chart");
    chart.onpointerdown({ button: 0, pointerId: 1, clientX: 45, clientY: 0, preventDefault() {} });
    // Controlled graphical scale isolates the handler's monetary boundary.
    app.run("drag.centsPerPixel = 0.1;");
    chart.onpointermove({ pointerId: 1, clientX: 45, clientY: 5.1 });
    assert.equal(app.api.readData().daily, max);
    chart.onpointermove({ pointerId: 1, clientX: 45, clientY: 20 });
    assert.equal(app.api.readData().daily, max);
    chart.onpointermove({ pointerId: 1, clientX: 45, clientY: Infinity });
    assert.equal(app.api.readData().daily, max);
    chart.onpointercancel();
    assert.equal(app.run("drag"), null);
});

test("Chart clicks still select daily details without changing the budget", () => {
    const app = application();
    app.api.loadWorkspace(documentV1({ initial: 10000, daily: 123 }));
    const chart = app.nodes.get("chart");
    chart.onpointerdown({ button: 0, pointerId: 1, clientX: 45, clientY: 20, preventDefault() {} });
    chart.onpointerup({ pointerId: 1 });
    assert.equal(app.run("selectedDay"), date);
    assert.equal(app.api.readData().daily, 123);
    assert.equal(app.nodes.get("dailyDetails").hidden, false);
});

test("V1/V2 loading, JSON export and local saving keep Number-only contracts", async () => {
    const app = application();
    const input = documentV1({ initial: max, daily: 9007199254739993 });
    app.api.loadWorkspace(JSON.parse(JSON.stringify(input)));
    assert.deepEqual(plain(app.api.readData()), input);
    const workspace = documentV2([input, documentV1()]);
    app.api.loadWorkspace(JSON.parse(JSON.stringify(workspace)));
    details(app, true);
    assert.deepEqual(plain(app.api.readWorkspace()), workspace);
    app.nodes.get("save").onclick();
    assert.deepEqual(JSON.parse(app.storage.get("giadaware.cashflow.v2")), workspace);
    app.nodes.get("download").onclick();
    assert.deepEqual(JSON.parse(await app.downloads[0].text()), workspace);
    assert.deepEqual(app.alerts, []);
});

test("BigInt detail aggregates never leak into V2 documents or canonical engine inputs", () => {
    const app = application();
    const workspace = documentV2([max, max, 1].map(daily => documentV1({ initial: daily, daily })));
    app.api.loadWorkspace(workspace);
    details(app, true);
    const saved = app.api.readWorkspace();
    assert.deepEqual(plain(saved), workspace);
    assert.equal(app.api.forecastAccounts(saved.accounts).final, 0);
    assert.doesNotThrow(() => JSON.stringify(saved));
    for (const account of saved.accounts) {
        assert.equal(typeof account.data.daily, "number");
        assert.equal(typeof account.data.initial, "number");
    }
});

test("CSV retains BOM, delimiters, escaping, decimal comma and exact boundary cents", () => {
    const app = application();
    const data = documentV1({ initial: 1, events: [
        movement(9007199254739993, 'Sintetico; "A"'),
        movement(-9007199254739993, "Sintetico B"),
        movement(max, "Sintetico C"), movement(-max, "Sintetico D")
    ] });
    const csv = app.api.exportCSV(data);
    assert.equal(csv, '\uFEFFData;Descrizione;Importo\r\n' +
        '"01/12/2026";"Sintetico; ""A""";"90071992547399,93"\r\n' +
        '"01/12/2026";"Sintetico B";"-90071992547399,93"\r\n' +
        '"01/12/2026";"Sintetico C";"90071992547409,91"\r\n' +
        '"01/12/2026";"Sintetico D";"-90071992547409,91"');
    assert.deepEqual(plain(app.api.parseCSV(csv)), data.events);
    assert.equal(app.api.exportCSV(documentV1({ events: [movement(1, "=SUM(A1)")] })),
        '\uFEFFData;Descrizione;Importo\r\n"01/12/2026";"\'=SUM(A1)";"0,01"');
});

test("Movement editing retains the regression amount through the real form", () => {
    const app = application();
    const amount = 9007199254739993;
    app.api.loadWorkspace(documentV1({ events: [movement(amount)] }));
    app.api.editMovement(0);
    assert.equal(app.nodes.get("eventAmount").value, "90071992547399,93");
    app.nodes.get("movementForm").onsubmit({ preventDefault() {} });
    assert.equal(app.api.readData().events[0].amount, amount);
    assert.deepEqual(app.alerts, []);
});

test("Smart Import summary aggregates exactly without narrowing the document domain", () => {
    const app = application();
    app.api.loadWorkspace(documentV1());
    app.run(`openSmartImport('Data;Descrizione;Importo\\n02/12/2026;A;90071992547409,91\\n02/12/2026;B;90071992547409,91\\n02/12/2026;C;0,01')`);
    assert.match(app.nodes.get("smartImportSummary").textContent, /Totale netto: 180\.143\.985\.094\.819,83 €/);
    assert.equal(app.nodes.get("smartImportConfirm").disabled, false);
    app.nodes.get("smartImportConfirm").onclick();
    assert.equal(app.api.readData().events.length, 3);
    assert.doesNotThrow(() => JSON.stringify(app.api.readWorkspace()));
});
