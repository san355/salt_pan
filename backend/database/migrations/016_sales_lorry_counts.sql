SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.SalesInvoices', 'LorryEmptyInCount') IS NULL
  ALTER TABLE dbo.SalesInvoices ADD LorryEmptyInCount INT NOT NULL CONSTRAINT DF_SalesInvoices_LorryEmptyInCount DEFAULT (0);
GO

IF COL_LENGTH('dbo.SalesInvoices', 'StockLorryOutCount') IS NULL
  ALTER TABLE dbo.SalesInvoices ADD StockLorryOutCount INT NOT NULL CONSTRAINT DF_SalesInvoices_StockLorryOutCount DEFAULT (0);
GO
