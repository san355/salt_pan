-- ============================================================================
-- SBM SALTPAN ERP - Module Extension Migration 002
-- Pan-wise Field Management, Grid Mapping, Reservoir & Crystallizer Monitoring,
-- Production Lifecycle, Daily Raking, Audit & Issue Management, Auto Alerts
-- Target Database: SBM_SALTPAN_ERP (Microsoft SQL Server 2022)
-- ============================================================================

USE [SBM_SALTPAN_ERP];
GO

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- 1. Add ADMIN Role if missing
IF NOT EXISTS (SELECT 1 FROM dbo.Roles WHERE RoleName = 'ADMIN')
    INSERT INTO dbo.Roles (RoleName, Description)
    VALUES ('ADMIN', 'System administrator: manage sites, areas, pans, layouts, audit templates, reference ranges and users');
GO

-- 2. Extend ReportSettings with configurable operational reference rules & target points
MERGE dbo.ReportSettings AS tgt
USING (VALUES
    ('RESERVOIR_DENSITY_MIN_BE', '10.00', 'RESERVOIR', 'Minimum reference brine density (°Bé) for Reservoir pans'),
    ('RESERVOIR_DENSITY_MAX_BE', '16.00', 'RESERVOIR', 'Maximum reference brine density (°Bé) for Reservoir pans'),
    ('RESERVOIR_WATER_LEVEL_MIN_CM', '30.00', 'RESERVOIR', 'Minimum water level (cm) alert threshold for Reservoir pans'),
    ('RESERVOIR_WATER_LEVEL_MAX_CM', '200.00', 'RESERVOIR', 'Maximum water level (cm) alert threshold for Reservoir pans'),
    ('CRYSTALLIZER_DENSITY_MIN_BE', '26.00', 'CRYSTALLIZER', 'Minimum reference brine density (°Bé) for Crystallizer pans'),
    ('CRYSTALLIZER_DENSITY_MAX_BE', '29.50', 'CRYSTALLIZER', 'Maximum reference brine density (°Bé) for Crystallizer pans'),
    ('CRYSTALLIZER_WATER_LEVEL_MIN_CM', '5.00', 'CRYSTALLIZER', 'Minimum water level (cm) for Crystallizer pans'),
    ('CRYSTALLIZER_WATER_LEVEL_MAX_CM', '35.00', 'CRYSTALLIZER', 'Maximum water level (cm) for Crystallizer pans'),
    ('CRYSTALLIZER_BED_THICKNESS_TARGET_CM', '4.50', 'CRYSTALLIZER', 'Target salt bed thickness (cm) for harvesting readiness'),
    ('HARVEST_CYCLE_MIN_DAYS', '7', 'LIFECYCLE', 'Initial harvesting cycle reference min days'),
    ('HARVEST_CYCLE_MAX_DAYS', '14', 'LIFECYCLE', 'Initial harvesting cycle reference max days before overdue review alert'),
    ('RAKING_OPERATING_DIRECTION', 'BOTH', 'RAKING', 'Configurable operating raking direction: VERTICAL, HORIZONTAL, or BOTH'),
    ('RAKING_TARGET_COMPLETION_PCT', '90.00', 'RAKING', 'Minimum daily raking completion % target before incomplete alert'),
    ('TEMPERATURE_MAX_C', '45.00', 'ENVIRONMENT', 'Maximum brine temperature (°C) alert threshold')
) AS src (SettingKey, SettingValue, SettingGroup, Description)
ON tgt.SettingKey = src.SettingKey
WHEN NOT MATCHED THEN
    INSERT (SettingKey, SettingValue, SettingGroup, Description)
    VALUES (src.SettingKey, src.SettingValue, src.SettingGroup, src.Description);
GO

-- 3. Expand Notifications.NotificationType CHECK constraint to support all operational alerts
DECLARE @chkName NVARCHAR(200);
SELECT @chkName = cc.name
FROM sys.check_constraints cc
INNER JOIN sys.columns c ON c.object_id = cc.parent_object_id AND c.column_id = cc.parent_column_id
WHERE cc.parent_object_id = OBJECT_ID('dbo.Notifications') AND c.name = 'NotificationType';
IF @chkName IS NOT NULL
    EXEC('ALTER TABLE dbo.Notifications DROP CONSTRAINT [' + @chkName + ']');
GO

ALTER TABLE dbo.Notifications
ALTER COLUMN NotificationType NVARCHAR(50) NOT NULL;
GO

-- ============================================================================
-- 4. FIELD HIERARCHY: Sites -> Areas -> Sections -> Pans
-- ============================================================================

