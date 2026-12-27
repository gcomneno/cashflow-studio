import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, webcrypto } from "node:crypto";
import { createContext, runInContext } from "node:vm";
import { encryptDocument, decryptDocument } from "./encrypted-document.mjs";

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
    blobs:0, urls:0, links:0, clicks:0, revocations:0, removals:0, forbidden:0});

function application({ saved, confirm = true, healthy = true, edition = "local",
    config = editionConfigs[edition], storageMode = "normal", effects = effectCounts(),
    script = generatedScripts[edition] ?? source, crypto = webcrypto } = {}) {
    const nodes = new Map();
    const listeners = new Map();
    class Element {
        constructor() {
            this.children = [];
            this.attributes = {};
            this.textContent = "";
            this.open = false;
            this.classList = { toggle() {} };
        }
        set id(value) { nodes.set(value, this); }
        set value(value) {
            value = String(value);
            // Model only the native sanitization relevant to this boundary.
            if(this.type === "date" && value.startsWith("0000-")) value = "";
            if(this.type === "text" || this.type === "password") value = value.replace(/[\r\n]/g, "");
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
        remove() {
            effects.removals++;
            context.document.body.children = context.document.body.children.filter(child => child !== this);
        }
        showModal() { this.open = true; }
        close() { this.open = false; this.onclose?.(); }
        setPointerCapture(pointer) { (this.capturedPointers ??= new Set()).add(pointer); }
        releasePointerCapture(pointer) {
            this.captureReleases = (this.captureReleases ?? 0) + 1;
            this.capturedPointers?.delete(pointer);
        }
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
    for(const id of ["documentPassword", "documentPasswordConfirmation"]) nodes.get(id).type = "password";
    const slider = nodes.get("budgetSlider");
    const sliderHTML = template.match(/<input id="budgetSlider"[^>]+>/)[0];
    for (const [, key, value] of sliderHTML.matchAll(/(min|max|step|value)="([^"]+)"/g))
        slider[key] = value;

    const storage = new Map();
    if(saved !== undefined) storage.set("giadaware.cashflow.v2", saved);
    const alerts = [];
    const logs = [];
    const confirmations = [];
    const downloads = [];
    const downloadLinks = [];
    const context = createContext({
        crypto, TextEncoder, TextDecoder, atob, btoa,
        console:Object.fromEntries(["log","info","warn","error","debug","trace","dir","table","assert"]
            .map(method => [method,(...args) => logs.push({method,args})])),
        document: {
            body: new Element(),
            getElementById: id => nodes.get(id),
            createElement: tagName => {
                if(tagName === "a") effects.links++;
                const element = new Element();
                element.tagName = tagName;
                if(tagName === "a") downloadLinks.push(element);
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
            revokeObjectURL() { effects.revocations++; }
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
        if(typeof storageMode === "function") storageMode();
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
    return { api, nodes, run, storage, alerts, logs, downloads, downloadLinks, slider, confirmations, dispatch, context, effects };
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
        const before = afterGestureInvalidation(transientState(app));
        const input = candidate();
        assert.throws(() => app.api.importText(typeof input === "string" ? input : JSON.stringify(input)));
        assert.deepEqual(app.confirmations, []);
        assert.deepEqual(transientState(app), before);
        assert.equal(app.storage.size, 0);
    });
}

test("M003-C cancelled JSON replacement preserves financial state and drafts and ends graph gestures", () => {
    const app = richWorkspace({total:true});
    app.context.confirm = message => { app.confirmations.push(message); return false; };
    const before = afterGestureInvalidation(transientState(app));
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
    const before = afterGestureInvalidation(transientState(app));
    const faultCalls = failOnce(app, "calendar", "insertRow");
    app.nodes.get("file").files = [{size:100, text:async () => JSON.stringify(replacement())}];
    await app.nodes.get("file").onchange();
    assert.ok(faultCalls() >= 2,"fault consumed and recovery rendering reached");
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
    app.context.confirm = message => { app.confirmations.push(message); return false; };
    const before = afterGestureInvalidation(transientState(app));
    app.nodes.get("restore").onclick();
    assert.equal(app.confirmations.length,1);
    assert.deepEqual(transientState(app), before);
});

test("M003-C invalid explicit restore is prepared before confirmation and does not write storage", () => {
    const app = richWorkspace({pending:true});
    const invalid = JSON.stringify(documentV2([documentV1(), documentV1({initial:max, events:[movement(1)]})]));
    app.storage.set("giadaware.cashflow.v2", invalid);
    const before = afterGestureInvalidation(transientState(app));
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
    const before = afterGestureInvalidation(transientState(app));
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
    const before = afterGestureInvalidation(transientState(app));
    const faultCalls = failOnce(app, "accountSelect", "replaceChildren");
    app.nodes.get("restore").onclick();
    assert.ok(faultCalls() >= 2,"fault consumed and recovery rendering reached");
    assert.deepEqual(transientState(app), before);
    assert.equal(app.storage.get("giadaware.cashflow.v2"), saved);
    assert.match(app.nodes.get("storageStatus").textContent, /workspace precedente ripristinato/);
});

test("M003-C Smart Import session survives failed replacement and closes on successful replacement", () => {
    const app = application();
    app.api.loadWorkspace(documentV1());
    app.api.importText("Data;Descrizione;Importo\n01/12/2026;Ω;1,23");
    const before = transientState(app);
    const faultCalls = failOnce(app, "calendar", "insertRow");
    assert.throws(() => app.api.loadWorkspace(replacement()), /workspace precedente ripristinato/);
    assert.ok(faultCalls() >= 2,"fault consumed and recovery rendering reached");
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
    assert.throws(
        () => app.api.normalizeDocument(JSON.parse(saved)),
        /Overflow aritmetico/
    );
    assert.equal(
        app.nodes.get("storageStatus").textContent,
        "Archivio locale non disponibile o non valido. Usa i file JSON."
    );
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
        assert.deepEqual(app.effects, {...effectCounts(),storageProperty:1,reads:1,blobs:1,urls:1,links:1,clicks:1,revocations:1,removals:1});
    });
}

test("M003-D local unavailable storage retains startup and Save error guidance", () => {
    const app = application({storageMode:"throw-property"});
    assert.match(app.nodes.get("storageStatus").textContent, /Archivio locale non disponibile.*Usa i file JSON/);
    app.nodes.get("save").onclick();
    assert.match(app.nodes.get("storageStatus").textContent, /Salvataggio non riuscito.*Usa Esporta JSON/);
    app.nodes.get("restore").onclick();
    assert.match(app.nodes.get("storageStatus").textContent, /Ripristino non riuscito.*non disponibile/);
    assert.doesNotMatch(app.nodes.get("storageStatus").textContent, /forbidden localStorage property/);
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
        const faultCalls = failOnce(app,id,method);
        assert.throws(() => app.api.loadWorkspace(replacement()), /workspace precedente ripristinato/);
        assert.ok(faultCalls() >= 2,"fault consumed and recovery rendering reached");
        assert.deepEqual(transientState(app), before);
        assert.equal(app.run("workspaceBlocked"), false);
        assertNoWebEffects(app);
    });
}

test("M003-D web invalid and cancelled imports preserve the complete workspace", () => {
    const app = richWorkspace({edition:"web",storageMode:"throw-property",total:true});
    const before = afterGestureInvalidation(transientState(app));
    assert.throws(() => app.api.importText(JSON.stringify(documentV1({initial:max,events:[movement(1)]}))), /non valido in centesimi/);
    assert.deepEqual(app.confirmations, []);
    assert.deepEqual(transientState(app), before);
    app.context.confirm = message => { app.confirmations.push(message); return false; };
    app.api.importText(JSON.stringify(replacement()));
    assert.equal(app.confirmations.length,1);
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
            assert.match(app.nodes.get("backupInstructions").textContent, /Persistenza nel browser.*download in chiaro JSON\/CSV non disponibili.*Usa Salva cifrato.*nessun salvataggio automatico/);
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
        for(const file of ["build.py","CashFlow.template.html","core/cashflow.mjs","core/multi-account.mjs","core/document.mjs","core/encrypted-document.mjs"])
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
    const production = [template,read("./cashflow.mjs"),read("./multi-account.mjs"),read("./document.mjs"),read("./encrypted-document.mjs")].join("\n");
    assert.doesNotMatch(production, /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|Worker|SharedWorker|sessionStorage|indexedDB|serviceWorker|showSaveFilePicker)\b|\bcaches\s*\.|\bdocument\.cookie\b|\bnavigator\s*\.|\bclipboard\.(write|writeText)\b/);
    assert.doesNotMatch(production, /\blocation\s*\.|\bURLSearchParams\b|<\s*(script|img|iframe|link|audio|video)\b[^>]*\b(src|href)\s*=|<form\b[^>]*\baction\s*=/i);
    assert.equal((template.match(/localStorage/g) ?? []).length, 3);
    assert.equal((template.match(/new Blob\(/g) ?? []).length, 1);
    assert.equal((template.match(/URL\.createObjectURL\(/g) ?? []).length, 1);
});

// M004-D: production script, real native crypto and controlled async boundaries.
const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes,no) => { resolve = yes; reject = no; });
    return {promise,resolve,reject};
};
const turn = () => new Promise(resolve => setImmediate(resolve));
const syntheticPassword = "  Sintetica\tΩ e\u0301  ";
let encryptedFixture;
const envelopeFixture = () => encryptedFixture ??= encryptDocument(replacement(), syntheticPassword);
function encryptedFile(text, override = {}) {
    const bytes = new TextEncoder().encode(text);
    return {size:bytes.byteLength, slice(start,end) {
        return {arrayBuffer:async () => bytes.slice(start,end).buffer};
    }, ...override};
}
function startEncryptedImport(app, text, file = encryptedFile(text)) {
    app.nodes.get("encryptedFile").files = [file];
    return app.nodes.get("encryptedFile").onchange();
}
function submitPassword(app, password = syntheticPassword, confirmation = password) {
    app.nodes.get("documentPassword").value = password;
    app.nodes.get("documentPasswordConfirmation").value = confirmation;
    app.nodes.get("passwordForm").onsubmit({preventDefault() {}});
}
function assertPasswordCleared(app) {
    for(const id of ["documentPassword", "documentPasswordConfirmation"])
        assert.equal(app.nodes.get(id).value, "");
    assert.equal(app.nodes.get("passwordDialog").open, false);
}
function assertUnlocked(app) {
    assert.equal(app.run("activeDocumentOperation"), null);
    assert.equal(app.nodes.get("workspaceControls").inert, false);
    assert.equal(app.nodes.get("cancelOperation").hidden, true);
}
function controlledNative(method, replacementResult) {
    const gate = deferred(), entered = deferred();
    const calls = {importKey:0,deriveKey:0,encrypt:0,decrypt:0};
    const completed = {...calls};
    const subtle = Object.fromEntries(Object.keys(calls).map(name => [name, async (...args) => {
        calls[name]++;
        if(name === method) {
            entered.resolve();
            await gate.promise;
            if(replacementResult) return replacementResult();
        }
        const result = await webcrypto.subtle[name](...args);
        completed[name]++;
        return result;
    }]));
    return {crypto:{getRandomValues:webcrypto.getRandomValues.bind(webcrypto),subtle}, gate,entered,calls,completed};
}
const encryptedApp = (edition, options = {}) => application({edition,
    storageMode:edition === "web" ? "throw-property" : "normal", ...options});
