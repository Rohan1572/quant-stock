import {
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const portfolioAnalysesTable = pgTable(
  "portfolio_analyses",
  {
    id: serial("id").primaryKey(),
    portfolioId: integer("portfolio_id").notNull(),
    revision: integer("revision").notNull(),
    fingerprint: text("fingerprint").notNull(),
    rulesVersion: text("rules_version").notNull(),
    result: jsonb("result").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("portfolio_analyses_revision_idx").on(
      table.portfolioId,
      table.revision,
    ),
  ],
);
