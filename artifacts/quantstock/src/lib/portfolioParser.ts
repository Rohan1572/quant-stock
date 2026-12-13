import readXlsxFile from "read-excel-file/browser";

export interface ParsedPortfolioHolding {
  ticker: string;
  exchange: string | null;
  quantity: number;
  avgCost: number;
  sector: string | null;
  rowNumber: number;
  error?: string;
  sourceName?: string;
  isin?: string;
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

const GROWW_ISIN_TICKER: Record<string, string> = {
  INE742F01042: "ADANIPORTS.NS",
  INE192R01011: "DMART.NS",
  INE377Y01014: "BAJAJHFL.NS",
  INE263A01024: "BEL.NS",
  INE118H01025: "BSE.NS",
  INE736A01011: "CDSL.NS",
  INE522F01014: "COALINDIA.NS",
  INE704P01025: "COCHINSHIP.NS",
  INE0LLY01014: "EIEL.NS",
  INE688J01023: "LANDSMILL.NS",
  INE758T01015: "ETERNAL.NS",
  INE221H01019: "GTLINFRA.NS",
  INE860A01027: "HCLTECH.NS",
  INE040A01034: "HDFCBANK.NS",
  INE158A01026: "HEROMOTOCO.NS",
  INE066F01020: "HAL.NS",
  INE267A01020: "HINDZINC.NS",
  INE346A01027: "ICICIAMC.NS",
  INE039A01010: "IFCI.NS",
  INE335Y01024: "IRCTC.NS",
  INE053F01010: "IRFC.NS",
  INE202E01016: "IREDA.NS",
  INE949H01023: "MANINFRA.NS",
  INE522D01027: "MANAPPURAM.NS",
  INE415B01038: "MARSONS.NS",
  INE415B01024: "MARSONS.NS",
  INE249Z01020: "MAZDOCK.NS",
  INE848E01016: "NHPC.NS",
  INE584A01023: "NMDC.NS",
  INE0ONG01016: "NTPCGREEN.NS",
  INE0ONG01014: "NTPCGREEN.NS",
  INE721I01024: "NSE.BO",
  INE213A01029: "ONGC.NS",
  INE0LXG01040: "OLAELEC.NS",
  INE953R01016: "PNGJL.NS",
  INE134E01011: "PFC.NS",
  INE367G01038: "PFOCUS.NS",
  INE809A01032: "RAMAPHO.BO",
  INE002A01018: "RELIANCE.NS",
  INE614G01033: "RPOWER.NS",
  INE040H01021: "SUZLON.NS",
  INE00H001014: "SWIGGY.NS",
  INE155A01022: "TMPV.NS",
  INE081A01020: "TATASTEEL.NS",
  INE389K01018: "WELINV.NS",
  INE01EA01019: "VMM.NS",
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

function parseGrowwMatrix(matrix: unknown[][]): ParsedPortfolioHolding[] {
  const headerIndex = matrix.findIndex(
    (row) =>
      row.some(
        (value) =>
          typeof value === "string" && normalizeHeader(value) === "stockname",
      ) &&
      row.some(
        (value) =>
          typeof value === "string" && normalizeHeader(value) === "isin",
      ),
  );
  if (headerIndex < 0) {
    throw new Error("Groww holdings table was not found");
  }

  const headers = matrix[headerIndex].map((value) =>
    typeof value === "string" ? normalizeHeader(value) : "",
  );
  const stockIndex = headers.indexOf("stockname");
  const isinIndex = headers.indexOf("isin");
  const quantityIndex = headers.indexOf("quantity");
  const avgCostIndex = headers.indexOf("averagebuyprice");

  if (
    stockIndex < 0 ||
    isinIndex < 0 ||
    quantityIndex < 0 ||
    avgCostIndex < 0
  ) {
    throw new Error("Groww holdings columns are incomplete");
  }

  return matrix.slice(headerIndex + 1).flatMap((row, offset) => {
    const nameValue = row[stockIndex];
    const isinValue = row[isinIndex];
    const name = typeof nameValue === "string" ? nameValue.trim() : "";
    const isin =
      typeof isinValue === "string" ? isinValue.trim().toUpperCase() : "";
    if (!name && !isin) return [];

    const quantity = toNumber(row[quantityIndex]);
    const avgCost = toNumber(row[avgCostIndex]);
    // Tickers resolve from the ISIN only; rows whose ISIN is not in the map
    // above are resolved later via Yahoo ISIN search (see Portfolio.tsx).
    const ticker = GROWW_ISIN_TICKER[isin] ?? "";
    let exchange: string | null = null;
    if (ticker.endsWith(".BO")) exchange = "BSE";
    else if (ticker) exchange = "NSE";
    let error: string | undefined;

    if (isin.startsWith("INF")) {
      error = "Mutual fund or ETF: automatic ticker mapping is not supported";
    } else if (!ticker) {
      error = "Ticker will be resolved from the ISIN";
    }
    if (quantity == null || quantity <= 0)
      error = error ?? "Quantity must be positive";
    if (avgCost == null || avgCost <= 0)
      error = error ?? "Average cost must be positive";

    return [
      {
        ticker,
        exchange,
        quantity: quantity ?? 0,
        avgCost: avgCost ?? 0,
        sector: null,
        rowNumber: headerIndex + offset + 2,
        error,
        sourceName: name,
        isin,
      },
    ];
  });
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
    const hasGrowwHeader = matrix.some((row) =>
      row.some(
        (value) =>
          typeof value === "string" && normalizeHeader(value) === "stockname",
      ),
    );
    if (hasGrowwHeader) return parseGrowwMatrix(matrix);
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
