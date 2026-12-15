/**
 * Synthetic migration fixture mirroring the real backend capture (verified
 * against live GET /api/sync/export + GET /api/imports on 2026-12-10) with all
 * observed quirks, but no real user data:
 * - entity datetimes `%Y-%m-%dT%H:%M:%S.%fZ`
 * - envelope `updated_at` duplicated offset suffix (`...+00:00Z`, backend bug)
 * - `local_updated_at` NULL on every row
 * - `list_level` JSON integers / null, `aliases` null on one instrument
 * - one import batch with `account_id: null`, one with `errors` dicts
 */
import type { BackendExportJson, BackendImportBatchJson } from "../mapping";

export function fixtureExport(): BackendExportJson {
  return {
    version: 1,
    updated_at: "2026-12-10T09:22:05.239436+00:00Z",
    accounts: [
      {
        id: "acc-broker",
        name: "Broker",
        kind: "broker",
        currency: "RUB",
        include_in_capital: true,
        haircut_pct: "0.0000",
        note: null,
        formula: null,
        parent_id: null,
        created_at: "2026-11-02T09:19:35.819258Z",
        local_updated_at: null,
      },
      {
        id: "acc-child",
        name: "Cash",
        kind: "cash",
        currency: "",
        include_in_capital: false,
        haircut_pct: "0.0500",
        note: "n",
        formula: null,
        parent_id: "acc-broker",
        created_at: "2026-11-02T09:20:00.000001Z",
        local_updated_at: null,
      },
    ],
    instruments: [
      {
        id: "inst-1",
        ticker: "SBER",
        name: "Sberbank",
        short_name: null,
        lat_name: null,
        issue_name: null,
        isin: null,
        reg_number: null,
        type_name: "common_share",
        sec_type: "common_share",
        face_value: "10.00000000",
        list_level: 2,
        mic: null,
        sector: "financial",
        currency: "RUB",
        aliases: ["SBERM"],
        moex_updated_at: "2026-12-01T18:40:00.123456Z",
        created_at: "2026-11-02T09:21:00.000001Z",
        local_updated_at: null,
      },
      {
        id: "inst-2",
        ticker: "-USDT",
        name: "/USDT",
        short_name: null,
        lat_name: null,
        issue_name: null,
        isin: null,
        reg_number: null,
        type_name: null,
        sec_type: null,
        face_value: null,
        list_level: null,
        mic: null,
        sector: null,
        currency: "USD",
        aliases: null,
        moex_updated_at: null,
        created_at: "2026-11-02T09:21:00.000002Z",
        local_updated_at: null,
      },
    ],
    operations: [
      {
        id: "op-1",
        account_id: "acc-broker",
        op_date: "2026-11-04",
        op_time: "10:21:05",
        seq: 0,
        type: "sell",
        instrument_id: "inst-1",
        quantity: "160.00000000",
        price: "112.00000000",
        amount: "17920.00000000",
        currency: "RUB",
        dividend_gross: null,
        tax: null,
        comment: null,
        source: "finam_csv",
        source_hash: "fb4ad16c9f0bf315e6d91e477a879fa12d888a58b7c59447d5fe390a1b6dbc24",
        import_batch_id: "batch-1",
        created_at: "2026-11-04T08:05:57.852737Z",
        local_updated_at: null,
      },
      {
        id: "op-2",
        account_id: "acc-child",
        op_date: "2026-11-05",
        op_time: null,
        seq: 0,
        type: "dividend",
        instrument_id: null,
        quantity: null,
        price: null,
        amount: "500.00000000",
        currency: "RUB",
        dividend_gross: "600.00000000",
        tax: "100.00000000",
        comment: null,
        source: "manual",
        source_hash: null,
        import_batch_id: null,
        created_at: "2026-11-05T07:00:00.000001Z",
        local_updated_at: null,
      },
    ],
    prices: [
      {
        id: "price-1",
        instrument_id: "inst-1",
        date: "2026-12-09",
        price: "309.20000000",
        source: "moex",
        local_updated_at: null,
      },
    ],
    fx_rates: [
      {
        id: "fx-1",
        currency: "USD",
        date: "2026-12-09",
        rub_per_unit: "81.25000000",
        source: "cbr",
        local_updated_at: null,
      },
    ],
    balance_snapshots: [
      {
        id: "bal-1",
        account_id: "acc-broker",
        date: "2026-12-02",
        amount: "7978.25000000",
        local_updated_at: null,
      },
    ],
  };
}

export function fixtureBatches(): BackendImportBatchJson[] {
  return [
    {
      id: "batch-1",
      account_id: "acc-broker",
      filename: "finam.csv",
      created_at: "2026-11-04T08:05:57.852737Z",
      rows_total: 3,
      rows_inserted: 2,
      rows_skipped: 1,
      rows_failed: 0,
      errors: [],
      reverted_at: null,
    },
    {
      id: "batch-2",
      account_id: null,
      filename: "orphan.csv",
      created_at: "2026-11-02T06:53:39.896063Z",
      rows_total: 2,
      rows_inserted: 0,
      rows_skipped: 0,
      rows_failed: 1,
      errors: [{ row: 3, error: "[<class 'decimal.ConversionSyntax'>]" }],
      reverted_at: "2026-11-04T08:04:02.539820Z",
    },
  ];
}