-- ============================================================================
-- Migration 015: Monthly Pipe Photo Entry, AI Dirt Detection & Monthly Reminders
-- ============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.PanPipeInspections', 'U') IS NULL
CREATE TABLE dbo.PanPipeInspections (
    InspectionId         INT IDENTITY(1,1) PRIMARY KEY,
    SaltpanId            INT            NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    InspectionDate       DATE           NOT NULL,
    InspectionMonth      CHAR(7)        NOT NULL, -- YYYY-MM
    PhotoUrl             NVARCHAR(500)  NOT NULL,
    AiStatus             NVARCHAR(20)   NOT NULL CHECK (AiStatus IN ('CLEAN', 'DIRTY')),
    DirtPercentage       DECIMAL(5,2)   NOT NULL DEFAULT 0,
    CleanPercentage      DECIMAL(5,2)   NOT NULL DEFAULT 100,
    ConfidencePct        DECIMAL(5,2)   NOT NULL DEFAULT 80,
    AnalysisEngine       NVARCHAR(40)   NOT NULL DEFAULT 'CV_PIXEL_ANALYZER',
    DetectedDetails      NVARCHAR(1000) NOT NULL,
    ActionRecommendation NVARCHAR(500)  NOT NULL,
    SupervisorCleaned    BIT            NOT NULL DEFAULT 0,
    Remarks              NVARCHAR(500)  NULL,
    UploadedBy           INT            NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt            DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt            DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF NOT EXISTS (
  SELECT 1 FROM sys.indexes
  WHERE name = 'IX_PanPipeInspections_Pan_Month'
    AND object_id = OBJECT_ID('dbo.PanPipeInspections')
)
CREATE INDEX IX_PanPipeInspections_Pan_Month
  ON dbo.PanPipeInspections(SaltpanId, InspectionMonth DESC, CreatedAt DESC);
GO

IF COL_LENGTH('dbo.Saltpans', 'LastPipeInspectionDate') IS NULL
  ALTER TABLE dbo.Saltpans ADD LastPipeInspectionDate DATE NULL;
IF COL_LENGTH('dbo.Saltpans', 'NextPipeInspectionDueDate') IS NULL
  ALTER TABLE dbo.Saltpans ADD NextPipeInspectionDueDate DATE NULL;
IF COL_LENGTH('dbo.Saltpans', 'LatestPipeCondition') IS NULL
  ALTER TABLE dbo.Saltpans ADD LatestPipeCondition NVARCHAR(20) NULL;
GO
