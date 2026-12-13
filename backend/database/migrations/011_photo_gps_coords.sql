SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.PanDailyEntries', 'DensityPhotoLat') IS NULL
  ALTER TABLE dbo.PanDailyEntries ADD DensityPhotoLat DECIMAL(10, 7) NULL;
IF COL_LENGTH('dbo.PanDailyEntries', 'DensityPhotoLng') IS NULL
  ALTER TABLE dbo.PanDailyEntries ADD DensityPhotoLng DECIMAL(10, 7) NULL;
IF COL_LENGTH('dbo.PanDailyEntries', 'TemperaturePhotoLat') IS NULL
  ALTER TABLE dbo.PanDailyEntries ADD TemperaturePhotoLat DECIMAL(10, 7) NULL;
IF COL_LENGTH('dbo.PanDailyEntries', 'TemperaturePhotoLng') IS NULL
  ALTER TABLE dbo.PanDailyEntries ADD TemperaturePhotoLng DECIMAL(10, 7) NULL;
GO