function noNewPersistence(app, before) {
    for(const key of ["storageProperty","reads","writes","deletes","forbidden"])
        assert.equal(app.effects[key], before[key], key);
}

// M004-E2-R1: authenticated hostile plaintext and observable transaction paths.
const encryptedMessages = {
    decrypt:"Apertura cifrata non riuscita: password errata, decifratura non riuscita o documento finanziario non valido.",
    prepare:"Apertura cifrata non riuscita: documento finanziario decifrato non utilizzabile.",
    blockedImport:"Apertura cifrata non riuscita: interfaccia bloccata. Ricarica la pagina.",
    transaction:"Apertura cifrata non riuscita: sostituzione o ripristino dell'interfaccia non riuscito.",
    passwordExport:"Salvataggio cifrato non riuscito: richiesta della password non disponibile."
};
function afterGestureInvalidation(state) {
    return {...state,model:{...state.model,drag:null,chartPress:null}};
}
function observeTransaction(app) {
    const trips = {prepared:0,commits:0,rollbackRenders:0,confirmations:0,accepted:0,renderCalls:0,faults:0};
    app.context.transactionTrips = trips;
    app.run(`{
        const previousAccounts = accounts;
        const prepare = prepareDocument, commit = commitPreparedDocument, render = renderAccounts;
        prepareDocument = function(...args) {
            const result = prepare(...args);
            transactionTrips.prepared++;
            return result;
        };
        commitPreparedDocument = function(...args) {
            transactionTrips.commits++;
            return commit(...args);
        };
        renderAccounts = function(...args) {
            if(transactionTrips.commits && accounts === previousAccounts) transactionTrips.rollbackRenders++;
            return render(...args);
        };
    }`);
    return trips;
}
const authenticatedFixtures = new Map();
function authenticatedText(text) {
    if(!authenticatedFixtures.has(text)) authenticatedFixtures.set(text,(async () => {
        // Independent native construction accepts arbitrary synthetic plaintext.
        // Fixed salt/IV are test fixtures only; production entropy is untouched.
        const salt = new Uint8Array(16).fill(1), iv = new Uint8Array(12).fill(2);
        const b64 = bytes => Buffer.from(bytes).toString("base64url");
        const envelope = {format:"cashflow-encrypted",version:1,suite:"PBKDF2-SHA256-A256GCM",
            iterations:600000,salt:b64(salt),iv:b64(iv)};
        const raw = await webcrypto.subtle.importKey("raw",new TextEncoder().encode(syntheticPassword),
            "PBKDF2",false,["deriveKey"]);
        const key = await webcrypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",iterations:600000,salt},
            raw,{name:"AES-GCM",length:256},false,["encrypt"]);
        const additionalData = new TextEncoder().encode(JSON.stringify([
            envelope.format,1,envelope.suite,600000,envelope.salt,envelope.iv]));
        envelope.ciphertext = b64(await webcrypto.subtle.encrypt({name:"AES-GCM",iv,additionalData,tagLength:128},
            key,new TextEncoder().encode(text)));
        return JSON.stringify(envelope);
    })());
    return authenticatedFixtures.get(text);
}
const sensitiveMarker = "SYNTHETIC_PRIVATE_BALANCE=12345";
function assertNoSecret(app) {
    for(const node of app.nodes.values()) assert.doesNotMatch(String(node.textContent),/SYNTHETIC_/);
    for(const message of app.alerts) assert.doesNotMatch(String(message),/SYNTHETIC_/);
    assert.deepEqual(app.logs,[],"console tripwire: no encrypted exception is logged");
}

