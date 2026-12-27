import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import * as api from "./encrypted-document.mjs";
import { normalizeDocument, serializeDocument } from "./document.mjs";

const { ENCRYPTED_DOCUMENT_LIMITS: limits, encryptedDocumentsAvailable: available,
    encryptDocument: encrypt, decryptDocument: decrypt, parseEncryptedEnvelope: parse } = api;
const password = "Synthetïc 🧪 only";
const authError = { message: "Password errata o documento cifrato danneggiato." };
const financial = (changes = {}) => ({ version: 1, start: "2026-12-01", end: "2026-12-01",
    initial: 0, daily: 0, events: [], ...changes });
const event = (amount = 0, label = "Synthetic") => ({ date: "2026-12-01", label, amount });
const workspace = count => ({ version: 2, accounts: Array.from({ length: count },
    () => ({ name: " Synthetic 🧪 ", data: financial() })) });
const b64 = bytes => Buffer.from(bytes).toString("base64url");
const header = () => ({ format: "cashflow-encrypted", version: 1,
    suite: "PBKDF2-SHA256-A256GCM", iterations: 600000,
    salt: b64(new Uint8Array(16)), iv: b64(new Uint8Array(12)),
    ciphertext: b64(new Uint8Array(16)) });
const text = changes => JSON.stringify({ ...header(), ...changes });

