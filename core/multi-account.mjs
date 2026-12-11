import { forecast } from "./cashflow.mjs";

export function forecastAccounts(accounts) {
    if (!Array.isArray(accounts) || !accounts.length)
        throw new Error("Nessun conto disponibile");

    const { start, end } = accounts[0].data;

    const results = accounts.map(account => {
        if (account.data.start !== start ||
            account.data.end !== end)
            throw new Error("I conti devono avere lo stesso periodo");

        return {
            name: account.name,
            ...forecast(account.data)
        };
    });

    const days = results[0].days.map((day, i) => {
        const balance = results.reduce(
            (sum, account) => {
                const value = sum + account.days[i].balance;
                if (!Number.isSafeInteger(value))
                    throw new Error("Overflow aritmetico");
                return value;
            }, 0
        );

        return { date: day.date, balance };
    });

    const minimum = days.reduce(
        (a, b) => a.balance <= b.balance ? a : b
    );

    return {
        accounts: results,
        days,
        final: days.at(-1).balance,
        minimum: minimum.balance,
        minimumDate: minimum.date,
        firstDeficit: days.find(d => d.balance < 0)?.date ?? null,
        requiredLiquidity: Math.max(0, -minimum.balance),
        accountDeficits: results
            .filter(account => account.firstDeficit !== null)
            .map(account => ({
                name: account.name,
                date: account.firstDeficit,
                requiredLiquidity: account.requiredLiquidity
            }))
    };
}
