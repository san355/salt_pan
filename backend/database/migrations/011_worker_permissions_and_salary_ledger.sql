-- ============================================================================
-- Migration 011: Worker Permission Requests (with Photo Proof & Reason)
--                + Worker Salary Payments & Daily Auto-Updated Salary Ledger
-- ============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.WorkerPermissionRequests', 'U') IS NULL
CREATE TABLE dbo.WorkerPermissionRequests (
    RequestId             INT IDENTITY(1,1) PRIMARY KEY,
    RequestDate           DATE           NOT NULL DEFAULT CAST(SYSUTCDATETIME() AS DATE),
    SaltpanId             INT            NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    Location              NVARCHAR(150)  NULL,
    RequestedWorkersCount INT            NOT NULL CHECK (RequestedWorkersCount >= 1),
    Reason                NVARCHAR(1000) NOT NULL,
    ProofPhotoUrl         NVARCHAR(500)  NOT NULL,
    Status                NVARCHAR(30)   NOT NULL DEFAULT 'PENDING' CHECK (Status IN ('PENDING', 'APPROVED', 'REJECTED')),
    RequestedBy           INT            NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ReviewedBy            INT            NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ReviewedAt            DATETIME2(3)   NULL,
    ManagerRemarks        NVARCHAR(500)  NULL,
    CreatedAt             DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt             DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.WorkerSalaryPayments', 'U') IS NULL
CREATE TABLE dbo.WorkerSalaryPayments (
    PaymentId       INT IDENTITY(1,1) PRIMARY KEY,
    PaymentDate     DATE           NOT NULL DEFAULT CAST(SYSUTCDATETIME() AS DATE),
    EmployeeId      INT            NULL FOREIGN KEY REFERENCES dbo.Employees(EmployeeId),
    SaltpanId       INT            NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    Location        NVARCHAR(150)  NULL,
    AmountPaid      DECIMAL(14,2)  NOT NULL CHECK (AmountPaid > 0),
    PaymentMethod   NVARCHAR(30)   NOT NULL DEFAULT 'CASH' CHECK (PaymentMethod IN ('CASH', 'BANK_TRANSFER', 'UPI', 'CHEQUE', 'OTHER')),
    ReferenceNumber NVARCHAR(80)   NULL,
    Remarks         NVARCHAR(400)  NULL,
    PaidBy          INT            NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt       DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.DailySalaryLedger', 'U') IS NULL
CREATE TABLE dbo.DailySalaryLedger (
    LedgerId                 INT IDENTITY(1,1) PRIMARY KEY,
    LedgerDate               DATE           NOT NULL UNIQUE,
    OldPendingBalance        DECIMAL(14,2)  NOT NULL DEFAULT 0,
    TodayWagesEarned         DECIMAL(14,2)  NOT NULL DEFAULT 0,
    TodaySalarySent          DECIMAL(14,2)  NOT NULL DEFAULT 0,
    NewPendingBalance        DECIMAL(14,2)  NOT NULL DEFAULT 0,
    TotalCumulativeWages     DECIMAL(14,2)  NOT NULL DEFAULT 0,
    TotalCumulativeSalarySent DECIMAL(14,2) NOT NULL DEFAULT 0,
    UpdatedAt                DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
