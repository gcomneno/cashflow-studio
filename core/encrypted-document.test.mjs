import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import * as publicContract from "./encrypted-document.mjs";
import { normalizeDocument, serializeDocument } from "./document.mjs";

const { ENCRYPTED_DOCUMENT_LIMITS: limits, parseEncryptedEnvelope: parse } = publicContract;
const salt = "AAECAwQFBgcICQoLDA0ODw";
const iv = "EBESExQVFhcYGRob";
const ciphertext = "AAAAAAAAAAAAAAAAAAAAAA";
const envelope = (changes = {}) => ({
    format: "cashflow-encrypted", version: 1, suite: "PBKDF2-SHA256-A256GCM",
    iterations: 600000, salt, iv, ciphertext, ...changes
});
const canonical = changes => JSON.stringify(envelope(changes));
const b64 = bytes => Buffer.from(bytes).toString("base64url");
const financial = (changes = {}) => ({
    version: 1, start: "2026-12-01", end: "2026-12-01",
    initial: 0, daily: 0, events: [], ...changes
});
const event = (amount = 0, label = "Sintetico") => ({ date: "2026-12-01", label, amount });
const workspace = count => ({
    version: 2, accounts: Array.from({ length: count }, () => ({ name: "Duplicato", data: financial() }))
});

// Test-only lexical harness: rewrite only the five accepted export declarations
// and the exact import, then inject the real document dependency.
// This exercises private boundaries without changing production exports or hooks.
const source = readFileSync(new URL("./encrypted-document.mjs", import.meta.url), "utf8");
const declarations = [
    'import { normalizeDocument, serializeDocument } from "./document.mjs";',
    "export const ENCRYPTED_DOCUMENT_LIMITS =",
    "export function parseEncryptedEnvelope(",
    "export function encryptedDocumentsAvailable(",
    "export async function encryptDocument(",
    "export async function decryptDocument("
];
let body = source;
for (const declaration of declarations) {
    assert.equal(body.split(declaration).length - 1, 1, `Expected exactly one ${declaration}`);
    body = body.replace(declaration, declaration.startsWith("import ") ? "" : declaration.slice(7));
}
const loadPrivate = compileFunction(body + `
return { boundedUtf8Length, validateBase64url, canonicalEnvelope,
    encodeAdditionalData, encodePassword, parseDecodedDocument,
    decodeDocumentBytes, serializeBoundedDocument, parseEncryptedEnvelope };
`, ["normalizeDocument", "serializeDocument", "atob", "TextEncoder", "TextDecoder", "JSON"]);
const helpers = (overrides = {}) => loadPrivate(
    overrides.normalizeDocument ?? normalizeDocument, overrides.serializeDocument ?? serializeDocument,
    overrides.atob ?? atob, overrides.TextEncoder ?? TextEncoder,
    overrides.TextDecoder ?? TextDecoder, overrides.JSON ?? JSON
);
const pure = helpers();
const jsonBytes = text => new TextEncoder().encode(text);

test("Public API contains exactly the five accepted declarations", () => {
    assert.deepEqual(Object.keys(publicContract).sort(), ["ENCRYPTED_DOCUMENT_LIMITS", "decryptDocument",
        "encryptDocument", "encryptedDocumentsAvailable", "parseEncryptedEnvelope"]);
    assert.ok(Object.isFrozen(limits));
    assert.throws(() => { limits.accounts = 257; }, TypeError);
});

test("Every frozen resource constant matches the V1 contract", () => {
    assert.deepEqual(limits, {
        envelopeBytes: 6666855, envelopeCodeUnits: 6666855,
        ciphertextCharacters: 6666688, ciphertextBytes: 5000016, minimumCiphertextBytes: 16,
        plaintextBytes: 5000000, plaintextCodeUnits: 5000000,
        passwordCodeUnits: 1024, passwordBytes: 1024, accounts: 256, iterations: 600000,
        saltBytes: 16, saltCharacters: 22, ivBytes: 12, ivCharacters: 16,
        tagBytes: 16, envelopeOverheadBytes: 167, aadBytes: 99
    });
});

test("Valid canonical minimum envelope returns a fresh frozen object containing only scalars", () => {
    const result = parse(canonical());
    assert.deepEqual(result, envelope());
    assert.ok(Object.isFrozen(result));
    assert.deepEqual(Object.keys(result), ["format", "version", "suite", "iterations", "salt", "iv", "ciphertext"]);
    assert.ok(Object.values(result).every(value => ["number", "string"].includes(typeof value)));
    assert.notStrictEqual(result, parse(canonical()));
    assert.throws(() => { result.salt = "invalid"; }, TypeError);
    assert.throws(() => parse(Object.freeze(envelope())), /text/);
});

