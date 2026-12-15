import test from "node:test";
import assert from "node:assert/strict";
import {
    IMPORT_FILE_LIMIT_BYTES, IMPORT_TEXT_LIMIT_CODE_UNITS,
    normalizeDocument, parseDocument, serializeDocument
} from "./document.mjs";
import { validate, forecast, importJSON, exportJSON } from "./cashflow.mjs";
import { forecastAccounts } from "./multi-account.mjs";

const date = "2026-12-01";
const max = Number.MAX_SAFE_INTEGER;
const v1 = overrides => ({
    version: 1, start: date, end: date, initial: 0, daily: 0, events: [], ...overrides
});
const movement = (amount = 0, label = "Sintetico", day = date) => ({
    date: day, label, amount
});
const v2 = (...data) => ({
    version: 2, accounts: data.map((data, i) => ({ name: `Conto ${i + 1}`, data }))
});

test("Valid V1 normalizes into the historical primary account", () => {
    const data = v1({ initial: 1234, daily: 10, events: [movement(-24)] });
    const result = normalizeDocument(data);
    assert.deepEqual(result, { version: 2, accounts: [{ name: "Conto principale", data }] });
    assert.equal(forecastAccounts(result.accounts).final, 1200);
});

test("Valid V2 preserves account and movement array order", () => {
    const input = v2(v1({ end: "2026-12-03", events: [
        movement(3, "Ultimo giorno", "2026-12-03"), movement(-1), movement(2)
    ] }), v1({ end: "2026-12-03", initial: 7 }));
    input.accounts[0].name = "Z";
    input.accounts[1].name = "A";
    assert.deepEqual(normalizeDocument(input), input);
    assert.deepEqual(parseDocument(serializeDocument(input)), input);
    assert.equal(forecastAccounts(input.accounts).final, 11);
});

test("Every canonical object has fixed declared-field ordering", () => {
    const result = normalizeDocument(v1({ events: [movement()] }));
    const account = result.accounts[0];
    assert.deepEqual(Object.keys(result), ["version", "accounts"]);
    assert.deepEqual(Object.keys(account), ["name", "data"]);
    assert.deepEqual(Object.keys(account.data), ["version", "start", "end", "initial", "daily", "events"]);
    assert.deepEqual(Object.keys(account.data.events[0]), ["date", "label", "amount"]);
});

test("Unknown fields are omitted at root, account, V1 data and movement levels", () => {
    const data = v1({ extra: { synthetic: true }, events: [{ ...movement(), extra: [1] }] });
    const input = { ...v2(data), extra: "root" };
    input.accounts[0].extra = "account";
    const expected = v2(v1({ events: [movement()] }));
    assert.deepEqual(normalizeDocument(input), expected);
    assert.deepEqual(normalizeDocument(data).accounts[0].data, expected.accounts[0].data);
    assert.equal(serializeDocument(input), serializeDocument(expected));
});

test("Equivalent declared fields serialize identically across original key orders", () => {
    function reverseKeys(value) {
        if (Array.isArray(value)) return value.map(reverseKeys);
        if (value && typeof value === "object")
            return Object.fromEntries(Object.entries(value).reverse()
                .map(([key, value]) => [key, reverseKeys(value)]));
        return value;
    }
    const data = v1({ initial: 25, events: [movement(2), movement(-1)] });
    for (const input of [data, v2(data, v1())])
        assert.equal(serializeDocument(input), serializeDocument(reverseKeys(input)));
    const text = serializeDocument(data);
    assert.equal(text, JSON.stringify(normalizeDocument(data), null, 2));
    const workspace = v2(data);
    workspace.accounts[0].name = "Conto principale";
    assert.equal(text, serializeDocument(workspace));
});

