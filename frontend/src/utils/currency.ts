export type DisplayCurrency = "RUB" | "USD";

/** Rates are RUB per 1 unit of currency (CBR style). RUB is always 1. */
export type FxRateMap = Record<string, number>;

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