for (const [field, values] of Object.entries({
    format: ["other", "", 1, null], version: [0, 2, "1", null, true],
    suite: ["AES-GCM", "PBKDF2-SHA256-A128GCM", "", null, 1],
    iterations: [0, 599999, 600001, 600000.5, "600000", null, true, 1e100],
    salt: [null, 1, [], {}], iv: [null, 1, [], {}], ciphertext: [null, 1, [], {}]
})) {
    test(`Reject unsupported values and wrong types for ${field}`, () => {
        for (const value of values) assert.throws(() => parse(canonical({ [field]: value })), `${field}=${JSON.stringify(value)}`);
    });
}

for (const field of Object.keys(envelope())) {
    test(`Reject missing ${field}`, () => {
        const value = envelope();
        delete value[field];
        assert.throws(() => parse(JSON.stringify(value)));
    });
    test(`Reject duplicate ${field}, including an identical value`, () => {
        const text = canonical().replace("{", `{${JSON.stringify(field)}:${JSON.stringify(envelope()[field])},`);
        assert.throws(() => parse(text), /Noncanonical/);
    });
    test(`Reject alternate ordering of ${field}`, () => {
        const value = envelope();
        const fields = Object.keys(value);
        const position = fields.indexOf(field);
        [fields[position], fields[(position + 1) % fields.length]] = [fields[(position + 1) % fields.length], fields[position]];
        assert.throws(() => parse(JSON.stringify(Object.fromEntries(fields.map(key => [key, value[key]])))), /Noncanonical/);
    });
    test(`Reject escaped spelling of ${field}`, () => {
        const escaped = `"\\u${field.charCodeAt(0).toString(16).padStart(4, "0")}${field.slice(1)}"`;
        assert.throws(() => parse(canonical().replace(JSON.stringify(field), escaped)), /Noncanonical/);
    });
}

test("Reject extra fields including __proto__", () => {
    for (const field of ["extra", "__proto__", "constructor"])
        assert.throws(() => parse(canonical().replace("{", `{${JSON.stringify(field)}:null,`)));
});

test("Reject alternate numeric token spellings even if native parse produces the same Number", () => {
    for (const version of ["1.0", "1e0", "1E+0", "0.99999999999999999"])
        assert.throws(() => parse(canonical().replace('"version":1', `"version":${version}`)), /Noncanonical/);
    for (const iterations of ["600000.0", "6e5", "600000e0", "600000.00000000001"])
        assert.throws(() => parse(canonical().replace('"iterations":600000', `"iterations":${iterations}`)), /Noncanonical/);
});

test("Reject escaped values, BOM, whitespace, pretty JSON and final newline", () => {
    const text = canonical();
    for (const invalid of ["\ufeff" + text, " " + text, text + " ", text + "\n", text + "\r\n",
        text.replace(":1", ": 1"), text.replace(",", ",\t"), JSON.stringify(envelope(), null, 2),
        text.replace("cashflow", "\\u0063ashflow"), text.replace(salt, "\\u0041" + salt.slice(1))])
        assert.throws(() => parse(invalid));
});

test("Reject non-ASCII characters before native JSON parsing", () => {
    let forbiddenCalls = 0;
    const guarded = helpers({ JSON: { parse() { forbiddenCalls++; assert.fail("JSON.parse reached"); } } });
    for (const character of ["é", "家", "🧪", "\ud800", "\u00a0", "\ufeff"])
        assert.throws(() => guarded.parseEncryptedEnvelope(canonical().replace(salt, character + salt.slice(1))), /ASCII/);
    assert.equal(forbiddenCalls, 0);
});

test("Unsupported metadata fails before native base64 decoding", () => {
    let forbiddenCalls = 0;
    const guarded = helpers({ atob() { forbiddenCalls++; assert.fail("atob reached"); } });
    for (const changes of [{ format: "other" }, { version: 2 }, { suite: "other" }, { iterations: 599999 }, { iterations: 600001 }])
        assert.throws(() => guarded.parseEncryptedEnvelope(canonical(changes)), /Unsupported/);
    assert.equal(forbiddenCalls, 0);
});

