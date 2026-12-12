SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF NOT EXISTS (SELECT 1 FROM dbo.Roles WHERE RoleName = 'PA')
  INSERT INTO dbo.Roles (RoleName, Description, IsActive)
  VALUES ('PA', 'Personal / Production Assistant: view-only monitoring, photo verification, and alerts', 1);
GO

IF COL_LENGTH('dbo.Saltpans', 'VerticalLines') IS NULL
  ALTER TABLE dbo.Saltpans ADD VerticalLines INT NULL;
IF COL_LENGTH('dbo.Saltpans', 'HorizontalLines') IS NULL
  ALTER TABLE dbo.Saltpans ADD HorizontalLines INT NULL;
GO

IF COL_LENGTH('dbo.PanDailyEntries', 'PanWidthM') IS NULL
  ALTER TABLE dbo.PanDailyEntries ADD PanWidthM DECIMAL(10, 2) NULL;
IF COL_LENGTH('dbo.PanDailyEntries', 'PanHeightM') IS NULL
  ALTER TABLE dbo.PanDailyEntries ADD PanHeightM DECIMAL(10, 2) NULL;
IF COL_LENGTH('dbo.PanDailyEntries', 'DensityPhotoUrl') IS NULL
  ALTER TABLE dbo.PanDailyEntries ADD DensityPhotoUrl NVARCHAR(500) NULL;
IF COL_LENGTH('dbo.PanDailyEntries', 'TemperaturePhotoUrl') IS NULL
  ALTER TABLE dbo.PanDailyEntries ADD TemperaturePhotoUrl NVARCHAR(500) NULL;
GO
