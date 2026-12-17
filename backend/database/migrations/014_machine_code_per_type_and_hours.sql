-- ============================================================================
-- Migration 014: Widen MachineCode for SBM(year/type/001) & Operating Hours Logged
-- ============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'UX_Machines_MachineCode_Active'
    AND object_id = OBJECT_ID('dbo.Machines')
)
DROP INDEX UX_Machines_MachineCode_Active ON dbo.Machines;
GO

ALTER TABLE dbo.Machines ALTER COLUMN MachineCode NVARCHAR(60) NULL;
GO

CREATE UNIQUE INDEX UX_Machines_MachineCode_Active
  ON dbo.Machines(MachineCode)
  WHERE IsActive = 1 AND MachineCode IS NOT NULL;
GO

IF COL_LENGTH('dbo.MachineDailyStatusLogs', 'OperatingHoursLogged') IS NULL
  ALTER TABLE dbo.MachineDailyStatusLogs ADD OperatingHoursLogged DECIMAL(10,2) NOT NULL DEFAULT 0;
GO
