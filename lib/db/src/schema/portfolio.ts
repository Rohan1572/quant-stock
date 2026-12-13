import {
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export interface PortfolioHolding {
  ticker: string;
  exchange: string | null;
  quantity: number;
  avgCost: number;
  sector: string | null;
  /** Securities identifier from the import file; used to re-resolve the
   * Yahoo symbol when the stored ticker returns no price data. */
  isin?: string | null;
  /** Company name from the import file; fallback lookup when the ISIN
   * search returns nothing. */
  sourceName?: string | null;
}

export interface PortfolioAnalysisResult {
  fingerprint: string;
  rulesVersion: string;
  result: unknown;
  computedAt: Date;
}

export const portfoliosTable = pgTable(
  "portfolios",
  {
    id: serial("id").primaryKey(),
    codeHash: text("code_hash").notNull(),
    codeSalt: text("code_salt").notNull(),
    codeLookupHash: text("code_lookup_hash").notNull(),
    market: text("market").notNull().default("india"),
    currency: text("currency").notNull().default("INR"),
    riskProfile: text("risk_profile").notNull().default("balanced"),
    buyBudgetMinor: integer("buy_budget_minor").notNull().default(500000),
    saleProceedsPolicy: text("sale_proceeds_policy")
      .notNull()
      .default("sale_proceeds_extra"),
    holdings: jsonb("holdings").notNull().$type<PortfolioHolding[]>(),
    revision: integer("revision").notNull().default(1),
    lastAnalyzedRevision: integer("last_analyzed_revision"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("portfolios_code_hash_idx").on(table.codeHash),
    uniqueIndex("portfolios_code_lookup_hash_idx").on(table.codeLookupHash),
  ],
);
