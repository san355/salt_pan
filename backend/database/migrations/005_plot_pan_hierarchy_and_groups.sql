SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.LocationPlots', 'TheppamGroupCode') IS NULL
  ALTER TABLE dbo.LocationPlots ADD TheppamGroupCode NVARCHAR(50) NULL;
GO

IF COL_LENGTH('dbo.Saltpans', 'PlotId') IS NULL
  ALTER TABLE dbo.Saltpans ADD PlotId INT NULL;
IF COL_LENGTH('dbo.Saltpans', 'PanCategory') IS NULL
  ALTER TABLE dbo.Saltpans ADD PanCategory NVARCHAR(30) NULL;
GO