for(const edition of ["local","web"]) {
    const label = name => `M004-D ${edition} ${name}`;
    test(label("encrypted controls and dedicated file input are available"), () => {
        const app = encryptedApp(edition);
        for(const id of ["openEncrypted","saveEncrypted"]) assert.equal(app.nodes.get(id).disabled, false);
        assert.match(template, /id="encryptedFile" type="file" accept="\.cashflow\.enc"/);
        assert.equal((template.match(/<dialog id="passwordDialog"/g) ?? []).length, 1);
        assert.match(app.nodes.get("encryptionStatus").textContent, /nativa disponibile/);
        assert.doesNotMatch(template.match(/<input id="documentPassword"[^>]+>/)[0], /maxlength/);
    });
    test(label("unavailable native capability disables encryption and preserves simulation"), async () => {
        const unavailable = encryptedApp(edition,{crypto:null});
        const before = {...unavailable.effects};
        for(const id of ["openEncrypted","saveEncrypted"]) {
            assert.equal(unavailable.nodes.get(id).disabled, true);
            unavailable.nodes.get(id).disabled = false;
            await unavailable.nodes.get(id).onclick();
        }
        unavailable.nodes.get("encryptedFile").files = [encryptedFile("bad")];
        await unavailable.nodes.get("encryptedFile").onchange();
        assert.equal(unavailable.run("activeDocumentOperation"), null);
        assert.equal(!!unavailable.nodes.get("passwordDialog").open, false);
        assert.match(unavailable.nodes.get("encryptionStatus").textContent, /contesto sicuro.*Web Crypto.*simulazione/);
        unavailable.api.loadWorkspace(documentV1({initial:10000}));
        unavailable.slider.value = "10";
        unavailable.slider.oninput();
        assert.equal(unavailable.api.readData().daily, 10);
        assert.equal(unavailable.downloads.length, 0);
        noNewPersistence(unavailable,before);
    });
    test(label("confirmation mismatch cancels and clears both fields without crypto or Blob"), async () => {
        const native = controlledNative("deriveKey");
        const app = encryptedApp(edition,{crypto:native.crypto});
        const task = app.nodes.get("saveEncrypted").onclick();
        submitPassword(app,"a","b");
        await task;
        assert.match(app.nodes.get("operationStatus").textContent, /non corrispondenti/);
        assertPasswordCleared(app);
        assertUnlocked(app);
        assert.equal(native.calls.deriveKey, 0);
        assert.equal(app.effects.blobs, 0);
    });
    test(label("exact whitespace and Unicode password survive export and import without persistence"), async () => {
        const app = encryptedApp(edition);
        app.api.loadWorkspace(replacement());
        const before = {...app.effects};
        const task = app.nodes.get("saveEncrypted").onclick();
        submitPassword(app);
        assertPasswordCleared(app);
        await task;
        assert.equal(app.downloads.length, 1);
        const blob = app.downloads[0];
        assert.equal(blob.type, "application/vnd.cashflow.encrypted+json");
        assert.equal(app.downloadLinks[0].download, "document.cashflow.enc");
        const text = await blob.text();
        assert.deepEqual(await decryptDocument(text,syntheticPassword), replacement());
        let rejected = false;
        try { await decryptDocument(text,syntheticPassword.trim()); } catch { rejected = true; }
        assert.equal(rejected,true);
        assert.equal(app.effects.revocations, 1);
        assert.equal(app.effects.removals, 1);
        assert.deepEqual(app.context.document.body.children, []);
        assert.match(app.nodes.get("operationStatus").textContent, /Download cifrato avviato/);
        assert.doesNotMatch(text, /Conto|Sintetico|accounts/);
        noNewPersistence(app,before);
        assertUnlocked(app);
    });
    for(const password of ["", "x".repeat(1025), "\ud800"]) {
        test(label(`invalid password ${password.length} exits cleanly`), async () => {
            const app = encryptedApp(edition);
            const task = app.nodes.get("saveEncrypted").onclick();
            submitPassword(app,password);
            await task;
            assert.match(app.nodes.get("operationStatus").textContent, /non riuscito/);
            assertPasswordCleared(app);
            assertUnlocked(app);
            assert.equal(app.effects.blobs,0);
        });
    }
    test(label("multiline paste is rejected whole before native single-line sanitization"), async () => {
        const app = encryptedApp(edition);
        const task = app.nodes.get("saveEncrypted").onclick();
        let prevented = 0;
        app.nodes.get("documentPassword").onpaste({clipboardData:{getData:() => "a\r\nb"},preventDefault() { prevented++; }});
        await task;
        assert.equal(prevented,1);
        assert.match(app.nodes.get("operationStatus").textContent, /più righe rifiutata per intero/);
        assertPasswordCleared(app);
        assertUnlocked(app);
        assert.equal(app.effects.blobs,0);
    });
    for(const [name,text] of [["malformed","{}"],["BOM","\ufeff{}"],["noncanonical",null],["unsupported", "{\"format\":\"unknown\"}"]]) {
        test(label(`${name} envelope is rejected before password or derivation`), async () => {
            const native = controlledNative("deriveKey");
            const app = encryptedApp(edition,{crypto:native.crypto});
            const previous = transientState(app);
            await startEncryptedImport(app,text ?? (await envelopeFixture())+"\n");
            assert.equal(!!app.nodes.get("passwordDialog").open,false);
            assert.equal(native.calls.deriveKey,0);
            assert.deepEqual(transientState(app),previous);
            assert.match(app.nodes.get("operationStatus").textContent,/non riuscita/);
            assertUnlocked(app);
        });
    }
    test(label("invalid UTF-8 is rejected without opening password dialog"), async () => {
        const app = encryptedApp(edition);
        await startEncryptedImport(app,"",{size:1,slice:() => ({arrayBuffer:async () => Uint8Array.of(255).buffer})});
        assert.equal(!!app.nodes.get("passwordDialog").open,false);
        assert.match(app.nodes.get("operationStatus").textContent,/non riuscita/);
        assertUnlocked(app);
    });
    test(label("oversized envelope is rejected before read or password acquisition"), async () => {
        const app = encryptedApp(edition);
        let reads = 0;
        await startEncryptedImport(app,"",{size:6_666_856,slice() { reads++; throw new Error("must not read"); }});
        assert.equal(reads,0);
        assert.equal(!!app.nodes.get("passwordDialog").open,false);
        assert.match(app.nodes.get("operationStatus").textContent,/troppo grande/);
        assertUnlocked(app);
    });
    test(label("bounded file read enforces exact returned byte count"), async () => {
        const app = encryptedApp(edition);
        let bounds;
        await startEncryptedImport(app,"",{size:20,slice(start,end) {
            bounds = [start,end];
            return {arrayBuffer:async () => new ArrayBuffer(21)};
        }});
        assert.deepEqual(bounds,[0,6_666_855]);
        assert.equal(!!app.nodes.get("passwordDialog").open,false);
        assert.equal(app.nodes.get("operationStatus").textContent,"Apertura cifrata non riuscita: dimensione del file cifrato non valida.");
    });
    test(label("authenticated import commits transactionally only after replacement confirmation"), async () => {
        const app = encryptedApp(edition);
        app.api.loadWorkspace(documentV1({initial:123}));
        const before = {...app.effects};
        const task = startEncryptedImport(app,await envelopeFixture());
        await turn();
        assert.equal(app.nodes.get("passwordDialog").open,true);
        assert.equal(app.nodes.get("passwordConfirmationLabel").hidden,true);
        assert.equal(app.confirmations.length,0);
        submitPassword(app);
        await task;
        assert.deepEqual(plain(app.api.readWorkspace()),replacement());
        assert.equal(app.confirmations.length,1);
        assert.match(app.confirmations[0],/sostituer|sostituire/);
        assert.match(app.nodes.get("operationStatus").textContent,/ouvert|aperto/);
        assertPasswordCleared(app);
        assertUnlocked(app);
        noNewPersistence(app,before);
        assert.equal(app.effects.blobs,0);
    });
    for(const failure of ["wrong password","authentication","invalid document","declined confirmation","render failure","persistent render failure"]) {
        test(label(`${failure} preserves previous model and pending drafts`), async () => {
            const native = controlledNative("observe only");
            const app = richWorkspace({edition,storageMode:edition === "web" ? "throw-property" : "normal",
                pending:true,total:true,crypto:native.crypto});
            const before = afterGestureInvalidation(transientState(app)), effects = {...app.effects};
            const trips = observeTransaction(app);
            let text = failure === "invalid document"
                ? await authenticatedText('{"version":3}') : await envelopeFixture();
            if(failure === "authentication") {
                const e = JSON.parse(text);
                e.ciphertext = (e.ciphertext[0] === "A" ? "B" : "A")+e.ciphertext.slice(1);
                text = JSON.stringify(e);
            }
            app.context.confirm = message => {
                app.confirmations.push(message);
                trips.confirmations++;
                const accepted = failure !== "declined confirmation";
                trips.accepted += Number(accepted);
                return accepted;
            };
            if(failure.includes("render failure")) {
                const calendar = app.nodes.get("calendar"), insert = calendar.insertRow;
                calendar.insertRow = function(...args) {
                    trips.renderCalls++;
                    if(failure === "persistent render failure" || trips.faults === 0) {
                        trips.faults++;
                        throw new Error("controlled rendering fault");
                    }
                    return insert.apply(this,args);
                };
            }
            const task = startEncryptedImport(app,text);
            await turn();
            assert.equal(app.nodes.get("passwordDialog").open,true);
            submitPassword(app,failure === "wrong password" ? "incorrect synthetic" : syntheticPassword);
            await task;
            assert.equal(native.calls.decrypt,1,"native decryption reached");
            assert.equal(native.completed.decrypt,["wrong password","authentication"].includes(failure) ? 0 : 1,
                "successful native authentication");
            const reachedConfirmation = ["declined confirmation","render failure","persistent render failure"].includes(failure);
            assert.equal(trips.prepared,Number(reachedConfirmation),"preparation completed");
            assert.equal(trips.confirmations,Number(reachedConfirmation),"replacement confirmation reached");
            assert.equal(app.confirmations.length,trips.confirmations);
            assert.equal(trips.accepted,Number(failure.includes("render failure")),"confirmation decision");
            assert.equal(trips.commits,Number(failure.includes("render failure")),"commit entered");
            assert.equal(trips.rollbackRenders,Number(failure.includes("render failure")),"actual rollback rendering");
            assert.equal(trips.faults,failure === "persistent render failure" ? 2 : Number(failure === "render failure"),
                "intended rendering faults consumed");
            assert.deepEqual(transientState(app).model,before.model);
            if(failure !== "persistent render failure") {
                assert.deepEqual(transientState(app),before);
                assertUnlocked(app);
            } else {
                assert.equal(app.run("workspaceBlocked"),true);
                assert.equal(app.context.document.body.inert,true);
                assert.equal(app.nodes.get("workspaceControls").inert,true);
                assert.equal(app.run("activeDocumentOperation"),null);
            }
            assert.equal(app.nodes.get("operationStatus").textContent,
                failure === "declined confirmation" ? "Sostituzione annullata."
                : failure === "persistent render failure" ? encryptedMessages.blockedImport
                : failure.includes("render failure") ? encryptedMessages.transaction : encryptedMessages.decrypt);
            assertPasswordCleared(app);
            noNewPersistence(app,effects);
            assert.equal(app.effects.blobs,0);
        });
    }
    test(label("export captures detached snapshot before password await"), async () => {
        const app = encryptedApp(edition);
        app.api.loadWorkspace(replacement());
        const task = app.nodes.get("saveEncrypted").onclick();
        // Hostile direct mutation proves detachment; normal UI handlers are blocked.
        app.run('accounts[1].name = "Changed after capture"; accounts[1].data.events.push({date:"2026-12-01",label:"Late",amount:1});');
        submitPassword(app);
        await task;
        assert.deepEqual(await decryptDocument(await app.downloads[0].text(),syntheticPassword),replacement());
        assertUnlocked(app);
    });
    test(label("export refuses pending availability and blocked workspace before dialog"), async () => {
        const app = encryptedApp(edition);
        app.nodes.get("initial").value = "pending";
        await app.nodes.get("saveEncrypted").onclick();
        assert.equal(!!app.nodes.get("passwordDialog").open,false);
        assert.equal(app.effects.blobs,0);
        assert.match(app.nodes.get("operationStatus").textContent,/Aggiorna disponibilità/);
        assertUnlocked(app);
        app.run("workspaceBlocked = true; document.body.inert = true");
        await app.nodes.get("saveEncrypted").onclick();
        assert.equal(app.context.document.body.inert,true);
        assert.equal(app.effects.blobs,0);
    });
    test(label("native failure after positive capability check is controlled with no fallback"), async () => {
        const native = controlledNative("deriveKey");
        const app = encryptedApp(edition,{crypto:native.crypto});
        const before = {...app.effects};
        const task = app.nodes.get("saveEncrypted").onclick();
        submitPassword(app);
        await native.entered.promise;
        native.gate.reject(new Error("controlled native rejection"));
        await task;
        assert.match(app.nodes.get("operationStatus").textContent,/non riuscito/);
        assert.equal(app.effects.blobs,0);
        assertPasswordCleared(app);
        assertUnlocked(app);
        noNewPersistence(app,before);
    });
    for(const cancel of ["button","Escape","dialog close","native dialog cancel"]) {
        test(label(`cancellation by ${cancel} during password acquisition clears and unlocks`), async () => {
            const app = encryptedApp(edition);
            const task = app.nodes.get("saveEncrypted").onclick();
            app.nodes.get("documentPassword").value = "secret";
            app.nodes.get("documentPasswordConfirmation").value = "secret";
            if(cancel === "button") app.nodes.get("passwordCancel").onclick();
            if(cancel === "Escape") app.dispatch("keydown",{key:"Escape",preventDefault() {}});
            if(cancel === "dialog close") app.nodes.get("passwordDialog").close();
            if(cancel === "native dialog cancel") app.nodes.get("passwordDialog").oncancel({preventDefault() {}});
            await task;
            assert.match(app.nodes.get("operationStatus").textContent,/annullata/);
            assertPasswordCleared(app);
            assertUnlocked(app);
            assert.equal(app.effects.blobs,0);
        });
    }
    for(const importing of [false,true]) {
        test(label(`cancellation during ${importing ? "decryption" : "encryption"} derivation retains slot and suppresses completion`), async () => {
            const native = controlledNative("deriveKey");
            const app = encryptedApp(edition,{crypto:native.crypto});
            const before = transientState(app), effects = {...app.effects};
            const task = importing ? startEncryptedImport(app,await envelopeFixture()) : app.nodes.get("saveEncrypted").onclick();
            if(importing) await turn();
            submitPassword(app);
            await native.entered.promise;
            const owner = app.run("activeDocumentOperation");
            app.nodes.get("cancelOperation").onclick();
            assert.equal(app.run("activeDocumentOperation"),owner);
            assert.equal(app.nodes.get("workspaceControls").inert,true);
            const cancelledStatus = app.nodes.get("operationStatus").textContent;
            await app.nodes.get("saveEncrypted").onclick();
            assert.equal(app.run("activeDocumentOperation"),owner);
            native.gate.resolve();
            await task;
            assert.equal(app.nodes.get("operationStatus").textContent,cancelledStatus);
            assert.deepEqual(transientState(app),before);
            assert.equal(app.effects.blobs,0);
            assert.equal(app.confirmations.length,0);
            assertPasswordCleared(app);
            assertUnlocked(app);
            noNewPersistence(app,effects);
        });
    }
    for(const encrypted of [true,false]) {
        test(label(`cancellation during ${encrypted ? "encrypted" : "plaintext"} file read prevents stale replacement`), async () => {
            const app = encryptedApp(edition);
            const gate = deferred();
            const previous = transientState(app);
            let task;
            if(encrypted) task = startEncryptedImport(app,"",{size:1,slice:() => ({arrayBuffer:() => gate.promise})});
            else {
                app.nodes.get("file").files = [{size:1,text:() => gate.promise}];
                task = app.nodes.get("file").onchange();
            }
            app.nodes.get("cancelOperation").onclick();
            const owner = app.run("activeDocumentOperation");
            app.nodes.get("openEncrypted").onclick();
            assert.equal(app.run("activeDocumentOperation"),owner);
            gate.resolve(encrypted ? new Uint8Array([0]).buffer : JSON.stringify(replacement()));
            await task;
            assert.deepEqual(transientState(app),previous);
            assert.equal(!!app.nodes.get("passwordDialog").open,false);
            assert.equal(app.confirmations.length,0);
            assert.equal(app.effects.blobs,0);
            assertUnlocked(app);
            // A later operation is unaffected by the settled cancelled file read.
            const next = app.nodes.get("saveEncrypted").onclick();
            submitPassword(app);
            await next;
            assert.equal(app.downloads.length,1);
        });
    }
    test(label("single slot rejects concurrent imports, exports and every conflicting mutation handler"), async () => {
        const app = richWorkspace({edition,storageMode:edition === "web" ? "throw-property" : "normal",pending:false,total:false});
        app.api.importText("Data;Descrizione;Importo\n01/12/2026;Synthetic;1,00");
        const before = transientState(app), effects = {...app.effects};
        const task = app.nodes.get("saveEncrypted").onclick();
        const owner = app.run("activeDocumentOperation");
        assert.equal(app.nodes.get("workspaceControls").inert,true);
        assert.equal(app.nodes.get("smartImportDialog").inert,true);
        for(const id of ["addAccount","renameAccount","removeAccount","toggleTotal","applyAvailability","useBudget","cancelEdit",
            "save","restore","download","downloadCSV","upload","openEncrypted","smartImportConfirm","smartImportCancel"])
            app.nodes.get(id).onclick();
        app.nodes.get("accountSelect").onchange();
        app.nodes.get("movementForm").onsubmit({preventDefault() {}});
        app.slider.oninput();
        for(const type of ["onpointerdown","onpointermove","onpointerup","onpointercancel","onlostpointercapture"])
            app.nodes.get("chart")[type]({button:0,pointerId:1,clientX:45,clientY:20,preventDefault() {}});
        // Already-created dynamic movement controls must also guard entry.
        const actionCell = app.nodes.get("events").children[1]?.children[3];
        for(const button of actionCell?.children ?? []) button.onclick();
        for(const id of ["smartDateColumn","smartLabelColumn","smartAmountColumn","smartStateColumn"])
            app.nodes.get(id).onchange();
        let reads = 0;
        app.nodes.get("file").files = [{size:10,text() { reads++; return Promise.resolve("{}"); }}];
        app.nodes.get("encryptedFile").files = [{size:10,slice() { reads++; throw new Error("forbidden read"); }}];
        await app.nodes.get("file").onchange();
        await app.nodes.get("encryptedFile").onchange();
        await app.nodes.get("saveEncrypted").onclick();
        app.dispatch("paste",{target:new app.context.Element(),clipboardData:{getData:() => JSON.stringify(replacement())},preventDefault() {}});
        assert.throws(() => app.api.importText(JSON.stringify(replacement())),/non disponibile/);
        assert.throws(() => app.api.loadWorkspace(replacement()),/operazione documento/);
        assert.equal(reads,0);
        assert.deepEqual(transientState(app),before);
        assert.equal(app.run("activeDocumentOperation"),owner);
        assert.deepEqual(app.effects,effects);
        app.nodes.get("passwordCancel").onclick();
        await task;
        assertUnlocked(app);
    });
    test(label("duplicate password submissions cause exactly one native derivation and download"), async () => {
        const native = controlledNative("deriveKey");
        const app = encryptedApp(edition,{crypto:native.crypto});
        const task = app.nodes.get("saveEncrypted").onclick();
        submitPassword(app);
        submitPassword(app,"second submission");
        await native.entered.promise;
        native.gate.resolve();
        await task;
        assert.equal(native.calls.deriveKey,1);
        assert.equal(app.effects.blobs,1);
        assertPasswordCleared(app);
    });
    test(label("file chooser reserves slot before asynchronous file acquisition and supports cancel"), async () => {
        const app = encryptedApp(edition);
        app.nodes.get("upload").onclick();
        const owner = app.run("activeDocumentOperation");
        assert.ok(owner);
        app.nodes.get("openEncrypted").onclick();
        assert.equal(app.run("activeDocumentOperation"),owner);
        app.nodes.get("file").oncancel();
        assertUnlocked(app);
        app.nodes.get("openEncrypted").onclick();
        assert.ok(app.run("activeDocumentOperation"));
        app.nodes.get("encryptedFile").oncancel();
        assertUnlocked(app);
    });
    test(label("owner-checked cleanup cannot release a newer operation or overwrite status/password"), async () => {
        const app = encryptedApp(edition);
        app.run('globalThis.previousOwner = beginDocumentOperation("previous"); finishDocumentOperation(previousOwner);');
        const task = app.nodes.get("saveEncrypted").onclick();
        const owner = app.run("activeDocumentOperation");
        app.nodes.get("documentPassword").value = "new draft";
        const status = app.nodes.get("operationStatus").textContent;
        app.run('finishDocumentOperation(previousOwner); operationMessage(previousOwner,"stale success");');
        assert.equal(app.run("activeDocumentOperation"),owner);
        assert.equal(app.nodes.get("operationStatus").textContent,status);
        assert.equal(app.nodes.get("documentPassword").value,"new draft");
        assert.equal(app.nodes.get("workspaceControls").inert,true);
        app.nodes.get("passwordCancel").onclick();
        await task;
        assertUnlocked(app);
    });
    for(const failure of ["create URL","create link","click","timer"]) {
        test(label(`download cleanup handles ${failure} failure`), async () => {
            const app = encryptedApp(edition);
            const create = app.context.document.createElement;
            if(failure === "create URL") app.context.URL.createObjectURL = () => { throw new Error("URL failure"); };
            else if(failure === "timer") app.context.setTimeout = () => { throw new Error("timer failure"); };
            else app.context.document.createElement = name => {
                if(failure === "create link") throw new Error("link failure");
                const link = create(name);
                link.click = () => { throw new Error("click failure"); };
                return link;
            };
            const task = app.nodes.get("saveEncrypted").onclick();
            submitPassword(app);
            await task;
            assert.equal(app.effects.blobs,1);
            assert.equal(app.effects.revocations,failure === "create URL" ? 0 : 1);
            assert.equal(app.effects.removals,["click","timer"].includes(failure) ? 1 : 0);
            assert.deepEqual(app.context.document.body.children,[]);
            assert.match(app.nodes.get("operationStatus").textContent,/non riuscito/);
            assertUnlocked(app);
        });
    }
}