// Only the test environment is instrumented; native operations and real native
// CryptoKeys remain authoritative. There are no production test hooks.
async function environment(overrides, run) {
    const descriptors = new Map(Object.keys(overrides).map(name =>
        [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    try {
        for (const [name, value] of Object.entries(overrides))
            Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
        return await run();
    } finally {
        for (const [name, descriptor] of descriptors)
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
    }
}
function observed(overrides = {}) {
    const calls = [];
    const subtle = Object.fromEntries(["importKey", "deriveKey", "encrypt", "decrypt"].map(name =>
        [name, async (...args) => {
            const call = { name, args }; calls.push(call);
            call.result = await (overrides[name] ?? webcrypto.subtle[name].bind(webcrypto.subtle))(...args);
            return call.result;
        }]));
    return { calls, subtle, getRandomValues: webcrypto.getRandomValues.bind(webcrypto) };
}
async function noKdf(run) {
    const native = observed({ importKey() { assert.fail("KDF input imported"); },
        deriveKey() { assert.fail("KDF reached"); } });
    await environment({ crypto: native }, run);
    assert.equal(native.calls.length, 0);
}

// Independent test-side construction of authenticated invalid payloads. This is
// deliberately not encryptDocument(), and not an independent known-answer vector.
// A single fixture key avoids repeated 600000-iteration KDFs for decoder tests.
let fixtureKey;
let fixtureIv = 0;
async function authenticated(bytes) {
    const salt = Uint8Array.from({ length: 16 }, (_, i) => i);
    if (!fixtureKey) {
        const input = await webcrypto.subtle.importKey("raw", new TextEncoder().encode(password),
            "PBKDF2", false, ["deriveKey"]);
        fixtureKey = await webcrypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256",
            iterations: 600000, salt }, input, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
    }
    const iv = new Uint8Array(12);
    new DataView(iv.buffer).setUint32(8, ++fixtureIv);
    const envelope = { ...header(), salt: b64(salt), iv: b64(iv) };
    const additionalData = new TextEncoder().encode(JSON.stringify([
        "cashflow-encrypted", 1, "PBKDF2-SHA256-A256GCM", 600000, envelope.salt, envelope.iv
    ]));
    envelope.ciphertext = b64(await webcrypto.subtle.encrypt({ name: "AES-GCM", iv,
        additionalData, tagLength: 128 }, fixtureKey, bytes));
    return JSON.stringify(envelope);
}
const utf8 = value => new TextEncoder().encode(value);

test("Exact five public exports and unchanged frozen resource contract", () => {
    assert.deepEqual(Object.keys(api).sort(), ["ENCRYPTED_DOCUMENT_LIMITS", "decryptDocument",
        "encryptDocument", "encryptedDocumentsAvailable", "parseEncryptedEnvelope"]);
    assert.ok(Object.isFrozen(limits));
    assert.equal(limits.iterations, 600000);
});
// Node 20 may not expose global crypto in files. Supply native Node Web Crypto
// for this test process, with no browser globals; restore it after the suite.
const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
test.after(() => {
    if (originalCrypto) Object.defineProperty(globalThis, "crypto", originalCrypto);
    else delete globalThis.crypto;
});

test("Native Node facilities work without browser globals", () => assert.equal(available(), true));

for (const missing of ["crypto", "TextEncoder", "TextDecoder", "atob", "btoa"]) {
    test(`Missing ${missing} fails capability and both operations controllably`, async () => {
        await environment({ [missing]: undefined }, async () => {
            assert.equal(available(), false);
            await assert.rejects(encrypt(financial(), password), /nativa non disponibile/);
            await assert.rejects(decrypt(text(), password), /nativa non disponibile/);
        });
    });
}
for (const method of ["getRandomValues", "importKey", "deriveKey", "encrypt", "decrypt"]) {
    test(`Missing native ${method} is unavailable`, async () => {
        const native = observed();
        if (method === "getRandomValues") native[method] = undefined;
        else native.subtle[method] = undefined;
        await environment({ crypto: native }, async () => {
            assert.equal(available(), false);
            await assert.rejects(encrypt(financial(), password), /nativa non disponibile/);
        });
    });
}
test("Insecure window and worker contexts fail before KDF", async () => {
    for (const browser of [{ window: {}, isSecureContext: false },
        { WorkerGlobalScope: class {}, isSecureContext: false }])
        await environment(browser, () => noKdf(async () => {
            assert.equal(available(), false);
            await assert.rejects(encrypt(financial(), password), /nativa non disponibile/);
        }));
    await environment({ window: {}, isSecureContext: true }, () => assert.equal(available(), true));
});
test("Failing random, encoder, base64 and nonfatal decoder are unavailable", async () => {
    for (const overrides of [
        { crypto: { ...observed(), getRandomValues() { throw new Error("unavailable"); } } },
        { TextEncoder: class { encode() { throw new Error("unavailable"); } } },
        { atob() { throw new Error("unavailable"); } }, { btoa: () => "broken" },
        { TextDecoder: class { decode() { return "replacement"; } } }
    ]) await environment(overrides, async () => {
        assert.equal(available(), false);
        await assert.rejects(encrypt(financial(), password), /nativa non disponibile/);
    });
});
test("Asynchronous unsupported KDF is controlled and never returns plaintext", async () => {
    await environment({ crypto: observed({ deriveKey() {
        throw new DOMException("unsupported", "NotSupportedError");
    } }) }, async () => {
        assert.equal(available(), true); // Presence check cannot await algorithm support.
        await assert.rejects(encrypt(financial(), password), /Derivazione/);
    });
});

test("V1 native roundtrip returns detached normalized V2 and canonical transport", async () => {
    const input = financial({ initial: 12345, events: [event(-123)] });
    const before = structuredClone(input);
    const encrypted = await encrypt(input, password);
    const output = await decrypt(encrypted, password);
    assert.deepEqual(output, normalizeDocument(input));
    assert.equal(output.version, 2);
    assert.equal(JSON.stringify(parse(encrypted)), encrypted);
    assert.deepEqual(input, before);
    output.accounts[0].data.events[0].label = "Changed";
    assert.deepEqual(input, before);
    assert.ok(!encrypted.includes("Synthetic"));
});
test("Multi-account ordering, duplicates, Unicode, whitespace and extensions", async () => {
    const input = workspace(2);
    input.extra = "omit";
    input.accounts[0].data.events = [event(0, " \té家🧪e\u0301\n "), event(0, " \té家🧪e\u0301\n "),
        { date: "2025-01-01", label: "Outside \ud800", amount: 0 }];
    const output = await decrypt(parse(await encrypt(input, password)), password);
    assert.deepEqual(output, normalizeDocument(input));
    assert.equal(output.extra, undefined);
});
test("Exact safe integer-cent extrema survive native roundtrip", async () => {
    for (const initial of [Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]) {
        const input = financial({ initial });
        assert.equal((await decrypt(await encrypt(input, password), password)).accounts[0].data.initial, initial);
    }
});
for (const exact of [" \tword \t", "é", "e\u0301", "🧪\ufeff", " "]) {
    test(`Exact password semantics ${JSON.stringify(exact)}`, async () => {
        const encrypted = await encrypt(financial(), exact);
        assert.deepEqual(await decrypt(encrypted, exact), normalizeDocument(financial()));
        const different = exact === "é" ? "e\u0301" : exact === "e\u0301" ? "é" : exact + " ";
        await assert.rejects(decrypt(encrypted, different), authError);
    });
}
test("Invalid passwords fail before import/KDF in both directions", async () => {
    await noKdf(async () => {
        for (const invalid of [undefined, null, {}, new String("x"), "", "x\r", "\nx", "\ud800", "\udfff",
            "\ud800x", "🧪\udfff", "a".repeat(1025), "é".repeat(512) + "a", "🧪".repeat(256) + "a"])
            for (const call of [() => encrypt(financial(), invalid), () => decrypt(text(), invalid)])
                await assert.rejects(call());
    });
});
test("Exact 1024-byte ASCII and supplementary passwords roundtrip", async () => {
    for (const exact of ["a".repeat(1024), "🧪".repeat(256)])
        assert.deepEqual(await decrypt(await encrypt(financial(), exact), exact), normalizeDocument(financial()));
});

test("Fresh independent random salt and IV on repeated exports", async () => {
    const native = observed();
    const allocations = [];
    native.getRandomValues = bytes => {
        allocations.push(bytes);
        return webcrypto.getRandomValues(bytes);
    };
    await environment({ crypto: native }, async () => {
        const first = parse(await encrypt(financial(), password));
        const second = parse(await encrypt(financial(), password));
        assert.notEqual(first.salt, second.salt);
        assert.notEqual(first.iv, second.iv);
        assert.notEqual(first.ciphertext, second.ciphertext);
    });
    assert.deepEqual(allocations.map(bytes => bytes.length), [1, 16, 12, 1, 16, 12]);
    assert.equal(new Set(allocations).size, allocations.length);
});
test("Native keys are nonextractable with exact single usages, suite and AAD", async () => {
    const native = observed();
    await environment({ crypto: native }, async () => {
        const encrypted = await encrypt(financial(), password);
        await decrypt(encrypted, password);
        for (const call of native.calls.filter(call => call.name === "importKey")) {
            assert.equal(call.args[0], "raw"); assert.equal(call.args[2], "PBKDF2");
            assert.equal(call.args[3], false); assert.deepEqual(call.args[4], ["deriveKey"]);
            assert.equal(call.result.extractable, false);
            assert.deepEqual(call.result.usages, ["deriveKey"]);
            await assert.rejects(webcrypto.subtle.exportKey("raw", call.result));
        }
        const derivations = native.calls.filter(call => call.name === "deriveKey");
        assert.equal(derivations.length, 2);
        for (const [i, call] of derivations.entries()) {
            const envelope = parse(encrypted);
            assert.deepEqual(call.args[0], { name: "PBKDF2", hash: "SHA-256", iterations: 600000,
                salt: Uint8Array.from(Buffer.from(envelope.salt, "base64url")) });
            assert.deepEqual(call.args[2], { name: "AES-GCM", length: 256 });
            assert.equal(call.args[3], false);
            assert.deepEqual(call.args[4], [i === 0 ? "encrypt" : "decrypt"]);
            assert.equal(call.result.extractable, false);
            assert.deepEqual(call.result.usages, call.args[4]);
            assert.deepEqual(call.result.algorithm, { name: "AES-GCM", length: 256 });
            await assert.rejects(webcrypto.subtle.exportKey("raw", call.result));
        }
        assert.notStrictEqual(derivations[0].result, derivations[1].result);
        for (const call of native.calls.filter(call => ["encrypt", "decrypt"].includes(call.name))) {
            const envelope = parse(encrypted);
            assert.deepEqual(Object.keys(call.args[0]).sort(), ["additionalData", "iv", "name", "tagLength"]);
            assert.equal(call.args[0].name, "AES-GCM"); assert.equal(call.args[0].tagLength, 128);
            assert.equal(b64(call.args[0].iv), envelope.iv);
            assert.equal(new TextDecoder().decode(call.args[0].additionalData), JSON.stringify([
                envelope.format, envelope.version, envelope.suite, envelope.iterations, envelope.salt, envelope.iv
            ]));
        }
    });
});

test("Wrong password, ciphertext, tag, salt and IV share authentication error", async () => {
    const encrypted = await encrypt(financial(), password);
    await assert.rejects(decrypt(encrypted, "wrong"), authError);
    for (const [field, index] of [["ciphertext", 0], ["ciphertext", -1], ["salt", 0], ["iv", 0]]) {
        const changed = { ...parse(encrypted) };
        const bytes = Buffer.from(changed[field], "base64url");
        bytes[index < 0 ? bytes.length + index : index] ^= 1;
        changed[field] = b64(bytes);
        await assert.rejects(decrypt(JSON.stringify(changed), password), authError);
    }
});
test("Unsupported headers and malformed transport reject before KDF", async () => {
    await noKdf(async () => {
        for (const invalid of [text({ format: "other" }), text({ version: 2 }), text({ suite: "AES-GCM" }),
            text({ iterations: 599999 }), text({ iterations: 600001 }), text({ iterations: 1e100 }),
            text({ salt: "A".repeat(21) + "B" }), text({ iv: "A" }), text({ ciphertext: "" }),
            text({ ciphertext: "A".repeat(limits.ciphertextCharacters + 1) }),
            " ".repeat(limits.envelopeCodeUnits + 1), " " + text(), "\ufeff" + text(), "{}", "null", "["])
            await assert.rejects(decrypt(invalid, password));
    });
});
test("Caller objects, including frozen ones, cannot bypass validation or run methods", async () => {
    const forbiddenCalls = { getter: 0, toJSON: 0, toString: 0 };
    await noKdf(async () => {
        const getter = { ...header() };
        Object.defineProperty(getter, "salt", { get() { forbiddenCalls.getter++; assert.fail("getter called"); } });
        const hidden = { ...header() }; Object.defineProperty(hidden, "extra", { value: true });
        for (const invalid of [Object.freeze({ ...header(), iterations: 1 }), getter, hidden,
            { ...header(), toJSON() { forbiddenCalls.toJSON++; assert.fail("toJSON called"); } },
            { ...header(), [Symbol("extra")]: true }, Object.create(header()), new String(text()), [],
            { ...header(), salt: { toString() { forbiddenCalls.toString++; assert.fail("toString called"); } } }])
            await assert.rejects(decrypt(invalid, password),
                /Unsupported|primitive encrypted envelope|Unexpected encrypted envelope|plain encrypted envelope/);
    });
    assert.deepEqual(forbiddenCalls, { getter: 0, toJSON: 0, toString: 0 });
    const envelope = parse(await encrypt(financial(), password));
    const nullPrototype = Object.assign(Object.create(null), envelope);
    assert.deepEqual(await decrypt(nullPrototype, password), normalizeDocument(financial()));
});
test("Caller financial and envelope mutations after call cannot alter async source", async () => {
    const input = financial({ events: [event(42, "Before")] });
    const expected = normalizeDocument(input);
    const pending = encrypt(input, password);
    input.events[0].amount = 99; input.events[0].label = "After"; input.events.push(event());
    const envelope = { ...parse(await pending) };
    const decrypted = decrypt(envelope, password);
    envelope.salt = "invalid"; envelope.ciphertext = "invalid"; envelope.version = 2;
    assert.deepEqual(await decrypted, expected);
});

for (const [name, payload, expected] of [
    ["invalid UTF-8", new Uint8Array([0xc0, 0xaf]), /encoded data|encoding/i],
    ["leading BOM", utf8("\ufeff" + JSON.stringify(financial())), /BOM/],
    ["invalid JSON", utf8("{bad"), SyntaxError],
    ["invalid financial document", utf8(JSON.stringify(financial({ initial: 0.5 }))), /Importo/],
    ["ordered financial overflow", utf8(JSON.stringify(financial({ events: [event(Number.MAX_SAFE_INTEGER), event(1), event(-1)] }))), /Importo|Overflow/],
    ["257 accounts", utf8(JSON.stringify({ version: 2, accounts: Array(257).fill(null) })), /account limit/],
    ["empty authenticated plaintext", new Uint8Array(), SyntaxError]
]) test(`Authenticated ${name} is rejected after native authentication`, async () => {
    await assert.rejects(decrypt(await authenticated(payload), password), expected);
});
test("Authenticated quota rejection precedes account data validation", async () => {
    const encrypted = await authenticated(utf8(JSON.stringify({ version: 2, accounts: Array(257).fill(null) })));
    await assert.rejects(decrypt(encrypted, password), /account limit/);
});
test("256 accounts export/import; 257 reject before data access or KDF", async () => {
    const input = workspace(256);
    assert.deepEqual(await decrypt(await encrypt(input, password), password), input);
    const excess = workspace(257);
    let dataReads = 0;
    Object.defineProperty(excess.accounts[0], "data", { get() { dataReads++; assert.fail("forecast input accessed"); } });
    await noKdf(() => assert.rejects(encrypt(excess, password), /account limit/));
    assert.equal(dataReads, 0);
});
test("Exact 5000000-byte canonical export/import and plus one, ASCII and Unicode", async () => {
    for (const prefix of ["x", "🧪é家"]) {
        const input = financial({ events: [event(0, prefix)] });
        input.events[0].label += "x".repeat(limits.plaintextBytes - Buffer.byteLength(serializeDocument(input)));
        const encrypted = await encrypt(input, password);
        assert.equal(encrypted.length, limits.envelopeBytes);
        assert.equal(Buffer.from(parse(encrypted).ciphertext, "base64url").length, limits.ciphertextBytes);
        assert.deepEqual(await decrypt(encrypted, password), normalizeDocument(input));
        input.events[0].label += "x";
        await noKdf(() => assert.rejects(encrypt(input, password), /limit/));
    }
});
test("Authenticated exact byte limit with JSON whitespace remains accepted", async () => {
    const source = JSON.stringify(financial());
    const bytes = utf8(source.padEnd(limits.plaintextBytes, " "));
    assert.deepEqual(await decrypt(await authenticated(bytes), password), normalizeDocument(financial()));
    const oversized = await authenticated(new Uint8Array(limits.plaintextBytes + 1));
    await noKdf(() => assert.rejects(decrypt(oversized, password), /limit/));
});
test("Invalid financial and excessive declared text fail before KDF without input mutation", async () => {
    await noKdf(async () => {
        for (const input of [financial({ initial: 0.5 }), financial({ initial: Number.MAX_SAFE_INTEGER + 1 }),
            financial({ events: [event(0, "x".repeat(limits.plaintextCodeUnits + 1))] }),
            financial({ events: [event(0, "🧪".repeat(1250001))] })]) {
            const before = structuredClone(input);
            await assert.rejects(encrypt(input, password));
            assert.deepEqual(input, before);
        }
    });
});

test("Owned password/plaintext buffers zero only after native consumers settle", async () => {
    const native = observed({
        async importKey(...args) {
            const before = Uint8Array.from(args[1]);
            await Promise.resolve();
            assert.deepEqual(args[1], before);
            return webcrypto.subtle.importKey(...args);
        },
        async encrypt(...args) {
            const before = Uint8Array.from(args[2]);
            await Promise.resolve(); assert.deepEqual(args[2], before);
            return webcrypto.subtle.encrypt(...args);
        }
    });
    await environment({ crypto: native }, async () => {
        const encrypted = await encrypt(financial(), password);
        await decrypt(encrypted, password);
    });
    for (const call of native.calls.filter(call => call.name === "importKey"))
        assert.ok(call.args[1].every(byte => byte === 0));
    assert.ok(native.calls.find(call => call.name === "encrypt").args[2].every(byte => byte === 0));
    const decrypted = native.calls.find(call => call.name === "decrypt").result;
    assert.ok(new Uint8Array(decrypted).every(byte => byte === 0));
});
test("Failure cleanup at validation, import, derive, encrypt and decrypt", async () => {
    for (const stage of ["validation", "importKey", "deriveKey", "encrypt"]) {
        const native = observed(stage === "validation" ? {} : { [stage]: async () => {
            await Promise.resolve(); throw new Error("synthetic native failure");
        } });
        const encoded = [];
        const OriginalEncoder = TextEncoder;
        await environment({ crypto: native, TextEncoder: class extends OriginalEncoder {
            encode(value) { const result = super.encode(value); encoded.push([value, result]); return result; }
        } }, () => assert.rejects(encrypt(stage === "validation" ? financial({ daily: -1 }) : financial(), password)));
        const passwordBuffer = encoded.find(([value]) => value === password)[1];
        assert.ok(passwordBuffer.every(byte => byte === 0));
        const plaintext = encoded.find(([value]) => value.startsWith('{\n'))?.[1];
        if (plaintext) assert.ok(plaintext.every(byte => byte === 0));
    }
    const encrypted = await encrypt(financial(), password);
    const native = observed();
    await environment({ crypto: native }, () => assert.rejects(decrypt(encrypted, "wrong"), authError));
    assert.ok(native.calls.find(call => call.name === "importKey").args[1].every(byte => byte === 0));
});
test("Authenticated invalid plaintext is wiped when decode/validation fails", async () => {
    for (const bytes of [new Uint8Array([0xff]), utf8("{"), utf8("null")]) {
        const encrypted = await authenticated(bytes);
        const native = observed();
        await environment({ crypto: native }, () => assert.rejects(decrypt(encrypted, password)));
        assert.ok(new Uint8Array(native.calls.find(call => call.name === "decrypt").result).every(byte => byte === 0));
    }
});
test("Unrelated native decrypt failures are not mislabeled as authentication errors", async () => {
    const encrypted = await encrypt(financial(), password);
    await environment({ crypto: observed({ decrypt() {
        throw new DOMException("unsupported", "NotSupportedError");
    } }) }, async () => {
        await assert.rejects(decrypt(encrypted, password), error => {
            assert.match(error.message, /nativa non disponibile/);
            assert.notEqual(error.message, authError.message);
            return true;
        });
    });
});
test("Random generation failure after capability probe has no plaintext fallback", async () => {
    const native = observed();
    native.getRandomValues = bytes => {
        if (bytes.length > 1) throw new Error("synthetic random failure");
        return webcrypto.getRandomValues(bytes);
    };
    await environment({ crypto: native }, () => assert.rejects(encrypt(financial(), password), /casuale nativa/));
    assert.equal(native.calls.length, 0);
});

test("Authentication failure never decodes unauthenticated plaintext", async () => {
    const envelope = { ...parse(await encrypt(financial(), password)) };
    const bytes = Buffer.from(envelope.ciphertext, "base64url"); bytes[0] ^= 1;
    envelope.ciphertext = b64(bytes);
    const decoded = [];
    const NativeDecoder = TextDecoder;
    await environment({ TextDecoder: class extends NativeDecoder {
        decode(bytes) { decoded.push(bytes.length); return super.decode(bytes); }
    } }, () => assert.rejects(decrypt(envelope, password), authError));
    // Only the three tiny facility probes ran, never a document decoder.
    assert.deepEqual(decoded, [6, 3, 1]);
});
test("Financial input is not consulted again while key derivation is pending", async () => {
    const input = financial({ events: [event(1)] });
    const expected = normalizeDocument(input);
    const pending = encrypt(input, password);
    let reads = 0;
    for (const field of Object.keys(input)) Object.defineProperty(input, field, {
        get() { reads++; assert.fail("caller input reread after first await"); }, configurable: true
    });
    assert.deepEqual(await decrypt(await pending, password), expected);
    assert.equal(reads, 0);
});

test("Original one-then-257 accounts getter rejects without invocation before native KDF", async () => {
    let reads = 0;
    const input = { version: 2, get accounts() { return workspace(++reads <= 3 ? 1 : 257).accounts; } };
    await noKdf(() => assert.rejects(encrypt(input, password), {
        name: "TypeError", message: "Expected financial data property without accessor"
    }));
    assert.equal(reads, 0);
});

test("Nested financial accessors and array indices reject without invocation before KDF", async () => {
    const locations = [
        input => [input, "version"], input => [input, "accounts"],
        input => [input.accounts, "0"], input => [input.accounts[0], "name"],
        input => [input.accounts[0], "data"],
        ...["version", "start", "end", "initial", "daily", "events"].map(field =>
            input => [input.accounts[0].data, field]),
        input => [input.accounts[0].data.events, "0"],
        ...["date", "label", "amount"].map(field =>
            input => [input.accounts[0].data.events[0], field])
    ];
    let reads = 0;
    await noKdf(async () => {
        for (const locate of locations) {
            const input = workspace(1);
            input.accounts[0].data.events.push(event());
            const [target, field] = locate(input);
            Object.defineProperty(target, field, { get() { reads++; assert.fail("nested getter invoked"); } });
            await assert.rejects(encrypt(input, password), /financial data property without accessor/);
        }
        for (const field of ["version", "start", "end", "initial", "daily", "events"]) {
            const input = financial();
            Object.defineProperty(input, field, { get() { reads++; assert.fail("V1 getter invoked"); } });
            await assert.rejects(encrypt(input, password), /financial data property without accessor/);
        }
    });
    assert.equal(reads, 0);
});

test("Quota and sparse-event bounds reject before array access and native KDF", async () => {
    let reads = 0;
    const excess = workspace(257);
    Object.defineProperty(excess.accounts, "0", { get() { reads++; assert.fail("account index read"); } });
    const events = [];
    events.length = 0xffffffff;
    Object.defineProperty(events, "0", { get() { reads++; assert.fail("event index read"); } });
    await noKdf(async () => {
        await assert.rejects(encrypt(excess, password), /account limit/);
        await assert.rejects(encrypt(financial({ events }), password), /Plaintext byte limit/);
    });
    assert.equal(reads, 0);
});

for (const version of [1, 2]) {
    for (const nullPrototype of [false, true]) {
        test(`V${version} ${nullPrototype ? "null-prototype" : "plain frozen"} financial export/import symmetry`, async () => {
            const data = financial({ initial: 12345, daily: 1,
                events: [event(-123, " \té家🧪e\u0301\n "), event(-123, " \té家🧪e\u0301\n ")] });
            const input = version === 1 ? data : { version: 2, accounts: [
                { name: " 同じ 🧪 ", data }, { name: " 同じ 🧪 ", data }
            ] };
            const expected = normalizeDocument(input);
            const objects = [data, ...data.events];
            if (version === 2) objects.push(input, ...input.accounts);
            let calls = 0;
            for (const value of objects) {
                if (nullPrototype) Object.setPrototypeOf(value, null);
                Object.defineProperty(value, "ignored", { get() { calls++; assert.fail("unknown getter read"); } });
                Object.defineProperty(value, "toJSON", { get() { calls++; assert.fail("toJSON read"); } });
                Object.freeze(value);
            }
            Object.freeze(data.events);
            if (version === 2) Object.freeze(input.accounts);
            const encrypted = await encrypt(input, password);
            for (const representation of [encrypted, parse(encrypted), { ...parse(encrypted) },
                Object.assign(Object.create(null), parse(encrypted))]) {
                const output = await decrypt(representation, password);
                assert.deepEqual(output, expected);
                assert.equal(serializeDocument(output), serializeDocument(expected));
            }
            assert.equal(calls, 0);
        });
    }
}

test("Nested V2 and account-array mutations during KDF cannot change the captured export", async () => {
    const input = workspace(2);
    input.accounts[0].data.events.push(event(42, "Before"));
    const expected = normalizeDocument(input);
    const native = observed({ async importKey(...args) {
        input.accounts[0].name = "After";
        input.accounts[0].data.events[0].amount = 999;
        input.accounts[0].data.events[0].label = "After";
        input.accounts[0].data.events.push(event(123));
        input.accounts[1].data = financial({ initial: 999 });
        input.accounts.length = 257;
        input.version = 1;
        await Promise.resolve();
        return webcrypto.subtle.importKey(...args);
    } });
    let reads = 0;
    const encrypted = await environment({ crypto: native }, async () => {
        const pending = encrypt(input, password);
        Object.defineProperty(input, "accounts", { get() { reads++; assert.fail("async accounts reread"); } });
        return pending;
    });
    assert.deepEqual(await decrypt(encrypted, password), expected);
    assert.equal(reads, 0);
});
