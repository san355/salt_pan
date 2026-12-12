-- ============================================================================
-- Migration 003: Add missing columns on LocationPlots & DailyPlotEntries
-- and create PanHarvestCycles expected by locationPlotController, masterController,
-- userController, and schedulerService.
-- ============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.LocationPlots', 'SaltpanId') IS NULL
  ALTER TABLE dbo.LocationPlots ADD SaltpanId INT NULL;
IF COL_LENGTH('dbo.LocationPlots', 'PanHeightM') IS NULL
  ALTER TABLE dbo.LocationPlots ADD PanHeightM DECIMAL(10, 2) NULL;
IF COL_LENGTH('dbo.LocationPlots', 'PanWidthM') IS NULL
  ALTER TABLE dbo.LocationPlots ADD PanWidthM DECIMAL(10, 2) NULL;
GO

IF COL_LENGTH('dbo.DailyPlotEntries', 'PanHeightM') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD PanHeightM DECIMAL(10, 2) NULL;
IF COL_LENGTH('dbo.DailyPlotEntries', 'PanWidthM') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD PanWidthM DECIMAL(10, 2) NULL;
IF COL_LENGTH('dbo.DailyPlotEntries', 'VerticalLineWorkerCount') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD VerticalLineWorkerCount INT NULL;
IF COL_LENGTH('dbo.DailyPlotEntries', 'HorizontalLineWorkerCount') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD HorizontalLineWorkerCount INT NULL;
IF COL_LENGTH('dbo.DailyPlotEntries', 'PatthyTemperatureC') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD PatthyTemperatureC DECIMAL(5, 2) NULL;
IF COL_LENGTH('dbo.DailyPlotEntries', 'TheppamTemperatureC') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD TheppamTemperatureC DECIMAL(5, 2) NULL;
IF COL_LENGTH('dbo.DailyPlotEntries', 'WaterFlowStatus') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD WaterFlowStatus BIT NULL;
IF COL_LENGTH('dbo.DailyPlotEntries', 'HarvestCompleted') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD HarvestCompleted BIT NULL;
IF COL_LENGTH('dbo.DailyPlotEntries', 'IsDeleted') IS NULL
  ALTER TABLE dbo.DailyPlotEntries ADD IsDeleted BIT NOT NULL DEFAULT 0;
GO

IF COL_LENGTH('dbo.AlertEvents', 'RecipientUserIds') IS NULL
  ALTER TABLE dbo.AlertEvents ADD RecipientUserIds NVARCHAR(500) NULL;
GO

IF OBJECT_ID('dbo.PanHarvestCycles', 'U') IS NULL
CREATE TABLE dbo.PanHarvestCycles (
    CycleId             BIGINT IDENTITY(1,1) PRIMARY KEY,
    PlotId              INT NOT NULL FOREIGN KEY REFERENCES dbo.LocationPlots(PlotId),
    StartDate           DATE NOT NULL,
    StartEntryId        BIGINT NULL,
    HarvestConfirmedAt  DATE NULL,
    ReminderSentAt      DATETIME2(3) NULL,
    CreatedBy           INT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt           DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt           DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
