-- ============================================================================
-- Migration 013: Daily vs 7-Day Interval Pan Entries & Reminder Tracking
-- ============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF COL_LENGTH('dbo.PanDailyEntries', 'EntryType') IS NULL
BEGIN
  ALTER TABLE dbo.PanDailyEntries
    ADD EntryType NVARCHAR(20) NOT NULL
      CONSTRAINT DF_PanDailyEntries_EntryType DEFAULT 'DAILY';
END;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.check_constraints cc
  INNER JOIN sys.objects o ON cc.parent_object_id = o.object_id
  WHERE o.name = 'PanDailyEntries' AND cc.definition LIKE '%INTERVAL%'
)
BEGIN
  ALTER TABLE dbo.PanDailyEntries
    ADD CONSTRAINT CK_PanDailyEntries_EntryType CHECK (EntryType IN ('DAILY', 'INTERVAL'));
END;
GO

IF COL_LENGTH('dbo.Saltpans', 'LastIntervalEntryDate') IS NULL
  ALTER TABLE dbo.Saltpans ADD LastIntervalEntryDate DATE NULL;
IF COL_LENGTH('dbo.Saltpans', 'NextIntervalDueDate') IS NULL
  ALTER TABLE dbo.Saltpans ADD NextIntervalDueDate DATE NULL;
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'IX_PanDailyEntries_Type_Date_Saltpan'
    AND object_id = OBJECT_ID('dbo.PanDailyEntries')
)
CREATE INDEX IX_PanDailyEntries_Type_Date_Saltpan
  ON dbo.PanDailyEntries(SaltpanId, EntryType, EntryDate DESC);
GO
