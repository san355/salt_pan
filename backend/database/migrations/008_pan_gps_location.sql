SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.Saltpans', 'Latitude') IS NULL
  ALTER TABLE dbo.Saltpans ADD Latitude DECIMAL(10, 7) NULL;
IF COL_LENGTH('dbo.Saltpans', 'Longitude') IS NULL
  ALTER TABLE dbo.Saltpans ADD Longitude DECIMAL(10, 7) NULL;
IF COL_LENGTH('dbo.Saltpans', 'GpsAccuracyM') IS NULL
  ALTER TABLE dbo.Saltpans ADD GpsAccuracyM DECIMAL(8, 2) NULL;
IF COL_LENGTH('dbo.Saltpans', 'GpsRegisteredAt') IS NULL
  ALTER TABLE dbo.Saltpans ADD GpsRegisteredAt DATETIME2(3) NULL;
IF COL_LENGTH('dbo.Saltpans', 'GpsRegisteredBy') IS NULL
  ALTER TABLE dbo.Saltpans ADD GpsRegisteredBy INT NULL;
GO
