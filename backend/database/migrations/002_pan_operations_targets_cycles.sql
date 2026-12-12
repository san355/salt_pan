-- ============================================================================
-- Migration 002: Pan-wise Daily Operations, Manager Targets, Degree Validation
-- & Crystallizer 15-Day Reminder System
-- ============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. PanTargets: Individual pan target configuration
IF OBJECT_ID('dbo.PanTargets', 'U') IS NULL
CREATE TABLE dbo.PanTargets (
    TargetId                INT IDENTITY(1,1) PRIMARY KEY,
    SaltpanId               INT NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    PanCategory             NVARCHAR(30) NOT NULL DEFAULT 'PATTHY' CHECK (PanCategory IN ('PUMP', 'PATTHY', 'THEPPAM', 'CRYSTALLIZER', 'OTHER')),
    PumpStartDegree         DECIMAL(5,2) NULL DEFAULT 7.00,
    PumpEndDegree           DECIMAL(5,2) NULL DEFAULT 24.00,
    HeadDegreeTarget        DECIMAL(5,2) NULL,
    TailDegreeTarget        DECIMAL(5,2) NULL,
    ExpectedTransferDate    DATE NULL,
    ActualTransferDate      DATE NULL,
    PatthyMinDegree         DECIMAL(5,2) NULL DEFAULT 24.00,
    PatthyMaxDegree         DECIMAL(5,2) NULL DEFAULT 26.00,
    PatthyPoisonThreshold   DECIMAL(5,2) NULL DEFAULT 26.00,
    TempMin                 DECIMAL(5,2) NULL,
    TempMax                 DECIMAL(5,2) NULL,
    WaterLevelMinCm         DECIMAL(10,2) NULL,
    WaterLevelMaxCm         DECIMAL(10,2) NULL,
    BrineDensityMin         DECIMAL(5,2) NULL,
    BrineDensityMax         DECIMAL(5,2) NULL,
    SaltBedThicknessTarget  DECIMAL(10,2) NULL,
    ExpectedProductionMT    DECIMAL(12,3) NULL,
    ExpectedLabourCount     INT NULL,
    DailyRakingTarget       INT NULL,
    HarvestingTarget        DECIMAL(12,3) NULL,
    QualityParameters       NVARCHAR(500) NULL,
    EffectiveDate           DATE NOT NULL DEFAULT CAST(SYSUTCDATETIME() AS DATE),
    VersionNumber           INT NOT NULL DEFAULT 1,
    IsActive                BIT NOT NULL DEFAULT 1,
    CreatedBy               INT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt               DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedBy               INT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    UpdatedAt               DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE INDEX IX_PanTargets_SaltpanId_Active ON dbo.PanTargets(SaltpanId, IsActive, EffectiveDate DESC);
GO

-- 2. PanTargetVersions: Immutable history of every target update
IF OBJECT_ID('dbo.PanTargetVersions', 'U') IS NULL
CREATE TABLE dbo.PanTargetVersions (
    VersionId           INT IDENTITY(1,1) PRIMARY KEY,
    TargetId            INT NOT NULL FOREIGN KEY REFERENCES dbo.PanTargets(TargetId),
    SaltpanId           INT NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    VersionNumber       INT NOT NULL,
    PreviousTargetJson  NVARCHAR(MAX) NULL,
    NewTargetJson       NVARCHAR(MAX) NOT NULL,
    Reason              NVARCHAR(500) NOT NULL,
    EffectiveDate       DATE NOT NULL,
    UpdatedBy           INT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    UpdatedAt           DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- 3. PanTargetDegreeStages: Sequential 1-degree stages (7-24° Bé)
IF OBJECT_ID('dbo.PanTargetDegreeStages', 'U') IS NULL
CREATE TABLE dbo.PanTargetDegreeStages (
    StageId         INT IDENTITY(1,1) PRIMARY KEY,
    TargetId        INT NOT NULL FOREIGN KEY REFERENCES dbo.PanTargets(TargetId),
    StageNumber     INT NOT NULL,
    MinDegree       DECIMAL(5,2) NOT NULL,
    MaxDegree       DECIMAL(5,2) NOT NULL,
    StageLabel      NVARCHAR(50) NULL,
    IsActive        BIT NOT NULL DEFAULT 1
);
GO

-- 4. PanDimensions: Individual pan dimension & harvesting grid targets
IF OBJECT_ID('dbo.PanDimensions', 'U') IS NULL
CREATE TABLE dbo.PanDimensions (
    DimensionId             INT IDENTITY(1,1) PRIMARY KEY,
    TargetId                INT NOT NULL FOREIGN KEY REFERENCES dbo.PanTargets(TargetId),
    SaltpanId               INT NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    Unit                    NVARCHAR(10) NOT NULL DEFAULT 'm' CHECK (Unit IN ('m', 'cm', 'mm')),
    PanLength               DECIMAL(10,3) NOT NULL DEFAULT 0,
    PanWidth                DECIMAL(10,3) NOT NULL DEFAULT 0,
    PanHeight               DECIMAL(10,3) NOT NULL DEFAULT 0,
    PanDepth                DECIMAL(10,3) NOT NULL DEFAULT 0,
    ExpectedWaterDepth      DECIMAL(10,3) NULL,
    ExpectedBedHeight       DECIMAL(10,3) NULL,
    VerticalLineCount       INT NOT NULL DEFAULT 0,
    HorizontalLineCount     INT NOT NULL DEFAULT 0,
    VerticalSpacing         DECIMAL(10,3) NULL,
    HorizontalSpacing       DECIMAL(10,3) NULL,
    ExpectedCompletedLines  INT NULL,
    TotalPanArea            AS (PanLength * PanWidth) PERSISTED,
    TotalGridCells          AS (VerticalLineCount * HorizontalLineCount) PERSISTED,
    OperationalStatus       NVARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
    UpdatedAt               DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- 5. PanDailyEntries: Unified pan-wise daily entry (Pump, Patthy, Crystallizer, Vertical/Horizontal Harvesting, Labour)
IF OBJECT_ID('dbo.PanDailyEntries', 'U') IS NULL
CREATE TABLE dbo.PanDailyEntries (
    PanEntryId              INT IDENTITY(1,1) PRIMARY KEY,
    SaltpanId               INT NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    TargetId                INT NULL FOREIGN KEY REFERENCES dbo.PanTargets(TargetId),
    EntryDate               DATE NOT NULL,
    EntryTime               TIME(0) NOT NULL DEFAULT CAST(SYSUTCDATETIME() AS TIME),
    PanCategory             NVARCHAR(30) NOT NULL CHECK (PanCategory IN ('PUMP', 'PATTHY', 'THEPPAM', 'CRYSTALLIZER', 'OTHER')),
    SupervisorId            INT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    IsDraft                 BIT NOT NULL DEFAULT 0,

    -- Degree & Brine Readings
    StartingDegree          DECIMAL(5,2) NULL,
    EndingDegree            DECIMAL(5,2) NULL,
    CurrentDegree           DECIMAL(5,2) NULL,
    HeadDegree              DECIMAL(5,2) NULL,
    TailDegree              DECIMAL(5,2) NULL,
    DetectedStageNumber     INT NULL,
    BrineDensity            DECIMAL(5,2) NULL,
    WaterLevelCm            DECIMAL(10,2) NULL,
    WaterDepth              DECIMAL(10,3) NULL,
    TemperatureC            DECIMAL(5,2) NULL,

    -- Pump specific
    PumpStartTime           TIME(0) NULL,
    PumpStopTime            TIME(0) NULL,
    PumpRunningStatus       NVARCHAR(30) NULL,
    WaterInflowKL           DECIMAL(12,2) NULL,
    WaterOutflowKL          DECIMAL(12,2) NULL,

    -- Patthy & Crystallizer specific
    SaltCrystalFormation    NVARCHAR(100) NULL,
    GrainSize               NVARCHAR(50) NULL,
    SaltBedHeight           DECIMAL(10,3) NULL,
    SaltQuality             NVARCHAR(100) NULL,
    Impurities              NVARCHAR(200) NULL,
    HarvestingStatus        NVARCHAR(50) NULL,
    RakingStatus            NVARCHAR(50) NULL,

    -- Vertical & Horizontal Harvesting Entry
    TotalVerticalLines      INT NULL,
    CompletedVerticalLines  INT NULL,
    RemainingVerticalLines  AS (CASE WHEN TotalVerticalLines IS NOT NULL AND CompletedVerticalLines IS NOT NULL THEN TotalVerticalLines - CompletedVerticalLines ELSE NULL END) PERSISTED,
    TotalHorizontalLines    INT NULL,
    CompletedHorizontalLines INT NULL,
    RemainingHorizontalLines AS (CASE WHEN TotalHorizontalLines IS NOT NULL AND CompletedHorizontalLines IS NOT NULL THEN TotalHorizontalLines - CompletedHorizontalLines ELSE NULL END) PERSISTED,
    VerticalHarvestHeight   DECIMAL(10,3) NULL,
    HorizontalHarvestHeight DECIMAL(10,3) NULL,
    CompletedPasses         INT NULL,
    WorkStartTime           TIME(0) NULL,
    WorkEndTime             TIME(0) NULL,
    WorkCompletionPct       DECIMAL(5,2) NULL,

    -- Labour & Production
    TotalWorkers            INT NULL,
    ProductionQtyMT         DECIMAL(12,3) NULL,
    HarvestedSaltMT         DECIMAL(12,3) NULL,
    WastageMT               DECIMAL(12,3) NULL,
    RejectedSaltMT          DECIMAL(12,3) NULL,
    MachineDowntimeMins     INT NULL,
    BreakdownDetails        NVARCHAR(500) NULL,

    Remarks                 NVARCHAR(1000) NULL,
    PhotoUrls               NVARCHAR(MAX) NULL,

    -- Validation & Approval
    ValidationStatus        NVARCHAR(30) NOT NULL DEFAULT 'PENDING MANAGER REVIEW'
                            CHECK (ValidationStatus IN ('NORMAL', 'WITHIN RANGE', 'WARNING', 'BELOW TARGET', 'ABOVE TARGET', 'OUT OF RANGE', 'CRITICAL', 'PENDING MANAGER REVIEW', 'APPROVED', 'REJECTED')),
    IsPoisonCritical        BIT NOT NULL DEFAULT 0,
    ApprovalStatus          NVARCHAR(30) NOT NULL DEFAULT 'PENDING' CHECK (ApprovalStatus IN ('PENDING', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED')),
    ApprovedBy              INT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ApprovedAt              DATETIME2(3) NULL,
    ManagerRemarks          NVARCHAR(1000) NULL,

    CreatedAt               DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt               DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE INDEX IX_PanDailyEntries_Date_Saltpan ON dbo.PanDailyEntries(EntryDate DESC, SaltpanId);
CREATE INDEX IX_PanDailyEntries_Validation ON dbo.PanDailyEntries(ValidationStatus, ApprovalStatus);
GO

-- 6. ProductionValidationResults: Detailed rule-by-rule validation output
IF OBJECT_ID('dbo.ProductionValidationResults', 'U') IS NULL
CREATE TABLE dbo.ProductionValidationResults (
    ValidationId    INT IDENTITY(1,1) PRIMARY KEY,
    PanEntryId      INT NOT NULL FOREIGN KEY REFERENCES dbo.PanDailyEntries(PanEntryId),
    RuleName        NVARCHAR(100) NOT NULL,
    ExpectedValue   NVARCHAR(100) NULL,
    ActualValue     NVARCHAR(100) NULL,
    Status          NVARCHAR(30) NOT NULL,
    Severity        NVARCHAR(20) NOT NULL CHECK (Severity IN ('NORMAL', 'WARNING', 'HIGH', 'CRITICAL')),
    Message         NVARCHAR(500) NOT NULL,
    CreatedAt       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- 7. ProductionAlerts: Critical & abnormal reading alerts
IF OBJECT_ID('dbo.ProductionAlerts', 'U') IS NULL
CREATE TABLE dbo.ProductionAlerts (
    AlertId             INT IDENTITY(1,1) PRIMARY KEY,
    PanEntryId          INT NULL FOREIGN KEY REFERENCES dbo.PanDailyEntries(PanEntryId),
    SaltpanId           INT NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    AlertType           NVARCHAR(50) NOT NULL,
    Severity            NVARCHAR(20) NOT NULL CHECK (Severity IN ('WARNING', 'HIGH', 'CRITICAL')),
    Title               NVARCHAR(200) NOT NULL,
    Message             NVARCHAR(1000) NOT NULL,
    IsAcknowledged      BIT NOT NULL DEFAULT 0,
    AcknowledgedBy      INT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    AcknowledgedAt      DATETIME2(3) NULL,
    CorrectiveAction    NVARCHAR(1000) NULL,
    CreatedAt           DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- 8. ProductionCorrectionHistory: Auditable manager corrections (never overwrite original silently)
IF OBJECT_ID('dbo.ProductionCorrectionHistory', 'U') IS NULL
CREATE TABLE dbo.ProductionCorrectionHistory (
    CorrectionId    INT IDENTITY(1,1) PRIMARY KEY,
    PanEntryId      INT NOT NULL FOREIGN KEY REFERENCES dbo.PanDailyEntries(PanEntryId),
    FieldName       NVARCHAR(100) NOT NULL,
    OriginalValue   NVARCHAR(500) NULL,
    CorrectedValue  NVARCHAR(500) NULL,
    Reason          NVARCHAR(500) NOT NULL,
    CorrectedBy     INT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CorrectedAt     DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- 9. CrystallizerCycles: 15-day reminder tracking per crystallizer & receiving Patthy
IF OBJECT_ID('dbo.CrystallizerCycles', 'U') IS NULL
CREATE TABLE dbo.CrystallizerCycles (
    CycleId             INT IDENTITY(1,1) PRIMARY KEY,
    CrystallizerPanId   INT NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    PatthyPanId         INT NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    StartingDegree      DECIMAL(5,2) NOT NULL DEFAULT 24.00,
    ActualStartDate     DATE NOT NULL,
    ActualStartTime     TIME(0) NULL,
    ReminderDate        AS (DATEADD(DAY, 15, ActualStartDate)) PERSISTED,
    CycleStatus         NVARCHAR(30) NOT NULL DEFAULT 'CYCLE ACTIVE'
                        CHECK (CycleStatus IN ('NOT STARTED', 'BRINE RECEIVED', 'CYCLE ACTIVE', 'DUE FOR REVIEW', 'OVERDUE', 'INSPECTED', 'HARVESTING', 'COMPLETED')),
    SupervisorId        INT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    InspectedBy         INT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    InspectedAt         DATETIME2(3) NULL,
    InspectionNotes     NVARCHAR(1000) NULL,
    ManagerVerifiedBy   INT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ManagerVerifiedAt   DATETIME2(3) NULL,
    CreatedAt           DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt           DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

CREATE INDEX IX_CrystallizerCycles_Reminder ON dbo.CrystallizerCycles(ReminderDate, CycleStatus);
GO

-- 10. CrystallizerCycleReminders: Prevent duplicate daily reminders
IF OBJECT_ID('dbo.CrystallizerCycleReminders', 'U') IS NULL
CREATE TABLE dbo.CrystallizerCycleReminders (
    ReminderId      INT IDENTITY(1,1) PRIMARY KEY,
    CycleId         INT NOT NULL FOREIGN KEY REFERENCES dbo.CrystallizerCycles(CycleId),
    ReminderDate    DATE NOT NULL,
    RecipientRole   NVARCHAR(30) NOT NULL,
    Message         NVARCHAR(1000) NOT NULL,
    SentAt          DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_CrystallizerReminder_Day UNIQUE (CycleId, ReminderDate, RecipientRole)
);
GO