for(const edition of ["local","web"]) {
    test(`M004-D ${edition} delayed dialog close from prior use cannot cancel a new password request`, async () => {
        const app = encryptedApp(edition);
        const first = app.nodes.get("saveEncrypted").onclick();
        app.nodes.get("passwordCancel").onclick();
        await first;
        const second = app.nodes.get("saveEncrypted").onclick();
        const owner = app.run("activeDocumentOperation");
        app.nodes.get("passwordDialog").onclose();
        assert.equal(app.run("activeDocumentOperation"),owner);
        assert.equal(owner.cancelled,false);
        submitPassword(app);
        await second;
        assert.equal(app.effects.blobs,1);
        assertPasswordCleared(app);
        assertUnlocked(app);
    });
    for(const encrypted of [true,false]) {
        test(`M004-D ${edition} cancellation retains ${encrypted ? "encrypted" : "plaintext"} chooser ownership until selection settles`, async () => {
            const app = encryptedApp(edition);
            app.nodes.get(encrypted ? "openEncrypted" : "upload").onclick();
            const owner = app.run("activeDocumentOperation");
            app.nodes.get("cancelOperation").onclick();
            assert.equal(app.run("activeDocumentOperation"),owner);
            assert.equal(owner.cancelled,true);
            await app.nodes.get("saveEncrypted").onclick();
            assert.equal(app.run("activeDocumentOperation"),owner);
            let reads = 0;
            const file = encrypted ? {size:1,slice() { reads++; }} : {size:1,text() { reads++; }};
            app.nodes.get(encrypted ? "encryptedFile" : "file").files = [file];
            await app.nodes.get(encrypted ? "encryptedFile" : "file").onchange();
            assert.equal(reads,0);
            assert.equal(!!app.nodes.get("passwordDialog").open,false);
            assert.equal(app.confirmations.length,0);
            assertUnlocked(app);
        });
    }
    test(`M004-D ${edition} ordinary paste remains available without transformation`, async () => {
        const app = encryptedApp(edition);
        const task = app.nodes.get("saveEncrypted").onclick();
        let prevented = 0;
        for(const id of ["documentPassword","documentPasswordConfirmation"]) {
            app.nodes.get(id).onpaste({clipboardData:{getData:() => syntheticPassword},preventDefault() { prevented++; }});
            app.nodes.get(id).value = syntheticPassword;
        }
        app.nodes.get("passwordForm").onsubmit({preventDefault() {}});
        await task;
        assert.equal(prevented,0);
        assert.deepEqual(await decryptDocument(await app.downloads[0].text(),syntheticPassword),
            plain(app.api.readWorkspace()));
        assertPasswordCleared(app);
    });
    test(`M004-D ${edition} dialog acquisition failure clears fields and releases ownership`, async () => {
        const app = encryptedApp(edition);
        app.nodes.get("passwordDialog").showModal = () => { throw new Error("controlled dialog failure"); };
        await app.nodes.get("saveEncrypted").onclick();
        assert.equal(app.effects.blobs,0);
        assertPasswordCleared(app);
        assertUnlocked(app);
        assert.equal(app.nodes.get("operationStatus").textContent,encryptedMessages.passwordExport);
    });
    test(`M004-D ${edition} cancellation at replacement confirmation prevents commit without an async gap`, async () => {
        const app = encryptedApp(edition);
        const before = transientState(app);
        const trips = observeTransaction(app);
        app.context.confirm = message => {
            app.confirmations.push(message);
            app.nodes.get("cancelOperation").onclick();
            return true;
        };
        const task = startEncryptedImport(app,await envelopeFixture());
        await turn();
        submitPassword(app);
        await task;
        assert.deepEqual(transientState(app),before);
        assert.match(app.nodes.get("operationStatus").textContent,/annullata/);
        assert.equal(trips.prepared,1);
        assert.equal(app.confirmations.length,1);
        assert.equal(trips.commits,0);
        assertUnlocked(app);
    });
    for(const method of ["encrypt","decrypt"]) {
        test(`M004-D ${edition} cancelled native ${method} completion has no commit, Blob or stale success`, async () => {
            const native = controlledNative(method);
            const app = encryptedApp(edition,{crypto:native.crypto});
            const before = transientState(app), effects = {...app.effects};
            const task = method === "encrypt" ? app.nodes.get("saveEncrypted").onclick()
                : startEncryptedImport(app,await envelopeFixture());
            if(method === "decrypt") await turn();
            submitPassword(app);
            await native.entered.promise;
            app.nodes.get("cancelOperation").onclick();
            const status = app.nodes.get("operationStatus").textContent;
            assert.ok(app.run("activeDocumentOperation"));
            native.gate.resolve();
            await task;
            assert.equal(app.nodes.get("operationStatus").textContent,status);
            assert.deepEqual(transientState(app),before);
            assert.equal(app.effects.blobs,0);
            assert.equal(app.confirmations.length,0);
            noNewPersistence(app,effects);
            assertUnlocked(app);
        });
    }
    test(`M004-D ${edition} cancelled derivation rejection cannot replace cancellation status`, async () => {
        const native = controlledNative("deriveKey");
        const app = encryptedApp(edition,{crypto:native.crypto});
        const task = app.nodes.get("saveEncrypted").onclick();
        submitPassword(app);
        await native.entered.promise;
        app.nodes.get("cancelOperation").onclick();
        const status = app.nodes.get("operationStatus").textContent;
        native.gate.reject(new Error("late native failure"));
        await task;
        assert.equal(app.nodes.get("operationStatus").textContent,status);
        assert.equal(app.effects.blobs,0);
        assertPasswordCleared(app);
        assertUnlocked(app);
    });
    test(`M004-D ${edition} prior plaintext read reserves ownership and cannot replace a later encrypted operation`, async () => {
        const app = encryptedApp(edition);
        const gate = deferred();
        const before = transientState(app);
        app.nodes.get("file").files = [{size:1,text:() => gate.promise}];
        const read = app.nodes.get("file").onchange();
        await app.nodes.get("saveEncrypted").onclick();
        assert.equal(!!app.nodes.get("passwordDialog").open,false);
        app.nodes.get("cancelOperation").onclick();
        gate.resolve(JSON.stringify(replacement()));
        await read;
        assert.deepEqual(transientState(app),before);
        const exportTask = app.nodes.get("saveEncrypted").onclick();
        await app.nodes.get("file").onchange();
        assert.deepEqual(transientState(app),before);
        submitPassword(app);
        await exportTask;
        assert.deepEqual(await decryptDocument(await app.downloads[0].text(),syntheticPassword),
            plain(app.api.readWorkspace()));
        assert.equal(app.confirmations.length,0);
    });
    test(`M004-D ${edition} rejected concurrent operation is never queued for later execution`, async () => {
        const native = controlledNative("deriveKey");
        const app = encryptedApp(edition,{crypto:native.crypto});
        const task = app.nodes.get("saveEncrypted").onclick();
        submitPassword(app);
        await native.entered.promise;
        await app.nodes.get("saveEncrypted").onclick();
        app.nodes.get("openEncrypted").onclick();
        native.gate.resolve();
        await task;
        await turn();
        assert.equal(native.calls.deriveKey,1);
        assert.equal(app.effects.blobs,1);
        assertPasswordCleared(app);
        assertUnlocked(app);
    });
}