test("Envelope maximum-plus-one is rejected before native JSON.parse", () => {
    let forbiddenCalls = 0;
    const guarded = helpers({ JSON: { parse() { forbiddenCalls++; assert.fail("JSON.parse reached"); } } });
    assert.throws(() => guarded.parseEncryptedEnvelope(" ".repeat(limits.envelopeCodeUnits + 1)), /Envelope limit/);
    assert.equal(forbiddenCalls, 0);
});

test("Reject malformed JSON and non-object roots using native JSON.parse", () => {
    for (const text of ["", "{", "[}", "null", "[]", "1", "true", '"text"', '{"format":1,}', "/*comment*/{}", canonical() + "{}"])
        assert.throws(() => parse(text));
    for (const value of [undefined, null, {}, [], 1, new String(canonical())])
        assert.throws(() => parse(value), /text/);
});

for (const field of ["salt", "iv", "ciphertext"]) {
    test(`Reject invalid base64url alphabet and padding in ${field}`, () => {
        for (const character of ["+", "/", "=", " ", "\t", "\n", "!", ".", "é", "\u0000"])
            assert.throws(() => parse(canonical({ [field]: character + envelope()[field].slice(1) })));
        assert.throws(() => parse(canonical({ [field]: envelope()[field] + "=" })));
    });
}

test("Salt and IV accept exactly their decoded and encoded lengths", () => {
    for (const length of [0, 1, 12, 15, 17, 18, 19])
        assert.throws(() => parse(canonical({ salt: b64(new Uint8Array(length)) })));
    for (const length of [0, 1, 11, 13, 14, 16])
        assert.throws(() => parse(canonical({ iv: b64(new Uint8Array(length)) })));
    assert.doesNotThrow(() => parse(canonical({ salt: b64(new Uint8Array(16)), iv: b64(new Uint8Array(12)) })));
});

test("Reject all nonzero unused trailing bits for salt and ciphertext", () => {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    for (const field of ["salt", "ciphertext"]) {
        const base = "A".repeat(21);
        for (let low = 1; low < 16; low++)
            assert.throws(() => parse(canonical({ [field]: base + alphabet[low] })), /trailing bits/);
    }
    for (const low of [1, 2, 3])
        assert.throws(() => parse(canonical({ ciphertext: "A".repeat(22) + alphabet[low] })), /trailing bits/);
});

test("Base64url canonicality agrees with native re-encoding across residues and all final characters", () => {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    for (const length of [22, 23, 24, 25, 26, 27, 28]) {
        for (const last of alphabet) {
            const text = "A".repeat(length - 1) + last;
            const reference = Buffer.from(text, "base64url").toString("base64url");
            if (reference === text) assert.doesNotThrow(() => pure.validateBase64url(text, 16, 21));
            else assert.throws(() => pure.validateBase64url(text, 16, 21));
        }
    }
    assert.doesNotThrow(() => parse(canonical({ salt: b64(new Uint8Array(16).fill(255)),
        iv: b64(new Uint8Array(12).fill(255)), ciphertext: b64(new Uint8Array(17).fill(251)) })));
});

test("Ciphertext accepts all three base64 residues and rejects every length below the tag", () => {
    for (let length = 0; length < 16; length++)
        assert.throws(() => parse(canonical({ ciphertext: b64(new Uint8Array(length)) })));
    for (const length of [16, 17, 18, 19])
        assert.doesNotThrow(() => parse(canonical({ ciphertext: b64(new Uint8Array(length)) })));
    for (const length of [21, 25, 29])
        assert.throws(() => parse(canonical({ ciphertext: "A".repeat(length) })));
});

test("Exact maximum ciphertext and envelope bytes/code units are accepted", () => {
    const encoded = b64(new Uint8Array(limits.ciphertextBytes));
    const text = canonical({ ciphertext: encoded });
    assert.equal(encoded.length, limits.ciphertextCharacters);
    assert.equal(text.length, limits.envelopeCodeUnits);
    assert.equal(Buffer.byteLength(text), limits.envelopeBytes);
    assert.equal(parse(text).ciphertext, encoded);
    assert.equal(atob(encoded).length, limits.ciphertextBytes);
    assert.throws(() => parse(text + " "), /Envelope limit/); // Exact envelope maximum + one.
    assert.throws(() => parse(canonical({ ciphertext: encoded + "A" })), /Envelope limit/);
});

