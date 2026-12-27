import { normalizeDocument, serializeDocument } from "./document.mjs";

// Frozen V1 transport contract and native cryptographic engine. No browser effects.
export const ENCRYPTED_DOCUMENT_LIMITS = Object.freeze({
    envelopeBytes: 6_666_855,
    envelopeCodeUnits: 6_666_855,
    ciphertextCharacters: 6_666_688,
    ciphertextBytes: 5_000_016,
    minimumCiphertextBytes: 16,
    plaintextBytes: 5_000_000,
    plaintextCodeUnits: 5_000_000,
    passwordCodeUnits: 1024,
    passwordBytes: 1024,
    accounts: 256,
    iterations: 600_000,
    saltBytes: 16,
    saltCharacters: 22,
    ivBytes: 12,
    ivCharacters: 16,
    tagBytes: 16,
    envelopeOverheadBytes: 167,
    aadBytes: 99
});

const LIMITS = ENCRYPTED_DOCUMENT_LIMITS;
const FORMAT = "cashflow-encrypted";
const SUITE = "PBKDF2-SHA256-A256GCM";
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

// Count without allocating an encoded copy; TextEncoder replaces lone surrogates.
// Passwords separately require scalar values; financial JSON keeps its semantics.
function boundedUtf8Length(text, maximum) {
    let bytes = 0;
    for (let i = 0; i < text.length; i++) {
        const unit = text.charCodeAt(i);
        if (unit <= 0x7f) bytes++;
        else if (unit <= 0x7ff) bytes += 2;
        else if (unit >= 0xd800 && unit <= 0xdbff &&
                 text.charCodeAt(i + 1) >= 0xdc00 && text.charCodeAt(i + 1) <= 0xdfff) {
            bytes += 4;
            i++;
        } else bytes += 3;
        if (bytes > maximum) throw new RangeError("UTF-8 byte limit exceeded");
    }
    return bytes;
}

function validateBase64url(text, minimumBytes, maximumBytes) {
    if (typeof text !== "string") throw new TypeError("Expected base64url string");
    // Unpadded encoded length is ceil(4 * bytes / 3).
    if (text.length < Math.ceil(minimumBytes * 4 / 3) ||
        text.length > Math.ceil(maximumBytes * 4 / 3))
        throw new RangeError("Base64url encoded length out of range");
    const remainder = text.length % 4;
    if (remainder === 1 || /[^A-Za-z0-9_-]/.test(text))
        throw new TypeError("Invalid base64url alphabet or length");
    const bytes = Math.floor(text.length * 3 / 4);
    if (bytes < minimumBytes || bytes > maximumBytes)
        throw new RangeError("Base64url decoded length out of range");
    // With this alphabet and length, zero unused bits uniquely determine the
    // canonical encoding: four low bits for two chars, two for three chars.
    const last = BASE64URL.indexOf(text[text.length - 1]);
    if ((remainder === 2 && (last & 15) !== 0) ||
        (remainder === 3 && (last & 3) !== 0))
        throw new TypeError("Noncanonical base64url trailing bits");
    const decoded = atob(text.replace(/-/g, "+").replace(/_/g, "/") +
                         "=".repeat((4 - remainder) % 4));
    if (decoded.length !== bytes) throw new RangeError("Incorrect base64url decoded length");
}

// Call only with validated fields. Literal delimiters fix order and token spelling.
function canonicalEnvelope(envelope) {
    return '{"format":"cashflow-encrypted","version":1,' +
        '"suite":"PBKDF2-SHA256-A256GCM","iterations":600000,"salt":"' +
        envelope.salt + '","iv":"' + envelope.iv + '","ciphertext":"' +
        envelope.ciphertext + '"}';
}

export function parseEncryptedEnvelope(text) {
    if (typeof text !== "string") throw new TypeError("Expected encrypted envelope text");
    if (text.length > LIMITS.envelopeCodeUnits) throw new RangeError("Envelope limit exceeded");
    // Accepted envelopes are ASCII, so code units equal bytes. Reject other text
    // before JSON.parse, without allocating a UTF-8 copy.
    for (let i = 0; i < text.length; i++)
        if (text.charCodeAt(i) > 0x7f) throw new TypeError("Envelope must be ASCII without BOM");
    const value = JSON.parse(text);
    if (value === null || typeof value !== "object" || Array.isArray(value))
        throw new TypeError("Expected encrypted envelope object");
    if (Object.keys(value).length !== 7 || value.format !== FORMAT ||
        value.version !== 1 || value.suite !== SUITE || value.iterations !== LIMITS.iterations)
        throw new TypeError("Unsupported encrypted envelope fields or parameters");
    validateBase64url(value.salt, LIMITS.saltBytes, LIMITS.saltBytes);
    validateBase64url(value.iv, LIMITS.ivBytes, LIMITS.ivBytes);
    validateBase64url(value.ciphertext, LIMITS.minimumCiphertextBytes, LIMITS.ciphertextBytes);
    // Native JSON.parse plus exact reconstruction rejects duplicates, escapes,
    // reordered/extra/missing fields, alternate numbers and all extra whitespace.
    if (canonicalEnvelope(value) !== text) throw new TypeError("Noncanonical encrypted envelope");
    return Object.freeze(value);
}

