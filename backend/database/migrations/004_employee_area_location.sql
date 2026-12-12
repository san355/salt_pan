SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.Employees', 'Location') IS NULL
  ALTER TABLE dbo.Employees ADD Location NVARCHAR(150) NULL;
IF COL_LENGTH('dbo.Employees', 'SaltpanId') IS NULL
  ALTER TABLE dbo.Employees ADD SaltpanId INT NULL;
GO