test("Ciphertext maximum-plus-one decoded byte and encoded character fail before native decoding", () => {
    let decoded = false;
    const guarded = helpers({ atob() { decoded = true; assert.fail("atob reached"); } });
    for (const text of ["A".repeat(limits.ciphertextCharacters + 1), b64(new Uint8Array(limits.ciphertextBytes + 1))])
        assert.throws(() => guarded.validateBase64url(text, limits.minimumCiphertextBytes, limits.ciphertextBytes), /length/);
    assert.equal(decoded, false);
    assert.throws(() => guarded.parseEncryptedEnvelope(" ".repeat(limits.envelopeCodeUnits + 1)), /Envelope limit/);
    assert.equal(decoded, false);
});

test("Alphabet validation precedes native decoding and decoded length is checked", () => {
    let forbiddenCalls = 0;
    const early = helpers({ atob() { forbiddenCalls++; assert.fail("atob reached"); } });
    for (const text of [ciphertext + "\n", ciphertext + " ", "_".repeat(22) + "\t"])
        assert.throws(() => early.validateBase64url(text, 16, 20), /alphabet/);
    const guarded = helpers({ atob: () => "" });
    assert.throws(() => guarded.validateBase64url(salt, 16, 16), /Incorrect.*length/);
    assert.equal(forbiddenCalls, 0);
});

test("Explicit canonical serialization is independent of object property insertion order", () => {
    assert.equal(pure.canonicalEnvelope(Object.fromEntries(Object.entries(envelope()).reverse())), canonical());
});

test("AAD is exactly the specified 99 ASCII bytes with no newline", () => {
    const expected = '["cashflow-encrypted",1,"PBKDF2-SHA256-A256GCM",600000,"AAECAwQFBgcICQoLDA0ODw","EBESExQVFhcYGRob"]';
    const bytes = pure.encodeAdditionalData(salt, iv);
    assert.equal(expected.length, 99);
    assert.deepEqual(bytes, Uint8Array.from(Buffer.from(expected, "ascii")));
    assert.equal(bytes.length, limits.aadBytes);
    assert.ok(bytes.every(byte => byte < 128));
    for (const [badSalt, badIv] of [[salt + "=", iv], [salt.slice(0, -1) + "x", iv], [salt, iv + "A"]])
        assert.throws(() => pure.encodeAdditionalData(badSalt, badIv));
});

test("Resource arithmetic independently derives ciphertext, envelope overhead and AAD lengths", () => {
    const encodedLength = bytes => 4 * Math.floor(bytes / 3) + [0, 2, 3][bytes % 3];
    assert.equal(limits.ciphertextBytes, limits.plaintextBytes + limits.tagBytes);
    assert.equal(encodedLength(limits.ciphertextBytes), limits.ciphertextCharacters);
    assert.equal(encodedLength(16), limits.saltCharacters);
    assert.equal(encodedLength(12), limits.ivCharacters);
    assert.equal(canonical().length - ciphertext.length, 167);
    assert.equal(limits.envelopeBytes, limits.envelopeOverheadBytes + limits.ciphertextCharacters);
    assert.equal(limits.envelopeCodeUnits, limits.envelopeBytes);
    assert.equal(pure.encodeAdditionalData("A".repeat(22), "A".repeat(16)).byteLength, 99);
});

test("Bounded UTF-8 preflight agrees with native encoding, including surrogate pairs and lone units", () => {
    for (const text of ["", "ASCII", "é", "家", "🧪", "é家🧪", "\ud800", "\udfff", "\ud800A", "\ud800\ud800\udc00"]) {
        const length = new TextEncoder().encode(text).length;
        assert.equal(pure.boundedUtf8Length(text, length), length);
        if (length) assert.throws(() => pure.boundedUtf8Length(text, length - 1), /UTF-8 byte limit/);
    }
});

test("Password scalar validation rejects empty/type errors, CR/LF and unpaired surrogates", () => {
    for (const password of [undefined, null, 1, [], {}, new String("x"), "", "x\r", "\nx", "\r\n",
        "\ud800", "\udfff", "x\ud800x", "\ud800\ud800", "\udc00\ud800", "🧪\udfff"])
        assert.throws(() => pure.encodePassword(password));
});

test("Passwords preserve spaces, tabs, BOM, scalar Unicode and distinct NFC/NFD encodings", () => {
    for (const password of [" ", "\t", " x ", "\u00a0", "\ufeff", "🧪", "é", "e\u0301"])
        assert.deepEqual(pure.encodePassword(password), jsonBytes(password));
    assert.notDeepEqual(pure.encodePassword("é"), pure.encodePassword("e\u0301"));
    assert.notDeepEqual(pure.encodePassword(" x "), pure.encodePassword("x"));
});

