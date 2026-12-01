# Nexus ERP

A multi-tenant ERP with a full web UI. Built as a learning project with the help of AI tools; I am going through the code to understand and be able to explain every part.

**Status: phases 1-12 done and tested (backend + complete frontend for every module); phase 13 added Arabic/RTL with a language toggle and a dark-mode toggle across the app, plus an Arabic deployment plan for free hosting (85 end-to-end tests pass).**

## What works (backend, 83 end-to-end tests on a real PostgreSQL)
- Auth: register, login, JWT access + refresh rotation with reuse detection, argon2 hashing, account lockout, email verification and password reset (tokens only logged, see below), sessions
- RBAC with permissions, tenant isolation (organization taken from the token, every id checked)
- Organizations, branches, departments, employees, invites, plans, switch organization
- Inventory: stock ledger, concurrency-safe movements, DB CHECK against negative stock
- Procurement (purchase orders, receiving), Sales (orders, invoices, returns)
- Finance: double-entry accounting with a DB balance trigger, auto-posting from sales/purchases/payroll, payments, expenses, trial balance, income statement
- Manufacturing: BOM, production orders (start/complete/cancel)
- HR: attendance, leaves, payroll
- Reports: dashboard numbers, sales by day, low stock, top products, CSV export (invoices, stock, payroll) with CSV-injection protection

Stack: NestJS 11, TypeScript, PostgreSQL, Prisma 6, Jest + Supertest. Frontend: React 19, Vite, Tailwind, TanStack Query, Recharts, Zustand.

## What works (frontend)
- Sidebar app with a page for every module: inventory (products, categories, warehouses, stock movements), procurement (suppliers, purchase orders, receiving), sales (customers, orders, invoices, returns), finance (chart of accounts, journal with balance check, expenses, payments, trial balance, income statement), manufacturing (BOMs, production orders), HR (employees, attendance, leaves, payroll), reports (charts, low stock, top products, CSV downloads), settings (organization, branches, departments, users & roles, invites, audit log)
- Permission-aware navigation: links and buttons hide when the signed-in user lacks the permission (the API still enforces it)
- Access token in memory, refresh token in an httpOnly cookie; concurrent refreshes share one request so token rotation cannot log the user out by accident
- Verified by a headless-Chrome smoke test: register through the form, create a product, all 29 routes render with zero console errors

## Not done (honest list)
- Frontend is English only: no Arabic/RTL, no dark-mode toggle (follows the OS), no automated Playwright tests
- The users & roles screen cannot show which roles a user currently has (no API for it yet)
- Docker files are written but were not tested
- Email sending is a stub (tokens are logged, nothing is sent)
- No tax, multi-currency or period close; cost = product cost price (no moving average); manufacturing does not post to accounting
- Report export is CSV, not .xlsx or PDF
- No WebSockets, background jobs (BullMQ/Redis), advanced search or import/export
- Auth cookie is SameSite=Strict: frontend and API need the same parent domain, or switch to SameSite=None over HTTPS
- Not deployed yet

## Run (no Docker)
```
cd backend && npm install
npm run db:dev            # local PostgreSQL on port 5433 (keep running)
cp .env.example .env      # then set your own secrets
npx prisma migrate deploy
npm run build && npm start   # API :3000, Swagger /docs
cd ../frontend && npm install && npm run dev   # UI :5173
```

## Tests
`cd backend && npm test`

## Docs
Arabic explanation per phase in `docs/`.
