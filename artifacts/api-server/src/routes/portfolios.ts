import { createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { z } from "zod/v4";
import {
  db,
  portfolioAnalysesTable,
  portfoliosTable,
  type PortfolioHolding,
} from "@workspace/db";
import {
  analyzePortfolio,
  type RiskProfile,
  type SalePolicy,
} from "../lib/quant/portfolio";
import { defaultPortfolioDataProvider } from "../lib/quant/portfolioProvider";
import { isWeakPortfolioCode } from "../lib/quant/portfolioRules";
import { logger } from "../lib/logger";

const scryptAsync = promisify(scrypt);
const router: IRouter = Router();
const codeAttempts = new Map<string, { count: number; retryAt: number }>();

function withinCodeLimit(key: string): boolean {
  const now = Date.now();
  const current = codeAttempts.get(key);
  if (!current || current.retryAt <= now) {
    codeAttempts.set(key, { count: 1, retryAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (current.count >= 10) return false;
  current.count += 1;
  codeAttempts.set(key, current);
  return true;
}

const codeSchema = z.string().regex(/^\d{10}$/);
const holdingSchema = z.object({
  ticker: z.string().trim().min(1).max(30),
  exchange: z.string().trim().max(20).nullable().optional(),
  quantity: z
    .number()
    .int()
    .refine((value) => value > 0),
  avgCost: z.number().refine((value) => Number.isFinite(value) && value > 0),
  sector: z.string().trim().max(80).nullable().optional(),
  isin: z.string().trim().max(12).nullable().optional(),
  sourceName: z.string().trim().max(120).nullable().optional(),
});

const createBaseSchema = z.object({
  code: codeSchema,
  market: z.enum(["india", "us"]),
  currency: z.enum(["INR", "USD"]),
  riskProfile: z.enum(["conservative", "balanced", "growth"]),
  buyBudgetMinor: z.number().int().min(0).max(100_000_000_000),
  saleProceedsPolicy: z.enum(["fresh_cash_only", "sale_proceeds_extra"]),
  holdings: z.array(holdingSchema).max(500),
});

function rejectDuplicateHoldings(
  value: z.infer<typeof createBaseSchema>,
  ctx: z.RefinementCtx,
) {
  const canonical = value.holdings.map(
    (holding) =>
      `${holding.ticker.toUpperCase()}:${holding.exchange?.toUpperCase() ?? ""}`,
  );
  if (new Set(canonical).size !== canonical.length) {
    ctx.addIssue({
      code: "custom",
      message: "Duplicate ticker/listing rows are not allowed",
      path: ["holdings"],
    });
  }
}

const createSchema = createBaseSchema.superRefine(rejectDuplicateHoldings);

const updateBaseSchema = createBaseSchema.omit({ code: true }).extend({
  code: codeSchema,
  expectedRevision: z.number().int().gt(0),
});
const updateSchema = updateBaseSchema.superRefine((value, ctx) =>
  rejectDuplicateHoldings(value as z.infer<typeof createBaseSchema>, ctx),
);

const analyzeSchema = z.object({
  code: codeSchema.optional(),
  expectedRevision: z.number().int().gt(0).optional(),
  riskProfile: z.enum(["conservative", "balanced", "growth"]).optional(),
  buyBudgetMinor: z.number().int().min(0).max(100_000_000_000).optional(),
  saleProceedsPolicy: z
    .enum(["fresh_cash_only", "sale_proceeds_extra"])
    .optional(),
});

async function hashCode(code: string, salt: string) {
  const derived = await scryptAsync(code, salt, 64);
  return (derived as Buffer).toString("base64");
}

async function verifyCode(code: string, salt: string, stored: string) {
  const actual = await hashCode(code, salt);
  const a = Buffer.from(actual);
  const b = Buffer.from(stored);
  return a.length === b.length && timingSafeEqual(a, b);
}

function codeLookupHash(code: string): string {
  const secret = process.env.PORTFOLIO_CODE_PEPPER;
  if (!secret) throw new Error("PORTFOLIO_CODE_PEPPER is required");
  return createHmac("sha256", secret).update(code).digest("hex");
}

async function authorizedPortfolio(id: number, code: string | undefined) {
  if (!code) return null;
  const [row] = await db
    .select()
    .from(portfoliosTable)
    .where(eq(portfoliosTable.id, id))
    .limit(1);
  if (!row) return null;
  if (row.codeLookupHash !== codeLookupHash(code)) return null;
  if (!(await verifyCode(code, row.codeSalt, row.codeHash))) return null;
  return row;
}

router.post("/portfolios", async (req, res): Promise<void> => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  if (isWeakPortfolioCode(parsed.data.code)) {
    res.status(400).json({ error: "Choose a less predictable 10-digit code" });
    return;
  }

  const salt = randomBytes(16).toString("base64");
  const codeHash = await hashCode(parsed.data.code, salt);
  try {
    const [row] = await db
      .insert(portfoliosTable)
      .values({
        codeHash,
        codeSalt: salt,
        codeLookupHash: codeLookupHash(parsed.data.code),
        market: parsed.data.market,
        currency: parsed.data.currency,
        riskProfile: parsed.data.riskProfile,
        buyBudgetMinor: parsed.data.buyBudgetMinor,
        saleProceedsPolicy: parsed.data.saleProceedsPolicy,
        holdings: parsed.data.holdings as PortfolioHolding[],
        revision: 1,
      })
      .returning();
    res.status(201).json({
      id: row.id,
      revision: row.revision,
      codeReminder: "Keep your 10-digit code private.",
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes("unique")) {
      res.status(409).json({ error: "That code is already in use" });
      return;
    }
    throw err;
  }
});

router.post("/portfolios/access", async (req, res): Promise<void> => {
  const key = req.ip ?? "unknown";
  if (!withinCodeLimit(key)) {
    res.status(429).json({ error: "Too many portfolio access attempts" });
    return;
  }
  const parsed = z.object({ code: codeSchema }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid 10-digit code" });
    return;
  }

  const [candidate] = await db
    .select()
    .from(portfoliosTable)
    .where(eq(portfoliosTable.codeLookupHash, codeLookupHash(parsed.data.code)))
    .limit(1);
  if (
    candidate &&
    (await verifyCode(parsed.data.code, candidate.codeSalt, candidate.codeHash))
  ) {
    res.json({
      id: candidate.id,
      market: candidate.market,
      currency: candidate.currency,
      riskProfile: candidate.riskProfile,
      buyBudgetMinor: candidate.buyBudgetMinor,
      saleProceedsPolicy: candidate.saleProceedsPolicy,
      holdings: candidate.holdings,
      revision: candidate.revision,
      lastAnalyzedRevision: candidate.lastAnalyzedRevision,
    });
    return;
  }
  res.status(404).json({ error: "Portfolio not found" });
});

router.put("/portfolios/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  const parsed = updateSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res
      .status(400)
      .json({ error: parsed.error?.message ?? "Invalid portfolio" });
    return;
  }
  const existing = await authorizedPortfolio(id, parsed.data.code);
  if (!existing) {
    res.status(404).json({ error: "Portfolio not found" });
    return;
  }
  if (existing.revision !== parsed.data.expectedRevision) {
    res
      .status(409)
      .json({ error: "Portfolio changed elsewhere; reload before saving" });
    return;
  }

  const [row] = await db
    .update(portfoliosTable)
    .set({
      market: parsed.data.market,
      currency: parsed.data.currency,
      riskProfile: parsed.data.riskProfile,
      buyBudgetMinor: parsed.data.buyBudgetMinor,
      saleProceedsPolicy: parsed.data.saleProceedsPolicy,
      holdings: parsed.data.holdings as PortfolioHolding[],
      revision: existing.revision + 1,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(portfoliosTable.id, id),
        eq(portfoliosTable.revision, existing.revision),
      ),
    )
    .returning();
  if (!row) {
    res
      .status(409)
      .json({ error: "Portfolio changed elsewhere; reload before saving" });
    return;
  }

  res.json({
    id: row.id,
    revision: row.revision,
    changedSinceLastAnalysis: true,
  });
});

router.post("/portfolios/:id/analyze", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  const parsed = analyzeSchema.safeParse(req.body);
  if (!Number.isInteger(id) || id <= 0 || !parsed.success) {
    res
      .status(400)
      .json({ error: parsed.error?.message ?? "Invalid analysis" });
    return;
  }
  const row = await authorizedPortfolio(id, parsed.data.code);
  if (!row) {
    res.status(404).json({ error: "Portfolio not found" });
    return;
  }
  const expectedRevision = parsed.data.expectedRevision
    ? parsed.data.expectedRevision
    : row.revision;
  if (row.revision !== expectedRevision) {
    res.status(409).json({ error: "Portfolio changed; reload and reassess" });
    return;
  }

  const riskProfile = (parsed.data.riskProfile ??
    row.riskProfile) as RiskProfile;
  const buyBudgetMinor = parsed.data.buyBudgetMinor ?? row.buyBudgetMinor;
  const saleProceedsPolicy = (parsed.data.saleProceedsPolicy ??
    row.saleProceedsPolicy) as SalePolicy;
  let analysis;
  try {
    analysis = await analyzePortfolio({
      market: row.market as "india" | "us",
      currency: row.currency as "INR" | "USD",
      riskProfile,
      freshCashBudgetMinor: buyBudgetMinor,
      saleProceedsPolicy,
      holdings: row.holdings as PortfolioHolding[],
      dataProvider: defaultPortfolioDataProvider,
    });
  } catch (err) {
    logger.error(
      { err, portfolioId: id, revision: row.revision },
      "Portfolio analysis computation failed",
    );
    res.status(500).json({ error: "Portfolio analysis failed" });
    return;
  }
  try {
    await db.transaction(async (tx) => {
      await tx
        .update(portfoliosTable)
        .set({ lastAnalyzedRevision: row.revision })
        .where(
          and(
            eq(portfoliosTable.id, id),
            eq(portfoliosTable.revision, row.revision),
          ),
        );
      await tx
        .insert(portfolioAnalysesTable)
        .values({
          portfolioId: id,
          revision: row.revision,
          fingerprint: analysis.analysisFingerprint,
          rulesVersion: analysis.rulesVersion,
          result: analysis,
        })
        .onConflictDoUpdate({
          target: [
            portfolioAnalysesTable.portfolioId,
            portfolioAnalysesTable.revision,
          ],
          set: {
            fingerprint: analysis.analysisFingerprint,
            rulesVersion: analysis.rulesVersion,
            result: analysis,
            computedAt: new Date(),
          },
        });
    });
  } catch (err) {
    logger.warn(
      { err, portfolioId: id, revision: row.revision },
      "Portfolio analysis persistence failed; returning computed result",
    );
  }
  res.json({ ...analysis, portfolioRevision: row.revision });
});

router.delete("/portfolios/:id", async (req, res): Promise<void> => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: "Invalid portfolio" });
    return;
  }
  const code =
    typeof req.headers["x-portfolio-code"] === "string"
      ? req.headers["x-portfolio-code"]
      : undefined;
  const existing = await authorizedPortfolio(id, code);
  if (!existing) {
    res.status(404).json({ error: "Portfolio not found" });
    return;
  }
  await db.delete(portfoliosTable).where(eq(portfoliosTable.id, id));
  res.status(204).send();
});

export default router;