IF OBJECT_ID('dbo.Sites', 'U') IS NULL
CREATE TABLE dbo.Sites (
    SiteId            INT IDENTITY(1,1) PRIMARY KEY,
    SiteCode          NVARCHAR(30)  NOT NULL UNIQUE,
    SiteName          NVARCHAR(150) NOT NULL,
    Location          NVARCHAR(150) NOT NULL,
    TotalAreaAcres    DECIMAL(12,4) NOT NULL DEFAULT 100.0000 CHECK (TotalAreaAcres > 0),
    TotalAreaHectares DECIMAL(12,4) NOT NULL DEFAULT 40.4686 CHECK (TotalAreaHectares > 0),
    ManagerUserId     INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Status            NVARCHAR(20)  NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE', 'MAINTENANCE', 'INACTIVE')),
    Remarks           NVARCHAR(400) NULL,
    IsActive          BIT           NOT NULL DEFAULT 1,
    CreatedAt         DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt         DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.Areas', 'U') IS NULL
CREATE TABLE dbo.Areas (
    AreaId       INT IDENTITY(1,1) PRIMARY KEY,
    SiteId       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    AreaCode     NVARCHAR(30)  NOT NULL,
    AreaName     NVARCHAR(120) NOT NULL,
    AreaType     NVARCHAR(30)  NOT NULL CHECK (AreaType IN ('RESERVOIR', 'CONDENSER', 'CRYSTALLIZER', 'PATHWAY', 'BUND', 'DRAINAGE', 'DRYING', 'STORAGE', 'LOADING')),
    AreaAcres    DECIMAL(12,4) NOT NULL DEFAULT 10.0000 CHECK (AreaAcres >= 0),
    AreaHectares DECIMAL(12,4) NOT NULL DEFAULT 4.0469 CHECK (AreaHectares >= 0),
    Status       NVARCHAR(20)  NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE', 'MAINTENANCE', 'INACTIVE')),
    IsActive     BIT           NOT NULL DEFAULT 1,
    CreatedAt    DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt    DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_Site_AreaCode UNIQUE (SiteId, AreaCode)
);
GO

IF OBJECT_ID('dbo.Sections', 'U') IS NULL
CREATE TABLE dbo.Sections (
    SectionId        INT IDENTITY(1,1) PRIMARY KEY,
    AreaId           INT           NOT NULL FOREIGN KEY REFERENCES dbo.Areas(AreaId),
    SectionCode      NVARCHAR(30)  NOT NULL,
    SectionName      NVARCHAR(120) NOT NULL,
    SupervisorUserId INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Status           NVARCHAR(20)  NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE', 'MAINTENANCE', 'INACTIVE')),
    IsActive         BIT           NOT NULL DEFAULT 1,
    CreatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_Area_SectionCode UNIQUE (AreaId, SectionCode)
);
GO

IF OBJECT_ID('dbo.Pans', 'U') IS NULL
CREATE TABLE dbo.Pans (
    PanId               INT IDENTITY(1,1) PRIMARY KEY,
    PanCode             NVARCHAR(30)  NOT NULL UNIQUE,
    PanName             NVARCHAR(150) NOT NULL,
    SiteId              INT           NOT NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    AreaId              INT           NOT NULL FOREIGN KEY REFERENCES dbo.Areas(AreaId),
    SectionId           INT           NULL FOREIGN KEY REFERENCES dbo.Sections(SectionId),
    SaltpanId           INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    PanCategory         NVARCHAR(30)  NOT NULL CHECK (PanCategory IN ('RESERVOIR', 'CONDENSER', 'CRYSTALLIZER', 'PATHWAY', 'BUND', 'DRAINAGE', 'DRYING', 'STORAGE', 'LOADING')),
    LengthM             DECIMAL(10,2) NOT NULL CHECK (LengthM > 0),
    WidthM              DECIMAL(10,2) NOT NULL CHECK (WidthM > 0),
    DepthM              DECIMAL(8,2)  NOT NULL CHECK (DepthM >= 0),
    TotalAreaSqM        DECIMAL(14,2) NOT NULL,
    TotalAreaAcres      DECIMAL(12,4) NOT NULL,
    TotalAreaHectares   DECIMAL(12,4) NOT NULL,
    VerticalLines       INT           NOT NULL DEFAULT 4 CHECK (VerticalLines >= 1),
    HorizontalLines     INT           NOT NULL DEFAULT 4 CHECK (HorizontalLines >= 1),
    VerticalSpacingM    DECIMAL(8,2)  NOT NULL DEFAULT 10.00 CHECK (VerticalSpacingM > 0),
    HorizontalSpacingM  DECIMAL(8,2)  NOT NULL DEFAULT 10.00 CHECK (HorizontalSpacingM > 0),
    SupervisorId        INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    OperationalStatus   NVARCHAR(20)  NOT NULL DEFAULT 'ACTIVE' CHECK (OperationalStatus IN ('ACTIVE', 'MAINTENANCE', 'DRY', 'HARVESTING', 'INACTIVE')),
    Remarks             NVARCHAR(500) NULL,
    IsActive            BIT           NOT NULL DEFAULT 1,
    CreatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- 5. INTERACTIVE PAN GRID MAPPING & MEASUREMENTS (VERSIONED)
-- ============================================================================

IF OBJECT_ID('dbo.PanLayouts', 'U') IS NULL
CREATE TABLE dbo.PanLayouts (
    LayoutId             INT IDENTITY(1,1) PRIMARY KEY,
    PanId                INT           NOT NULL UNIQUE FOREIGN KEY REFERENCES dbo.Pans(PanId),
    CurrentVersionNumber INT           NOT NULL DEFAULT 1,
    VerticalLines        INT           NOT NULL,
    HorizontalLines      INT           NOT NULL,
    VerticalSpacingM     DECIMAL(8,2)  NOT NULL,
    HorizontalSpacingM   DECIMAL(8,2)  NOT NULL,
    Notes                NVARCHAR(400) NULL,
    CreatedBy            INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.PanLayoutVersions', 'U') IS NULL
CREATE TABLE dbo.PanLayoutVersions (
    LayoutVersionId    INT IDENTITY(1,1) PRIMARY KEY,
    LayoutId           INT           NOT NULL FOREIGN KEY REFERENCES dbo.PanLayouts(LayoutId),
    PanId              INT           NOT NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    VersionNumber      INT           NOT NULL,
    VerticalLines      INT           NOT NULL,
    HorizontalLines    INT           NOT NULL,
    VerticalSpacingM   DECIMAL(8,2)  NOT NULL,
    HorizontalSpacingM DECIMAL(8,2)  NOT NULL,
    ChangeReason       NVARCHAR(300) NULL,
    LayoutSnapshotJson NVARCHAR(MAX) NULL,
    IsActive           BIT           NOT NULL DEFAULT 1,
    CreatedBy          INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt          DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_PanLayoutVersion UNIQUE (PanId, VersionNumber)
);
GO

IF OBJECT_ID('dbo.PanGridLines', 'U') IS NULL
CREATE TABLE dbo.PanGridLines (
    GridLineId      INT IDENTITY(1,1) PRIMARY KEY,
    LayoutVersionId INT           NOT NULL FOREIGN KEY REFERENCES dbo.PanLayoutVersions(LayoutVersionId),
    PanId           INT           NOT NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    Axis            NVARCHAR(15)  NOT NULL CHECK (Axis IN ('VERTICAL', 'HORIZONTAL')),
    LineIndex       INT           NOT NULL,
    LineCode        NVARCHAR(40)  NOT NULL,
    SpacingM        DECIMAL(8,2)  NOT NULL,
    LengthM         DECIMAL(10,2) NOT NULL,
    Remarks         NVARCHAR(300) NULL,
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.PanGridCells', 'U') IS NULL
CREATE TABLE dbo.PanGridCells (
    CellId          INT IDENTITY(1,1) PRIMARY KEY,
    LayoutVersionId INT           NOT NULL FOREIGN KEY REFERENCES dbo.PanLayoutVersions(LayoutVersionId),
    PanId           INT           NOT NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    CellCode        NVARCHAR(50)  NOT NULL, -- e.g. CR-01-C01
    RowIndex        INT           NOT NULL,
    ColIndex        INT           NOT NULL,
    RowLabel        NVARCHAR(10)  NOT NULL,
    ColLabel        NVARCHAR(10)  NOT NULL,
    WidthM          DECIMAL(8,2)  NOT NULL,
    LengthM         DECIMAL(8,2)  NOT NULL,
    CellStatus      NVARCHAR(20)  NOT NULL DEFAULT 'NORMAL' CHECK (CellStatus IN ('NORMAL', 'ATTENTION', 'DAMAGED', 'HARVEST_READY')),
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_LayoutVersion_CellCode UNIQUE (LayoutVersionId, CellCode)
);
GO

IF OBJECT_ID('dbo.PanMeasurements', 'U') IS NULL
CREATE TABLE dbo.PanMeasurements (
    MeasurementId   BIGINT IDENTITY(1,1) PRIMARY KEY,
    PanId           INT           NOT NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    LayoutVersionId INT           NOT NULL FOREIGN KEY REFERENCES dbo.PanLayoutVersions(LayoutVersionId),
    CellId          INT           NULL FOREIGN KEY REFERENCES dbo.PanGridCells(CellId),
    MeasurementDate DATE          NOT NULL,
    DepthCm         DECIMAL(8,2)  NULL CHECK (DepthCm >= 0),
    BrineLevelCm    DECIMAL(8,2)  NULL CHECK (BrineLevelCm >= 0),
    BrineDensityBe  DECIMAL(6,2)  NULL CHECK (BrineDensityBe >= 0 AND BrineDensityBe <= 45),
    SaltThicknessCm DECIMAL(6,2)  NULL CHECK (SaltThicknessCm >= 0),
    BedCondition    NVARCHAR(60)  NULL,
    Remarks         NVARCHAR(400) NULL,
    MeasuredBy      INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- 6. RESERVOIR & CRYSTALLIZER DAILY MONITORING (SEPARATE PER-PAN ENTRIES)
-- ============================================================================

IF OBJECT_ID('dbo.ReservoirReadings', 'U') IS NULL
CREATE TABLE dbo.ReservoirReadings (
    ReadingId            BIGINT IDENTITY(1,1) PRIMARY KEY,
    PanId                INT           NOT NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    SiteId               INT           NOT NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    AreaId               INT           NOT NULL FOREIGN KEY REFERENCES dbo.Areas(AreaId),
    ReadingDate          DATE          NOT NULL,
    ReadingTime          TIME(0)       NOT NULL DEFAULT '08:00:00',
    WaterLevelCm         DECIMAL(10,2) NOT NULL CHECK (WaterLevelCm >= 0),
    BrineDensityBe       DECIMAL(6,2)  NOT NULL CHECK (BrineDensityBe >= 0 AND BrineDensityBe <= 45),
    TemperatureC         DECIMAL(5,2)  NULL,
    WaterCondition       NVARCHAR(60)  NOT NULL DEFAULT 'CLEAR',
    Colour               NVARCHAR(60)  NULL,
    Impurities           NVARCHAR(200) NULL,
    LeakageObserved      BIT           NOT NULL DEFAULT 0,
    LeakageDetails       NVARCHAR(300) NULL,
    InletCondition       NVARCHAR(80)  NOT NULL DEFAULT 'NORMAL',
    OutletCondition      NVARCHAR(80)  NOT NULL DEFAULT 'NORMAL',
    DensityStatus        NVARCHAR(25)  NOT NULL DEFAULT 'NORMAL' CHECK (DensityStatus IN ('NORMAL', 'BELOW_REFERENCE', 'ABOVE_REFERENCE')),
    LevelAlertFlag       BIT           NOT NULL DEFAULT 0,
    PhotoUrl             NVARCHAR(300) NULL,
    Remarks              NVARCHAR(500) NULL,
    RecordedBy           INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ApprovalStatus       NVARCHAR(25)  NOT NULL DEFAULT 'SUBMITTED' CHECK (ApprovalStatus IN ('SUBMITTED', 'REVIEWED', 'APPROVED', 'FLAGGED')),
    ReviewedBy           INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ReviewedAt           DATETIME2(3)  NULL,
    UnifiedSubmissionId  NVARCHAR(60)  NULL,
    CreatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.CrystallizerReadings', 'U') IS NULL
CREATE TABLE dbo.CrystallizerReadings (
    ReadingId            BIGINT IDENTITY(1,1) PRIMARY KEY,
    PanId                INT           NOT NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    SiteId               INT           NOT NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    AreaId               INT           NOT NULL FOREIGN KEY REFERENCES dbo.Areas(AreaId),
    ReadingDate          DATE          NOT NULL,
    ReadingTime          TIME(0)       NOT NULL DEFAULT '08:00:00',
    BrineFillingDate     DATE          NULL,
    BrineDensityBe       DECIMAL(6,2)  NOT NULL CHECK (BrineDensityBe >= 0 AND BrineDensityBe <= 45),
    WaterDepthCm         DECIMAL(10,2) NOT NULL CHECK (WaterDepthCm >= 0),
    WaterLevelCm         DECIMAL(10,2) NOT NULL CHECK (WaterLevelCm >= 0),
    TemperatureC         DECIMAL(5,2)  NULL,
    CrystalFormation     NVARCHAR(80)  NOT NULL DEFAULT 'GOOD',
    SaltBedThicknessCm   DECIMAL(6,2)  NOT NULL DEFAULT 0 CHECK (SaltBedThicknessCm >= 0),
    SaltQuality          NVARCHAR(60)  NULL,
    Impurities           NVARCHAR(200) NULL,
    RakingStatus         NVARCHAR(30)  NOT NULL DEFAULT 'PENDING' CHECK (RakingStatus IN ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'INCOMPLETE')),
    HarvestingStatus     NVARCHAR(30)  NOT NULL DEFAULT 'NOT_READY' CHECK (HarvestingStatus IN ('NOT_READY', 'READY', 'IN_PROGRESS', 'COMPLETED')),
    DensityStatus        NVARCHAR(25)  NOT NULL DEFAULT 'NORMAL' CHECK (DensityStatus IN ('NORMAL', 'BELOW_REFERENCE', 'ABOVE_REFERENCE')),
    LevelAlertFlag       BIT           NOT NULL DEFAULT 0,
    PhotoUrl             NVARCHAR(300) NULL,
    Remarks              NVARCHAR(500) NULL,
    RecordedBy           INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ApprovalStatus       NVARCHAR(25)  NOT NULL DEFAULT 'SUBMITTED' CHECK (ApprovalStatus IN ('SUBMITTED', 'REVIEWED', 'APPROVED', 'FLAGGED')),
    ReviewedBy           INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ReviewedAt           DATETIME2(3)  NULL,
    UnifiedSubmissionId  NVARCHAR(60)  NULL,
    CreatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- 7. PRODUCTION LIFECYCLE, HARVESTING & DAILY RAKING
-- ============================================================================

IF OBJECT_ID('dbo.PanProductionCycles', 'U') IS NULL
CREATE TABLE dbo.PanProductionCycles (
    CycleId                    INT IDENTITY(1,1) PRIMARY KEY,
    PanId                      INT           NOT NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    CycleNumber                INT           NOT NULL,
    PreparationDate            DATE          NULL,
    CleaningDate               DATE          NULL,
    FirstFillingDate           DATE          NULL,
    CrystallizationStartDate   DATE          NULL,
    FirstCrystalDate           DATE          NULL,
    ExpectedHarvestDate        DATE          NULL,
    HarvestStartDate           DATE          NULL,
    HarvestCompletionDate      DATE          NULL,
    NextCleaningDate           DATE          NULL,
    NextFillingDate            DATE          NULL,
    TargetCycleDaysMin         INT           NOT NULL DEFAULT 7,
    TargetCycleDaysMax         INT           NOT NULL DEFAULT 14,
    CycleStatus                NVARCHAR(30)  NOT NULL DEFAULT 'PREPARATION'
        CHECK (CycleStatus IN ('PREPARATION', 'FILLING', 'CRYSTALLIZING', 'READY_FOR_HARVEST', 'HARVESTING', 'COMPLETED')),
    SupervisorConfirmedHarvest BIT           NOT NULL DEFAULT 0,
    ConfirmedBy                INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ConfirmedAt                DATETIME2(3)  NULL,
    Remarks                    NVARCHAR(500) NULL,
    CreatedBy                  INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt                  DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt                  DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_Pan_CycleNumber UNIQUE (PanId, CycleNumber)
);
GO

IF OBJECT_ID('dbo.PanHarvestRecords', 'U') IS NULL
CREATE TABLE dbo.PanHarvestRecords (
    HarvestId           INT IDENTITY(1,1) PRIMARY KEY,
    CycleId             INT           NOT NULL FOREIGN KEY REFERENCES dbo.PanProductionCycles(CycleId),
    PanId               INT           NOT NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    HarvestDate         DATE          NOT NULL,
    QuantityMT          DECIMAL(14,3) NOT NULL CHECK (QuantityMT >= 0),
    QualityGrade        NVARCHAR(50)  NULL,
    MoisturePct         DECIMAL(5,2)  NULL,
    SupervisorConfirmed BIT           NOT NULL DEFAULT 0,
    ConfirmedBy         INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ConfirmedAt         DATETIME2(3)  NULL,
    VerifiedBy          INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    VerifiedAt          DATETIME2(3)  NULL,
    PhotoUrl            NVARCHAR(300) NULL,
    Remarks             NVARCHAR(400) NULL,
    CreatedBy           INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.PanRakingEntries', 'U') IS NULL
CREATE TABLE dbo.PanRakingEntries (
    RakingId            BIGINT IDENTITY(1,1) PRIMARY KEY,
    RakingDate          DATE          NOT NULL,
    SiteId              INT           NOT NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    AreaId              INT           NOT NULL FOREIGN KEY REFERENCES dbo.Areas(AreaId),
    PanId               INT           NOT NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    Direction           NVARCHAR(15)  NOT NULL CHECK (Direction IN ('VERTICAL', 'HORIZONTAL')),
    PassesCount         INT           NOT NULL DEFAULT 1 CHECK (PassesCount >= 1),
    CompletedLines      INT           NOT NULL CHECK (CompletedLines >= 0),
    TotalLines          INT           NOT NULL CHECK (TotalLines >= 1),
    CompletionPct       DECIMAL(5,2)  NOT NULL,
    WorkerCount         INT           NOT NULL DEFAULT 1 CHECK (WorkerCount >= 0),
    StartTime           TIME(0)       NULL,
    EndTime             TIME(0)       NULL,
    ConditionStatus     NVARCHAR(50)  NOT NULL DEFAULT 'GOOD',
    Remarks             NVARCHAR(400) NULL,
    RecordedBy          INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    UnifiedSubmissionId NVARCHAR(60)  NULL,
    CreatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.PanRakingLineDetails', 'U') IS NULL
CREATE TABLE dbo.PanRakingLineDetails (
    LineDetailId   BIGINT IDENTITY(1,1) PRIMARY KEY,
    RakingId       BIGINT        NOT NULL FOREIGN KEY REFERENCES dbo.PanRakingEntries(RakingId),
    GridLineId     INT           NULL FOREIGN KEY REFERENCES dbo.PanGridLines(GridLineId),
    LineCode       NVARCHAR(40)  NOT NULL,
    IsCompleted    BIT           NOT NULL DEFAULT 1,
    Passes         INT           NOT NULL DEFAULT 1,
    ConditionNotes NVARCHAR(200) NULL,
    CreatedAt      DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- 8. AUDIT & ISSUE MANAGEMENT
-- ============================================================================

IF OBJECT_ID('dbo.AuditTemplates', 'U') IS NULL
CREATE TABLE dbo.AuditTemplates (
    TemplateId   INT IDENTITY(1,1) PRIMARY KEY,
    TemplateCode NVARCHAR(30)  NOT NULL UNIQUE,
    TemplateName NVARCHAR(150) NOT NULL,
    AreaType     NVARCHAR(30)  NOT NULL CHECK (AreaType IN ('RESERVOIR', 'CONDENSER', 'CRYSTALLIZER', 'PATHWAY', 'BUND', 'DRAINAGE', 'DRYING', 'STORAGE', 'LOADING')),
    Frequency    NVARCHAR(20)  NOT NULL DEFAULT 'WEEKLY' CHECK (Frequency IN ('DAILY', 'WEEKLY', 'MONTHLY')),
    Description  NVARCHAR(400) NULL,
    IsActive     BIT           NOT NULL DEFAULT 1,
    CreatedBy    INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt    DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt    DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.AuditQuestions', 'U') IS NULL
CREATE TABLE dbo.AuditQuestions (
    QuestionId      INT IDENTITY(1,1) PRIMARY KEY,
    TemplateId      INT           NOT NULL FOREIGN KEY REFERENCES dbo.AuditTemplates(TemplateId),
    SortOrder       INT           NOT NULL DEFAULT 1,
    QuestionText    NVARCHAR(400) NOT NULL,
    QuestionType    NVARCHAR(20)  NOT NULL DEFAULT 'CHECKLIST' CHECK (QuestionType IN ('CHECKLIST', 'NUMERIC', 'TEXT')),
    ExpectedUnit    NVARCHAR(20)  NULL,
    MinThreshold    DECIMAL(10,2) NULL,
    MaxThreshold    DECIMAL(10,2) NULL,
    FailureSeverity NVARCHAR(20)  NOT NULL DEFAULT 'MEDIUM' CHECK (FailureSeverity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    IsRequired      BIT           NOT NULL DEFAULT 1,
    IsActive        BIT           NOT NULL DEFAULT 1,
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.AuditSchedules', 'U') IS NULL
CREATE TABLE dbo.AuditSchedules (
    ScheduleId           INT IDENTITY(1,1) PRIMARY KEY,
    TemplateId           INT          NOT NULL FOREIGN KEY REFERENCES dbo.AuditTemplates(TemplateId),
    SiteId               INT          NOT NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    AreaId               INT          NOT NULL FOREIGN KEY REFERENCES dbo.Areas(AreaId),
    SectionId            INT          NULL FOREIGN KEY REFERENCES dbo.Sections(SectionId),
    PanId                INT          NOT NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    Frequency            NVARCHAR(20) NOT NULL DEFAULT 'WEEKLY',
    DayOfWeek            INT          NOT NULL DEFAULT 5 CHECK (DayOfWeek BETWEEN 1 AND 7),
    AssignedSupervisorId INT          NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    LastGeneratedWeek    NVARCHAR(15) NULL,
    IsActive             BIT          NOT NULL DEFAULT 1,
    CreatedBy            INT          NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt            DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt            DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.AuditAssignments', 'U') IS NULL
CREATE TABLE dbo.AuditAssignments (
    AssignmentId         INT IDENTITY(1,1) PRIMARY KEY,
    ScheduleId           INT           NULL FOREIGN KEY REFERENCES dbo.AuditSchedules(ScheduleId),
    TemplateId           INT           NOT NULL FOREIGN KEY REFERENCES dbo.AuditTemplates(TemplateId),
    SiteId               INT           NOT NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    AreaId               INT           NOT NULL FOREIGN KEY REFERENCES dbo.Areas(AreaId),
    SectionId            INT           NULL FOREIGN KEY REFERENCES dbo.Sections(SectionId),
    PanId                INT           NOT NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    WeekKey              NVARCHAR(15)  NOT NULL, -- e.g. 2026-W50
    DueDate              DATE          NOT NULL,
    AssignedSupervisorId INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Status               NVARCHAR(25)  NOT NULL DEFAULT 'PENDING'
        CHECK (Status IN ('PENDING', 'IN_PROGRESS', 'SUBMITTED', 'OVERDUE', 'REVIEWED')),
    ReopenedCount        INT           NOT NULL DEFAULT 0,
    ReopenReason         NVARCHAR(400) NULL,
    ReopenedBy           INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ReopenedAt           DATETIME2(3)  NULL,
    CreatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_AuditAssignment_Week UNIQUE (TemplateId, PanId, WeekKey)
);
GO

IF OBJECT_ID('dbo.AuditRecords', 'U') IS NULL
CREATE TABLE dbo.AuditRecords (
    AuditRecordId  INT IDENTITY(1,1) PRIMARY KEY,
    AssignmentId   INT           NOT NULL FOREIGN KEY REFERENCES dbo.AuditAssignments(AssignmentId),
    TemplateId     INT           NOT NULL FOREIGN KEY REFERENCES dbo.AuditTemplates(TemplateId),
    SiteId         INT           NOT NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    AreaId         INT           NOT NULL FOREIGN KEY REFERENCES dbo.Areas(AreaId),
    SectionId      INT           NULL FOREIGN KEY REFERENCES dbo.Sections(SectionId),
    PanId          INT           NOT NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    SubmissionSeq  INT           NOT NULL DEFAULT 1,
    SubmittedBy    INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    SubmittedAt    DATETIME2(3)  NULL,
    TotalQuestions INT           NOT NULL DEFAULT 0,
    PassedCount    INT           NOT NULL DEFAULT 0,
    FailedCount    INT           NOT NULL DEFAULT 0,
    NaCount        INT           NOT NULL DEFAULT 0,
    OverallScorePct DECIMAL(6,2) NOT NULL DEFAULT 0,
    Remarks        NVARCHAR(500) NULL,
    Status         NVARCHAR(25)  NOT NULL DEFAULT 'SUBMITTED'
        CHECK (Status IN ('IN_PROGRESS', 'SUBMITTED', 'REVIEWED', 'REOPENED')),
    ReviewedBy     INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ReviewedAt     DATETIME2(3)  NULL,
    CreatedAt      DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt      DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_AuditRecord_AssignmentSeq UNIQUE (AssignmentId, SubmissionSeq)
);
GO

IF OBJECT_ID('dbo.AuditResponses', 'U') IS NULL
CREATE TABLE dbo.AuditResponses (
    ResponseId    BIGINT IDENTITY(1,1) PRIMARY KEY,
    AuditRecordId INT           NOT NULL FOREIGN KEY REFERENCES dbo.AuditRecords(AuditRecordId),
    QuestionId    INT           NOT NULL FOREIGN KEY REFERENCES dbo.AuditQuestions(QuestionId),
    Answer        NVARCHAR(10)  NOT NULL CHECK (Answer IN ('PASS', 'FAIL', 'N/A')),
    NumericValue  DECIMAL(12,2) NULL,
    Remarks       NVARCHAR(400) NULL,
    CreatedAt     DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.AuditPhotos', 'U') IS NULL
CREATE TABLE dbo.AuditPhotos (
    PhotoId       BIGINT IDENTITY(1,1) PRIMARY KEY,
    EntityType    NVARCHAR(30)  NOT NULL CHECK (EntityType IN ('AUDIT_RECORD', 'ISSUE_BEFORE', 'ISSUE_AFTER', 'RESERVOIR_READING', 'CRYSTALLIZER_READING', 'HARVEST')),
    EntityId      BIGINT        NOT NULL,
    FileName      NVARCHAR(255) NOT NULL,
    FilePath      NVARCHAR(400) NOT NULL,
    MimeType      NVARCHAR(80)  NOT NULL,
    FileSizeBytes BIGINT        NOT NULL,
    UploadedBy    INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt     DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.AuditApprovals', 'U') IS NULL
CREATE TABLE dbo.AuditApprovals (
    AuditApprovalId INT IDENTITY(1,1) PRIMARY KEY,
    AuditRecordId   INT           NOT NULL FOREIGN KEY REFERENCES dbo.AuditRecords(AuditRecordId),
    AssignmentId    INT           NOT NULL FOREIGN KEY REFERENCES dbo.AuditAssignments(AssignmentId),
    Action          NVARCHAR(30)  NOT NULL,
    ActionBy        INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Comments        NVARCHAR(500) NULL,
    ActionAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.Issues', 'U') IS NULL
CREATE TABLE dbo.Issues (
    IssueId          INT IDENTITY(1,1) PRIMARY KEY,
    IssueCode        NVARCHAR(30)  NOT NULL UNIQUE,
    Title            NVARCHAR(200) NOT NULL,
    Description      NVARCHAR(800) NOT NULL,
    Category         NVARCHAR(50)  NOT NULL DEFAULT 'OPERATIONAL',
    Severity         NVARCHAR(20)  NOT NULL CHECK (Severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    SiteId           INT           NOT NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    AreaId           INT           NULL FOREIGN KEY REFERENCES dbo.Areas(AreaId),
    SectionId        INT           NULL FOREIGN KEY REFERENCES dbo.Sections(SectionId),
    PanId            INT           NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    SourceType       NVARCHAR(30)  NOT NULL CHECK (SourceType IN ('AUDIT_FAIL', 'RESERVOIR_ALERT', 'CRYSTALLIZER_ALERT', 'RAKING_ALERT', 'LIFECYCLE_ALERT', 'MANUAL')),
    SourceRecordId   BIGINT        NULL,
    Status           NVARCHAR(25)  NOT NULL DEFAULT 'OPEN'
        CHECK (Status IN ('OPEN', 'UNDER_REVIEW', 'ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'VERIFIED', 'CLOSED')),
    ReportedBy       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    AssignedToUserId INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    DueDate          DATE          NULL,
    BeforePhotoUrl   NVARCHAR(300) NULL,
    AfterPhotoUrl    NVARCHAR(300) NULL,
    ResolutionNotes  NVARCHAR(600) NULL,
    VerifiedBy       INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    VerifiedAt       DATETIME2(3)  NULL,
    ClosedBy         INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ClosedAt         DATETIME2(3)  NULL,
    CreatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.IssueHistory', 'U') IS NULL
CREATE TABLE dbo.IssueHistory (
    IssueHistoryId BIGINT IDENTITY(1,1) PRIMARY KEY,
    IssueId        INT           NOT NULL FOREIGN KEY REFERENCES dbo.Issues(IssueId),
    FromStatus     NVARCHAR(25)  NULL,
    ToStatus       NVARCHAR(25)  NOT NULL,
    ActionBy       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Comments       NVARCHAR(500) NULL,
    ActionAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.MaintenanceTasks', 'U') IS NULL
CREATE TABLE dbo.MaintenanceTasks (
    TaskId           INT IDENTITY(1,1) PRIMARY KEY,
    IssueId          INT           NULL FOREIGN KEY REFERENCES dbo.Issues(IssueId),
    EquipmentId      INT           NULL FOREIGN KEY REFERENCES dbo.Equipment(EquipmentId),
    PanId            INT           NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    SiteId           INT           NOT NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    Title            NVARCHAR(200) NOT NULL,
    Description      NVARCHAR(500) NULL,
    Priority         NVARCHAR(20)  NOT NULL DEFAULT 'MEDIUM' CHECK (Priority IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    AssignedToName   NVARCHAR(120) NULL,
    AssignedToUserId INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ScheduledDate    DATE          NULL,
    CompletedDate    DATE          NULL,
    CostINR          DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (CostINR >= 0),
    Status           NVARCHAR(25)  NOT NULL DEFAULT 'OPEN'
        CHECK (Status IN ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'VERIFIED')),
    CreatedBy        INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    VerifiedBy       INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.AlertEvents', 'U') IS NULL
CREATE TABLE dbo.AlertEvents (
    AlertId        BIGINT IDENTITY(1,1) PRIMARY KEY,
    AlertKey       NVARCHAR(120) NOT NULL, -- Deduplication key (e.g. DENSITY_PAN_3_2026-12-08)
    AlertType      NVARCHAR(40)  NOT NULL,
    Severity       NVARCHAR(20)  NOT NULL CHECK (Severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    SiteId         INT           NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    AreaId         INT           NULL FOREIGN KEY REFERENCES dbo.Areas(AreaId),
    PanId          INT           NULL FOREIGN KEY REFERENCES dbo.Pans(PanId),
    Title          NVARCHAR(200) NOT NULL,
    Message        NVARCHAR(600) NOT NULL,
    SourceModule   NVARCHAR(50)  NULL,
    SourceRecordId BIGINT        NULL,
    DeliveryStatus NVARCHAR(20)  NOT NULL DEFAULT 'SENT' CHECK (DeliveryStatus IN ('PENDING', 'SENT', 'RETRY', 'FAILED', 'ACKNOWLEDGED')),
    RetryCount     INT           NOT NULL DEFAULT 0,
    LastError      NVARCHAR(300) NULL,
    AcknowledgedBy INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    AcknowledgedAt DATETIME2(3)  NULL,
    CreatedAt      DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt      DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_AlertEvents_Key_Active' AND object_id = OBJECT_ID('dbo.AlertEvents'))
    CREATE UNIQUE INDEX UQ_AlertEvents_Key_Active ON dbo.AlertEvents(AlertKey) WHERE DeliveryStatus <> 'ACKNOWLEDGED';
GO

-- ============================================================================
-- 9. INDEXES FOR PERFORMANCE
-- ============================================================================
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Pans_SiteArea' AND object_id = OBJECT_ID('dbo.Pans'))
    CREATE INDEX IX_Pans_SiteArea ON dbo.Pans(SiteId, AreaId, PanCategory) INCLUDE (PanCode, PanName, SupervisorId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ReservoirReadings_PanDate' AND object_id = OBJECT_ID('dbo.ReservoirReadings'))
    CREATE INDEX IX_ReservoirReadings_PanDate ON dbo.ReservoirReadings(PanId, ReadingDate DESC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_CrystallizerReadings_PanDate' AND object_id = OBJECT_ID('dbo.CrystallizerReadings'))
    CREATE INDEX IX_CrystallizerReadings_PanDate ON dbo.CrystallizerReadings(PanId, ReadingDate DESC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PanRaking_PanDate' AND object_id = OBJECT_ID('dbo.PanRakingEntries'))
    CREATE INDEX IX_PanRaking_PanDate ON dbo.PanRakingEntries(PanId, RakingDate DESC, Direction);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_AuditAssignments_WeekStatus' AND object_id = OBJECT_ID('dbo.AuditAssignments'))
    CREATE INDEX IX_AuditAssignments_WeekStatus ON dbo.AuditAssignments(WeekKey, Status, AssignedSupervisorId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Issues_StatusSeverity' AND object_id = OBJECT_ID('dbo.Issues'))
    CREATE INDEX IX_Issues_StatusSeverity ON dbo.Issues(Status, Severity, SiteId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_AlertEvents_StatusCreated' AND object_id = OBJECT_ID('dbo.AlertEvents'))
    CREATE INDEX IX_AlertEvents_StatusCreated ON dbo.AlertEvents(DeliveryStatus, Severity, CreatedAt DESC);
GO

PRINT 'Migration 002 completed successfully.';
GO
