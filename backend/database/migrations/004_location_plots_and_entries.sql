-- ============================================================================
-- SBM SALTPAN ERP - Migration 004
-- Location-wise Saltpan Plots (PDF Extracted Patthy & Theppam Data)
-- and Supervisor-only Daily Plot Entries + Invalid Data Alert Tracking
-- ============================================================================

USE [SBM_SALTPAN_ERP];
GO

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

IF OBJECT_ID('dbo.LocationPlots', 'U') IS NULL
CREATE TABLE dbo.LocationPlots (
    PlotId          INT IDENTITY(1,1) PRIMARY KEY,
    LocationCode    NVARCHAR(40)  NOT NULL,
    LocationName    NVARCHAR(120) NOT NULL,
    PlotName        NVARCHAR(80)  NOT NULL,
    PlotOrder       INT           NOT NULL DEFAULT 1,
    AreaType        NVARCHAR(30)  NOT NULL DEFAULT 'CRYSTALLIZER',
    PatthyCount     INT           NOT NULL DEFAULT 0 CHECK (PatthyCount >= 0),
    TheppamCount    INT           NULL CHECK (TheppamCount >= 0),
    TheppamHasStar  BIT           NOT NULL DEFAULT 0, -- '*' estimated/flagged in PDF
    HasTheppamData  BIT           NOT NULL DEFAULT 1, -- 0 when '—' in PDF
    SiteId          INT           NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    PanId           INT           NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    Remarks         NVARCHAR(400) NULL,
    IsActive        BIT           NOT NULL DEFAULT 1,
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_Location_Plot UNIQUE (LocationCode, PlotName)
);
GO

IF OBJECT_ID('dbo.DailyPlotEntries', 'U') IS NULL
CREATE TABLE dbo.DailyPlotEntries (
    PlotEntryId           BIGINT IDENTITY(1,1) PRIMARY KEY,
    EntryDate             DATE          NOT NULL,
    PlotId                INT           NOT NULL FOREIGN KEY REFERENCES dbo.LocationPlots(PlotId),
    LocationCode          NVARCHAR(40)  NOT NULL,
    PlotName              NVARCHAR(80)  NOT NULL,
    PatthyCount           INT           NOT NULL,
    TheppamCount          INT           NULL,
    BrineLevelCm          DECIMAL(10,2) NOT NULL DEFAULT 18.00,
    BrineDensityBe        DECIMAL(6,2)  NOT NULL DEFAULT 26.50,
    TemperatureC          DECIMAL(5,2)  NULL DEFAULT 34.00,
    PanCondition          NVARCHAR(60)  NOT NULL DEFAULT 'GOOD',
    SaltProductionMT      DECIMAL(14,3) NOT NULL DEFAULT 0,
    GypsumCollectedMT     DECIMAL(14,3) NOT NULL DEFAULT 0,
    IsInvalidData         BIT           NOT NULL DEFAULT 0,
    ValidationAlertReason NVARCHAR(500) NULL,
    Remarks               NVARCHAR(500) NULL,
    EnteredBy             INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt             DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt             DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_DailyPlotEntry_DatePlot UNIQUE (EntryDate, PlotId)
);
GO