function encodeAdditionalData(salt, iv) {
    validateBase64url(salt, LIMITS.saltBytes, LIMITS.saltBytes);
    validateBase64url(iv, LIMITS.ivBytes, LIMITS.ivBytes);
    return new TextEncoder().encode(JSON.stringify([FORMAT, 1, SUITE, LIMITS.iterations, salt, iv]));
}

function encodePassword(password) {
    if (typeof password !== "string" || password.length === 0)
        throw new TypeError("Expected nonempty password");
    if (password.length > LIMITS.passwordCodeUnits) throw new RangeError("Password code unit limit exceeded");
    for (let i = 0; i < password.length; i++) {
        const unit = password.charCodeAt(i);
        if (unit === 10 || unit === 13) throw new TypeError("Password contains CR or LF");
        if (unit >= 0xd800 && unit <= 0xdbff) {
            const next = password.charCodeAt(++i);
            if (!(next >= 0xdc00 && next <= 0xdfff)) throw new TypeError("Password contains unpaired surrogate");
        } else if (unit >= 0xdc00 && unit <= 0xdfff) {
            throw new TypeError("Password contains unpaired surrogate");
        }
    }
    boundedUtf8Length(password, LIMITS.passwordBytes);
    return new TextEncoder().encode(password);
}

function checkAccountQuota(document) {
    if (document !== null && typeof document === "object" && document.version === 2 &&
        Array.isArray(document.accounts) && document.accounts.length > LIMITS.accounts)
        throw new RangeError("Encrypted document account limit exceeded");
}

function checkPlaintext(text) {
    if (typeof text !== "string") throw new TypeError("Expected document JSON text");
    if (text.length > LIMITS.plaintextCodeUnits) throw new RangeError("Plaintext code unit limit exceeded");
    if (text.charCodeAt(0) === 0xfeff) throw new TypeError("Leading document BOM forbidden");
    boundedUtf8Length(text, LIMITS.plaintextBytes);
}

function parseDecodedDocument(text) {
    checkPlaintext(text);
    const document = JSON.parse(text);
    checkAccountQuota(document); // Before normalization and forecast allocation.
    return normalizeDocument(document);
}

function decodeDocumentBytes(bytes) {
    if (!(bytes instanceof Uint8Array)) throw new TypeError("Expected plaintext Uint8Array");
    if (bytes.byteLength > LIMITS.plaintextBytes) throw new RangeError("Plaintext byte limit exceeded");
    // ignoreBOM:true preserves U+FEFF, allowing explicit rejection instead of stripping.
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return parseDecodedDocument(text);
}