test("Passwords accept exactly 1024 UTF-8 bytes and code units without truncation", () => {
    for (const password of ["a".repeat(1024), "é".repeat(512), "家".repeat(341) + "a", "🧪".repeat(256)])
        assert.deepEqual(pure.encodePassword(password), jsonBytes(password));
    for (const password of ["a".repeat(1025), "é".repeat(512) + "a", "家".repeat(341) + "aa", "🧪".repeat(256) + "a"])
        assert.throws(() => pure.encodePassword(password), /limit/);
});

test("Password byte and preliminary code unit limits precede encoded allocation", () => {
    let forbiddenCalls = 0;
    const guarded = helpers({ TextEncoder: class { constructor() { forbiddenCalls++; assert.fail("TextEncoder allocated"); } } });
    for (const password of ["a".repeat(1025), "é".repeat(513), "\ud800", "\n"])
        assert.throws(() => guarded.encodePassword(password), /limit|surrogate|CR or LF/);
    assert.equal(forbiddenCalls, 0);
});

test("Document boundaries preserve authoritative V1/V2 serialization, Unicode, duplicates and unknown omission", () => {
    const data = financial({ initial: -0, extra: "omit", events: [event(1, " \té家🧪e\u0301\n "), event(1, " \té家🧪e\u0301\n ")] });
    const input = { version: 2, extra: "omit", accounts: [
        { name: " 同じ 🧪 ", data, extra: "omit" }, { name: " 同じ 🧪 ", data: financial() }
    ] };
    for (const document of [data, input, financial({ events: [event(0, "Lone \ud800 kept by JSON escaping")] })]) {
        const original = structuredClone(document);
        const text = pure.serializeBoundedDocument(document);
        assert.equal(text, serializeDocument(document));
        assert.deepEqual(pure.parseDecodedDocument(text), normalizeDocument(JSON.parse(text)));
        assert.deepEqual(pure.decodeDocumentBytes(jsonBytes(text)), normalizeDocument(JSON.parse(text)));
        assert.deepEqual(document, original);
    }
});

test("Financial JSON keeps parsed-Number, unknown field and ordinary whitespace semantics", () => {
    const text = JSON.stringify(financial({ extra: "x" })).replace('"initial":0', '"initial":0.99999999999999999');
    assert.equal(pure.parseDecodedDocument("\n " + text + "\t").accounts[0].data.initial, 1);
    assert.equal(pure.parseDecodedDocument(text).extra, undefined);
    assert.ok(Object.is(pure.parseDecodedDocument(JSON.stringify(financial()).replace('"initial":0', '"initial":-0')).accounts[0].data.initial, -0));
});

test("Financial boundaries retain safe integer rejection and ordered movement/account overflow", () => {
    const max = Number.MAX_SAFE_INTEGER;
    const movements = financial({ events: [event(max), event(1), event(-1)] });
    const accounts = { version: 2, accounts: [max, 1, -1].map(initial => ({ name: "X", data: financial({ initial }) })) };
    for (const document of [financial({ initial: max + 1 }), financial({ initial: 0.5 }), movements, accounts]) {
        assert.throws(() => pure.serializeBoundedDocument(document), /Importo|Overflow/);
        assert.throws(() => pure.parseDecodedDocument(JSON.stringify(document)), /Importo|Overflow/);
    }
    assert.doesNotThrow(() => pure.serializeBoundedDocument(financial({ initial: max })));
    assert.doesNotThrow(() => pure.serializeBoundedDocument({ ...movements, events: [event(max), event(-1), event(1)] }));
    assert.doesNotThrow(() => pure.serializeBoundedDocument({ ...accounts, accounts: [accounts.accounts[0], accounts.accounts[2], accounts.accounts[1]] }));
});