for(const edition of ["local","web"]) {
    const label = name => `M004-E2-R1 ${edition} ${name}`;
    for(const [name,plaintext] of [
        ["original authenticated invalid JSON",sensitiveMarker],
        ["authenticated invalid financial document",JSON.stringify({version:2,accounts:[{
            name:sensitiveMarker,data:documentV1({initial:"invalid",events:[movement(1,sensitiveMarker)]})
        }]})],
        ["authenticated valid document with unrepresentable native period",JSON.stringify(documentV2([
            documentV1({start:"0000-01-01",end:"0000-01-01",events:[movement(1,sensitiveMarker)]})
        ]))]
    ]) test(label(`${name} stays confidential and preserves workspace and drafts`),async () => {
        const native = controlledNative("observe only");
        const app = richWorkspace({edition,pending:true,total:true,crypto:native.crypto,
            storageMode:edition === "web" ? "throw-property" : "normal"});
        const before = afterGestureInvalidation(transientState(app)), effects = {...app.effects};
        const trips = observeTransaction(app);
        const task = startEncryptedImport(app,await authenticatedText(plaintext));
        await turn();
        assert.equal(app.nodes.get("passwordDialog").open,true);
        submitPassword(app); await task;
        assert.equal(native.calls.decrypt,1);
        assert.equal(native.completed.decrypt,1,"real AES-GCM authentication succeeded");
        assert.equal(trips.prepared,0);
        assert.equal(trips.commits,0);
        assert.equal(trips.rollbackRenders,0);
        assert.equal(app.confirmations.length,0);
        assert.equal(app.nodes.get("operationStatus").textContent,
            name.includes("unrepresentable") ? encryptedMessages.prepare : encryptedMessages.decrypt);
        assert.deepEqual(transientState(app),before);
        assertNoSecret(app);
        assert.deepEqual(app.alerts,[]);
        noNewPersistence(app,effects);
        assert.equal(app.effects.blobs,0);
        assert.equal(app.effects.clicks,0);
        assertPasswordCleared(app);
        assertUnlocked(app);
    });

    for(const stage of ["picker","file read","envelope","password dialog","password input","password paste","password close",
        "decryption","preparation","confirmation","rendering","recovery","operation cleanup"]) {
        test(label(`secret-bearing import exception at ${stage} is contained`),async () => {
            const native = controlledNative("observe only");
            const app = richWorkspace({edition,pending:true,total:true,crypto:native.crypto,
                storageMode:edition === "web" ? "throw-property" : "normal"});
            const before = afterGestureInvalidation(transientState(app)), effects = {...app.effects};
            const trips = observeTransaction(app);
            let faults = 0, messageReads = 0;
            const secret = new Error(sensitiveMarker);
            Object.defineProperty(secret,"message",{get() { messageReads++; return sensitiveMarker; }});
            const fail = () => { faults++; throw secret; };
            app.context.secretFailure = fail;
            let file = encryptedFile(await envelopeFixture());
            if(stage === "picker") app.nodes.get("encryptedFile").click = fail;
            if(stage === "file read") file.slice = fail;
            if(stage === "envelope") app.run("parseEncryptedEnvelope = secretFailure");
            if(stage === "password dialog") app.nodes.get("passwordDialog").showModal = fail;
            if(stage === "password close") app.nodes.get("passwordDialog").close = fail;
            if(stage === "password input") {
                const descriptor = Object.getOwnPropertyDescriptor(app.context.Element.prototype,"value");
                Object.defineProperty(app.nodes.get("documentPassword"),"value",{
                    get() { if(faults === 0) fail(); return descriptor.get.call(this); },
                    set(value) { descriptor.set.call(this,value); }
                });
            }
            if(stage === "decryption") app.context.crypto.subtle.decrypt = fail;
            if(stage === "preparation") app.run("prepareDocument = secretFailure");
            if(stage === "confirmation") app.context.confirm = message => { app.confirmations.push(message); return fail(); };
            if(stage === "rendering" || stage === "recovery") {
                const node = app.nodes.get("calendar"), insert = node.insertRow;
                node.insertRow = function(...args) {
                    if(faults === 0 || stage === "recovery") return fail();
                    return insert.apply(this,args);
                };
            }
            if(stage === "operation cleanup") Object.defineProperty(app.nodes.get("file"),"value",{set:fail});
            if(stage === "picker") app.nodes.get("openEncrypted").onclick();
            else {
                const task = startEncryptedImport(app,"",file);
                await turn();
                if(app.nodes.get("passwordDialog").open) {
                    if(stage === "operation cleanup") app.nodes.get("passwordCancel").onclick();
                    else if(stage === "password paste") app.nodes.get("documentPassword").onpaste({
                        clipboardData:{getData:fail},preventDefault() {}
                    });
                    else submitPassword(app);
                }
                await task;
            }
            assert.equal(faults,stage === "recovery" || stage === "password close" ? 2 : 1,"fault tripwire consumed");
            assert.equal(messageReads,0,"exception contents never inspected");
            assert.equal(trips.commits,Number(["rendering","recovery"].includes(stage)));
            assert.equal(trips.rollbackRenders,Number(["rendering","recovery"].includes(stage)));
            assert.equal(app.confirmations.length,Number(["confirmation","rendering","recovery"].includes(stage)));
            assert.deepEqual(transientState(app).model,before.model);
            assert.deepEqual(transientState(app).drafts,before.drafts);
            if(!["recovery","password close","operation cleanup"].includes(stage)) {
                assert.deepEqual(transientState(app),before);
                assertUnlocked(app);
            } else {
                assert.equal(app.run("workspaceBlocked"),true);
                assert.equal(app.context.document.body.inert,true);
            }
            assertNoSecret(app);
            assert.equal(app.alerts.length,Number(stage === "recovery"));
            noNewPersistence(app,effects);
            assert.equal(app.effects.blobs,0);
            assert.equal(app.effects.clicks,0);
            assert.equal(app.nodes.get("documentPassword").value,"");
            assert.equal(app.nodes.get("documentPasswordConfirmation").value,"");
            assert.match(app.nodes.get("operationStatus").textContent,/non riuscit|annullata/);
        });
    }

    for(const stage of ["snapshot","password dialog","derivation","encryption","envelope","Blob",
        "URL","link","append","click","timer","remove","revoke"]) {
        test(label(`secret-bearing export exception at ${stage} is contained`),async () => {
            const native = controlledNative("observe only");
            const app = richWorkspace({edition,pending:false,total:true,crypto:native.crypto,
                storageMode:edition === "web" ? "throw-property" : "normal"});
            const before = afterGestureInvalidation(transientState(app)), effects = {...app.effects};
            const trips = observeTransaction(app);
            let faults = 0, messageReads = 0;
            const secret = new Error(sensitiveMarker);
            Object.defineProperty(secret,"message",{get() { messageReads++; return sensitiveMarker; }});
            const fail = () => { faults++; throw secret; };
            app.context.secretFailure = fail;
            if(stage === "snapshot") app.run("readWorkspace = secretFailure");
            if(stage === "password dialog") app.nodes.get("passwordDialog").showModal = fail;
            if(stage === "derivation") app.context.crypto.subtle.deriveKey = fail;
            if(stage === "encryption") app.context.crypto.subtle.encrypt = fail;
            if(stage === "envelope") app.run(`{
                const parse = parseEncryptedEnvelope;
                let calls = 0;
                parseEncryptedEnvelope = function(...args) {
                    if(++calls === 2) secretFailure();
                    return parse(...args);
                };
            }`);
            if(stage === "Blob") app.context.Blob = class { constructor() { fail(); } };
            if(stage === "URL") app.context.URL.createObjectURL = fail;
            if(stage === "link") app.context.document.createElement = fail;
            if(stage === "append") app.context.document.body.append = fail;
            if(stage === "click" || stage === "remove") {
                const create = app.context.document.createElement;
                app.context.document.createElement = name => {
                    const link = create(name);
                    link[stage] = fail;
                    return link;
                };
            }
            if(stage === "timer") app.context.setTimeout = fail;
            if(stage === "revoke") app.context.URL.revokeObjectURL = fail;
            const task = app.nodes.get("saveEncrypted").onclick();
            if(app.nodes.get("passwordDialog").open) submitPassword(app);
            await task;
            assert.equal(faults,1,"fault tripwire consumed");
            assert.equal(messageReads,0);
            assert.equal(trips.prepared,0);
            assert.equal(trips.commits,0);
            assert.equal(app.confirmations.length,0);
            assert.deepEqual(transientState(app),before);
            assertNoSecret(app);
            assert.deepEqual(app.alerts,[]);
            noNewPersistence(app,effects);
            assert.equal(app.effects.clicks,Number(["timer","remove","revoke"].includes(stage)),
                "only the requested encrypted download may already have started");
            for(const blob of app.downloads) {
                assert.equal(blob.type,"application/vnd.cashflow.encrypted+json");
                assert.doesNotMatch(await blob.text(),/SYNTHETIC_/);
            }
            assert.match(app.nodes.get("operationStatus").textContent,/non riuscito/);
            assertPasswordCleared(app);
            assertUnlocked(app);
        });
    }

    for(const gesture of ["drag","chart press"]) {
        for(const termination of ["onpointercancel","onlostpointercapture","onpointerup"]) {
            for(const phase of ["password","native settlement"]) {
                test(label(`${gesture}: ${termination} while locked, ${phase}, and late movement`),async () => {
                    const native = controlledNative("encrypt");
                    const app = encryptedApp(edition,{crypto:native.crypto});
                    app.api.loadWorkspace(documentV1({initial:10000,daily:100}));
                    if(gesture === "chart press") app.nodes.get("toggleTotal").onclick();
                    const chart = app.nodes.get("chart");
                    const event = {button:0,pointerId:7,clientX:45,clientY:20,preventDefault() {}};
                    chart.onpointerdown(event);
                    assert.equal(app.run("chartPress.pointer"),7);
                    assert.equal(app.run("drag !== null"),gesture === "drag");
                    assert.equal(chart.capturedPointers.has(7),true);
                    const before = afterGestureInvalidation(transientState(app)), effects = {...app.effects};
                    const task = app.nodes.get("saveEncrypted").onclick();
                    assert.equal(app.run("drag"),null,"reservation invalidates drag");
                    assert.equal(app.run("chartPress"),null,"reservation invalidates press");
                    assert.equal(chart.capturedPointers.size,0,"capture released at reservation");
                    assert.equal(chart.captureReleases,1);
                    if(phase === "native settlement") {
                        submitPassword(app); await native.entered.promise;
                    }
                    const locked = transientState(app);
                    chart.onpointermove({...event,clientY:60});
                    chart.onpointerdown(event);
                    chart[termination](event);
                    assert.deepEqual(transientState(app),locked,"locked handlers cannot change financial state");
                    app.nodes.get("cancelOperation").onclick();
                    if(phase === "native settlement") {
                        assert.ok(app.run("activeDocumentOperation"));
                        chart.onpointermove({...event,clientY:60});
                        native.gate.resolve();
                    }
                    await task;
                    const status = app.nodes.get("operationStatus").textContent;
                    assert.match(status,/annullata/);
                    chart.onpointermove({...event,clientY:60});
                    chart.onpointerup(event);
                    assert.deepEqual(transientState(app),before,"old gesture never resumes");
                    assert.equal(app.api.readData().daily,100);
                    assert.equal(app.confirmations.length,0);
                    assert.equal(app.effects.blobs,0);
                    noNewPersistence(app,effects);
                    assertUnlocked(app);
                    // A fresh gesture remains usable after release.
                    if(gesture === "chart press") {
                        app.run("selectedDay = null");
                        chart.onpointerdown(event); chart.onpointerup(event);
                        assert.equal(app.run("selectedDay"),date);
                        assert.equal(app.api.readData().daily,100);
                    } else {
                        chart.onpointerdown(event);
                        chart.onpointermove({...event,clientY:60});
                        assert.equal(app.api.readData().daily,2575);
                        chart.onpointerup(event);
                    }
                    assert.equal(app.run("drag"),null);
                    assert.equal(app.run("chartPress"),null);
                    assert.equal(chart.capturedPointers.size,0);
                });
            }
        }
    }
    test(label("gesture cleanup remains available while locked and capture release can fail safely"),async () => {
        const app = encryptedApp(edition);
        app.api.loadWorkspace(documentV1({initial:10000,daily:100}));
        const chart = app.nodes.get("chart");
        let releases = 0;
        chart.releasePointerCapture = () => { releases++; throw new Error(sensitiveMarker); };
        chart.onpointerdown({button:0,pointerId:7,clientX:45,clientY:20,preventDefault() {}});
        const task = app.nodes.get("saveEncrypted").onclick();
        assert.equal(releases,1);
        for(const termination of ["onpointercancel","onlostpointercapture","onpointerup"]) {
            // Deliberately plant transient state to prove the termination handler
            // itself cleans while locked, independently of reservation cleanup.
            app.run(`drag = {pointer:7}; chartPress = {pointer:7,date:"${date}"};`);
            chart[termination]({pointerId:7});
            assert.equal(app.run("drag"),null);
            assert.equal(app.run("chartPress"),null);
            assert.equal(app.api.readData().daily,100);
        }
        assert.equal(releases,4);
        app.nodes.get("passwordCancel").onclick(); await task;
        assertNoSecret(app);
        assertUnlocked(app);
    });
}