test("V1 and V2 JSON roundtrips keep Number fields and existing V1 helper APIs", () => {
    const data = v1({ initial: 500, daily: 10, events: [movement(-20)] });
    assert.deepEqual(importJSON(exportJSON(data)), data);
    for (const input of [data, v2(data, v1())]) {
        const normalized = normalizeDocument(input);
        assert.deepEqual(parseDocument(JSON.stringify(input)), normalized);
        assert.deepEqual(parseDocument(serializeDocument(input)), normalized);
        assert.equal(serializeDocument(parseDocument(serializeDocument(input))), serializeDocument(input));
        assert.equal(typeof normalized.accounts[0].data.initial, "number");
    }
});

test("Unsupported root and nested account versions are rejected", () => {
    for (const version of [undefined, null, 0, 3, 99, "1", "2", true, 1n])
        assert.throws(() => normalizeDocument({ ...v1(), version }), /Versione documento/);
    for (const version of [undefined, 2, 99, "1"])
        assert.throws(() => normalizeDocument(v2({ ...v1(), version })), /Versione dati conto/);
});

test("Null, malformed roots and missing V1 fields produce meaningful errors", () => {
    for (const input of [null, undefined, [], 1, true, "{}"])
        assert.throws(() => normalizeDocument(input), /Documento non valido/);
    for (const field of ["start", "end", "initial", "daily", "events"]) {
        const input = v1();
        delete input[field];
        assert.throws(() => normalizeDocument(input), /Data|Importo|Movimenti/);
    }
    for (const input of [null, {}, 1, new String("{}")])
        assert.throws(() => parseDocument(input), /Testo JSON non valido/);
});

test("Malformed accounts, account data, event collections and events are rejected", () => {
    for (const accounts of [undefined, null, {}, "accounts"])
        assert.throws(() => normalizeDocument({ version: 2, accounts }), /Conti non validi/);
    for (const account of [null, undefined, [], 1, "account"])
        assert.throws(() => normalizeDocument({ version: 2, accounts: [account] }), /Conto non valido/);
    assert.throws(() => normalizeDocument({ version: 2, accounts: Array(1) }), /Conto non valido/);
    for (const data of [null, undefined, [], "data"])
        assert.throws(() => normalizeDocument(v2(data)), /Dati conto non validi/);
    for (const events of [null, undefined, {}, "events"])
        assert.throws(() => normalizeDocument(v1({ events })), /Movimenti non validi/);
    for (const event of [null, undefined, [], 1, "event"])
        assert.throws(() => normalizeDocument(v1({ events: [event] })), /Movimento non valido/);
    assert.throws(() => normalizeDocument(v1({ events: Array(1) })), /Movimento non valido/);
    for (const field of ["date", "label", "amount"]) {
        const event = movement();
        delete event[field];
        assert.throws(() => normalizeDocument(v1({ events: [event] })), /Data|Movimento|Importo/);
    }
});

test("V2 account arrays must be nonempty", () => {
    assert.throws(() => normalizeDocument(v2()), /array non vuoto/);
});

test("Account names and movement labels reuse nonblank string semantics", () => {
    for (const value of [undefined, null, 1, {}, [], "", " \t\n", "\u00a0"]) {
        const input = v2(v1());
        input.accounts[0].name = value;
        assert.throws(() => normalizeDocument(input), /Nome conto non valido/);
        assert.throws(() => normalizeDocument(v1({ events: [{ ...movement(), label: value }] })), /Movimento non valido/);
    }
});

test("Duplicate account names are retained", () => {
    const input = v2(v1({ initial: 1 }), v1({ initial: 2 }));
    input.accounts[1].name = input.accounts[0].name;
    assert.deepEqual(normalizeDocument(input), input);
});

test("Duplicate and zero-valued movements are retained as separate fresh objects", () => {
    const event = movement();
    const input = v1({ events: [event, event, movement(1), movement(1)] });
    const events = normalizeDocument(input).accounts[0].data.events;
    assert.deepEqual(events, input.events);
    assert.equal(events.length, 4);
    assert.notStrictEqual(events[0], events[1]);
});

