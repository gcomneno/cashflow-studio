const DAY = 86400000;

function dateValue(value) {
    if (typeof value !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new TypeError("Data non valida");
    }
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp) ||
        new Date(timestamp).toISOString().slice(0, 10) !== value) {
        throw new RangeError("Data inesistente");
    }
    return timestamp;
}

function cents(value) {
    if (!Number.isSafeInteger(value)) {
        throw new TypeError("Importo non valido in centesimi");
    }
    return value;
}

function add(a, b) {
    return cents(a + b);
}

export function validate(data) {
    if (!data || data.version !== 1) {
        throw new TypeError("Formato non supportato");
    }

    const start = dateValue(data.start);
    const end = dateValue(data.end);

    if (end < start || (end - start) / DAY > 365) {
        throw new RangeError("Intervallo non valido");
    }

    cents(data.initial);
    cents(data.daily);

    if (data.daily < 0 || !Array.isArray(data.events)) {
        throw new TypeError("Budget o movimenti non validi");
    }

    for (const event of data.events) {
        dateValue(event.date);

        if (typeof event.label !== "string" ||
            !event.label.trim()) {
            throw new TypeError("Movimento non valido");
        }

        cents(event.amount);
    }

    return data;
}

export function forecast(data) {
    validate(data);

    const movements = new Map();

    for (const event of data.events) {
        if (event.date < data.start || event.date > data.end)
            continue;

        movements.set(
            event.date,
            add(movements.get(event.date) ?? 0, event.amount)
        );
    }

    let baseline = data.initial;
    let balance = data.initial;
    let sustainable = Infinity;
    let minimum = Infinity;
    let minimumDate = null;
    let firstDeficit = null;
    let baselineMinimum = Infinity;
    const days = [];

    for (
        let t = dateValue(data.start), n = 1;
        t <= dateValue(data.end);
        t += DAY, n++
    ) {
        const date = new Date(t).toISOString().slice(0, 10);
        const movement = movements.get(date) ?? 0;

        baseline = add(baseline, movement);
        balance = add(add(balance, movement), -data.daily);

        baselineMinimum = Math.min(baselineMinimum, baseline);
        sustainable = Math.min(sustainable, Math.floor(baseline / n));

        if (balance < minimum) {
            minimum = balance;
            minimumDate = date;
        }

        if (balance < 0 && firstDeficit === null) {
            firstDeficit = date;
        }

        days.push({
            date,
            movement,
            daily: data.daily,
            balance
        });
    }

    return {
        days,
        final: balance,
        minimum,
        minimumDate,
        firstDeficit,
        sustainableDaily: Math.max(0, sustainable),
        requiredLiquidity: Math.max(0, -minimum),
        baselineFeasible: baselineMinimum >= 0
    };
}

export function exportJSON(data) {
    return JSON.stringify(validate(data), null, 2);
}

export function importJSON(text) {
    return validate(JSON.parse(text));
}
