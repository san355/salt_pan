-- Promote the supplied LocationPlots dataset to the operational pan source.
-- Existing demo Saltpans remain available to historical foreign keys but are
-- made inactive; no land area or capacity is inferred from Patthy/Theppam counts.
USE [SBM_SALTPAN_ERP];
GO

SET NOCOUNT ON;
GO

IF COL_LENGTH('dbo.LocationPlots', 'SaltpanId') IS NULL
  ALTER TABLE dbo.LocationPlots ADD SaltpanId INT NULL;
GO

IF COL_LENGTH('dbo.LocationPlots', 'PanHeightM') IS NULL
  ALTER TABLE dbo.LocationPlots
    ADD PanHeightM DECIMAL(10,2) NOT NULL CONSTRAINT DF_LocationPlots_PanHeightM DEFAULT (100);
GO

IF COL_LENGTH('dbo.LocationPlots', 'PanWidthM') IS NULL
  ALTER TABLE dbo.LocationPlots
    ADD PanWidthM DECIMAL(10,2) NOT NULL CONSTRAINT DF_LocationPlots_PanWidthM DEFAULT (40);
GO

IF COL_LENGTH('dbo.LocationPlots', 'UpdatedBy') IS NULL
  ALTER TABLE dbo.LocationPlots ADD UpdatedBy INT NULL;
GO

IF COL_LENGTH('dbo.DailyPlotEntries', 'PatthyTemperatureC') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD PatthyTemperatureC DECIMAL(5,2) NULL;
GO

IF COL_LENGTH('dbo.DailyPlotEntries', 'TheppamTemperatureC') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD TheppamTemperatureC DECIMAL(5,2) NULL;
GO

IF COL_LENGTH('dbo.DailyPlotEntries', 'WaterFlowStatus') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD WaterFlowStatus BIT NULL;
GO

IF COL_LENGTH('dbo.DailyPlotEntries', 'HarvestCompleted') IS NULL
  ALTER TABLE dbo.DailyPlotEntries
    ADD HarvestCompleted BIT NOT NULL CONSTRAINT DF_DailyPlotEntries_HarvestCompleted DEFAULT (0);
GO

IF COL_LENGTH('dbo.AlertEvents', 'RecipientUserIds') IS NULL
  ALTER TABLE dbo.AlertEvents ADD RecipientUserIds NVARCHAR(500) NULL;
GO

IF OBJECT_ID('dbo.PanHarvestCycles', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.PanHarvestCycles (
    CycleId BIGINT IDENTITY(1,1) PRIMARY KEY,
    PlotId INT NOT NULL FOREIGN KEY REFERENCES dbo.LocationPlots(PlotId),
    StartDate DATE NOT NULL,
    StartEntryId BIGINT NOT NULL FOREIGN KEY REFERENCES dbo.DailyPlotEntries(PlotEntryId),
    ReminderSentAt DATETIME2(3) NULL,
    HarvestConfirmedAt DATETIME2(3) NULL,
    CreatedBy INT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
  );
  CREATE UNIQUE INDEX UX_PanHarvestCycles_ActivePlot
    ON dbo.PanHarvestCycles(PlotId)
    WHERE HarvestConfirmedAt IS NULL;
END
GO

DECLARE @ConstraintName SYSNAME;
WHILE EXISTS (
  SELECT 1
  FROM sys.check_constraints
  WHERE parent_object_id = OBJECT_ID('dbo.Saltpans')
    AND (definition LIKE '%AreaAcres%' OR definition LIKE '%AreaHectares%')
)
BEGIN
  SELECT TOP 1 @ConstraintName = name
  FROM sys.check_constraints
  WHERE parent_object_id = OBJECT_ID('dbo.Saltpans')
    AND (definition LIKE '%AreaAcres%' OR definition LIKE '%AreaHectares%');
  DECLARE @DropSql NVARCHAR(MAX) = N'ALTER TABLE dbo.Saltpans DROP CONSTRAINT ' + QUOTENAME(@ConstraintName);
  EXEC(@DropSql);
END
GO

ALTER TABLE dbo.Saltpans ALTER COLUMN AreaAcres DECIMAL(12,4) NULL;
ALTER TABLE dbo.Saltpans ALTER COLUMN AreaHectares DECIMAL(12,4) NULL;
ALTER TABLE dbo.Saltpans ALTER COLUMN CapacityKL DECIMAL(14,2) NULL;
ALTER TABLE dbo.Saltpans ALTER COLUMN OpeningDate DATE NULL;
GO

INSERT INTO dbo.Saltpans
  (PanNumber, PanName, AreaAcres, AreaHectares, PanType, CapacityKL,
   CurrentWaterLevelCm, CurrentWaterVolKL, Location, Status, OpeningDate, Remarks)
SELECT
  CONCAT(lp.LocationCode, '-', RIGHT(CONCAT('00', lp.PlotOrder), 2)),
  lp.PlotName,
  NULL,
  NULL,
  CASE WHEN lp.AreaType IN ('EVAPORATION', 'CRYSTALLIZER', 'COMBINED') THEN lp.AreaType ELSE 'CRYSTALLIZER' END,
  NULL,
  0,
  0,
  lp.LocationName,
  'ACTIVE',
  NULL,
  CONCAT('Source plot ', lp.LocationCode, ' / ', lp.PlotName)
FROM dbo.LocationPlots lp
WHERE NOT EXISTS (
  SELECT 1
  FROM dbo.Saltpans s
  WHERE s.PanNumber = CONCAT(lp.LocationCode, '-', RIGHT(CONCAT('00', lp.PlotOrder), 2))
);
GO

UPDATE lp
SET lp.SaltpanId = s.SaltpanId
FROM dbo.LocationPlots lp
INNER JOIN dbo.Saltpans s
  ON s.PanNumber = CONCAT(lp.LocationCode, '-', RIGHT(CONCAT('00', lp.PlotOrder), 2));
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.foreign_keys
  WHERE name = 'FK_LocationPlots_Saltpans'
    AND parent_object_id = OBJECT_ID('dbo.LocationPlots')
)
  ALTER TABLE dbo.LocationPlots
    ADD CONSTRAINT FK_LocationPlots_Saltpans
    FOREIGN KEY (SaltpanId) REFERENCES dbo.Saltpans(SaltpanId);
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'UX_LocationPlots_SaltpanId'
    AND object_id = OBJECT_ID('dbo.LocationPlots')
)
  CREATE UNIQUE INDEX UX_LocationPlots_SaltpanId
    ON dbo.LocationPlots(SaltpanId)
    WHERE SaltpanId IS NOT NULL;
GO

UPDATE dbo.Saltpans
SET IsActive = 0, Status = 'INACTIVE', UpdatedAt = SYSUTCDATETIME()
WHERE IsActive = 1
  AND NOT EXISTS (
    SELECT 1 FROM dbo.LocationPlots lp WHERE lp.SaltpanId = dbo.Saltpans.SaltpanId
  );
GO

UPDATE dbo.Crystallizers
SET IsActive = 0, Status = 'INACTIVE', UpdatedAt = SYSUTCDATETIME()
WHERE IsActive = 1
  AND NOT EXISTS (
    SELECT 1 FROM dbo.LocationPlots lp WHERE lp.SaltpanId = dbo.Crystallizers.SaltpanId
  );
GO

PRINT 'Migration 006 (operational plot source and harvest cycles) completed successfully.';
GO
