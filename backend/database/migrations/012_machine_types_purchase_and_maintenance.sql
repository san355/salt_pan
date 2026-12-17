-- ============================================================================
-- Migration 012: Machine Types, Purchase/Code Format, Maintenance Schedules & Substitutes
-- ============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Create dbo.MachineTypes (with SubstituteCount)
IF OBJECT_ID('dbo.MachineTypes', 'U') IS NULL
CREATE TABLE dbo.MachineTypes (
    MachineTypeId   INT IDENTITY(1,1) PRIMARY KEY,
    TypeCode        NVARCHAR(60)   NOT NULL,
    TypeName        NVARCHAR(120)  NOT NULL,
    SubstituteCount INT            NOT NULL DEFAULT 0 CHECK (SubstituteCount >= 0),
    Description     NVARCHAR(300)  NULL,
    IsActive        BIT            NOT NULL DEFAULT 1,
    CreatedBy       INT            NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt       DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt       DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'UX_MachineTypes_TypeCode_Active'
    AND object_id = OBJECT_ID('dbo.MachineTypes')
)
CREATE UNIQUE INDEX UX_MachineTypes_TypeCode_Active
  ON dbo.MachineTypes(TypeCode)
  WHERE IsActive = 1;
GO

-- Seed any existing distinct MachineType values from dbo.Machines
INSERT INTO dbo.MachineTypes (TypeCode, TypeName, SubstituteCount, Description)
SELECT DISTINCT
  UPPER(LTRIM(RTRIM(m.MachineType))),
  UPPER(LEFT(LTRIM(RTRIM(m.MachineType)), 1)) + LOWER(SUBSTRING(LTRIM(RTRIM(m.MachineType)), 2, 119)),
  0,
  'Auto-seeded from existing machines'
FROM dbo.Machines m
WHERE m.IsActive = 1
  AND ISNULL(LTRIM(RTRIM(m.MachineType)), '') <> ''
  AND NOT EXISTS (
    SELECT 1 FROM dbo.MachineTypes mt
    WHERE mt.IsActive = 1 AND UPPER(mt.TypeCode) = UPPER(LTRIM(RTRIM(m.MachineType)))
  );
GO

-- 2. Extend dbo.Machines with Purchase & Maintenance Schedule columns
IF COL_LENGTH('dbo.Machines', 'PurchaseDate') IS NULL
  ALTER TABLE dbo.Machines ADD PurchaseDate DATE NULL;
IF COL_LENGTH('dbo.Machines', 'PurchaseCost') IS NULL
  ALTER TABLE dbo.Machines ADD PurchaseCost DECIMAL(14,2) NULL;
IF COL_LENGTH('dbo.Machines', 'PurchasedFrom') IS NULL
  ALTER TABLE dbo.Machines ADD PurchasedFrom NVARCHAR(150) NULL;
IF COL_LENGTH('dbo.Machines', 'MaintenanceIntervalHours') IS NULL
  ALTER TABLE dbo.Machines ADD MaintenanceIntervalHours INT NULL;
IF COL_LENGTH('dbo.Machines', 'MaintenanceIntervalDays') IS NULL
  ALTER TABLE dbo.Machines ADD MaintenanceIntervalDays INT NULL;
IF COL_LENGTH('dbo.Machines', 'LastMaintenanceDate') IS NULL
  ALTER TABLE dbo.Machines ADD LastMaintenanceDate DATE NULL;
IF COL_LENGTH('dbo.Machines', 'NextMaintenanceDueDate') IS NULL
  ALTER TABLE dbo.Machines ADD NextMaintenanceDueDate DATE NULL;
IF COL_LENGTH('dbo.Machines', 'OperatingHoursSinceMaint') IS NULL
  ALTER TABLE dbo.Machines ADD OperatingHoursSinceMaint DECIMAL(10,2) NOT NULL DEFAULT 0;
IF COL_LENGTH('dbo.Machines', 'MaintenanceStatus') IS NULL
  ALTER TABLE dbo.Machines ADD MaintenanceStatus NVARCHAR(30) NOT NULL DEFAULT 'UP_TO_DATE';
IF COL_LENGTH('dbo.Machines', 'LastMaintainedBy') IS NULL
  ALTER TABLE dbo.Machines ADD LastMaintainedBy INT NULL;
IF COL_LENGTH('dbo.Machines', 'LastMaintainedAt') IS NULL
  ALTER TABLE dbo.Machines ADD LastMaintainedAt DATETIME2(3) NULL;
GO

-- Allow multiple machine units of the same name when identified by unique MachineCode SBM(YYYY/001)
IF EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'UX_Machines_MachineName_Active'
    AND object_id = OBJECT_ID('dbo.Machines')
)
DROP INDEX UX_Machines_MachineName_Active ON dbo.Machines;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'UX_Machines_MachineCode_Active'
    AND object_id = OBJECT_ID('dbo.Machines')
)
CREATE UNIQUE INDEX UX_Machines_MachineCode_Active
  ON dbo.Machines(MachineCode)
  WHERE IsActive = 1 AND MachineCode IS NOT NULL;
GO
