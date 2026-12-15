import { forecastAccounts } from "./multi-account.mjs";

export const IMPORT_FILE_LIMIT_BYTES = 5_000_000;
export const IMPORT_TEXT_LIMIT_CODE_UNITS = 5_000_000;

function requireObject(value, message) {
    if (value === null || typeof value !== "object" || Array.isArray(value))
        throw new TypeError(message);
}

function normalizeV1(data) {
    requireObject(data, "Dati conto non validi: atteso un oggetto V1");
    if (data.version !== 1)
        throw new TypeError("Versione dati conto non supportata: attesa V1");
    if (!Array.isArray(data.events))
        throw new TypeError("Movimenti non validi: atteso un array");

    return {
        version: 1,
        start: data.start,
        end: data.end,
        initial: data.initial,
        daily: data.daily,
        events: Array.from(data.events, event => {
            requireObject(event, "Movimento non valido: atteso un oggetto");
            return { date: event.date, label: event.label, amount: event.amount };
        })
    };
}

// Declared fields only: unknown extensions are accepted but not retained.
export function normalizeDocument(document) {
    requireObject(document, "Documento non valido: atteso un oggetto V1 o V2");
    let accounts;
    if (document.version === 1) {
        accounts = [{ name: "Conto principale", data: normalizeV1(document) }];
    } else if (document.version === 2) {
        if (!Array.isArray(document.accounts) || !document.accounts.length)
            throw new TypeError("Conti non validi: atteso un array non vuoto");
        accounts = Array.from(document.accounts, account => {
            requireObject(account, "Conto non valido: atteso un oggetto");
            if (typeof account.name !== "string" || !account.name.trim())
                throw new TypeError("Nome conto non valido");
            return { name: account.name, data: normalizeV1(account.data) };
        });
    } else {
        throw new TypeError("Versione documento non supportata: attesa V1 o V2");
    }

    // Includes forecast -> validate, individual and ordered consolidated arithmetic.
    forecastAccounts(accounts);
    return { version: 2, accounts };
}

// textLimit: null preserves unrestricted parsing for trusted internal restores.
export function parseDocument(text, { textLimit = IMPORT_TEXT_LIMIT_CODE_UNITS } = {}) {
    if (typeof text !== "string")
        throw new TypeError("Testo JSON non valido: attesa una stringa");
    if (textLimit !== null && (!Number.isSafeInteger(textLimit) || textLimit < 0))
        throw new TypeError("Limite testo non valido");
    if (textLimit !== null && text.length > textLimit)
        throw new RangeError("Testo JSON troppo grande");
    return normalizeDocument(JSON.parse(text));
}

export function serializeDocument(document) {
    return JSON.stringify(normalizeDocument(document), null, 2);
}