for(const edition of ["local","web"]) {
    test(`M004-E2-R1 ${edition} delayed secret-bearing download cleanup cannot affect a newer owner`,async () => {
        const app = encryptedApp(edition);
        const effects = {...app.effects};
        let timer, faults = 0;
        app.context.setTimeout = callback => { timer = callback; };
        const task = app.nodes.get("saveEncrypted").onclick();
        submitPassword(app); await task;
        assert.equal(typeof timer,"function");
        assert.equal(app.effects.clicks,1);
        assertUnlocked(app);
        const next = app.nodes.get("saveEncrypted").onclick();
        const owner = app.run("activeDocumentOperation");
        const status = app.nodes.get("operationStatus").textContent;
        app.context.URL.revokeObjectURL = () => { faults++; throw new Error(sensitiveMarker); };
        timer();
        assert.equal(faults,1);
        assert.equal(app.run("activeDocumentOperation"),owner);
        assert.equal(app.nodes.get("operationStatus").textContent,status);
        assert.equal(app.effects.clicks,1);
        assert.equal(app.effects.blobs,1);
        noNewPersistence(app,effects);
        assertNoSecret(app);
        app.nodes.get("passwordCancel").onclick(); await next;
        assertPasswordCleared(app);
        assertUnlocked(app);
    });
}

