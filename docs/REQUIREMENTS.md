# SBM Saltpan ERP — Business Requirements Document

Derived from `Saltpan_Report_Format.pdf` (18 pages) and the SBM Saltpan ERP Specification.

## 1. Organization & Operational Scope
- **Organization**: SBM Group
- **System Name**: SBM SALTPAN ERP – Saltpan Business Management System
- **Capacity**: Designed for 10–20 saltpans initially (expandable via Master Data)
- **Process Flow**: Sea Water / Reservoir (Intake & Storage) → Evaporation Pans (Water Transfer, Brine Density Monitoring, Evaporation) → Crystallizer (Salt Crystallization & Harvesting) → Salt & Gypsum (Separate Production, Stock & Dispatch)
- **Products**: Salt (primary), Gypsum (co-product/recovery), Bittern (configurable optional product)
- **Land Measurement**: Acres and Hectares (auto-converted: `1 acre = 0.404686 ha`, `1 ha = 2.47105 acres`)
- **Currency**: INR (`₹`) default, configurable via System Settings

## 2. Requirements Extracted from `Saltpan_Report_Format.pdf`

### 2.1 Daily Saltpan Production & Operations Report (Pages 1–3)
- **Header**: Date, Saltpan Name/Area, Supervisor, Shift
- **Section 1 — Saltpan Production Details**: Total saltpan area, number of pans in operation, raw seawater received (KL), water level (cm), brine density (°Bé), gypsum formation observed, salt production (MT), gypsum collected (MT).
- **Section 2 — Daily Water & Brine Details (Morning & Evening)**: Water level (cm), density (°Bé), temperature (°C), weather condition, water transfer (KL).
- **Section 3 — Labour Details**: Total workers, permanent workers, contract workers, machinery operators, absent workers.
- **Section 4 — Machinery & Maintenance**: Pump, Motor, Pipeline, Valves, Other equipment — status & remarks.
- **Section 5 — Issues & Remarks**: Rainfall, water leakage, pump breakdown, labour issues, maintenance required, other observations.
- **Section 6 — Daily Summary for MD**: Yesterday's production, Today's production, Month-to-date production, Monthly target, Target achievement %, Pending issues, Tomorrow's plan, Sign-off (Prepared by, Checked by, Approved by).

### 2.2 Operational Rules (Pages 8–18)
1. **Water Transfers**: Water transferred between two pans is recorded once in a single transaction (`source -> destination`), never double-counted as new reservoir intake.
2. **Brine Density Monitoring**: Recorded pan-wise and time-wise (Morning, Evening, or custom reading time). **Salt production must never be auto-calculated from density**; actual measured production is recorded separately.
3. **Gypsum & Salt Separation**: Gypsum formation/collection (pan-wise or common collection area) and Salt production/harvesting maintain completely separate production and stock ledgers.
4. **Approval & Locking**: Supervisor submits → Manager verifies/approves or rejects with reason → Approved entries are locked against direct edits. Any change to an approved record requires an authorized Correction Request, reason, Manager approval, and full audit trail (`username, date, time, old value, new value, reason`).
5. **No Permanent Deletion**: Approved production and financial records cannot be permanently deleted through CRUD operations.
6. **Real Persisted Metrics**: All KPIs, balances, costs, and charts compute from real SQL Server 2022 queries.

### 2.3 ERP Modules and User Roles

Each role has its own dashboard and role-filtered navigation. The shared module pages expose entry actions only to Supervisors, review/correction actions to Managers, and read-only views to MD. Supporting pages include approvals, reports, All Pans, Supervisor pan assignments, operational exceptions, profile, and authorized user administration.

| Module | SUPERVISOR | MANAGER | MD |
|---|---|---|---|
| Daily production, water, density, gypsum, labour, and breakdown entries | Enter and maintain assigned-pan records | Review records; correct eligible draft/rejected daily entries with audit history | Read-only |
| Production verification and approvals | Submit production/report records and request audited corrections | Verify, approve/reject, and authorize corrections | Read-only |
| Operational readings and reports | View own assigned-pan records and reports | Review all pans and reports | Read-only |
| Production targets and performance | View assigned-pan results | Maintain targets and review performance | View consolidated targets and performance |
| Inventory and dispatch | No access | Manage stock and dispatch | View-only |
| Accounts | No access | Record and review operating expenses | View financial dashboard and cost reports |
| Exceptions | Report operational issues | Review and acknowledge exceptions | View-only |
| Pan assignments | No access | Assign pans to Supervisors | View assignments |
| User management | No access | No access | Authorized administrator |

MD has no operational entry, approval, correction, dispatch, or stock-adjustment actions. Administrative account/settings access is separate from operational data. Approved records remain locked; Supervisors request changes and Managers authorize them with a full audit trail.

### 2.4 Configurable Assumptions (Where PDF Leaves Open)
- **Shift Options**: Day / Morning / Evening / Night (configurable in `ReportSettings`).
- **Gypsum Recording Mode**: Supports both pan-wise collection (`SaltpanId`) and common collection area (`CrystallizerId` or `CollectionArea`), as requested on PDF page 18.
- **Saltpan Naming**: Supports Pan Code/Number (`PAN-01`), Pan Name (`Pan 1 - North Block`), and Area/Location tags (PDF page 17).
- **Abnormal Density Thresholds**: Configurable min/max °Bé thresholds in `ReportSettings` (default: alert below `3.0 °Bé` or above `29.0 °Bé`, configurable per organization).
- **Low Stock Threshold**: Configurable per product (`Products.ReorderLevelMT`, default `50 MT`).
- **Half-Day Attendance**: Configurable wage multiplier (`0.5` of daily wage rate); duplicate attendance for same employee+date blocked unless shift-based attendance is enabled in settings.
- **Statutory Accounting**: Expense module tracks operational expenses and Production Cost/MT; clearly separated from statutory GST/tax ledger accounting.
