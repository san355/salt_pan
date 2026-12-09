# SBM SALTPAN ERP — Saltpan Business Management System

Full-stack Enterprise Resource Planning web application built for **SBM Group** saltpan operations, derived from `Saltpan_Report_Format.pdf`.

## Technology Stack (Strict Compliance)
- **Frontend**: React.js, Vite, HTML5, CSS3 (CSS Variables), React Router DOM, Axios, Recharts, React Hook Form, Zod, Lucide React (No TypeScript, No Tailwind CSS)
- **Backend**: Node.js, Express.js, JWT (Access + Refresh Token rotation), bcryptjs, Zod, ExcelJS (`.xlsx`), PDFKit (`.pdf`), Swagger/OpenAPI
- **Database**: Microsoft SQL Server 2022 (`SBM_SALTPAN_ERP` on `DESKTOP-98AV7CI\SQLSERVER2022`) via `mssql` (`msnodesqlv8` for Windows Auth / `tedious` for SQL Auth)
- **No Docker / No Python / No MongoDB / No PostgreSQL / No Firebase**

---

## Project Structure
```text
SBM ERP System/
  backend/
    config/         # env.js, db.js, swagger.js
    controllers/    # REST controllers for auth, masters, ops, inventory, finance, approvals, reports, dashboards
    middleware/     # auth.js, rbac.js, validate.js, rateLimiter.js, errorHandler.js
    models/         # constants.js
    routes/         # Express route definitions
    services/       # authService.js, stockService.js, reportService.js
    utils/          # calculations.js, auditLogger.js, notificationHelper.js, reportGenerator.js
    validations/    # Zod request schemas
    server.js
  frontend/
    src/
      api/          # axiosClient.js (with JWT refresh interceptor)
      components/   # DataTable, KpiCard, Modal, ConfirmDialog, StatusBadge, PageHeader, ToastContainer
      hooks/        # useAuth.jsx, useToast.jsx
      layouts/      # ErpLayout.jsx (Sidebar, Topbar, Breadcrumbs, Notifications, Profile)
      modules/      # DailyEntries, Water, Density, Gypsum, SaltProduction, Labour, Machinery, Inventory, Dispatch, Expenses, Masters, Approvals, Reports, AuditLogs, Admin
      pages/        # LoginPage, DashboardPage, SupervisorDashboard, ManagerDashboard, MdDashboard, ProfileSecurityPage
      routes/       # AppRoutes.jsx
      styles/       # tokens.css, global.css, layout.css, components.css
      utils/        # formatters.js
      validations/  # schemas.js
  database/
    init.sql
    schema.sql
    stored-procedures.sql
    seed.sql
    create_app_login.sql
  docs/
    REQUIREMENTS.md
    ARCHITECTURE.md
    DEPLOYMENT.md
  .env.example
  .gitignore
```

---

## Database Setup (Microsoft SQL Server 2022)

### Option A: Using `sqlcmd` (Windows Authentication — Ready Out of the Box)
```powershell
sqlcmd -S "DESKTOP-98AV7CI\SQLSERVER2022" -E -I -b -i "database\init.sql"
sqlcmd -S "DESKTOP-98AV7CI\SQLSERVER2022" -E -I -b -i "database\schema.sql"
sqlcmd -S "DESKTOP-98AV7CI\SQLSERVER2022" -E -I -b -i "database\stored-procedures.sql"
sqlcmd -S "DESKTOP-98AV7CI\SQLSERVER2022" -E -I -b -i "database\seed.sql"
```

### Option B: Using SQL Server Management Studio (SSMS)
1. Connect to `DESKTOP-98AV7CI\SQLSERVER2022` in SSMS.
2. Execute in order: `database/init.sql` → `database/schema.sql` → `database/stored-procedures.sql` → `database/seed.sql`.
3. If using SQL Server Authentication (`DB_DRIVER=tedious`), also enable **TCP/IP** in SQL Server Configuration Manager (port `1433`), restart `MSSQL$SQLSERVER2022`, and run `database/create_app_login.sql` after setting a strong password.

### Incremental Migrations
After the base database is initialized, apply any unapplied scripts in `database/migrations/` in numeric order. The plot-wise entry feature requires migrations 004–006 in order: migration 004 inserts the supplied 29 location/plot records and counts, migration 005 adds daily measurements, worker counts, and soft-delete support, and migration 006 links those records to operational pans and adds temperature, water-flow, and harvest-cycle fields. Each supplied location/plot row is treated as one daily entry; Patthy/Theppam counts are not converted into area or capacity. Migration 006 preserves legacy records as inactive and leaves unsupplied land area and capacity unset. Back up the database before applying migrations.

---

## Local Development Execution

### 1. Backend (`http://localhost:5000`)
```powershell
cd backend
npm install
# Configure backend/.env (see .env.example)
npm run dev
```
- Health Check: `http://localhost:5000/api/health`
- Swagger OpenAPI Docs: `http://localhost:5000/api-docs`

### 2. Frontend (`http://localhost:5173`)
```powershell
cd frontend
npm install
npm run dev
```
Vite proxies `/api/*` requests directly to `http://localhost:5000`.

### Seeded Demo Accounts (Change passwords after login)
| Role | Username | Password | Scope |
|---|---|---|---|
| **MD** | `md_admin` | `SbmMd@2026` | Read-only consolidated dashboard, targets, performance, stock, dispatch, exceptions; authorized account administration |
| **MANAGER** | `mgr_ops` | `SbmMgr@2026` | Review, audited corrections, production verification/approval, pan assignments, stock, dispatch, targets, and operating accounts |
| **SUPERVISOR** | `sup_north` | `SbmSup@2026` | Entry and reports for pans assigned by a Manager |
| **SUPERVISOR** | `sup_south` | `SbmSup@2026` | Entry and reports for pans assigned by a Manager |

---

## Documentation
- Business Requirements: [REQUIREMENTS.md](file:///D:/logictech/SBM%20ERP%20System/docs/REQUIREMENTS.md)
- Technical Architecture & ER Diagrams: [ARCHITECTURE.md](file:///D:/logictech/SBM%20ERP%20System/docs/ARCHITECTURE.md)
- Production Deployment & Database Backup Guide: [DEPLOYMENT.md](file:///D:/logictech/SBM%20ERP%20System/docs/DEPLOYMENT.md)