test("Encrypted account quota accepts 256 and rejects 257 before normalization/forecast", () => {
    let forbiddenCalls = 0;
    const exact = workspace(256);
    assert.equal(pure.parseDecodedDocument(JSON.stringify(exact)).accounts.length, 256);
    assert.equal(JSON.parse(pure.serializeBoundedDocument(exact)).accounts.length, 256);
    const excess = workspace(257);
    Object.defineProperty(excess.accounts[0], "data", { get() { forbiddenCalls++; assert.fail("Account data reached before quota"); } });
    assert.throws(() => pure.serializeBoundedDocument(excess), /account limit/);
    const guarded = helpers({ normalizeDocument() { forbiddenCalls++; assert.fail("normalizeDocument reached"); } });
    assert.throws(() => guarded.parseDecodedDocument(JSON.stringify({ version: 2, accounts: Array(257).fill(null) })), /account limit/);
    // Existing plaintext contract remains unrestricted.
    assert.equal(normalizeDocument(workspace(257)).accounts.length, 257);
    assert.equal(forbiddenCalls, 0);
});

test("Document parsing accepts exactly five million ASCII code units/bytes and rejects plus one", () => {
    const text = JSON.stringify(financial()).padEnd(limits.plaintextCodeUnits, " ");
    assert.deepEqual(pure.parseDecodedDocument(text), normalizeDocument(financial()));
    assert.deepEqual(pure.decodeDocumentBytes(jsonBytes(text)), normalizeDocument(financial()));
    assert.throws(() => pure.parseDecodedDocument(text + " "), /code unit limit/);
    assert.throws(() => pure.decodeDocumentBytes(jsonBytes(text + " ")), /byte limit/);
});

test("Unicode plaintext byte boundaries account for surrogate pairs and reject before parsing", () => {
    let forbiddenCalls = 0;
    const base = JSON.stringify(financial({ events: [event(0, "🧪é家")] }));
    const text = base.padEnd(base.length + limits.plaintextBytes - Buffer.byteLength(base), " ");
    assert.equal(Buffer.byteLength(text), limits.plaintextBytes);
    assert.ok(text.length < limits.plaintextCodeUnits);
    assert.doesNotThrow(() => pure.parseDecodedDocument(text));
    const guarded = helpers({ JSON: { parse() { forbiddenCalls++; assert.fail("JSON.parse reached"); } } });
    assert.throws(() => guarded.parseDecodedDocument(text + " "), /UTF-8 byte limit/);
    assert.equal(forbiddenCalls, 0);
});

test("Canonical financial serialization accepts exact byte/code unit maximum and rejects plus one", () => {
    const base = financial({ events: [event(0, "x")] });
    const overhead = serializeDocument(base).length - 1;
    base.events[0].label = "x".repeat(limits.plaintextBytes - overhead);
    assert.equal(pure.serializeBoundedDocument(base).length, limits.plaintextBytes);
    base.events[0].label += "x";
    assert.throws(() => pure.serializeBoundedDocument(base), /limit/);
    const unicode = financial({ events: [event(0, "🧪é家")] });
    const missing = limits.plaintextBytes - Buffer.byteLength(serializeDocument(unicode));
    unicode.events[0].label += "x".repeat(missing);
    assert.equal(Buffer.byteLength(pure.serializeBoundedDocument(unicode)), limits.plaintextBytes);
    unicode.events[0].label += "x";
    assert.throws(() => pure.serializeBoundedDocument(unicode), /UTF-8 byte limit/);
});

test("Large declared financial strings are rejected before canonical serializer allocation", () => {
    let forbiddenCalls = 0;
    const guarded = helpers({ serializeDocument() { forbiddenCalls++; assert.fail("serializeDocument reached"); } });
    for (const label of ["x".repeat(limits.plaintextCodeUnits + 1), "🧪".repeat(1250001)])
        assert.throws(() => guarded.serializeBoundedDocument(financial({ events: [event(0, label)] })), /limit/);
    assert.throws(() => guarded.serializeBoundedDocument(financial({ events: [
        event(0, "x".repeat(2500001)), event(0, "x".repeat(2500001))
    ] })), /limit/);
    // Huge unknown extensions remain omitted under the authoritative contract.
    assert.equal(pure.serializeBoundedDocument(financial({ extra: "x".repeat(5000001) })), serializeDocument(financial()));
    assert.equal(forbiddenCalls, 0);
});

