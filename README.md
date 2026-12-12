# Quant Stock

Quant Stock is a full-stack equity screening and scoring workspace for Indian
and US stocks. It combines a React/Vite interface, an Express API, PostgreSQL
score storage, and a transparent quantitative scoring engine backed by Yahoo
Finance data.

> Quant Stock is a screening tool, not investment advice. Scores and fair-value
> estimates are indicative and must not be used as a trade recommendation.

## Features

- Search stocks and view profiles, price history, scores, confidence, and
  category breakdowns
- Switch between Indian NSE/BSE and US equity markets
- Browse cached market rankings and refresh watchlist scores in the background
- Customize platform-wide or sector-specific scoring weights
- Use market-aware benchmarks and scoring configurations
- Generate the React and Zod API clients from the OpenAPI specification
- Run database migrations with a real PostgreSQL instance

## Technology

| Area         | Technology                                                     |
| ------------ | -------------------------------------------------------------- |
| Frontend     | React 19, Vite, Tailwind CSS, TanStack Query, Wouter           |
| API          | Express 5, Zod, Pino                                           |
| Database     | PostgreSQL, Drizzle ORM, node-pg-migrate                       |
| Scoring      | TypeScript scoring engine with market and sector configuration |
| API contract | OpenAPI 3.1, generated React Query and Zod clients             |
| Tooling      | npm workspaces, TypeScript 5.9, ESLint, Prettier               |

## Repository layout

```text
artifacts/
  api-server/        Express API, scoring engine, and API tests
  quantstock/        Main React/Vite application
  mockup-sandbox/    Vite component and UI playground
lib/
  api-spec/          OpenAPI contract and code generation
  api-client-react/  Generated React Query API client
  api-zod/           Generated Zod request/response schemas
  db/                Drizzle schema and PostgreSQL migrations
docs/
  scoring-model.md   Scoring invariants and data-quality caveats
scripts/
                   Dependency audit, clean, and reinstall tooling
```

## Prerequisites

- Node.js 24
- npm
- PostgreSQL

The repository does not track a `package-lock.json`; use `npm install`.

## Quick start

### 1. Install dependencies

From the repository root:

```powershell
npm install
```

### 2. Configure the environment

Copy the example file:

```powershell
Copy-Item .env.example .env
```

Update at least `PORT`, `DATABASE_URL`, and `PORTFOLIO_CODE_PEPPER` in `.env`:

```dotenv
PORT=5000
DATABASE_URL=postgresql://postgres:your-password@localhost:5432/quantstock
PORTFOLIO_CODE_PEPPER=replace-with-a-long-random-secret
```

The API server requires `PORT` and a valid `DATABASE_URL`. Frontend-only tooling
can start without PostgreSQL, but database-backed API routes cannot.

### 3. Create and migrate the database

Create a PostgreSQL database named `quantstock`, then apply the migrations:

```powershell
npm run db:migrate
```

The API migration scripts are:

| Command                   | Purpose                  |
| ------------------------- | ------------------------ |
| `npm run db:migrate`      | Apply pending migrations |
| `npm run db:migrate:down` | Roll back migrations     |

### 4. Start the API

In one terminal:

```powershell
npm run dev:api
```

The API listens on `http://localhost:5000` by default and exposes routes under
`/api`.

### 5. Start the frontend

In a second terminal:

```powershell
npm run dev
```

Open `http://localhost:3000`.

The Vite development server proxies `/api` requests to the API port.

### Optional: Start the mockup sandbox

```powershell
npm run dev:mockup
```

Open `http://localhost:3001`.

## Environment variables

| Variable                | Required            | Default           | Purpose                                             |
| ----------------------- | ------------------- | ----------------- | --------------------------------------------------- |
| `PORT`                  | API                 | `5000`            | Express API listen port                             |
| `DATABASE_URL`          | API/database routes | None              | PostgreSQL connection string                        |
| `PORTFOLIO_CODE_PEPPER` | Portfolio routes    | None              | Long random secret for portfolio code lookup hashes |
| `BASE_PATH`             | No                  | `/`               | Vite application base path                          |
| `API_PORT`              | No                  | `5000`            | Frontend proxy target port                          |
| `VITE_ALLOWED_HOSTS`    | No                  | Localhost hosts   | Additional Vite Host allowlist entries              |
| `CORS_ORIGINS`          | No                  | Localhost origins | Extra comma-separated API CORS origins              |
| `LOG_LEVEL`             | No                  | `info`            | Pino log level                                      |
| `NODE_ENV`              | No                  | `development`     | Node environment                                    |

Never commit `.env` or real database credentials.

## API routes

The API contract is defined in
[`lib/api-spec/openapi.yaml`](lib/api-spec/openapi.yaml).

