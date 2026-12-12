import type { MigrationBuilder } from "node-pg-migrate";

export const shorthands = undefined;

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    CREATE TABLE "portfolios" (
      "id" serial PRIMARY KEY,
      "code_hash" text NOT NULL,
      "code_salt" text NOT NULL,
      "code_lookup_hash" text NOT NULL,
      "market" text NOT NULL DEFAULT 'india',
      "currency" text NOT NULL DEFAULT 'INR',
      "risk_profile" text NOT NULL DEFAULT 'balanced',
      "buy_budget_minor" integer NOT NULL DEFAULT 500000,
      "sale_proceeds_policy" text NOT NULL DEFAULT 'sale_proceeds_extra',
      "holdings" jsonb NOT NULL,
      "revision" integer NOT NULL DEFAULT 1,
      "last_analyzed_revision" integer,
      "created_at" timestamp with time zone NOT NULL DEFAULT now(),
      "updated_at" timestamp with time zone NOT NULL DEFAULT now()
    );
  `);
  pgm.sql(`
    CREATE UNIQUE INDEX "portfolios_code_hash_idx"
    ON "portfolios" ("code_hash");
  `);
  pgm.sql(`
    CREATE UNIQUE INDEX "portfolios_code_lookup_hash_idx"
    ON "portfolios" ("code_lookup_hash");
  `);
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql(`DROP TABLE IF EXISTS "portfolios";`);
}