for(const edition of ["local","web"]) {
    test(`M004-E2-R1 ${edition} successful export settlement cannot revive a previous graph gesture`,async () => {
        for(const total of [false,true]) {
            const app = encryptedApp(edition);
            app.api.loadWorkspace(documentV1({initial:10000,daily:100}));
            if(total) app.nodes.get("toggleTotal").onclick();
            const chart = app.nodes.get("chart");
            const event = {button:0,pointerId:7,clientX:45,clientY:20,preventDefault() {}};
            chart.onpointerdown(event);
            const before = afterGestureInvalidation(transientState(app)), effects = {...app.effects};
            const task = app.nodes.get("saveEncrypted").onclick();
            assert.equal(app.run("drag"),null);
            assert.equal(app.run("chartPress"),null);
            chart.onpointermove({...event,clientY:60});
            submitPassword(app); await task;
            assert.match(app.nodes.get("operationStatus").textContent,/Download cifrato avviato/);
            assertUnlocked(app);
            chart.onpointermove({...event,clientY:60});
            chart.onpointerup(event);
            assert.deepEqual(transientState(app),before);
            assert.equal(app.confirmations.length,0);
            assert.equal(app.effects.clicks,1,"only the requested encrypted download");
            noNewPersistence(app,effects);
            assert.equal(chart.capturedPointers.size,0);
            chart.onpointerdown(event);
            if(total) {
                chart.onpointerup(event);
                assert.equal(app.run("selectedDay"),date);
                assert.equal(app.api.readData().daily,100);
            } else {
                chart.onpointermove({...event,clientY:60});
                assert.equal(app.api.readData().daily,2575);
                chart.onpointerup(event);
            }
        }
    });
}

// M004-R3-A2 transactional Smart Import

for(const [edition, create] of [
    ["local", () => application()],
    ["web", () => webApplication()]
]) {
    const label = name => `M004-R3-A2 ${edition} ${name}`;
    const smartText = "Data;Descrizione;Importo\n01/12/2026;R3 synthetic;0,01";

    const boundaryWorkspace = other => ({
        version:2,
        accounts:[
            {
                name:"Synthetic A",
                data:documentV1({
                    start:"2026-12-01",
                    end:"2026-12-01",
                    initial:Number.MAX_SAFE_INTEGER-1,
                    daily:0,
                    events:[]
                })
            },
            {
                name:"Synthetic B",
                data:documentV1({
                    start:"2026-12-01",
                    end:"2026-12-01",
                    initial:other,
                    daily:0,
                    events:[]
                })
            }
        ]
    });

    function noPersistence(app) {
        assert.equal(app.storage.size, 0);
        assert.equal(app.downloads.length, 0);
    }

    function model(app) {
        return plain(app.api.readWorkspace());
    }

    function authoritative(app) {
        return {
            accounts:plain(app.run("accounts")),
            events:plain(app.run("events")),
            selectedAccount:app.run("selectedAccount"),
            totalView:app.run("totalView"),
            editingIndex:app.run("editingIndex"),
            selectedDay:app.run("selectedDay")
        };
    }

    function drafts(app) {
        return Object.fromEntries(
            ["start","end","initial","daily","eventDate",
             "eventLabel","eventAmount","eventType"]
                .map(id => [id,app.nodes.get(id).value])
        );
    }

    function setup(app) {
        app.api.loadWorkspace({
            version:2,
            accounts:[
                {
                    name:"Synthetic A",
                    data:documentV1({events:[movement(2,"A")]})
                },
                {
                    name:"Synthetic B",
                    data:documentV1({events:[movement(3,"B")]})
                }
            ]
        });

        app.nodes.get("accountSelect").value = "1";
        app.nodes.get("accountSelect").onchange();
        app.nodes.get("toggleTotal").onclick();

        assert.equal(app.run("selectedAccount"), 1);
        assert.equal(app.run("totalView"), true);

        app.api.editMovement(0);
        app.nodes.get("eventLabel").value = "Synthetic unsaved draft";

        app.api.importText(smartText);

        assert.equal(app.nodes.get("smartImportDialog").open, true);
        assert.equal(app.nodes.get("smartImportConfirm").disabled, false);
        assert.equal(app.run("editingIndex"), 0);
    }

    test(label("rejects consolidated overflow before mutation"), () => {
        const app = create();

        app.api.loadWorkspace(boundaryWorkspace(1));
        const before = model(app);

        app.api.importText(smartText);

        assert.equal(app.nodes.get("smartImportDialog").open, true);
        assert.equal(app.nodes.get("smartImportConfirm").disabled, true);
        assert.equal(app.run("smartImportSession.events"), null);
        assert.deepEqual(model(app), before);

        // A direct handler invocation must not bypass validation.
        app.nodes.get("smartImportConfirm").onclick();

        assert.deepEqual(model(app), before);
        assert.equal(app.run("workspaceBlocked"), false);
        noPersistence(app);
    });

    test(label("revalidates consolidated state at confirmation"), () => {
        const app = create();

        app.api.loadWorkspace(boundaryWorkspace(0));
        app.api.importText(smartText);

        assert.equal(app.nodes.get("smartImportConfirm").disabled, false);
        assert.equal(app.run("smartImportSession.events.length"), 1);

        // Controlled stale-preview setup: current state remains valid,
        // but the previously valid import candidate now overflows.
        app.run("accounts[1].data.initial = 1");

        const before = model(app);

        app.nodes.get("smartImportConfirm").onclick();

        assert.deepEqual(model(app), before);
        assert.equal(app.nodes.get("smartImportConfirm").disabled, true);
        assert.equal(app.run("smartImportSession.events"), null);
        assert.equal(app.run("workspaceBlocked"), false);
        noPersistence(app);
    });

    test(label("render failure rolls back and permits exactly one retry"), () => {
        const app = create();
        setup(app);

        const before = model(app);
        const previous = authoritative(app);
        const previousDrafts = drafts(app);

        const calls = failOnce(app,"events","insertRow");

        app.nodes.get("smartImportConfirm").onclick();

        assert.ok(calls() >= 2, "fault consumed and recovery render reached");
        assert.deepEqual(model(app), before);
        assert.deepEqual(authoritative(app), previous);
        assert.deepEqual(drafts(app), previousDrafts);

        assert.equal(app.run("workspaceBlocked"), false);
        assert.equal(app.nodes.get("smartImportDialog").open, true);
        assert.equal(app.run("smartImportSession.events.length"), 1);

        assert.match(
            app.nodes.get("smartImportSummary").textContent,
            /workspace precedente ripristinato/
        );

        noPersistence(app);

        app.nodes.get("smartImportConfirm").onclick();

        const result = model(app);

        assert.deepEqual(result.accounts[0], before.accounts[0]);

        assert.deepEqual(
            result.accounts[1].data.events,
            [...before.accounts[1].data.events,
             movement(1,"R3 synthetic")]
        );

        assert.equal(app.run("selectedAccount"), 1);
        assert.equal(app.run("totalView"), true);
        assert.equal(app.run("editingIndex"), null);
        assert.equal(app.nodes.get("smartImportDialog").open, false);
        assert.equal(app.run("workspaceBlocked"), false);
        noPersistence(app);
    });

    test(label("late dialog close failure restores import session"), () => {
        const app = create();
        setup(app);

        const before = model(app);
        const previous = authoritative(app);
        const previousDrafts = drafts(app);

        const dialog = app.nodes.get("smartImportDialog");
        const close = dialog.close.bind(dialog);

        let failures = 0;

        dialog.close = function(...args) {
            const result = close(...args);
            if(failures === 0) {
                failures++;
                throw new Error("Synthetic late close fault");
            }
            return result;
        };

        app.nodes.get("smartImportConfirm").onclick();

        assert.equal(failures, 1);
        assert.deepEqual(model(app), before);
        assert.deepEqual(authoritative(app), previous);
        assert.deepEqual(drafts(app), previousDrafts);
        assert.equal(dialog.open, true);
        assert.equal(app.run("smartImportSession.events.length"), 1);
        assert.equal(app.run("workspaceBlocked"), false);
        noPersistence(app);

        app.nodes.get("smartImportConfirm").onclick();

        assert.deepEqual(
            model(app).accounts[1].data.events,
            [...before.accounts[1].data.events,
             movement(1,"R3 synthetic")]
        );

        assert.equal(dialog.open, false);
        noPersistence(app);
    });

    test(label("persistent render failure preserves model and fails closed"), () => {
        const app = create();
        setup(app);

        const previous = authoritative(app);
        let calls = 0;

        app.nodes.get("events").insertRow = () => {
            calls++;
            throw new Error("Synthetic persistent render fault");
        };

        app.nodes.get("smartImportConfirm").onclick();

        assert.ok(calls >= 2, "both commit and recovery rendering attempted");
        assert.deepEqual(authoritative(app), previous);
        assert.equal(app.run("workspaceBlocked"), true);
        assert.equal(app.context.document.body.inert, true);

        assert.match(
            app.alerts[0],
            /Modello precedente conservato.*Operazioni bloccate/
        );

        app.nodes.get("smartImportConfirm").onclick();
        app.nodes.get("save").onclick();
        app.nodes.get("saveEncrypted").onclick();

        assert.deepEqual(authoritative(app), previous);
        noPersistence(app);
    });
}

