-- ============================================================================
-- Migration 010: Add Water Level Min/Max Target columns on dbo.Saltpans
-- ============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.Saltpans', 'WaterLevelMinCm') IS NULL
  ALTER TABLE dbo.Saltpans ADD WaterLevelMinCm DECIMAL(10, 2) NULL;
IF COL_LENGTH('dbo.Saltpans', 'WaterLevelMaxCm') IS NULL
  ALTER TABLE dbo.Saltpans ADD WaterLevelMaxCm DECIMAL(10, 2) NULL;
GO
