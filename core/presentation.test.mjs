import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createContext, runInContext } from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const template = read("../CashFlow.template.html");
// Execute each generated production script with its actual canonical engines.
// The small DOM substitute tests application wiring, not browser behavior.
const generatedScripts = Object.fromEntries(["local", "web"].map(edition =>
    [edition, read(`../CashFlow-${edition}.html`).match(/<script>([\s\S]*?)<\/script>/)[1]]));

const editionConfigs = {
    local: {edition:"local", plaintextStorage:true, plaintextExport:true},
    web: {edition:"web", plaintextStorage:false, plaintextExport:false}
};
// Only configuration fault injection is synthetic; assembly belongs to build.py.
const source = generatedScripts.local.replace(
    `const config = ${JSON.stringify(editionConfigs.local)};`, "const config = __EDITION_CONFIG__;");
const effectCounts = () => ({storageProperty:0, reads:0, writes:0, deletes:0,
    blobs:0, urls:0, links:0, clicks:0, forbidden:0});

function application({ saved, confirm = true, healthy = true, edition = "local",
    config = editionConfigs[edition], storageMode = "normal", effects = effectCounts(),
    script = generatedScripts[edition] ?? source } = {}) {
    const nodes = new Map();
    const listeners = new Map();
    class Element {
        constructor() {
            this.children = [];
            this.attributes = {};
            this.textContent = "";
            this.classList = { toggle() {} };
        }
        set id(value) { nodes.set(value, this); }
        set value(value) {
            value = String(value);
            // Model only the native sanitization relevant to this boundary.
            if(this.type === "date" && value.startsWith("0000-")) value = "";
            if(this.type === "text") value = value.replace(/[\r\n]/g, "");
            this.inputValue = value;
        }
        get value() { return this.inputValue ?? ""; }
        get cells() { return this.children; }
        append(...children) { this.children.push(...children); }
        replaceChildren(...children) { this.children = children; }
        insertRow() { const row = new Element(); this.append(row); return row; }
        insertCell() { return this.insertRow(); }
        setAttribute(key, value) { this.attributes[key] = String(value); }
        addEventListener() {}
        focus() { context.document.activeElement = this; }
        setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
        closest() { return null; }
        click() { if(this.tagName === "a") effects.clicks++; }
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
    for (const id of ["start", "end", "eventDate"]) nodes.get(id).type = "date";
    nodes.get("eventLabel").type = "text";
    const slider = nodes.get("budgetSlider");
    const sliderHTML = template.match(/<input id="budgetSlider"[^>]+>/)[0];
    for (const [, key, value] of sliderHTML.matchAll(/(min|max|step|value)="([^"]+)"/g))
        slider[key] = value;

    const storage = new Map();
    if(saved !== undefined) storage.set("giadaware.cashflow.v2", saved);
    const alerts = [];
    const confirmations = [];
    const downloads = [];
    const context = createContext({
        document: {
            body: new Element(),
            getElementById: id => nodes.get(id),
            createElement: tagName => {
                if(tagName === "a") effects.links++;
                const element = new Element();
                element.tagName = tagName;
                return element;
            },
            createElementNS: () => new Element(),
            addEventListener(type, handler, capture = false) {
                const list = listeners.get(type) ?? [];
                list.push({handler, capture});
                listeners.set(type, list);
            }
        },
        Element,
        Option: class extends Element {
            constructor(text, value) { super(); this.textContent = text; this.value = value; }
        },
        alert: message => alerts.push(message),
        confirm: message => { confirmations.push(message); return confirm; },
        Blob: class {
            constructor(...args) { effects.blobs++; return new Blob(...args); }
        },
        URL: {
            createObjectURL: blob => { effects.urls++; downloads.push(blob); return "blob:synthetic"; },
            revokeObjectURL() {}
        },
        setTimeout: callback => callback()
    });
    const storageAPI = {};
    for(const [method, count, operation] of [
        ["getItem", "reads", key => storage.get(key) ?? null],
        ["setItem", "writes", (key, value) => storage.set(key, value)],
        ["removeItem", "deletes", key => storage.delete(key)],
        ["clear", "deletes", () => storage.clear()],
        ["key", "reads", index => [...storage.keys()][index] ?? null]
    ]) Object.defineProperty(storageAPI, method, {get() {
        if(storageMode === "throw-methods") { effects[count]++; throw new Error("forbidden storage method"); }
        return (...args) => { effects[count]++; return operation(...args); };
    }});
    Object.defineProperty(storageAPI, "length", {get() { effects.reads++; return storage.size; }});
    Object.defineProperty(context, "localStorage", {get() {
        effects.storageProperty++;
        if(storageMode === "throw-property") throw new Error("forbidden localStorage property");
        return storageAPI;
    }});
    const forbidden = () => { effects.forbidden++; throw new Error("forbidden persistence/network/clipboard write"); };
    for(const name of ["sessionStorage", "indexedDB", "caches", "fetch", "XMLHttpRequest",
        "WebSocket", "EventSource", "Worker", "SharedWorker", "showSaveFilePicker"])
        Object.defineProperty(context, name, {get:forbidden});
    Object.defineProperty(context.document, "cookie", {get:forbidden, set:forbidden});
    context.navigator = {};
    for(const name of ["serviceWorker", "sendBeacon", "storage", "clipboard"])
        Object.defineProperty(context.navigator, name, {get:forbidden});
    runInContext(script.replace(`const config = ${JSON.stringify(editionConfigs[edition])};`,
        "const config = __EDITION_CONFIG__;")
        .replace("__EDITION_CONFIG__", JSON.stringify(config)), context);
    const run = script => runInContext(script, context);
    const api = run(`({money,euroInput,parseMoney,smartMoney,dailyDetailAmounts,
        graphBudgetCents,budgetSliderMaximum,loadWorkspace,readWorkspace,readData,
        forecast,forecastAccounts,exportCSV,parseCSV,editMovement,
        normalizeDocument,parseDocument,serializeDocument,prepareDocument,
        commitPreparedDocument,importText})`);
    assert.deepEqual(alerts, []);
    if(healthy) assert.equal(nodes.get("message").className, "notice good");
    const dispatch = (type, event) => {
        let stopped = false;
        event.stopImmediatePropagation = () => { stopped = true; };
        for(const {handler} of [...listeners.get(type) ?? []].sort((a,b) => b.capture-a.capture)) {
            if(stopped) break;
            handler(event);
        }
    };
    return { api, nodes, run, storage, alerts, downloads, slider, confirmations, dispatch, context, effects };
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

// M003-C: production handlers in a VM. These are not native-browser evidence.
const replacement = () => documentV2([
    documentV1({ initial: 34567, events: [movement(-123, "Nuovo")] }),
    documentV1({ initial: 765 })
]);
const inputDraftIds = ["initial", "daily", "start", "end", "eventDate", "eventLabel", "eventAmount", "eventType"];
function transientState(app) {
    return plain({
        model: app.run(`({accounts,events,selectedAccount,totalView,appliedAvailability,
            editingIndex,selectedDay,lastResult,drag,chartPress,smartImportSession})`),
        drafts: inputDraftIds.map(id => [id, app.nodes.get(id).value]),
        editText: app.nodes.get("submitMovement").textContent,
        editHidden: app.nodes.get("cancelEdit").hidden
    });
}
function richWorkspace({ pending = false, total = false, ...options } = {}) {
    const app = application(options);
    app.api.loadWorkspace(documentV2([
        documentV1({ initial: 10000, events: [movement(321, "Primo")] }),
        documentV1({ initial: 20000, daily: 99, events: [movement(-234, "  Ω secondo  ")] })
    ]));
    app.nodes.get("accountSelect").value = "1";
    app.nodes.get("accountSelect").onchange();
    if(total) app.nodes.get("toggleTotal").onclick();
    app.run(`selectedDay = "${date}"; renderDailyDetails();
        drag = {pointer:3,y:7,daily:99,centsPerPixel:2};
        chartPress = {pointer:3,x:1,y:7,date:selectedDay,moved:false};`);
    app.api.editMovement(0);
    app.nodes.get("eventLabel").value = "Bozza Ω";
    app.nodes.get("eventAmount").value = "7,43";
    app.nodes.get("eventDate").value = "2026-12-02";
    app.nodes.get("eventLabel").setSelectionRange(2, 5);
    if(pending) {
        app.nodes.get("initial").value = "bozza non numerica";
        app.nodes.get("daily").value = "5,67";
        app.nodes.get("end").value = "2026-12-03";
        app.run("refreshAvailabilityStatus();");
    }
    return app;
}
function failOnce(app, id, method) {
    const node = app.nodes.get(id);
    const original = node[method];
    let calls = 0;
    node[method] = function(...args) {
        if(++calls === 1) throw new Error("controlled " + id);
        return original.apply(this, args);
    };
    return () => calls;
}

test("M003-C V1 preparation is detached and commit does not write storage", () => {
    const app = application();
    const input = documentV1({ events: [movement(123)] });
    const before = transientState(app);
    const prepared = app.api.prepareDocument(input);
    assert.deepEqual(transientState(app), before);
    assert.equal(app.storage.size, 0);
    assert.deepEqual(plain(prepared), { version: 2, accounts: [{name:"Conto principale", data:input}] });
    input.events[0].label = "Mutato";
    app.api.commitPreparedDocument(prepared);
    assert.equal(app.api.readData().events[0].label, "Sintetico");
    assert.equal(app.storage.size, 0);
});

test("M003-C JSON switching and exports keep canonical order, duplicates, Unicode and cents", async () => {
    const app = application();
    const event = movement(9007199254739993, "  Ω 👛  ", "2026-11-30");
    const workspace = { version:2, accounts:[
        {name:"  Ω duplicato  ", data:documentV1({events:[event, {...event}]})},
        {name:"  Ω duplicato  ", data:documentV1({initial:max})}
    ] };
    app.api.importText(JSON.stringify(workspace));
    const canonical = app.api.serializeDocument(workspace);
    for(const index of [1, 0, 1, 0]) {
        app.nodes.get("accountSelect").value = String(index);
        app.nodes.get("accountSelect").onchange();
        assert.equal(app.api.serializeDocument(app.api.readWorkspace()), canonical);
    }
    app.nodes.get("download").onclick();
    app.nodes.get("save").onclick();
    assert.equal(await app.downloads[0].text(), canonical);
    assert.equal(app.storage.get("giadaware.cashflow.v2"), canonical);
});

test("M003-C unknown fields are omitted at all UI import and export levels", async () => {
    const app = application();
    const input = replacement();
    input.extension = true;
    input.accounts[0].extension = true;
    input.accounts[0].data.extension = true;
    input.accounts[0].data.events[0].extension = true;
    app.api.importText(JSON.stringify(input));
    assert.deepEqual(plain(app.api.readWorkspace()), replacement());
    app.nodes.get("download").onclick();
    assert.equal(await app.downloads[0].text(), app.api.serializeDocument(replacement()));
});

const invalidImports = [
    ["unsupported version", () => ({version:3})],
    ["malformed JSON", () => "{broken"],
    ["invalid later account", () => documentV2([documentV1(), documentV1({events:[movement(1, " ")]})])],
    ["individual arithmetic", () => documentV1({initial:max, events:[movement(1)]})],
    ["consolidated arithmetic", () => documentV2([documentV1({initial:max}), documentV1({initial:1})])],
    ["year-zero period", () => documentV1({start:"0000-01-01", end:"0000-01-02"})]
];
for(const [name, candidate] of invalidImports) {
    test(`M003-C ${name} is rejected before replacement confirmation`, () => {
        const app = richWorkspace({total:true});
        const before = transientState(app);
        const input = candidate();
        assert.throws(() => app.api.importText(typeof input === "string" ? input : JSON.stringify(input)));
        assert.deepEqual(app.confirmations, []);
        assert.deepEqual(transientState(app), before);
        assert.equal(app.storage.size, 0);
    });
}

test("M003-C cancelled JSON replacement preserves all interactive state", () => {
    const app = richWorkspace({total:true});
    app.context.confirm = message => { app.confirmations.push(message); return false; };
    const before = transientState(app);
    app.api.importText(JSON.stringify(replacement()));
    assert.equal(app.confirmations.length, 1);
    assert.deepEqual(transientState(app), before);
    assert.equal(app.storage.size, 0);
});

for(const [id, method] of [
    ["accountSelect", "replaceChildren"], // M003-A: before loadData.
    ["accountSelect", "append"],
    ["events", "insertRow"],            // loadData has changed applied state.
    ["calendar", "insertRow"],          // calculate has changed lastResult.
    ["chart", "append"],
    ["dailyDetails", "replaceChildren"]
]) {
    test(`M003-C one-shot ${id}.${method} failure restores model, drafts, editing and total view`, () => {
        const app = richWorkspace({pending:true, total:true});
        const before = transientState(app);
        const previousForecast = app.run("lastResult");
        const calls = failOnce(app, id, method);
        assert.throws(() => app.api.loadWorkspace(replacement()), /workspace precedente ripristinato/);
        assert.ok(calls() >= 2);
        assert.deepEqual(transientState(app), before);
        assert.equal(app.run("lastResult"), previousForecast);
        assert.equal(app.nodes.get("accountSelect").value, "1");
        assert.equal(app.nodes.get("toggleTotal").textContent, "Mostra il conto selezionato");
        assert.equal(app.nodes.get("final").textContent, app.api.money(previousForecast.final));
        assert.equal(app.nodes.get("dailyDetails").hidden, false);
        assert.equal(app.nodes.get("availabilityStatus").textContent, "Modifiche da applicare");
        assert.equal(app.nodes.get("submitMovement").textContent, "Conferma modifica");
        assert.equal(app.context.document.activeElement, app.nodes.get("eventLabel"));
        assert.equal(app.nodes.get("eventLabel").selectionStart, 2);
        assert.equal(app.nodes.get("eventLabel").selectionEnd, 5);
        assert.equal(app.storage.size, 0);
        assert.equal(app.run("workspaceBlocked"), false);
        assert.deepEqual(app.alerts, []);
    });
}

test("M003-C failed file import in individual view preserves model and reports failure", async () => {
    const app = richWorkspace();
    const before = transientState(app);
    failOnce(app, "calendar", "insertRow");
    app.nodes.get("file").files = [{size:100, text:async () => JSON.stringify(replacement())}];
    await app.nodes.get("file").onchange();
    assert.deepEqual(transientState(app), before);
    assert.match(app.nodes.get("storageStatus").textContent, /Importazione non riuscita/);
    assert.match(app.alerts[0], /workspace precedente ripristinato/);
    assert.equal(app.nodes.get("file").value, "");
    assert.equal(app.storage.size, 0);
});

for(const id of ["accountSelect", "chart"]) {
    test(`M003-C persistent ${id} failure preserves authoritative state and blocks operations`, () => {
        const app = richWorkspace({pending:true, total:true});
        const before = transientState(app);
        app.nodes.get(id).replaceChildren = () => { throw new Error("persistent " + id); };
        assert.throws(() => app.api.loadWorkspace(replacement()), /ripristino dell'interfaccia non riuscito/);
        assert.deepEqual(transientState(app), before);
        assert.equal(app.run("workspaceBlocked"), true);
        assert.equal(app.context.document.body.inert, true);
        assert.match(app.alerts[0], /Modello precedente conservato.*Operazioni bloccate/);
        assert.doesNotMatch(app.alerts[0], /workspace precedente ripristinato/);
        let prevented = false;
        app.dispatch("paste", {target:new app.context.Element(), clipboardData:{getData:() => JSON.stringify(replacement())},
            preventDefault() { prevented = true; }});
        assert.equal(prevented, true);
        assert.throws(() => app.api.loadWorkspace(replacement()), /ricarica/);
        assert.throws(() => app.api.importText(JSON.stringify(replacement())), /ricarica/);
        app.nodes.get("save").onclick();
        app.nodes.get("movementForm").onsubmit({preventDefault() {}});
        assert.equal(app.storage.size, 0);
        assert.deepEqual(transientState(app), before);
    });
}

test("M003-C successful replacement establishes coherent selection, form and forecast", () => {
    const app = richWorkspace({pending:true, total:true});
    app.api.loadWorkspace(replacement());
    assert.deepEqual(plain(app.api.readWorkspace()), replacement());
    assert.equal(app.run("selectedAccount"), 0);
    assert.equal(app.run("totalView"), false);
    for(const state of ["editingIndex", "selectedDay", "drag", "chartPress", "smartImportSession"])
        assert.equal(app.run(state), null);
    assert.equal(app.nodes.get("accountSelect").value, "0");
    assert.equal(app.nodes.get("eventLabel").value, "");
    assert.equal(app.nodes.get("cancelEdit").hidden, true);
    assert.equal(app.nodes.get("dailyDetails").hidden, true);
    assert.equal(app.nodes.get("availabilityStatus").textContent, "Disponibilità aggiornata");
    assert.equal(app.run("lastResult.final"), 34444);
    assert.equal(app.nodes.get("final").textContent, app.api.money(34444));
});

for(const version of [1, 2]) {
    test(`M003-C startup and explicit restore preserve readable saved V${version}`, () => {
        const data = version === 1 ? documentV1({events:[movement(13)]}) : replacement();
        const saved = JSON.stringify(data);
        const app = application({saved});
        const canonical = app.api.serializeDocument(data);
        assert.equal(app.api.serializeDocument(app.api.readWorkspace()), canonical);
        assert.equal(app.nodes.get("storageStatus").textContent, "Dati salvati caricati.");
        assert.equal(app.storage.get("giadaware.cashflow.v2"), saved);
        app.api.loadWorkspace(documentV1({initial:7654}));
        app.nodes.get("initial").value = "bozza";
        app.nodes.get("restore").onclick();
        assert.equal(app.api.serializeDocument(app.api.readWorkspace()), canonical);
        assert.equal(app.nodes.get("storageStatus").textContent, "Dati salvati ripristinati.");
        app.nodes.get("save").onclick();
        assert.deepEqual([...app.storage.keys()], ["giadaware.cashflow.v2"]);
        assert.equal(app.storage.get("giadaware.cashflow.v2"), canonical);
    });
}

test("M003-C cancelled explicit restore preserves pending availability and movement drafts", () => {
    const app = richWorkspace({pending:true, total:true});
    app.storage.set("giadaware.cashflow.v2", JSON.stringify(replacement()));
    app.context.confirm = () => false;
    const before = transientState(app);
    app.nodes.get("restore").onclick();
    assert.deepEqual(transientState(app), before);
});

test("M003-C invalid explicit restore is prepared before confirmation and does not write storage", () => {
    const app = richWorkspace({pending:true});
    const invalid = JSON.stringify(documentV2([documentV1(), documentV1({initial:max, events:[movement(1)]})]));
    app.storage.set("giadaware.cashflow.v2", invalid);
    const before = transientState(app);
    app.nodes.get("restore").onclick();
    assert.deepEqual(app.confirmations, []);
    assert.deepEqual(transientState(app), before);
    assert.equal(app.storage.get("giadaware.cashflow.v2"), invalid);
    assert.notEqual(app.nodes.get("storageStatus").textContent, "Dati salvati ripristinati.");
});

test("M003-C startup rejects unrepresentable saved period without erasing storage", () => {
    const saved = JSON.stringify(documentV1({start:"0000-01-01",end:"0000-01-01"}));
    const app = application({saved});
    assert.notEqual(app.api.readData().start, "0000-01-01");
    assert.equal(app.storage.get("giadaware.cashflow.v2"), saved);
    assert.match(app.nodes.get("storageStatus").textContent, /non valido/);
});

test("M003-C internal startup and explicit restores allow text larger than interactive limit", () => {
    const data = documentV1();
    const saved = " ".repeat(5_000_001) + JSON.stringify(data);
    const app = application({saved});
    assert.deepEqual(plain(app.api.readData()), data);
    app.api.loadWorkspace(documentV1({initial:999}));
    app.nodes.get("restore").onclick();
    assert.deepEqual(plain(app.api.readData()), data);
    assert.equal(app.storage.get("giadaware.cashflow.v2"), saved);
});

test("M003-C valid out-of-period year-zero movements survive load, switching, save and export", async () => {
    const app = application();
    const old = movement(max, "  Ω antica  ", "0000-02-29");
    const input = documentV2([documentV1({events:[old, {...old}]}), documentV1()]);
    app.api.importText(JSON.stringify(input));
    assert.match(app.nodes.get("movementPeriodStatus").textContent, /2 fuori periodo \(conservati\)/);
    app.nodes.get("accountSelect").value = "1";
    app.nodes.get("accountSelect").onchange();
    app.nodes.get("accountSelect").value = "0";
    app.nodes.get("accountSelect").onchange();
    app.nodes.get("save").onclick();
    app.nodes.get("download").onclick();
    const canonical = app.api.serializeDocument(input);
    assert.equal(app.storage.get("giadaware.cashflow.v2"), canonical);
    assert.equal(await app.downloads[0].text(), canonical);
});

for(const [name, event] of [
    ["year zero", movement(123,"Antico","0000-01-01")],
    ["multiline label", movement(123,"Prima\r\nSeconda")],
    ["long label", movement(123,"Ω".repeat(201))]
]) {
    test(`M003-C ${name} movement cannot silently enter lossy native editing`, () => {
        const app = application();
        app.api.loadWorkspace(documentV1({events:[movement(1,"Modificabile"), event]}));
        app.api.editMovement(0);
        app.nodes.get("eventLabel").value = "Bozza da conservare";
        const before = transientState(app);
        app.api.editMovement(1);
        assert.deepEqual(transientState(app), before);
        assert.match(app.alerts[0], /Movimento conservato.*non rappresentabile/);
    });
}

test("M003-C ordinary editing preserves stored Unicode and label whitespace", () => {
    const app = application();
    const event = movement(123, "  Ω 👛  ");
    app.api.loadWorkspace(documentV1({events:[event]}));
    app.api.editMovement(0);
    app.nodes.get("movementForm").onsubmit({preventDefault() {}});
    assert.deepEqual(plain(app.api.readData().events), [event]);
});

test("M003-C clipboard accepts BOM and fenced JSON through the production paste handler", () => {
    const app = application();
    let prevented = false;
    app.dispatch("paste", {
        target:new app.context.Element(),
        clipboardData:{getData:() => "\uFEFF  ```json\r\n" + JSON.stringify(replacement()) + "\r\n```  "},
        preventDefault() { prevented = true; }
    });
    assert.equal(prevented, true);
    assert.deepEqual(plain(app.api.readWorkspace()), replacement());
    assert.equal(app.confirmations.length, 1);
    assert.equal(app.storage.size, 0);
});

test("M003-C JSON files use shared normalization and retain the inclusive byte limit", async () => {
    const app = application();
    app.nodes.get("file").files = [{size:5_000_000, text:async () => "\uFEFF" + JSON.stringify(replacement())}];
    await app.nodes.get("file").onchange();
    assert.deepEqual(plain(app.api.readWorkspace()), replacement());
    let read = false;
    app.nodes.get("file").files = [{size:5_000_001, text:async () => { read = true; return "{}"; }}];
    const before = transientState(app);
    await app.nodes.get("file").onchange();
    assert.equal(read, false);
    assert.deepEqual(transientState(app), before);
    assert.match(app.alerts[0], /File troppo grande/);
    assert.equal(app.confirmations.length, 1);
});

test("M003-C original raw text is checked before stripping BOM, whitespace or fences", () => {
    const app = application();
    const raw = "\uFEFF```json\n" + JSON.stringify(replacement()) + "\n```";
    const boundary = raw.padEnd(5_000_000);
    app.api.importText(boundary);
    assert.deepEqual(plain(app.api.readWorkspace()), replacement());
    const before = transientState(app);
    assert.throws(() => app.api.importText(boundary + " "), /troppo grandi/);
    assert.deepEqual(transientState(app), before);
    assert.equal(app.confirmations.length, 1);
});

for(const [format, text] of [
    ["CSV", "Data;Descrizione;Importo\n01/12/2026;Ω;1,23"],
    ["TSV", "Data\tDescrizione\tImporto\n01/12/2026\tΩ\t1,23"],
    ["Markdown", "| Data | Descrizione | Importo |\n|---|---|---|\n|01/12/2026|Ω|1,23|"]
]) {
    test(`M003-C ${format} import still previews and appends movements without JSON replacement`, () => {
        const app = application();
        app.api.loadWorkspace(documentV1({events:[movement(1,"Esistente")]}));
        app.api.importText(text);
        assert.equal(app.nodes.get("smartImportDialog").open, true);
        assert.equal(app.nodes.get("smartImportConfirm").disabled, false);
        assert.equal(app.api.readData().events.length, 1);
        assert.deepEqual(app.confirmations, []);
        app.nodes.get("smartImportConfirm").onclick();
        assert.deepEqual(plain(app.api.readData().events), [movement(1,"Esistente"), movement(123,"Ω")]);
        assert.equal(app.storage.size, 0);
        assert.equal(app.nodes.get("smartImportDialog").open, false);
    });
}

test("M003-C confirmation sees the untouched workspace after candidate preparation", () => {
    const app = richWorkspace({total:true});
    const before = transientState(app);
    app.context.confirm = () => {
        assert.deepEqual(transientState(app), before);
        assert.equal(app.storage.size, 0);
        return true;
    };
    app.api.importText(JSON.stringify(replacement()));
    assert.deepEqual(plain(app.api.readWorkspace()), replacement());
});

test("M003-C one-shot native input assignment failure restores the old workspace", () => {
    const app = richWorkspace({pending:true});
    const before = transientState(app);
    const node = app.nodes.get("start");
    const descriptor = Object.getOwnPropertyDescriptor(app.context.Element.prototype, "value");
    let failed = false;
    Object.defineProperty(node, "value", {
        get() { return descriptor.get.call(this); },
        set(value) {
            if(!failed) { failed = true; throw new Error("controlled date assignment"); }
            descriptor.set.call(this, value);
        }
    });
    assert.throws(() => app.api.loadWorkspace(replacement()), /workspace precedente ripristinato/);
    assert.deepEqual(transientState(app), before);
    assert.equal(app.run("workspaceBlocked"), false);
});

test("M003-C opening balance render errors propagate through the strict commit path", () => {
    const app = richWorkspace({pending:true});
    const before = transientState(app);
    // Fail on the second opening render (inside calculate); its ordinary
    // rendering fallback must not absorb a transaction's presentation failure.
    app.run(`const originalOpening = renderOpeningBalance;
        let openingCalls = 0;
        renderOpeningBalance = function(strict) {
            if(++openingCalls === 2) {
                const target = $("openingBalanceRow").cells[2];
                let content = target.textContent;
                let failed = false;
                Object.defineProperty(target, "textContent", {
                    get() { return content; },
                    set(value) {
                        if(!failed) { failed = true; throw new Error("controlled opening"); }
                        content = value;
                    }
                });
            }
            return originalOpening(strict);
        };`);
    assert.throws(() => app.api.loadWorkspace(replacement()), /workspace precedente ripristinato/);
    assert.deepEqual(transientState(app), before);
});

test("M003-C explicit restore rendering failure preserves pending drafts and saved bytes", () => {
    const app = richWorkspace({pending:true, total:true});
    const saved = JSON.stringify(replacement());
    app.storage.set("giadaware.cashflow.v2", saved);
    const before = transientState(app);
    failOnce(app, "accountSelect", "replaceChildren");
    app.nodes.get("restore").onclick();
    assert.deepEqual(transientState(app), before);
    assert.equal(app.storage.get("giadaware.cashflow.v2"), saved);
    assert.match(app.nodes.get("storageStatus").textContent, /workspace precedente ripristinato/);
});

test("M003-C Smart Import session survives failed replacement and closes on successful replacement", () => {
    const app = application();
    app.api.loadWorkspace(documentV1());
    app.api.importText("Data;Descrizione;Importo\n01/12/2026;Ω;1,23");
    const before = transientState(app);
    failOnce(app, "calendar", "insertRow");
    assert.throws(() => app.api.loadWorkspace(replacement()), /workspace precedente ripristinato/);
    assert.deepEqual(transientState(app), before);
    assert.equal(app.nodes.get("smartImportDialog").open, true);
    app.api.loadWorkspace(replacement());
    assert.equal(app.run("smartImportSession"), null);
    assert.equal(app.nodes.get("smartImportDialog").open, false);
});

test("M003-C a late dialog close failure recovers its session and visible dialog", () => {
    const app = application();
    app.api.loadWorkspace(documentV1());
    app.api.importText("Data;Descrizione;Importo\n01/12/2026;Ω;1,23");
    const before = transientState(app);
    const dialog = app.nodes.get("smartImportDialog");
    const close = dialog.close;
    dialog.close = function() { close.call(this); throw new Error("controlled late close"); };
    assert.throws(() => app.api.loadWorkspace(replacement()), /workspace precedente ripristinato/);
    assert.deepEqual(transientState(app), before);
    assert.equal(dialog.open, true);
    // Native close events are queued. A recovered, reopened dialog must survive
    // that stale event as well (the stub otherwise calls onclose synchronously).
    dialog.onclose();
    assert.deepEqual(transientState(app), before);
});

test("M003-C invalid startup arithmetic leaves a coherent default and preserves saved bytes", () => {
    const saved = JSON.stringify(documentV2([documentV1({initial:max}), documentV1({initial:1})]));
    const app = application({saved});
    assert.equal(app.api.readWorkspace().accounts.length, 1);
    assert.equal(app.api.readData().initial, 0);
    assert.equal(app.run("lastResult.final"), 0);
    assert.equal(app.storage.get("giadaware.cashflow.v2"), saved);
    assert.match(app.nodes.get("storageStatus").textContent, /Overflow aritmetico/);
});

// M003-D: focused edition checks; the original 123 cases remain local regressions.
const webApplication = options => application({edition:"web", storageMode:"throw-property", ...options});
const assertNoWebEffects = app => assert.deepEqual(app.effects, effectCounts());

for(const edition of ["local", "web"]) {
    test(`M003-D ${edition} receives exactly the fixed build capabilities`, () => {
        const app = application({edition});
        assert.deepEqual(plain(app.run("CAPABILITIES")), editionConfigs[edition]);
    });
    test(`M003-D ${edition} capabilities cannot be changed or rebound`, () => {
        const app = application({edition});
        assert.equal(app.run("Object.isFrozen(CAPABILITIES)"), true);
        for(const statement of [
            'CAPABILITIES.edition = "local"', 'CAPABILITIES.plaintextStorage = true',
            'CAPABILITIES.plaintextExport = true', 'delete CAPABILITIES.edition',
            'CAPABILITIES = {}', 'Object.defineProperty(CAPABILITIES,"plaintextExport",{value:!CAPABILITIES.plaintextExport})'
        ]) assert.throws(() => app.run('"use strict"; ' + statement), /TypeError|constant variable/);
        assert.deepEqual(plain(app.run("CAPABILITIES")), editionConfigs[edition]);
    });
}

test("M003-D unknown, missing and malformed configurations fail before application effects", () => {
    for(const config of [null, {}, [], false, "web", {edition:"unknown",plaintextStorage:false,plaintextExport:false},
        {edition:"web"}, {...editionConfigs.web,plaintextStorage:true},
        {...editionConfigs.web,plaintextExport:true}, {...editionConfigs.local,plaintextStorage:false},
        {...editionConfigs.local,plaintextExport:false}, {...editionConfigs.web,plaintextExport:0},
        {...editionConfigs.web,extra:true}]) {
        const effects = effectCounts();
        assert.throws(() => application({config,effects}), /Configurazione edizione/);
        assert.deepEqual(effects, effectCounts());
    }
    for(const script of [source.replace("__EDITION_CONFIG__", "undefined"), source]) {
        const effects = effectCounts();
        assert.throws(() => application({edition:"unknown",effects,script}), /Configurazione edizione/);
        assert.deepEqual(effects, effectCounts());
    }
    assert.throws(() => application({script:source.replace("__EDITION_CONFIG__", "__MISSING_CONFIG__")}), /not defined/);
});

test("M003-D local startup reads the existing storage key and restores V1/V2", () => {
    for(const data of [documentV1({initial:123}), replacement()]) {
        const saved = JSON.stringify(data);
        const app = application({saved});
        assert.equal(app.api.serializeDocument(app.api.readWorkspace()), app.api.serializeDocument(data));
        assert.deepEqual(app.effects, {...effectCounts(),storageProperty:1,reads:1});
        assert.equal(app.storage.get("giadaware.cashflow.v2"), saved);
    }
});

test("M003-D local explicit Save and Restore retain key, canonical bytes and explicit semantics", () => {
    const app = application();
    app.api.importText(JSON.stringify(replacement()));
    assert.equal(app.effects.writes, 0);
    app.nodes.get("save").onclick();
    assert.equal(app.storage.get("giadaware.cashflow.v2"), app.api.serializeDocument(replacement()));
    app.api.loadWorkspace(documentV1());
    app.nodes.get("restore").onclick();
    assert.deepEqual(plain(app.api.readWorkspace()), replacement());
    assert.deepEqual(app.effects, {...effectCounts(),storageProperty:3,reads:2,writes:1});
});

for(const [id, type, extension] of [["download","application/json","json"], ["downloadCSV","text/csv;charset=utf-8","csv"]]) {
    test(`M003-D local ${extension} download still creates the expected output`, async () => {
        const app = application();
        app.api.loadWorkspace(replacement());
        app.nodes.get(id).onclick();
        assert.equal(app.downloads.length, 1);
        assert.equal(app.downloads[0].type, type);
        const expected = extension === "json" ? app.api.serializeDocument(replacement())
            : app.api.exportCSV(replacement().accounts[0].data);
        // Blob.text decodes the CSV UTF-8 BOM; the underlying download retains it.
        assert.equal(await app.downloads[0].text(), expected.replace(/^\uFEFF/, ""));
        assert.deepEqual(app.effects, {...effectCounts(),storageProperty:1,reads:1,blobs:1,urls:1,links:1,clicks:1});
    });
}

test("M003-D local unavailable storage retains startup and Save error guidance", () => {
    const app = application({storageMode:"throw-property"});
    assert.match(app.nodes.get("storageStatus").textContent, /Archivio locale non disponibile.*Usa i file JSON/);
    app.nodes.get("save").onclick();
    assert.match(app.nodes.get("storageStatus").textContent, /Salvataggio non riuscito.*Usa Esporta JSON/);
    app.nodes.get("restore").onclick();
    assert.match(app.nodes.get("storageStatus").textContent, /forbidden localStorage property/);
});

test("M003-D web startup never evaluates a throwing localStorage property", () => {
    const app = webApplication();
    assert.equal(app.api.readData().initial, 0);
    assert.match(app.nodes.get("storageStatus").textContent, /solo in memoria/);
    assertNoWebEffects(app);
});

test("M003-D web startup leaves preexisting storage untouched and uninspected", () => {
    const saved = JSON.stringify(replacement());
    const app = webApplication({saved,storageMode:"throw-methods"});
    app.storage.set("unrelated.synthetic", "unchanged");
    assert.equal(app.api.readData().initial, 0);
    assert.deepEqual([...app.storage], [["giadaware.cashflow.v2",saved],["unrelated.synthetic","unchanged"]]);
    assertNoWebEffects(app);
});

for(const id of ["save", "restore", "download", "downloadCSV"]) {
    test(`M003-D direct web ${id} invocation is blocked before storage or download effects`, () => {
        const app = webApplication({saved:JSON.stringify(replacement())});
        app.api.loadWorkspace(replacement());
        app.nodes.get("initial").value = "invalid pending draft";
        const before = transientState(app);
        // Re-enable controls to prove that UI state is not the operation boundary.
        app.nodes.get(id).disabled = false;
        app.nodes.get(id).hidden = false;
        app.nodes.get(id).onclick();
        assert.deepEqual(transientState(app), before);
        assert.equal(app.storage.get("giadaware.cashflow.v2"), JSON.stringify(replacement()));
        assert.equal(app.downloads.length, 0);
        assert.deepEqual(app.confirmations, []);
        assert.match(app.nodes.get("storageStatus").textContent, /memoria|non disponibile/);
        assertNoWebEffects(app);
    });
}

for(const version of [1,2]) {
    test(`M003-D web interactive file import supports V${version} without persistence`, async () => {
        const app = webApplication();
        const data = version === 1 ? documentV1({initial:123,events:[movement(-1)]}) : replacement();
        const text = JSON.stringify(data);
        app.nodes.get("file").files = [{size:Buffer.byteLength(text),text:async () => text}];
        await app.nodes.get("file").onchange();
        assert.equal(app.api.serializeDocument(app.api.readWorkspace()), app.api.serializeDocument(data));
        assert.match(app.nodes.get("storageStatus").textContent, /JSON importato.*solo in memoria/);
        assert.doesNotMatch(app.nodes.get("storageStatus").textContent, /Premi Salva/);
        assertNoWebEffects(app);
    });
}

for(const [format,text] of [
    ["CSV","Data;Descrizione;Importo\n01/12/2026;Ω;1,23"],
    ["TSV","Data\tDescrizione\tImporto\n01/12/2026\tΩ\t1,23"],
    ["Markdown","| Data | Descrizione | Importo |\n|---|---|---|\n|01/12/2026|Ω|1,23|"]
]) {
    test(`M003-D web ${format} Smart Import preview and confirmation remain available`, () => {
        const app = webApplication();
        app.api.loadWorkspace(documentV1());
        app.api.importText(text);
        assert.equal(app.nodes.get("smartImportDialog").open, true);
        assert.equal(app.nodes.get("smartImportConfirm").disabled, false);
        app.nodes.get("smartImportConfirm").onclick();
        assert.deepEqual(plain(app.api.readData().events), [movement(123,"Ω")]);
        assert.match(app.nodes.get("storageStatus").textContent, /movimenti importati.*solo in memoria/);
        assert.doesNotMatch(app.nodes.get("storageStatus").textContent, /Premi Salva/);
        assertNoWebEffects(app);
    });
}

test("M003-D web clipboard input uses shared validation without writing the clipboard", () => {
    const app = webApplication();
    app.dispatch("paste", {target:new app.context.Element(),
        clipboardData:{getData:() => JSON.stringify(replacement())},preventDefault() {}});
    assert.deepEqual(plain(app.api.readWorkspace()), replacement());
    assertNoWebEffects(app);
});

test("M003-D web individual/consolidated forecasts, slider and chart remain interactive", () => {
    const app = webApplication();
    app.api.loadWorkspace(replacement());
    assert.equal(app.run("lastResult.final"), 34444);
    app.slider.value = "123";
    app.slider.oninput();
    assert.equal(app.api.readData().daily, 123);
    const chart = app.nodes.get("chart");
    chart.onpointerdown({button:0,pointerId:1,clientX:45,clientY:20,preventDefault() {}});
    chart.onpointerup({pointerId:1});
    assert.equal(app.run("selectedDay"), date);
    assert.equal(app.nodes.get("dailyDetails").hidden, false);
    chart.onpointerdown({button:0,pointerId:2,clientX:45,clientY:20,preventDefault() {}});
    app.run("drag.centsPerPixel = 1");
    chart.onpointermove({pointerId:2,clientX:45,clientY:30});
    chart.onpointerup({pointerId:2});
    assert.equal(app.api.readData().daily, 133);
    app.nodes.get("toggleTotal").onclick();
    assert.equal(app.run("totalView"), true);
    assert.equal(app.run("lastResult.final"), 34444 - 133 + 765);
    assertNoWebEffects(app);
});

test("M003-D web account and movement management stay in memory", () => {
    const app = webApplication();
    app.api.loadWorkspace(documentV1());
    app.context.prompt = () => "Sintetico web";
    app.nodes.get("addAccount").onclick();
    assert.equal(app.api.readWorkspace().accounts.length, 2);
    app.context.prompt = () => "Rinominato";
    app.nodes.get("renameAccount").onclick();
    assert.equal(app.api.readWorkspace().accounts[1].name, "Rinominato");
    for(const [id,value] of [["eventDate",date],["eventLabel","Movimento"],["eventAmount","1,23"],["eventType","income"]])
        app.nodes.get(id).value = value;
    app.nodes.get("movementForm").onsubmit({preventDefault() {}});
    assert.equal(app.api.readData().events[0].amount, 123);
    app.api.editMovement(0);
    app.nodes.get("eventAmount").value = "2,34";
    app.nodes.get("movementForm").onsubmit({preventDefault() {}});
    assert.equal(app.api.readData().events[0].amount, 234);
    app.nodes.get("removeAccount").onclick();
    assert.equal(app.api.readWorkspace().accounts.length, 1);
    assert.deepEqual(app.alerts, []);
    assertNoWebEffects(app);
});

for(const [id,method] of [["accountSelect","replaceChildren"],["events","insertRow"],
    ["calendar","insertRow"],["chart","append"],["dailyDetails","replaceChildren"]]) {
    test(`M003-D web atomic replacement recovers ${id}.${method} failure`, () => {
        const app = richWorkspace({edition:"web",storageMode:"throw-property",pending:true,total:true});
        const before = transientState(app);
        failOnce(app,id,method);
        assert.throws(() => app.api.loadWorkspace(replacement()), /workspace precedente ripristinato/);
        assert.deepEqual(transientState(app), before);
        assert.equal(app.run("workspaceBlocked"), false);
        assertNoWebEffects(app);
    });
}

test("M003-D web invalid and cancelled imports preserve the complete workspace", () => {
    const app = richWorkspace({edition:"web",storageMode:"throw-property",total:true});
    const before = transientState(app);
    assert.throws(() => app.api.importText(JSON.stringify(documentV1({initial:max,events:[movement(1)]}))), /non valido in centesimi/);
    assert.deepEqual(app.confirmations, []);
    assert.deepEqual(transientState(app), before);
    app.context.confirm = () => false;
    app.api.importText(JSON.stringify(replacement()));
    assert.deepEqual(transientState(app), before);
    assertNoWebEffects(app);
});

test("M003-D web failed recovery preserves the model and blocks further operations", () => {
    const app = richWorkspace({edition:"web",storageMode:"throw-property",total:true});
    const before = transientState(app).model;
    app.nodes.get("calendar").insertRow = () => { throw new Error("controlled repeated failure"); };
    assert.throws(() => app.api.loadWorkspace(replacement()), /ripristino dell'interfaccia non riuscito/);
    assert.deepEqual(transientState(app).model, before);
    assert.equal(app.run("workspaceBlocked"), true);
    assert.throws(() => app.api.readWorkspace(), /ricarica/);
    for(const id of ["save","restore","download","downloadCSV"]) app.nodes.get(id).onclick();
    assertNoWebEffects(app);
});

test("M003-D editions share canonical numerical results, serialization and CSV helpers", () => {
    const local = application(), web = webApplication();
    for(const data of [replacement(), documentV2([documentV1({initial:max,daily:9007199254739993})]),
        documentV2([documentV1({initial:10000,events:[movement(-321),movement(99)]})])]) {
        local.api.loadWorkspace(data);
        web.api.loadWorkspace(data);
        assert.deepEqual(plain(web.run("lastResult")), plain(local.run("lastResult")));
        assert.equal(web.api.serializeDocument(web.api.readWorkspace()), local.api.serializeDocument(local.api.readWorkspace()));
        assert.equal(web.api.exportCSV(web.api.readData()), local.api.exportCSV(local.api.readData()));
        web.nodes.get("toggleTotal").onclick();
        local.nodes.get("toggleTotal").onclick();
        assert.deepEqual(plain(web.run("lastResult")), plain(local.run("lastResult")));
    }
    assertNoWebEffects(web);
});

for(const edition of ["local","web"]) {
    test(`M003-D ${edition} controls and guidance match the edition`, () => {
        const app = application({edition});
        for(const id of ["save","restore","download","downloadCSV"]) {
            assert.equal(!!app.nodes.get(id).disabled, edition === "web");
            assert.equal(!!app.nodes.get(id).hidden, edition === "web");
        }
        assert.equal(!!app.nodes.get("upload").disabled, false);
        if(edition === "web") {
            assert.match(app.nodes.get("editionIdentity").textContent, /Web sperimentale.*non pronta/);
            assert.match(app.nodes.get("storageInstructions").textContent, /memoria.*Ricaricando o chiudendo.*perdere/);
            assert.match(app.nodes.get("backupInstructions").textContent, /Persistenza nel browser.*download in chiaro JSON\/CSV non disponibili.*cifrata non ancora implementata/);
            for(const id of ["storageInstructions","backupInstructions","storageStatus"])
                assert.doesNotMatch(app.nodes.get(id).textContent, /[Pp]remi Salva|[Cc]onserva una copia JSON/);
        } else {
            assert.match(app.nodes.get("editionIdentity").textContent, /Locale/);
            // Static local copy is retained; the minimal DOM stub does not parse text nodes.
            assert.match(template, /id="storageInstructions">Puoi cambiare[\s\S]*?non premi Salva/);
            assert.match(template, /id="backupInstructions">I dati rimangono sul computer\.[\s\S]*?Conserva una copia JSON/);
            app.api.importText(JSON.stringify(replacement()));
            assert.match(app.nodes.get("storageStatus").textContent, /Premi Salva per conservarlo/);
        }
    });
}

test("M003-D both artifacts are deterministic, checked and execute the injected production configuration", () => {
    const dir = mkdtempSync(join(tmpdir(), "cashflow-editions-"));
    try {
        mkdirSync(join(dir,"core"));
        for(const file of ["build.py","CashFlow.template.html","core/cashflow.mjs","core/multi-account.mjs","core/document.mjs"])
            writeFileSync(join(dir,file), read("../" + file), "utf8");
        // Avoid subprocess pipe setup: restricted runners can reject it even when Python runs.
        const build = (...args) => execFileSync("python3",["-B",join(dir,"build.py"),...args],{stdio:"ignore"});
        build();
        const artifacts = ["local","web"].map(edition => readFileSync(join(dir,`CashFlow-${edition}.html`),"utf8"));
        build();
        build("--check");
        for(const [i,edition] of ["local","web"].entries()) {
            const path = join(dir,`CashFlow-${edition}.html`);
            assert.equal(readFileSync(path,"utf8"), artifacts[i]);
            assert.equal(read(`../CashFlow-${edition}.html`), artifacts[i]);
            const script = artifacts[i].match(/<script>([\s\S]*?)<\/script>/)[1];
            const app = application({script,storageMode:edition === "web" ? "throw-property" : "normal"});
            assert.deepEqual(plain(app.run("CAPABILITIES")), editionConfigs[edition]);
            if(edition === "web") assertNoWebEffects(app);
            writeFileSync(path, artifacts[i] + "\n", "utf8");
            const mismatch = spawnSync("python3",["-B",join(dir,"build.py"),"--check"],{stdio:"ignore"});
            assert.equal(mismatch.error, undefined);
            assert.equal(mismatch.status, 1);
            writeFileSync(path, artifacts[i], "utf8");
        }
    } finally { rmSync(dir,{recursive:true,force:true}); }
});

test("M003-D historical artifacts retain their pre-implementation SHA-256 fingerprints", () => {
    for(const [file,hash] of [
        ["CashFlow.html","6f035307c4d82994de8f48a3c1bfc850854c6d801a2ee4c1e8261b6554722be2"],
        ["CashFlow-0.2.html","8d27bbe79d2d4979befe1e2f893a908d10469934dc2ed8b6bef94705b22f967d"],
        ["CashFlow-0.3.html","71e0db5e5505e27bafdfecdb8d5f3d5f204987cd1bcb1c43be75ca0d836dfa78"]
    ]) assert.equal(createHash("sha256").update(readFileSync(new URL("../" + file,import.meta.url))).digest("hex"), hash);
});

test("M003-D source inspection finds no financial egress, added persistence or environment-derived capabilities", () => {
    // Static inspection plus VM tripwires are evidence about application code, not browser qualification.
    const production = [template,read("./cashflow.mjs"),read("./multi-account.mjs"),read("./document.mjs")].join("\n");
    assert.doesNotMatch(production, /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|Worker|SharedWorker|sessionStorage|indexedDB|serviceWorker|showSaveFilePicker)\b|\bcaches\s*\.|\bdocument\.cookie\b|\bnavigator\s*\.|\bclipboard\.(write|writeText)\b/);
    assert.doesNotMatch(production, /\blocation\s*\.|\bURLSearchParams\b|<\s*(script|img|iframe|link|audio|video)\b[^>]*\b(src|href)\s*=|<form\b[^>]*\baction\s*=/i);
    assert.equal((template.match(/localStorage/g) ?? []).length, 3);
    assert.equal((template.match(/new Blob\(/g) ?? []).length, 2);
    assert.equal((template.match(/URL\.createObjectURL\(/g) ?? []).length, 2);
});