test("Whitespace and Unicode in names and labels are preserved without normalization", () => {
    const name = " \tConto 🧪 e\u0301\n ";
    const label = " \nCaffè 家族 🧪\t ";
    const input = v2(v1({ events: [movement(0, label)] }));
    input.accounts[0].name = name;
    const result = parseDocument(serializeDocument(input));
    assert.equal(result.accounts[0].name, name);
    assert.equal(result.accounts[0].data.events[0].label, label);
});

test("Out-of-period movements keep dates, order and amounts but remain fully validated", () => {
    const input = v1({ initial: max, events: [
        movement(max, "Futuro", "2026-12-02"),
        movement(-max, "Precedente", "2026-11-30")
    ] });
    const data = normalizeDocument(input).accounts[0].data;
    assert.deepEqual(data, input);
    assert.equal(forecast(data).final, max);
    for (const event of [movement(0, "", "2026-12-02"), movement(max + 1, "Futuro", "2026-12-02")])
        assert.throws(() => normalizeDocument(v1({ events: [event] })), /Movimento|Importo/);
});

test("Positive and negative safe integer boundaries remain exact in all monetary fields", () => {
    for (const amount of [max, -max]) {
        for (const data of [v1({ initial: amount }), v1({ events: [movement(amount)] })]) {
            const result = parseDocument(serializeDocument(data)).accounts[0].data;
            assert.deepEqual(result, data);
            assert.equal(forecast(result).final, amount);
        }
    }
    const data = v1({ initial: max, daily: max });
    assert.deepEqual(parseDocument(serializeDocument(data)).accounts[0].data, data);
    assert.equal(forecast(data).final, 0);
});

test("Unsafe, fractional, nonfinite and non-Number money is rejected without coercion", () => {
    for (const value of [max + 1, -max - 1, 0.5, NaN, Infinity, -Infinity, "0", null, undefined, 0n, {}, []]) {
        for (const data of [v1({ initial: value }), v1({ daily: value }), v1({ events: [{ ...movement(), amount: value }] })])
            assert.throws(() => normalizeDocument(data), /Importo non valido/);
    }
    assert.throws(() => normalizeDocument(v1({ daily: -1 })), /Budget/);
});

test("Individual intermediate overflow preserves movement order and engine rejection", () => {
    for (const sign of [1, -1]) {
        const rejected = v1({ events: [movement(sign * max), movement(sign), movement(-sign)] });
        assert.doesNotThrow(() => validate(rejected));
        assert.throws(() => forecast(rejected), /Importo/);
        assert.throws(() => normalizeDocument(rejected), /Importo/);
        const accepted = { ...rejected, events: [rejected.events[0], rejected.events[2], rejected.events[1]] };
        assert.deepEqual(normalizeDocument(accepted).accounts[0].data, accepted);
    }
    for (const data of [
        v1({ initial: max, daily: 1, events: [movement(1)] }),
        v1({ initial: -max, daily: 1 }),
        v1({ initial: max, daily: 1, end: "2026-12-02", events: [movement(1, "Secondo", "2026-12-02")] })
    ]) {
        assert.throws(() => forecast(data), /Importo/);
        assert.throws(() => normalizeDocument(data), /Importo/);
    }
});

test("Consolidated intermediate overflow preserves account order and end-of-day semantics", () => {
    for (const sign of [1, -1]) {
        const rejected = v2(...[sign * max, sign, -sign].map(initial => v1({ initial })));
        rejected.accounts.forEach(account => assert.doesNotThrow(() => forecast(account.data)));
        assert.throws(() => forecastAccounts(rejected.accounts), /Overflow/);
        assert.throws(() => normalizeDocument(rejected), /Overflow/);
        const accepted = { version: 2, accounts: [rejected.accounts[0], rejected.accounts[2], rejected.accounts[1]] };
        assert.deepEqual(normalizeDocument(accepted), accepted);
    }
    // Aggregate opening funds/daily budgets may exceed safe integers if each
    // account and the ordered consolidated end-of-day balances remain valid.
    const accepted = v2(...[max, max, 1].map(daily => v1({ initial: daily, daily })));
    assert.deepEqual(normalizeDocument(accepted), accepted);
});

