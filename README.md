# Nexus ERP

A multi-tenant ERP backend with a minimal frontend. Built as a learning project with the help of AI tools; I am going through the code to understand and be able to explain every part.

**Status: backend phases 1-10 done and tested. Frontend is minimal.**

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

Stack: NestJS 11, TypeScript, PostgreSQL, Prisma 6, Jest + Supertest. Frontend: React, Vite, Tailwind.

## Not done (honest list)
- Frontend only has login/register and a basic dashboard. No screens for phases 3-9, no dark mode, no Arabic/RTL, no Playwright tests
- Docker files are written but were not tested
- Email sending is a stub (tokens are logged, nothing is sent)
- No tax, multi-currency or period close; cost = product cost price (no moving average); manufacturing does not post to accounting
- Reports are API-only (no charts or screens); export is CSV, not .xlsx or PDF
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