// Copy only the financial schema, not arbitrary object graphs. Own data
// descriptors avoid caller getters, iterators and coercions at every depth.
// This is not Proxy detection: reflection on a Proxy can execute its traps.
function snapshotDocument(document) {
    let lowerBound = 0;
    function reserve(bytes) {
        lowerBound += bytes;
        if (lowerBound > LIMITS.plaintextBytes)
            throw new RangeError("Plaintext byte limit exceeded");
    }
    function object(value) {
        if (value === null || typeof value !== "object" || Array.isArray(value) ||
            ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
            throw new TypeError("Expected plain financial object");
        reserve(2); // At least the JSON braces for every retained object.
    }
    function field(value, name) {
        const descriptor = Object.getOwnPropertyDescriptor(value, name);
        if (descriptor && !("value" in descriptor))
            throw new TypeError("Expected financial data property without accessor");
        return descriptor?.value;
    }
    function scalar(value, name) {
        const result = field(value, name);
        if (result !== null && !["undefined", "string", "number", "boolean"].includes(typeof result))
            throw new TypeError("Expected primitive financial field");
        if (typeof result === "string") {
            if (result.length > LIMITS.plaintextCodeUnits)
                throw new RangeError("Plaintext code unit limit exceeded");
            reserve(boundedUtf8Length(result, LIMITS.plaintextBytes - lowerBound));
        }
        return result;
    }
    function array(value, copy, maximum) {
        if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype)
            throw new TypeError("Expected plain financial array");
        const length = field(value, "length");
        if (!Number.isSafeInteger(length) || length < 0)
            throw new TypeError("Invalid financial array length");
        if (maximum !== undefined && length > maximum)
            throw new RangeError("Encrypted document account limit exceeded");
        // Count JSON brackets and separators before visiting any indices or
        // allocating the copy, bounding even huge sparse event arrays.
        reserve(2 + Math.max(0, length - 1));
        const result = [];
        for (let i = 0; i < length; i++) result.push(copy(field(value, String(i))));
        return result;
    }
    function movement(value) {
        object(value);
        return { date: scalar(value, "date"), label: scalar(value, "label"),
            amount: scalar(value, "amount") };
    }
    function data(value, version) {
        return { version, start: scalar(value, "start"), end: scalar(value, "end"),
            initial: scalar(value, "initial"), daily: scalar(value, "daily"),
            events: array(field(value, "events"), movement) };
    }
    function account(value) {
        object(value);
        const name = scalar(value, "name");
        const input = field(value, "data");
        object(input);
        return { name, data: data(input, scalar(input, "version")) };
    }
    object(document);
    const version = scalar(document, "version");
    if (version === 1) return data(document, version);
    if (version === 2) return { version,
        accounts: array(field(document, "accounts"), account, LIMITS.accounts) };
    throw new TypeError("Versione documento non supportata: attesa V1 o V2");
}

function serializeBoundedDocument(document) {
    const snapshot = snapshotDocument(document);
    checkAccountQuota(snapshot); // Same detached data used by the serializer.
    // Shared financial normalization remains authoritative, including forecast
    // arithmetic. No original caller fields survive into this operation.
    const text = serializeDocument(snapshot);
    checkPlaintext(text);
    return text;
}

// A frozen caller object is never evidence of validation at a public boundary.

function nativeFacilities() {
    try {
        // Node Web Crypto has no browser secure-context global. Windows and
        // workers must positively report a secure context; no DOM is accessed.
        if (("window" in globalThis || "WorkerGlobalScope" in globalThis ||
             "isSecureContext" in globalThis) && globalThis.isSecureContext !== true)
            throw new Error();
        const native = globalThis.crypto;
        if (typeof native?.getRandomValues !== "function" ||
            !["importKey", "deriveKey", "encrypt", "decrypt"].every(
                name => typeof native.subtle?.[name] === "function") ||
            typeof TextEncoder !== "function" || typeof TextDecoder !== "function" ||
            typeof atob !== "function" || typeof btoa !== "function") throw new Error();
        native.getRandomValues(new Uint8Array(1));
        if (btoa("\x00\xff") !== "AP8=" || atob("AP8=") !== "\x00\xff") throw new Error();
        const encoded = new TextEncoder().encode("é🧪");
        const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
        if (encoded.length !== 6 || decoder.decode(encoded) !== "é🧪" ||
            decoder.decode(new Uint8Array([0xef, 0xbb, 0xbf])) !== "\ufeff") throw new Error();
        let rejected = false;
        try { decoder.decode(new Uint8Array([0xff])); } catch { rejected = true; }
        if (!rejected) throw new Error();
        return native;
    } catch {
        throw new Error("Crittografia nativa non disponibile.");
    }
}

export function encryptedDocumentsAvailable() {
    // Synchronous facility check; actual algorithm support is checked by each
    // awaited native operation. No promise, key cache or algorithm fallback.
    try { nativeFacilities(); return true; } catch { return false; }
}

