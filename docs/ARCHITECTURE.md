# SBM Saltpan ERP — Technical Architecture & Database Design

## 1. System Architecture

```
+-------------------------------------------------------------------+
|                     React 19 + Vite Frontend                      |
|   HTML5 / CSS3 (CSS Variables) / React Router / Axios / Recharts  |
|   React Hook Form + Zod / Lucide React / Role-Based Dashboards    |
+---------------------------------+---------------------------------+
                                  | HTTPS / REST JSON (JWT Bearer)
                                  v
+-------------------------------------------------------------------+
|                   Node.js + Express.js Backend                    |
|  Routes -> Auth/RBAC/Validation Middleware -> Controllers         |
|  -> Services (Business Logic & Calculations) -> Repositories      |
|  -> Parameterized SQL + Transactions (mssql / tedious / odbc)     |
|  -> ExcelJS (.xlsx) & PDFKit (.pdf) Report Generators             |
|  -> Swagger/OpenAPI Documentation (/api-docs)                     |
+---------------------------------+---------------------------------+
                                  | SQL Server TDS / ODBC
                                  v
+-------------------------------------------------------------------+
|           Microsoft SQL Server 2022 (SBM_SALTPAN_ERP)             |
|   DESKTOP-98AV7CI\SQLSERVER2022 — Normalized Relational Schema    |
|   FKs, CHECK/UNIQUE Constraints, Indexes, Stored Procedures       |
+-------------------------------------------------------------------+
```

## 2. Database Entity-Relationship Diagram

```mermaid
erDiagram
    Roles ||--o{ Users : has
    Users ||--o{ UserSaltpanAssignments : assigned
    Saltpans ||--o{ UserSaltpanAssignments : assigned_to
    Saltpans ||--o{ Crystallizers : contains
    Reservoirs ||--o{ DailyWaterEntries : supplies
    Saltpans ||--o{ DailyWaterEntries : receives
    Saltpans ||--o{ WaterTransfers : source_pan
    Saltpans ||--o{ WaterTransfers : dest_pan
    Saltpans ||--o{ PanReadings : measured_in
    Saltpans ||--o{ DailyEntries : reported_for
    DailyEntries ||--o{ Approvals : workflow
    Approvals ||--o{ ApprovalHistory : tracks
    Saltpans ||--o{ GypsumEntries : produces
    Saltpans ||--o{ SaltProduction : produces
    Crystallizers ||--o{ SaltProduction : harvested_from
    Products ||--o{ SaltProduction : classifies
    Products ||--o{ ProductionTargets : targets
    Products ||--o{ StockRegister : tracks
    Products ||--o{ StockTransactions : logs
    Products ||--o{ DispatchRegister : dispatches
    Customers ||--o{ DispatchRegister : buys
    Vehicles ||--o{ DispatchRegister : transports
    Employees ||--o{ LabourAttendance : marks
    Saltpans ||--o{ LabourAttendance : works_at
    Employees ||--o{ WorkAllocations : assigned
    Employees ||--o{ WageRecords : earns
    Equipment ||--o{ MaintenanceLogs : serviced
    Equipment ||--o{ BreakdownRecords : breaks_down
    ExpenseCategories ||--o{ ExpenseRegister : categorizes
    Saltpans ||--o{ ExpenseRegister : incurs
    Users ||--o{ AuditLogs : performs
    Users ||--o{ Notifications : receives
```

## 3. Daily Entry, Approval & Correction Workflow

```mermaid
flowchart TD
    A[Supervisor Logs In & Selects Assigned Saltpan] --> B[Creates Daily Entry & Sub-records]
    B --> C{Save Draft or Submit?}
    C -->|Save Draft| D[Status: DRAFT]
    D --> B
    C -->|Submit| E[Backend Validates & Saves: SUBMITTED]
    E --> F[Notify Managers]
    F --> G[Manager Reviews Entry: UNDER_REVIEW]
    G -->|Approve| H[Status: APPROVED - Record Locked]
    G -->|Reject with Reason| I[Status: REJECTED - Notify Supervisor]
    I --> B
    H --> J[MD Views Consolidated Approved Performance]
    H -->|Error Discovered Later| K[Submit CORRECTION_REQUESTED with Reason & Proposed Changes]
    K --> L[Manager Authorizes Correction in DB Transaction]
    L --> M[Apply Changes + Log Old/New Values in AuditLogs + Re-lock APPROVED]
```

## 4. Water & Stock Transaction Safety

```mermaid
sequenceDiagram
    participant Client
    participant API as Express Controller/Service
    participant DB as SQL Server 2022 (Transaction)

    Client->>API: POST /api/water-transfers (source, dest, qtyKL)
    API->>DB: BEGIN TRANSACTION
    API->>DB: Check source closing water balance >= qtyKL (with UPDLOCK)
    API->>DB: Insert WaterTransfers (single record, idempotency key)
    API->>DB: Update/Insert Pan Water Balances (source -qty, dest +qty)
    API->>DB: Insert AuditLogs
    API->>DB: COMMIT TRANSACTION
    DB-->>Client: 201 Created + updated balances
```

## 5. Key Mathematical Formulas (Backend-Computed)
- **Land Conversion**: `Hectares = Acres * 0.404686`; `Acres = Hectares * 2.47105`
- **Target Achievement (%)**: `(Actual Production / Target Production) * 100` (returns `0` if target is `0`)
- **Reservoir Water Balance**: `Opening + Intake - Outflow - Losses`
- **Pan Water Balance**: `Opening + Received - TransferredOut - Losses`
- **Gypsum Stock Balance**: `Opening + Collection + PurchaseReceipts - Dispatch - ApprovedAdjustments`
- **Salt Stock Balance**: `Opening + Production + PurchaseReceipts - Dispatch - ApprovedAdjustments`
- **Labour Cost**: `SUM(AttendanceMultiplier * DailyWageRate)` (Present = `1.0`, Half-Day = `0.5`, Absent = `0.0`)
- **Production Cost per MT**: `Total Relevant Production Expenses / Actual Production MT` (safe `0.00` guard when production is `0`)
