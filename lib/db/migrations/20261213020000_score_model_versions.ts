import type { MigrationBuilder } from "node-pg-migrate";

export const shorthands = undefined;

export function up(pgm: MigrationBuilder): void {
  pgm.addColumns("score_results", {
    scoring_model_version: { type: "text" },
    benchmark_version: { type: "text" },
    benchmark_source: { type: "text" },
  });
}

export function down(pgm: MigrationBuilder): void {
  pgm.dropColumns("score_results", [
    "benchmark_source",
    "benchmark_version",
    "scoring_model_version",
  ]);
}