test("Strict UTF-8 decoding rejects BOM, overlong/invalid sequences and truncated scalars", () => {
    for (const bytes of [[0xef, 0xbb, 0xbf, ...jsonBytes(JSON.stringify(financial()))],
        [0x80], [0xc0, 0xaf], [0xc1, 0xbf], [0xc2], [0xe2, 0x82],
        [0xed, 0xa0, 0x80], [0xf0, 0x80, 0x80, 0x80], [0xf0, 0x9f, 0xa7],
        [0xf4, 0x90, 0x80, 0x80], [0xff]])
        assert.throws(() => pure.decodeDocumentBytes(Uint8Array.from(bytes)));
    assert.throws(() => pure.parseDecodedDocument("\ufeff" + JSON.stringify(financial())), /BOM/);
    assert.throws(() => pure.decodeDocumentBytes(new Uint8Array([0xef, 0xbb, 0xbf])), /BOM/);
    const allowed = financial({ events: [event(0, "Inside \ufeff label")] });
    assert.deepEqual(pure.decodeDocumentBytes(jsonBytes(JSON.stringify(allowed))), normalizeDocument(allowed));
    for (const input of [null, [], new ArrayBuffer(1), new Uint16Array(1), "text"])
        assert.throws(() => pure.decodeDocumentBytes(input), /Uint8Array/);
});

test("Plaintext byte limit is checked before TextDecoder allocation; decoder is fatal and preserves BOM", () => {
    let options;
    const guarded = helpers({ TextDecoder: class extends TextDecoder {
        constructor(encoding, settings) { options = [encoding, settings]; super(encoding, settings); }
    } });
    assert.throws(() => guarded.decodeDocumentBytes(new Uint8Array(limits.plaintextBytes + 1)), /byte limit/);
    assert.equal(options, undefined);
    guarded.decodeDocumentBytes(jsonBytes(JSON.stringify(financial())));
    assert.deepEqual(options, ["utf-8", { fatal: true, ignoreBOM: true }]);
});

test("Original changing accounts getter is rejected without invocation or normalization", () => {
    let reads = 0, serializations = 0;
    const input = { version: 2, get accounts() { return workspace(++reads <= 3 ? 1 : 257).accounts; } };
    const guarded = helpers({ serializeDocument() { serializations++; assert.fail("serializer reached"); } });
    assert.throws(() => guarded.serializeBoundedDocument(input), {
        name: "TypeError", message: "Expected financial data property without accessor"
    });
    assert.equal(reads, 0);
    assert.equal(serializations, 0);
});

const accessorLocations = [
    ["root version", input => [input, "version"]],
    ["root accounts", input => [input, "accounts"]],
    ["account array index", input => [input.accounts, "0"]],
    ["account name", input => [input.accounts[0], "name"]],
    ["account data", input => [input.accounts[0], "data"]],
    ...["version", "start", "end", "initial", "daily", "events"].map(field =>
        [`data ${field}`, input => [input.accounts[0].data, field]]),
    ["event array index", input => [input.accounts[0].data.events, "0"]],
    ...["date", "label", "amount"].map(field =>
        [`event ${field}`, input => [input.accounts[0].data.events[0], field]])
];
for (const [name, locate] of accessorLocations) {
    test(`Reject ${name} accessor without invoking it or the financial serializer`, () => {
        const input = workspace(1);
        input.accounts[0].data.events.push(event());
        const [target, field] = locate(input);
        let reads = 0, serializations = 0;
        Object.defineProperty(target, field, { get() { reads++; assert.fail("accessor invoked"); } });
        const guarded = helpers({ serializeDocument() { serializations++; assert.fail("serializer reached"); } });
        assert.throws(() => guarded.serializeBoundedDocument(input), /financial data property without accessor/);
        assert.equal(reads, 0);
        assert.equal(serializations, 0);
    });
}

test("Setter-only declared properties are rejected without invocation", () => {
    const input = financial();
    let calls = 0;
    Object.defineProperty(input, "initial", { set() { calls++; assert.fail("setter invoked"); } });
    assert.throws(() => pure.serializeBoundedDocument(input), /without accessor/);
    assert.equal(calls, 0);
});

test("Quota preflight precedes account indices, fields and shared normalization", () => {
    const input = workspace(257);
    let reads = 0, serializations = 0;
    Object.defineProperty(input.accounts, "0", { get() { reads++; assert.fail("account index read"); } });
    const guarded = helpers({ serializeDocument() { serializations++; assert.fail("forecast reached"); } });
    assert.throws(() => guarded.serializeBoundedDocument(input), /account limit/);
    assert.equal(reads, 0);
    assert.equal(serializations, 0);
});

