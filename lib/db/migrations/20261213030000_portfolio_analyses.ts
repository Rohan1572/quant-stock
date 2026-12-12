import type { MigrationBuilder } from "node-pg-migrate";

export const shorthands = undefined;

export function up(pgm: MigrationBuilder): void {
  pgm.sql(`
    CREATE TABLE "portfolio_analyses" (
      "id" serial PRIMARY KEY,
      "portfolio_id" integer NOT NULL,
      "revision" integer NOT NULL,
      "fingerprint" text NOT NULL,
      "rules_version" text NOT NULL,
      "result" jsonb NOT NULL,
      "computed_at" timestamp with time zone NOT NULL DEFAULT now()
    );
  `);
  pgm.sql(`
    CREATE UNIQUE INDEX "portfolio_analyses_revision_idx"
    ON "portfolio_analyses" ("portfolio_id", "revision");
  `);
  pgm.sql(`
    ALTER TABLE "portfolio_analyses"
    ADD CONSTRAINT "portfolio_analyses_portfolio_fk"
    FOREIGN KEY ("portfolio_id") REFERENCES "portfolios" ("id")
    ON DELETE CASCADE;
  `);
}

export function down(pgm: MigrationBuilder): void {
  pgm.sql(`DROP TABLE IF EXISTS "portfolio_analyses";`);
}
