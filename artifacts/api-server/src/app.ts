import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

app.disable("x-powered-by");

// Allowlist rather than a blanket `cors()`: an unscoped policy lets any site
// read scoring responses from a user's browser. Configure with CORS_ORIGINS
// (comma-separated); the default covers local development only.
const DEFAULT_ORIGINS = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
];

const allowedOrigins = new Set(
  (process.env["CORS_ORIGINS"] ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
    .concat(DEFAULT_ORIGINS),
);

app.use(
  cors({
    origin(origin, callback) {
      // `false` omits the CORS headers rather than erroring, so the browser
      // blocks the read and the request keeps its normal status.
      callback(null, !origin || allowedOrigins.has(origin));
    },
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  }),
);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

app.use((req, res): void => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.path}` });
});

app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ): void => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const status =
      typeof err === "object" &&
      err !== null &&
      "status" in err &&
      typeof err.status === "number"
        ? err.status
        : 500;
    let message = "Request failed";
    if (status === 500) {
      message = "Internal server error";
    } else if (err instanceof Error) {
      message = err.message;
    }
    if (status >= 500) {
      logger.error({ err }, "Unhandled API error");
    }
    res.status(status).json({ error: message });
  },
);

export default app;