function encodeBase64url(bytes) {
    // Bounded chunks avoid argument spreading and a full-size binary array copy.
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += 8192) {
        let chunk = "";
        const end = Math.min(offset + 8192, bytes.length);
        for (let i = offset; i < end; i++) chunk += String.fromCharCode(bytes[i]);
        chunks.push(chunk);
    }
    return btoa(chunks.join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64url(text) {
    // All callers have already validated canonical spelling and resource bounds.
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/") +
                        "=".repeat((4 - text.length % 4) % 4));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

function snapshotEnvelope(input) {
    if (typeof input === "string") return parseEncryptedEnvelope(input);
    if (input === null || typeof input !== "object" || Array.isArray(input) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(input)))
        throw new TypeError("Expected plain encrypted envelope object");
    const fields = ["format", "version", "suite", "iterations", "salt", "iv", "ciphertext"];
    const descriptors = Object.getOwnPropertyDescriptors(input);
    if (Reflect.ownKeys(descriptors).length !== fields.length)
        throw new TypeError("Unexpected encrypted envelope fields");
    const snapshot = Object.create(null);
    for (const field of fields) {
        const descriptor = descriptors[field];
        if (!descriptor || !("value" in descriptor) ||
            typeof descriptor.value !== (["version", "iterations"].includes(field) ? "number" : "string"))
            throw new TypeError("Expected primitive encrypted envelope data fields");
        if (typeof descriptor.value === "string" && descriptor.value.length > LIMITS.ciphertextCharacters)
            throw new RangeError("Envelope field limit exceeded");
        snapshot[field] = descriptor.value;
    }
    // No caller property reads, accessors or toJSON calls. Even frozen/parser-like
    // objects pass through the same authoritative parser with all seven values.
    return parseEncryptedEnvelope(JSON.stringify(snapshot));
}

async function operationKey(native, passwordBytes, salt, usage) {
    let passwordKey;
    try {
        passwordKey = await native.subtle.importKey("raw", passwordBytes,
            "PBKDF2", false, ["deriveKey"]);
        return await native.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256",
            iterations: LIMITS.iterations, salt }, passwordKey,
            { name: "AES-GCM", length: 256 }, false, [usage]);
    } catch {
        throw new Error("Derivazione della chiave nativa non riuscita.");
    } finally {
        passwordKey = undefined;
    }
}

export async function encryptDocument(document, password) {
    const native = nativeFacilities();
    let passwordBytes, plaintext, key;
    try {
        passwordBytes = encodePassword(password);
        password = undefined;
        // Serialize a detached, normalized V2 snapshot synchronously. The caller
        // can mutate its input after this call without changing the operation.
        plaintext = new TextEncoder().encode(serializeBoundedDocument(document));
        document = undefined;
        const salt = new Uint8Array(LIMITS.saltBytes);
        const iv = new Uint8Array(LIMITS.ivBytes);
        try {
            native.getRandomValues(salt);
            native.getRandomValues(iv);
        } catch {
            throw new Error("Generazione casuale nativa non riuscita.");
        }
        const metadata = { salt: encodeBase64url(salt), iv: encodeBase64url(iv) };
        const additionalData = encodeAdditionalData(metadata.salt, metadata.iv);
        key = await operationKey(native, passwordBytes, salt, "encrypt");
        let encrypted;
        try {
            encrypted = await native.subtle.encrypt({ name: "AES-GCM", iv,
                additionalData, tagLength: 128 }, key, plaintext);
        } catch {
            throw new Error("Cifratura nativa non riuscita.");
        }
        metadata.ciphertext = encodeBase64url(new Uint8Array(encrypted));
        const text = canonicalEnvelope(metadata);
        parseEncryptedEnvelope(text);
        return text;
    } finally {
        passwordBytes?.fill(0);
        plaintext?.fill(0);
        key = passwordBytes = plaintext = document = password = undefined;
    }
}

export async function decryptDocument(envelope, password) {
    const native = nativeFacilities();
    // All primitive fields are revalidated and detached before the first await.
    const snapshot = snapshotEnvelope(envelope);
    envelope = undefined;
    let passwordBytes, plaintext, key;
    try {
        passwordBytes = encodePassword(password);
        password = undefined;
        const salt = decodeBase64url(snapshot.salt);
        const iv = decodeBase64url(snapshot.iv);
        const ciphertext = decodeBase64url(snapshot.ciphertext);
        const additionalData = encodeAdditionalData(snapshot.salt, snapshot.iv);
        key = await operationKey(native, passwordBytes, salt, "decrypt");
        try {
            plaintext = new Uint8Array(await native.subtle.decrypt({ name: "AES-GCM",
                iv, additionalData, tagLength: 128 }, key, ciphertext));
        } catch (error) {
            if (error?.name === "OperationError")
                throw new Error("Password errata o documento cifrato danneggiato.");
            throw new Error("Decifratura nativa non disponibile o non riuscita.");
        }
        // Native authentication has settled successfully before any decoding.
        return decodeDocumentBytes(plaintext);
    } finally {
        passwordBytes?.fill(0);
        plaintext?.fill(0);
        key = passwordBytes = plaintext = password = undefined;
    }
}