-- Seed exact Plot-wise extracted information from PDF
IF NOT EXISTS (SELECT 1 FROM dbo.LocationPlots)
BEGIN
    INSERT INTO dbo.LocationPlots (LocationCode, LocationName, PlotName, PlotOrder, AreaType, PatthyCount, TheppamCount, TheppamHasStar, HasTheppamData, Remarks)
    VALUES
    -- TSM-1 (Total 119 Patthy)
    ('TSM-1', 'TSM-1', 'Mani Plot',   1, 'CRYSTALLIZER', 29, 24, 0, 1, 'TSM-1 Mani Plot'),
    ('TSM-1', 'TSM-1', 'West Plot',   2, 'CRYSTALLIZER', 47, 34, 0, 1, 'TSM-1 West Plot'),
    ('TSM-1', 'TSM-1', 'North Plot',  3, 'CRYSTALLIZER', 33, 16, 0, 1, 'TSM-1 North Plot'),
    ('TSM-1', 'TSM-1', '3 Cent',      4, 'CRYSTALLIZER', 10,  5, 0, 1, 'TSM-1 3 Cent'),

    -- TSM-2
    ('TSM-2', 'TSM-2', 'A, B, C',     1, 'CRYSTALLIZER', 42, 23, 1, 1, 'Theppam marked 23* in PDF'),
    ('TSM-2', 'TSM-2', 'D, E, F',     2, 'CRYSTALLIZER', 39, 39, 1, 1, 'Theppam marked 39* in PDF'),

    -- SBM-1
    ('SBM-1', 'SBM-1', 'SBM-1',       1, 'CRYSTALLIZER', 39, 31, 0, 1, 'SBM-1 Main Plot'),

    -- SBM-2
    ('SBM-2', 'SBM-2', 'North Plot',  1, 'CRYSTALLIZER', 27, 17, 1, 1, 'Theppam marked 17* in PDF'),
    ('SBM-2', 'SBM-2', 'South Plot',  2, 'CRYSTALLIZER', 27, NULL, 0, 0, 'Theppam not recorded (—) in PDF'),

    -- SBM-3 (Equal 34 Patthy and 34 Theppam)
    ('SBM-3', 'SBM-3', 'North Plot',  1, 'CRYSTALLIZER', 20, 20, 0, 1, 'Equal Patthy & Theppam'),
    ('SBM-3', 'SBM-3', 'South Plot',  2, 'CRYSTALLIZER', 14, 14, 0, 1, 'Equal Patthy & Theppam'),

    -- SBM-4 (Total 100 Patthy)
    ('SBM-4', 'SBM-4', 'West Plot',   1, 'CRYSTALLIZER', 50, 26, 0, 1, 'SBM-4 West Plot'),
    ('SBM-4', 'SBM-4', 'East Plot',   2, 'CRYSTALLIZER', 50, 43, 0, 1, 'SBM-4 East Plot'),

    -- Refinery (Total 103 Patthy)
    ('Refinery', 'Refinery', 'North Plot', 1, 'CRYSTALLIZER', 44, 26, 0, 1, 'Refinery North Plot'),
    ('Refinery', 'Refinery', 'South Plot', 2, 'CRYSTALLIZER', 59, 39, 0, 1, 'Refinery South Plot'),

    -- Melmanthai
    ('Melmanthai', 'Melmanthai', 'North Plot',  1, 'CRYSTALLIZER', 10, 24, 1, 1, 'Theppam marked 24* in PDF'),
    ('Melmanthai', 'Melmanthai', 'South Plot',  2, 'CRYSTALLIZER', 10, NULL, 0, 0, 'Theppam not recorded (—) in PDF'),
    ('Melmanthai', 'Melmanthai', 'Centre Plot', 3, 'CRYSTALLIZER', 16, NULL, 0, 0, 'Theppam not recorded (—) in PDF'),

    -- KKS (Largest recorded production location: 478 Patthy, 303 Theppam across 9 numbered plots)
    ('KKS', 'KKS', 'Plot 1', 1, 'CRYSTALLIZER', 51, 33, 0, 1, 'KKS Plot 1'),
    ('KKS', 'KKS', 'Plot 2', 2, 'CRYSTALLIZER', 50, 35, 0, 1, 'KKS Plot 2'),
    ('KKS', 'KKS', 'Plot 3', 3, 'CRYSTALLIZER', 50, 32, 0, 1, 'KKS Plot 3'),
    ('KKS', 'KKS', 'Plot 4', 4, 'CRYSTALLIZER', 85, 43, 0, 1, 'KKS Plot 4'),
    ('KKS', 'KKS', 'Plot 5', 5, 'CRYSTALLIZER', 40, 21, 0, 1, 'KKS Plot 5'),
    ('KKS', 'KKS', 'Plot 6', 6, 'CRYSTALLIZER', 40, 16, 0, 1, 'KKS Plot 6'),
    ('KKS', 'KKS', 'Plot 7', 7, 'CRYSTALLIZER', 54, 35, 0, 1, 'KKS Plot 7'),
    ('KKS', 'KKS', 'Plot 8', 8, 'CRYSTALLIZER', 54, 44, 0, 1, 'KKS Plot 8'),
    ('KKS', 'KKS', 'Plot 9', 9, 'CRYSTALLIZER', 54, 44, 0, 1, 'KKS Plot 9');
END
GO

PRINT 'Migration 004 (LocationPlots & DailyPlotEntries) completed successfully.';
GO
