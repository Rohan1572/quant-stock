import readXlsxFile from "read-excel-file/browser";

export interface ParsedPortfolioHolding {
  ticker: string;
  exchange: string | null;
  quantity: number;
  avgCost: number;
  sector: string | null;
  rowNumber: number;
  error?: string;
}

const HEADER_ALIASES: Record<string, string> = {
  ticker: "ticker",
  symbol: "ticker",
  stock: "ticker",
  quantity: "quantity",
  qty: "quantity",
  shares: "quantity",
  averagecost: "avgCost",
  avgcost: "avgCost",
  averageprice: "avgCost",
  buyprice: "avgCost",
  exchange: "exchange",
  sector: "sector",
};

function normalizeHeader(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value)
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[,₹$]/g, "").trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseCsvLine(line: string): string[] {
  const values: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (char === "," && !quoted) {
      values.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  values.push(current.trim());
  return values;
}

function parseRows(rows: Array<Record<string, unknown>>, sheetName?: string) {
  if (rows.length === 0) return [];
  const first = rows[0];
  const columns = new Map<string, string>();
  for (const rawName of Object.keys(first)) {
    const canonical = HEADER_ALIASES[normalizeHeader(rawName)];
    if (canonical) columns.set(canonical, rawName);
  }
  if (
    !columns.has("ticker") ||
    !columns.has("quantity") ||
    !columns.has("avgCost")
  ) {
    const prefix = sheetName ? `${sheetName}: ` : "";
    throw new Error(
      `${prefix}Required columns are ticker/symbol, quantity/shares, and average cost/buy price.`,
    );
  }

  return rows.map((row, index): ParsedPortfolioHolding => {
    const tickerValue = row[columns.get("ticker")!];
    const ticker =
      typeof tickerValue === "string" || typeof tickerValue === "number"
        ? String(tickerValue).trim().toUpperCase()
        : "";
    const quantity = toNumber(row[columns.get("quantity")!]);
    const avgCost = toNumber(row[columns.get("avgCost")!]);
    const rawExchange = columns.has("exchange")
      ? row[columns.get("exchange")!]
      : null;
    const exchangeValue =
      typeof rawExchange === "string" || typeof rawExchange === "number"
        ? String(rawExchange).trim()
        : "";
    const rawSector = columns.has("sector")
      ? row[columns.get("sector")!]
      : null;
    const sectorValue =
      typeof rawSector === "string" || typeof rawSector === "number"
        ? String(rawSector).trim()
        : "";
    let error: string | undefined;
    if (!ticker) error = "Ticker is required";
    if (quantity == null || quantity <= 0)
      error = error ?? "Quantity must be positive";
    if (avgCost == null || avgCost <= 0)
      error = error ?? "Average cost must be positive";
    return {
      ticker,
      exchange: exchangeValue || null,
      quantity: quantity ?? 0,
      avgCost: avgCost ?? 0,
      sector: sectorValue || null,
      rowNumber: index + 2,
      error,
    };
  });
}

export async function parsePortfolioFile(
  file: File,
): Promise<ParsedPortfolioHolding[]> {
  if (
    file.size >
    (file.name.toLowerCase().endsWith(".xlsx") ? 5_000_000 : 1_000_000)
  ) {
    throw new Error("Portfolio file exceeds the size limit");
  }
  if (file.name.toLowerCase().endsWith(".csv")) {
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter((line) => line.trim());
    if (lines.length < 2) throw new Error("Portfolio CSV has no holding rows");
    const headers = parseCsvLine(lines[0]).map((header) =>
      header.replace(/^"|"$/g, ""),
    );
    const rows = lines.slice(1).map((line) => {
      const values = parseCsvLine(line).map((value) =>
        value.replace(/^"|"$/g, ""),
      );
      return headers.reduce<Record<string, string>>((result, header, index) => {
        result[header] = values[index] ?? "";
        return result;
      }, {});
    });
    return parseRows(rows);
  }
  if (file.name.toLowerCase().endsWith(".xlsx")) {
    const sheets = await readXlsxFile(file);
    if (sheets.length !== 1) {
      throw new Error("Workbook must contain exactly one data sheet");
    }
    const matrix = sheets[0].data;
    if (matrix.length < 2) throw new Error("Workbook has no holding rows");
    const headers = matrix[0].map((value) =>
      typeof value === "string" || typeof value === "number"
        ? String(value).trim()
        : "",
    );
    const rows = matrix.slice(1).map((values) =>
      headers.reduce<Record<string, unknown>>((result, header, index) => {
        result[header] = values[index] ?? "";
        return result;
      }, {}),
    );
    return parseRows(rows, sheets[0].sheet);
  }
  throw new Error("Upload a CSV or XLSX file");
}
