SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.Saltpans', 'WaterSupplyDone') IS NULL
  ALTER TABLE dbo.Saltpans ADD WaterSupplyDone BIT NOT NULL DEFAULT 0;
IF COL_LENGTH('dbo.Saltpans', 'WaterSuppliedDate') IS NULL
  ALTER TABLE dbo.Saltpans ADD WaterSuppliedDate DATE NULL;
IF COL_LENGTH('dbo.Saltpans', 'ExpectedHarvestDate') IS NULL
  ALTER TABLE dbo.Saltpans ADD ExpectedHarvestDate DATE NULL;
GO

IF COL_LENGTH('dbo.PanDailyEntries', 'WaterSupplyDone') IS NULL
  ALTER TABLE dbo.PanDailyEntries ADD WaterSupplyDone BIT NOT NULL DEFAULT 0;
IF COL_LENGTH('dbo.PanDailyEntries', 'WaterSuppliedDate') IS NULL
  ALTER TABLE dbo.PanDailyEntries ADD WaterSuppliedDate DATE NULL;
IF COL_LENGTH('dbo.PanDailyEntries', 'ExpectedHarvestDate') IS NULL
  ALTER TABLE dbo.PanDailyEntries ADD ExpectedHarvestDate DATE NULL;
GO