test("Mismatched account periods reuse the consolidated engine error", () => {
    for (const data of [v1({ start: "2026-11-30" }), v1({ end: "2026-12-02" })])
        assert.throws(() => normalizeDocument(v2(v1(), data)), /stesso periodo/);
});

test("Leap dates and invalid calendar dates follow canonical validation", () => {
    const data = v1({ start: "2024-02-28", end: "2024-03-01", events: [movement(1, "Bisestile", "2024-02-29")] });
    assert.deepEqual(normalizeDocument(data).accounts[0].data, data);
    assert.equal(forecast(data).days.length, 3);
    for (const invalid of ["2025-02-29", "2026-02-30", "2026-2-01", "2026-13-01"])
        for (const input of [v1({ start: invalid }), v1({ end: invalid }), v1({ events: [movement(0, "Data", invalid)] })])
            assert.throws(() => normalizeDocument(input), /Data/);
});

test("The existing horizon allows 366 inclusive days and rejects longer or reversed periods", () => {
    for (const [start, end, tooFar] of [
        ["2026-01-01", "2027-01-01", "2027-01-02"],
        ["2024-01-01", "2024-12-31", "2025-01-01"]
    ]) {
        const data = v1({ start, end });
        assert.equal(forecast(normalizeDocument(data).accounts[0].data).days.length, 366);
        assert.throws(() => normalizeDocument({ ...data, end: tooFar }), /Intervallo/);
        assert.throws(() => normalizeDocument({ ...data, start: end, end: start }), /Intervallo/);
    }
});

test("Year zero including its leap day stays accepted despite HTML date incompatibility", () => {
    const data = v1({ start: "0000-02-28", end: "0000-03-01", events: [movement(1, "Anno zero", "0000-02-29")] });
    assert.equal(forecast(data).days.length, 3);
    assert.deepEqual(parseDocument(serializeDocument(data)).accounts[0].data, data);
});

test("Negative zero survives normalization and uses standard JSON zero serialization", () => {
    const data = v1({ initial: -0, daily: -0, events: [movement(-0)] });
    const normalized = normalizeDocument(data).accounts[0].data;
    assert.ok(Object.is(normalized.initial, -0));
    assert.ok(Object.is(normalized.daily, -0));
    assert.ok(Object.is(normalized.events[0].amount, -0));
    const text = serializeDocument(data);
    assert.equal(text, serializeDocument(v1({ events: [movement(0)] })));
    const restored = parseDocument(text).accounts[0].data;
    assert.ok(Object.is(restored.initial, 0));
    assert.ok(Object.is(restored.daily, 0));
    assert.ok(Object.is(restored.events[0].amount, 0));
});

test("Exact text limit is accepted, excess rejected, and trusted restore is explicitly unlimited", () => {
    assert.equal(IMPORT_FILE_LIMIT_BYTES, 5_000_000);
    assert.equal(IMPORT_TEXT_LIMIT_CODE_UNITS, 5_000_000);
    const json = JSON.stringify(v1());
    const exact = json.padEnd(IMPORT_TEXT_LIMIT_CODE_UNITS, " ");
    assert.deepEqual(parseDocument(exact), normalizeDocument(v1()));
    assert.throws(() => parseDocument(exact + " "), /Testo JSON troppo grande/);
    assert.deepEqual(parseDocument(exact + " ", { textLimit: null }), normalizeDocument(v1()));
    assert.deepEqual(parseDocument(json, { textLimit: json.length }), normalizeDocument(v1()));
    assert.throws(() => parseDocument(json, { textLimit: json.length - 1 }), /troppo grande/);
    for (const textLimit of [-1, 0.5, NaN, Infinity, "5000000", false])
        assert.throws(() => parseDocument(json, { textLimit }), /Limite testo non valido/);
});

