-- Add daily plot measurements and soft-delete support to existing installations.
USE [SBM_SALTPAN_ERP];
GO

SET NOCOUNT ON;
GO

IF COL_LENGTH('dbo.DailyPlotEntries', 'PanHeightM') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD PanHeightM DECIMAL(10,2) NULL;
GO

IF COL_LENGTH('dbo.DailyPlotEntries', 'PanWidthM') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD PanWidthM DECIMAL(10,2) NULL;
GO

IF COL_LENGTH('dbo.DailyPlotEntries', 'VerticalLineWorkerCount') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD VerticalLineWorkerCount INT NULL;
GO

IF COL_LENGTH('dbo.DailyPlotEntries', 'HorizontalLineWorkerCount') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD HorizontalLineWorkerCount INT NULL;
GO

IF COL_LENGTH('dbo.DailyPlotEntries', 'IsDeleted') IS NULL
BEGIN
  ALTER TABLE dbo.DailyPlotEntries
    ADD IsDeleted BIT NOT NULL CONSTRAINT DF_DailyPlotEntries_IsDeleted DEFAULT (0) WITH VALUES;
END
GO

PRINT 'Migration 005 (plot entry measurements and soft deletes) completed successfully.';
GO
