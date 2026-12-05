export type DisplayCurrency = "RUB" | "USD";

/** Rates are RUB per 1 unit of currency (CBR style). RUB is always 1. */
export type FxRateMap = Record<string, number>;

/** Symbol for value labels. Keep ISO codes in dropdowns and column titles. */
export const currencySymbol = (currency: string): string => {
  const code = currency.toUpperCase();
  if (code === "USD") {
    return "$";
  }
  if (code === "RUB") {
    return "₽";
  }
  return code;
};

export const convertAmount = (
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  rates: FxRateMap,
): number | null => {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  if (from === to) {
    return amount;
  }
  const fromRate = from === "RUB" ? 1 : rates[from];
  const toRate = to === "RUB" ? 1 : rates[to];
  if (fromRate == null || toRate == null || toRate === 0) {
    return null;
  }
  const inRub = from === "RUB" ? amount : amount * fromRate;
  return to === "RUB" ? inRub : inRub / toRate;
};

export const formatConvertedMoney = (
  amount: string | number | null | undefined,
  fromCurrency: string,
  toCurrency: DisplayCurrency,
  rates: FxRateMap,
  digits = 2,
): string => {
  if (amount === null || amount === undefined || amount === "") {
    return "—";
  }
  const num = typeof amount === "number" ? amount : Number(amount);
  if (Number.isNaN(num)) {
    return "—";
  }
  const converted = convertAmount(num, fromCurrency, toCurrency, rates);
  if (converted === null) {
    return "—";
  }
  return converted.toLocaleString("ru-RU", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
};

/** Converted amount with a currency symbol, e.g. "100 209,51 $". */
export const formatMoneyWithSymbol = (
  amount: string | number | null | undefined,
  fromCurrency: string,
  toCurrency: DisplayCurrency,
  rates: FxRateMap,
  digits = 2,
): string => {
  const formatted = formatConvertedMoney(amount, fromCurrency, toCurrency, rates, digits);
  if (formatted === "—") {
    return "—";
  }
  return `${formatted} ${currencySymbol(toCurrency)}`;
};

/** Format an amount that is already in ``currency`` (no FX conversion). */
export const formatAmount = (
  amount: string | number | null | undefined,
  digits = 2,
): string => {
  if (amount === null || amount === undefined || amount === "") {
    return "—";
  }
  const num = typeof amount === "number" ? amount : Number(amount);
  if (Number.isNaN(num)) {
    return "—";
  }
  return num.toLocaleString("ru-RU", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
};

/** Already-converted amount with a currency symbol. */
export const formatAmountWithSymbol = (
  amount: string | number | null | undefined,
  currency: string,
  digits = 2,
): string => {
  const formatted = formatAmount(amount, digits);
  if (formatted === "—") {
    return "—";
  }
  return `${formatted} ${currencySymbol(currency)}`;
};