// M004-R3-B3 plaintext exception containment

function r3ExceptionProbe() {
    let calls = 0, messageReads = 0;
    const error = new Error();
    Object.defineProperty(error,"message", {
        get() {
            messageReads++;
            return sensitiveMarker;
        }
    });
    return {
        inject() {
            calls++;
            throw error;
        },
        verify(app) {
            assert.equal(calls,1,"fault must actually be consumed");
            assert.equal(messageReads,0,"arbitrary message must not be read");
            assertNoSecret(app);
        }
    };
}

for(const edition of ["local","web"]) {
    const label = name => `M004-R3-B3 ${edition} ${name}`;
    const smartText = "Data;Descrizione;Importo\n01/12/2026;R3 synthetic;0,01";

    test(label("file acquisition conceals arbitrary exception"), async () => {
        const app = encryptedApp(edition);
        const probe = r3ExceptionProbe();
        const before = plain(app.api.readWorkspace());
        const effects = {...app.effects};

        app.nodes.get("file").files = [{
            size:100,
            text:async () => probe.inject()
        }];

        await app.nodes.get("file").onchange();

        probe.verify(app);
        assert.deepEqual(plain(app.api.readWorkspace()),before);
        assert.match(app.nodes.get("storageStatus").textContent,
            /Importazione non riuscita/);
        noNewPersistence(app,effects);
        assertUnlocked(app);
    });

    test(label("clipboard acquisition conceals arbitrary exception"), () => {
        const app = encryptedApp(edition);
        const probe = r3ExceptionProbe();
        const before = plain(app.api.readWorkspace());
        const effects = {...app.effects};
        const initialInert = app.nodes.get("workspaceControls").inert;
        const initialHidden = app.nodes.get("cancelOperation").hidden;
        assert.equal(app.run("mutationAllowed()"),true);


        assert.doesNotThrow(() => app.dispatch("paste",{
            target:new app.context.Element(),
            clipboardData:{getData:() => probe.inject()},
            preventDefault() {}
        }));

        probe.verify(app);
        assert.deepEqual(plain(app.api.readWorkspace()),before);
        assert.match(app.nodes.get("storageStatus").textContent,
            /Importazione non riuscita/);
        noNewPersistence(app,effects);
        assert.equal(app.run("activeDocumentOperation"),null);
        assert.equal(app.run("mutationAllowed()"),true);
        assert.equal(app.nodes.get("workspaceControls").inert,initialInert);
        assert.equal(app.nodes.get("cancelOperation").hidden,initialHidden);
    });

    test(label("smart preview failure conceals arbitrary exception"), () => {
        const app = encryptedApp(edition);
        const probe = r3ExceptionProbe();
        const before = plain(app.api.readWorkspace());
        const effects = {...app.effects};

        app.nodes.get("smartImportPreview").insertRow =
            () => probe.inject();

        app.api.importText(smartText);

        probe.verify(app);
        assert.deepEqual(plain(app.api.readWorkspace()),before);
        assert.equal(app.nodes.get("smartImportConfirm").disabled,true);
        assert.equal(app.run("smartImportSession.events"),null);
        assert.match(app.nodes.get("smartImportSummary").textContent,
            /Importazione non valida/);
        noNewPersistence(app,effects);

        app.nodes.get("smartImportCancel").onclick();
        assertUnlocked(app);
    });

    test(label("smart commit rollback conceals arbitrary exception"), () => {
        const app = encryptedApp(edition);
        const probe = r3ExceptionProbe();

        app.api.loadWorkspace(documentV1({
            events:[movement(2,"Existing")]
        }));

        app.api.importText(smartText);

        assert.equal(app.nodes.get("smartImportConfirm").disabled,false);

        const before = plain(app.api.readWorkspace());
        const effects = {...app.effects};

        const table = app.nodes.get("events");
        const insertRow = table.insertRow.bind(table);

        let attempts = 0;

        table.insertRow = (...args) => {
            if(++attempts === 1) probe.inject();
            return insertRow(...args);
        };

        app.nodes.get("smartImportConfirm").onclick();

        probe.verify(app);
        assert.ok(attempts >= 2,"recovery rendering must execute");
        assert.deepEqual(plain(app.api.readWorkspace()),before);
        assert.equal(app.run("workspaceBlocked"),false);
        assert.equal(app.nodes.get("smartImportDialog").open,true);
        assert.match(app.nodes.get("smartImportSummary").textContent,
            /workspace precedente ripristinato/);
        noNewPersistence(app,effects);

        app.nodes.get("smartImportCancel").onclick();
        assertUnlocked(app);
    });
}

for(const button of ["save","restore"]) {
    test(`M004-R3-B3 local ${button} conceals storage acquisition exception`, () => {
        const probe = r3ExceptionProbe();
        let armed = false;
        const app = encryptedApp("local", {
            storageMode: () => {
                if(armed) probe.inject();
            }
        });
        const before = plain(app.api.readWorkspace());
        const saved = [...app.storage.entries()];

        armed = true;
        try {
            app.nodes.get(button).onclick();
        } finally {
            armed = false;
        }

        probe.verify(app);
        assert.deepEqual(plain(app.api.readWorkspace()),before);
        assert.deepEqual([...app.storage.entries()],saved);
        assert.match(app.nodes.get("storageStatus").textContent,
            /non riuscito/);
        assertUnlocked(app);
    });
}

for(const button of ["download","downloadCSV"]) {
    test(`M004-R3-B3 local ${button} conceals native download exception`, () => {
        const app = encryptedApp("local");
        const probe = r3ExceptionProbe();
        const before = plain(app.api.readWorkspace());
        const effects = {...app.effects};

        app.context.URL.createObjectURL = () => probe.inject();

        assert.doesNotThrow(() => app.nodes.get(button).onclick());

        probe.verify(app);
        assert.deepEqual(plain(app.api.readWorkspace()),before);
        assert.equal(app.effects.clicks,effects.clicks);
        assert.match(app.nodes.get("storageStatus").textContent,
            /Esportazione .*non riuscita/);
        noNewPersistence(app,effects);
        assertUnlocked(app);
    });

    test(`M004-R3-B3 local ${button} delayed cleanup cannot affect newer owner`, async () => {
        const app = encryptedApp("local");
        const probe = r3ExceptionProbe();
        const effects = {...app.effects};

        let timer;

        app.context.setTimeout = callback => { timer = callback; };

        app.nodes.get(button).onclick();

        assert.equal(typeof timer,"function");
        assert.equal(app.effects.clicks,effects.clicks+1);
        assertUnlocked(app);

        const next = app.nodes.get("saveEncrypted").onclick();
        const owner = app.run("activeDocumentOperation");
        const operationStatus = app.nodes.get("operationStatus").textContent;
        const storageStatus = app.nodes.get("storageStatus").textContent;

        assert.notEqual(owner,null);

        app.context.URL.revokeObjectURL = () => probe.inject();

        assert.doesNotThrow(() => timer());

        probe.verify(app);
        assert.equal(app.run("activeDocumentOperation"),owner);
        assert.equal(app.nodes.get("operationStatus").textContent,operationStatus);
        assert.equal(app.nodes.get("storageStatus").textContent,storageStatus);
        assert.equal(app.effects.clicks,effects.clicks+1);
        noNewPersistence(app,effects);

        app.nodes.get("passwordCancel").onclick();
        await next;

        assertPasswordCleared(app);
        assertUnlocked(app);
    });
}
