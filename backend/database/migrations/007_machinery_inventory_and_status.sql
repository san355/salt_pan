-- ============================================================================
-- Migration 007: Manager Fixed Machine Master & Supervisor Status/Repair Logs
-- ============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.Machines', 'U') IS NULL
CREATE TABLE dbo.Machines (
    MachineId       INT IDENTITY(1,1) PRIMARY KEY,
    MachineCode     NVARCHAR(30)   NULL,
    MachineName     NVARCHAR(150)  NOT NULL,
    MachineType     NVARCHAR(60)   NOT NULL DEFAULT 'GENERAL',
    Location        NVARCHAR(150)  NULL,
    TotalCount      INT            NOT NULL CHECK (TotalCount >= 1),
    Remarks         NVARCHAR(400)  NULL,
    IsActive        BIT            NOT NULL DEFAULT 1,
    CreatedBy       INT            NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt       DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt       DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'UX_Machines_MachineName_Active'
    AND object_id = OBJECT_ID('dbo.Machines')
)
CREATE UNIQUE INDEX UX_Machines_MachineName_Active
  ON dbo.Machines(MachineName)
  WHERE IsActive = 1;
GO

IF OBJECT_ID('dbo.MachineDailyStatusLogs', 'U') IS NULL
CREATE TABLE dbo.MachineDailyStatusLogs (
    StatusLogId           INT IDENTITY(1,1) PRIMARY KEY,
    MachineId             INT            NOT NULL FOREIGN KEY REFERENCES dbo.Machines(MachineId),
    SaltpanId             INT            NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    EntryDate             DATE           NOT NULL DEFAULT CAST(SYSUTCDATETIME() AS DATE),
    InUseCount            INT            NOT NULL DEFAULT 0 CHECK (InUseCount >= 0),
    NotInUseCount         INT            NOT NULL DEFAULT 0 CHECK (NotInUseCount >= 0),
    IssueNotWorkingCount  INT            NOT NULL DEFAULT 0 CHECK (IssueNotWorkingCount >= 0),
    IssueDetails          NVARCHAR(1000) NULL,
    GivenForRepairCount   INT            NOT NULL DEFAULT 0 CHECK (GivenForRepairCount >= 0),
    RepairCost            DECIMAL(14,2)  NOT NULL DEFAULT 0 CHECK (RepairCost >= 0),
    VendorOrTechnician    NVARCHAR(150)  NULL,
    RepairStatus          NVARCHAR(30)   NOT NULL DEFAULT 'NONE' CHECK (RepairStatus IN ('NONE', 'IN_REPAIR', 'PARTIALLY_REPAIRED', 'COMPLETED')),
    ExpectedReturnDate    DATE           NULL,
    Remarks               NVARCHAR(500)  NULL,
    EnteredBy             INT            NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt             DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt             DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