test("Snapshot remains bounded for huge sparse event arrays before index access or normalization", () => {
    const events = [];
    events.length = 0xffffffff;
    let reads = 0, serializations = 0;
    Object.defineProperty(events, "0", { get() { reads++; assert.fail("event index read"); } });
    const guarded = helpers({ serializeDocument() { serializations++; assert.fail("forecast reached"); } });
    assert.throws(() => guarded.serializeBoundedDocument(financial({ events })), /Plaintext byte limit/);
    assert.equal(reads, 0);
    assert.equal(serializations, 0);
});

test("Unknown extensions, methods and custom array iterators are omitted without traversal", () => {
    const input = workspace(1);
    input.accounts[0].data.events.push(event());
    const expected = serializeDocument(input);
    let calls = 0;
    const unknown = new Proxy({}, {
        get() { calls++; assert.fail("unknown value read"); },
        ownKeys() { calls++; assert.fail("unknown value traversed"); }
    });
    for (const target of [input, input.accounts, input.accounts[0], input.accounts[0].data,
        input.accounts[0].data.events, input.accounts[0].data.events[0]]) {
        target.extension = unknown;
        Object.defineProperty(target, "toJSON", { get() { calls++; assert.fail("toJSON read"); } });
        Object.defineProperty(target, "ignored", { get() { calls++; assert.fail("unknown getter read"); } });
    }
    for (const target of [input.accounts, input.accounts[0].data.events])
        Object.defineProperty(target, Symbol.iterator, { get() { calls++; assert.fail("iterator read"); } });
    assert.equal(pure.serializeBoundedDocument(input), expected);
    assert.equal(calls, 0);
});

test("Unsupported prototypes and nonprimitive declared values fail with controlled errors", () => {
    for (const input of [new Date(), Object.create(financial()), financial({ initial: new Number(1) }),
        financial({ start: new String("2026-12-01") }), financial({ initial: 1n }),
        financial({ events: [new Date()] }), financial({ events: Object.setPrototypeOf([], {}) }),
        { version: 2, accounts: [{ name: "X", data: new Date() }] }])
        assert.throws(() => pure.serializeBoundedDocument(input), /plain financial|primitive financial/);
});

test("Each relevant descriptor is captured once even when reflective traps mutate caller arrays", () => {
    const input = workspace(1);
    input.accounts[0].data.events.push(event(42));
    const expected = serializeDocument(input);
    const reads = [];
    let propertyGets = 0;
    function reflected(value, path, mutate = () => {}) {
        return new Proxy(value, {
            get() { propertyGets++; assert.fail("caller property read"); },
            getOwnPropertyDescriptor(target, name) {
                reads.push(`${path}.${name}`);
                const descriptor = Reflect.getOwnPropertyDescriptor(target, name);
                mutate(target, name);
                return descriptor;
            }
        });
    }
    const data = input.accounts[0].data;
    data.events[0] = reflected(data.events[0], "event");
    data.events = reflected(data.events, "events", (array, name) => {
        if (name === "0") array.push(event(99));
    });
    input.accounts[0].data = reflected(data, "data");
    input.accounts[0] = reflected(input.accounts[0], "account");
    input.accounts = reflected(input.accounts, "accounts", (array, name) => {
        if (name === "0") array.length = 257;
    });
    assert.equal(pure.serializeBoundedDocument(reflected(input, "root")), expected);
    assert.equal(reads.length, new Set(reads).size);
    assert.ok(reads.includes("accounts.length"));
    assert.ok(reads.includes("events.length"));
    assert.equal(propertyGets, 0);
    // This fixture verifies single reads, not general Proxy detection or safety.
});

test("The financial serializer receives detached bounded plain data for V1 and V2", () => {
    for (const input of [financial({ events: [event(1)] }), workspace(256)]) {
        const expected = serializeDocument(input);
        let calls = 0;
        const guarded = helpers({ serializeDocument(snapshot) {
            calls++;
            assert.notStrictEqual(snapshot, input);
            if (input.version === 2) {
                assert.notStrictEqual(snapshot.accounts, input.accounts);
                assert.notStrictEqual(snapshot.accounts[0], input.accounts[0]);
                assert.notStrictEqual(snapshot.accounts[0].data, input.accounts[0].data);
                assert.equal(snapshot.accounts.length, 256);
                input.accounts.length = 257;
            } else {
                assert.notStrictEqual(snapshot.events, input.events);
                assert.notStrictEqual(snapshot.events[0], input.events[0]);
                input.events[0].amount = 999;
            }
            return serializeDocument(snapshot);
        } });
        assert.equal(guarded.serializeBoundedDocument(input), expected);
        assert.equal(calls, 1);
    }
});