test("Unicode transport text is counted in UTF-16 code units, independently of file bytes", () => {
    const input = v1({ events: [movement(0, "🧪é家族")] });
    const text = JSON.stringify(input);
    assert.ok(Buffer.byteLength(text, "utf8") > text.length);
    assert.ok(text.length > [...text].length);
    assert.deepEqual(parseDocument(text, { textLimit: text.length }), normalizeDocument(input));
    assert.throws(() => parseDocument(text, { textLimit: [...text].length }), /troppo grande/);
});

test("Oversized names and labels serialize completely without document-level transport limits", () => {
    const long = "x".repeat(IMPORT_TEXT_LIMIT_CODE_UNITS);
    const input = v2(v1({ events: [movement(0, long)] }));
    input.accounts[0].name = long;
    const text = serializeDocument(input);
    assert.ok(text.length > IMPORT_TEXT_LIMIT_CODE_UNITS);
    assert.ok(Buffer.byteLength(text, "utf8") > IMPORT_FILE_LIMIT_BYTES);
    const raw = JSON.parse(text);
    assert.equal(raw.accounts[0].name, long);
    assert.equal(raw.accounts[0].data.events[0].label, long);
    assert.deepEqual(parseDocument(text, { textLimit: null }), input);
    assert.throws(() => parseDocument(text), /troppo grande/);
});

test("Inputs are immutable and canonical results share no mutable nested references", () => {
    function freeze(value) {
        if (value && typeof value === "object") {
            Object.values(value).forEach(freeze);
            Object.freeze(value);
        }
        return value;
    }
    for (const input of [v1({ events: [movement(1)] }), v2(v1({ events: [movement(1)] }))]) {
        const before = structuredClone(input);
        freeze(input);
        const output = normalizeDocument(input);
        assert.doesNotThrow(() => serializeDocument(input));
        assert.notStrictEqual(output, input);
        const originalData = input.version === 1 ? input : input.accounts[0].data;
        const data = output.accounts[0].data;
        if (input.version === 2) {
            assert.notStrictEqual(output.accounts, input.accounts);
            assert.notStrictEqual(output.accounts[0], input.accounts[0]);
        }
        assert.notStrictEqual(data, originalData);
        assert.notStrictEqual(data.events, originalData.events);
        assert.notStrictEqual(data.events[0], originalData.events[0]);
        output.accounts[0].name = "Modificato";
        data.initial = 99;
        data.events[0].label = "Modificato";
        data.events.push(movement(2));
        output.accounts.push({ name: "Altro", data: v1() });
        assert.deepEqual(input, before);
        assert.deepEqual(normalizeDocument(input), normalizeDocument(before));
    }
    const input = v2(v1({ events: [movement(1)] }));
    const output = normalizeDocument(input);
    input.accounts[0].data.events[0].amount = 2;
    input.accounts[0].name = "Cambiato";
    assert.equal(output.accounts[0].data.events[0].amount, 1);
    assert.equal(output.accounts[0].name, "Conto 1");
});

test("Malformed JSON uses standard JSON.parse rejection without silent repairs", () => {
    for (const text of ["", "{", "[}", '{"version":1,}', "/* comment */ {}", "\uFEFF{}"])
        assert.throws(() => parseDocument(text), SyntaxError);
});

test("Parsed-Number semantics validate Numbers rather than original numeric token spelling", () => {
    const json = JSON.stringify(v1());
    for (const token of ["1.0", "1e0", "0.99999999999999999", "9007199254740991.1", "-9007199254740991.1", "1e-400", "-0"]) {
        const text = json.replace('"initial":0', `"initial":${token}`);
        const parsed = JSON.parse(text);
        assert.doesNotThrow(() => forecast(parsed));
        assert.ok(Object.is(parseDocument(text).accounts[0].data.initial, parsed.initial));
    }
    assert.throws(() => parseDocument(json.replace('"initial":0', '"initial":9007199254740992')), /Importo/);
});