| Method | Route                                   | Purpose                                  |
| ------ | --------------------------------------- | ---------------------------------------- |
| `GET`  | `/api/health`                           | Health check                             |
| `GET`  | `/api/stocks/search?market=india&q=...` | Search stocks                            |
| `GET`  | `/api/stocks/:ticker`                   | Get a stock profile                      |
| `GET`  | `/api/stocks/:ticker/score`             | Get score summary                        |
| `GET`  | `/api/stocks/:ticker/score/details`     | Get metrics and category details         |
| `GET`  | `/api/stocks/:ticker/history/:range`    | Get 1-month to 5-year history            |
| `GET`  | `/api/rankings?market=india`            | Get cached market rankings               |
| `POST` | `/api/rankings/refresh?market=india`    | Refresh watchlist scores                 |
| `GET`  | `/api/scoring-configs`                  | List scoring configurations              |
| `POST` | `/api/scoring-configs`                  | Create or update platform/sector weights |

Stock, score, and history routes accept `X-Market: india` or `X-Market: us`.

## Scoring model

The engine blends six categories:

1. Valuation
2. Financial health
3. Profitability
4. Growth
5. Risk
6. Momentum

Metrics are compared with sector benchmarks and sector dispersion, then
aggregated with configurable category weights. Missing data is not treated as
neutral in the final weighted score, and confidence is adjusted for coverage.

Read [`docs/scoring-model.md`](docs/scoring-model.md) before changing the model.
It documents the invariants, market assumptions, Yahoo Finance caveats, and
beta and DCF limitations.

## Development commands

| Command                        | Purpose                                         |
| ------------------------------ | ----------------------------------------------- |
| `npm run dev`                  | Start the main frontend                         |
| `npm run dev:api`              | Start the API in watch mode                     |
| `npm run dev:mockup`           | Start the UI mockup sandbox                     |
| `npm run codegen`              | Regenerate API clients and Zod schemas          |
| `npm run typecheck`            | Typecheck libraries and applications            |
| `npm run test`                 | Run all workspace test suites                   |
| `npm run lint`                 | Run ESLint with warnings treated as errors      |
| `npm run lint:fix`             | Apply ESLint fixes                              |
| `npm run format:check`         | Check formatting                                |
| `npm run format`               | Format the repository                           |
| `npm run audit:deps`           | Check workspace dependency declarations         |
| `npm audit --audit-level=high` | Check for high or critical advisories           |
| `npm run build`                | Typecheck and build all applications            |
| `npm run verify`               | Run the complete local CI verification sequence |
| `npm run clean`                | Remove build output and TypeScript build state  |
| `npm run reinstall`            | Clean install state and run `npm install`       |

For a full bundle analysis:

```powershell
$env:ANALYZE_BUNDLE="1"
npm run --workspace=@workspace/api-server build
Remove-Item Env:ANALYZE_BUNDLE
```

## API contract workflow

When [`lib/api-spec/openapi.yaml`](lib/api-spec/openapi.yaml) changes:

```powershell
npm run codegen
npm run format
```

Commit the generated React and Zod client output together with the contract
change.

## Continuous integration

The CI workflow verifies dependencies, dependency declarations, typechecking,
tests, lint, formatting, builds, and migrations:

- `npm run audit:deps`
- `npm audit --audit-level=high`
- `npm run typecheck`
- `npm run test`
- `npm run lint`
- `npm run format:check`
- `npm run build:apps`
- PostgreSQL migrations: up, down, and up

Use `npm run verify` to run the local checks in the same broad sequence used
for CI.

Git commit messages are checked by Husky and should use Conventional Commits,
for example:

```text
feat(api): add company search
fix(scoring): exclude invalid multiples
docs: update setup instructions
```

## Deployment

The repository includes a Vercel multi-service configuration:

- `artifacts/api-server` is deployed as an Express service
- `artifacts/quantstock` is deployed as the main Vite application
- `artifacts/mockup-sandbox` is available under `/preview`
- `/api/*` is rewritten to the API service
- `/rankings`, `/scoring-config`, and `/stocks/*` are rewritten to the frontend

Configure `DATABASE_URL`, `PORTFOLIO_CODE_PEPPER`, `PORT`, `CORS_ORIGINS`, and
any required host/base path settings in the deployment environment. Local
`.env` values are not automatically deployed.

`PORTFOLIO_CODE_PEPPER` must be stable across deployments. Changing or losing
it makes existing portfolio codes inaccessible. For Vercel, add it in Project
Settings -> Environment Variables for each environment (Development, Preview,
and Production), then redeploy.

## Data and security notes

- Yahoo Finance endpoints are unofficial and best-effort.
- Indian beta values and static sector benchmarks require periodic validation.
- Market refreshes are rate-limited in memory and reset when the API restarts.
- CORS and Vite Host allowlists are restricted by default.
- API responses, ratings, score ranges, and DCF values are not calibrated
  investment recommendations.

## Troubleshooting

- Missing native modules or startup failures: run `npm run reinstall`.
- API will not start: confirm `PORT` and `DATABASE_URL` are set.
- Portfolio routes reject requests: confirm `PORTFOLIO_CODE_PEPPER` is set to
  the same stable secret in every deployed environment.
- Frontend cannot reach `/api`: keep `API_PORT` equal to the API `PORT`.
- Vite reports a blocked host: add the hostname to `VITE_ALLOWED_HOSTS`.
- Browser blocks API responses: add the frontend origin to `CORS_ORIGINS`.
- Database migration fails: verify the database exists and credentials have
  migration privileges.
