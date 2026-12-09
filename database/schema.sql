-- ============================================================================
-- SBM SALTPAN ERP - Normalized Relational Schema (Microsoft SQL Server 2022)
-- Database: SBM_SALTPAN_ERP
-- ============================================================================

USE [SBM_SALTPAN_ERP];
GO

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- ============================================================================
-- 1. AUTHENTICATION & AUTHORIZATION
-- ============================================================================

IF OBJECT_ID('dbo.Roles', 'U') IS NULL
CREATE TABLE dbo.Roles (
    RoleId          INT IDENTITY(1,1) PRIMARY KEY,
    RoleName        NVARCHAR(30)  NOT NULL UNIQUE, -- SUPERVISOR, MANAGER, MD
    Description     NVARCHAR(255) NULL,
    IsActive        BIT           NOT NULL DEFAULT 1,
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.Employees', 'U') IS NULL
CREATE TABLE dbo.Employees (
    EmployeeId      INT IDENTITY(1,1) PRIMARY KEY,
    EmployeeCode    NVARCHAR(30)  NOT NULL UNIQUE,
    Name            NVARCHAR(120) NOT NULL,
    Department      NVARCHAR(80)  NOT NULL,
    Designation     NVARCHAR(80)  NOT NULL,
    EmploymentType  NVARCHAR(30)  NOT NULL CHECK (EmploymentType IN ('PERMANENT', 'CONTRACT', 'OPERATOR')),
    ContactNumber   NVARCHAR(20)  NULL,
    WageRate        DECIMAL(12,2) NOT NULL CHECK (WageRate >= 0),
    JoiningDate     DATE          NOT NULL,
    Status          NVARCHAR(20)  NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE', 'ON_LEAVE', 'INACTIVE')),
    IsActive        BIT           NOT NULL DEFAULT 1,
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.Users', 'U') IS NULL
CREATE TABLE dbo.Users (
    UserId              INT IDENTITY(1,1) PRIMARY KEY,
    EmployeeId          INT           NULL FOREIGN KEY REFERENCES dbo.Employees(EmployeeId),
    Username            NVARCHAR(60)  NOT NULL UNIQUE,
    Email               NVARCHAR(150) NOT NULL UNIQUE,
    FullName            NVARCHAR(120) NOT NULL,
    PasswordHash        NVARCHAR(255) NOT NULL,
    RoleId              INT           NOT NULL FOREIGN KEY REFERENCES dbo.Roles(RoleId),
    IsActive            BIT           NOT NULL DEFAULT 1,
    MustChangePassword  BIT           NOT NULL DEFAULT 0,
    LastLoginAt         DATETIME2(3)  NULL,
    CreatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.RefreshTokens', 'U') IS NULL
CREATE TABLE dbo.RefreshTokens (
    TokenId         INT IDENTITY(1,1) PRIMARY KEY,
    UserId          INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    TokenHash       NVARCHAR(255) NOT NULL UNIQUE,
    ExpiresAt       DATETIME2(3)  NOT NULL,
    RevokedAt       DATETIME2(3)  NULL,
    IpAddress       NVARCHAR(64)  NULL,
    UserAgent       NVARCHAR(255) NULL,
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.LoginHistory', 'U') IS NULL
CREATE TABLE dbo.LoginHistory (
    LoginId         BIGINT IDENTITY(1,1) PRIMARY KEY,
    UserId          INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Username        NVARCHAR(60)  NOT NULL,
    LoginStatus     NVARCHAR(20)  NOT NULL CHECK (LoginStatus IN ('SUCCESS', 'FAILED', 'LOGOUT')),
    IpAddress       NVARCHAR(64)  NULL,
    UserAgent       NVARCHAR(255) NULL,
    FailureReason   NVARCHAR(255) NULL,
    LoggedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- 2. MASTER DATA
-- ============================================================================

IF OBJECT_ID('dbo.Saltpans', 'U') IS NULL
CREATE TABLE dbo.Saltpans (
    SaltpanId           INT IDENTITY(1,1) PRIMARY KEY,
    PanNumber           NVARCHAR(30)  NOT NULL UNIQUE,
    PanName             NVARCHAR(120) NOT NULL,
    AreaAcres           DECIMAL(12,4) NOT NULL CHECK (AreaAcres > 0),
    AreaHectares        DECIMAL(12,4) NOT NULL CHECK (AreaHectares > 0),
    PanType             NVARCHAR(30)  NOT NULL CHECK (PanType IN ('EVAPORATION', 'CRYSTALLIZER', 'COMBINED')),
    CapacityKL          DECIMAL(14,2) NOT NULL CHECK (CapacityKL >= 0),
    CurrentWaterLevelCm DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (CurrentWaterLevelCm >= 0),
    CurrentWaterVolKL   DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (CurrentWaterVolKL >= 0),
    Location            NVARCHAR(150) NOT NULL,
    Status              NVARCHAR(20)  NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE', 'MAINTENANCE', 'INACTIVE')),
    OpeningDate         DATE          NOT NULL,
    Remarks             NVARCHAR(500) NULL,
    IsActive            BIT           NOT NULL DEFAULT 1,
    CreatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.UserSaltpanAssignments', 'U') IS NULL
CREATE TABLE dbo.UserSaltpanAssignments (
    AssignmentId    INT IDENTITY(1,1) PRIMARY KEY,
    UserId          INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    SaltpanId       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    AssignedBy      INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    IsActive        BIT           NOT NULL DEFAULT 1,
    AssignedAt      DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_UserSaltpan UNIQUE (UserId, SaltpanId)
);
GO

IF OBJECT_ID('dbo.Reservoirs', 'U') IS NULL
CREATE TABLE dbo.Reservoirs (
    ReservoirId         INT IDENTITY(1,1) PRIMARY KEY,
    ReservoirCode       NVARCHAR(30)  NOT NULL UNIQUE,
    ReservoirName       NVARCHAR(120) NOT NULL,
    CapacityKL          DECIMAL(14,2) NOT NULL CHECK (CapacityKL > 0),
    CurrentWaterLevelCm DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (CurrentWaterLevelCm >= 0),
    CurrentVolumeKL     DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (CurrentVolumeKL >= 0),
    Location            NVARCHAR(150) NOT NULL,
    Status              NVARCHAR(20)  NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE', 'MAINTENANCE', 'INACTIVE')),
    IsActive            BIT           NOT NULL DEFAULT 1,
    CreatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.Crystallizers', 'U') IS NULL
CREATE TABLE dbo.Crystallizers (
    CrystallizerId   INT IDENTITY(1,1) PRIMARY KEY,
    CrystallizerCode NVARCHAR(30)  NOT NULL UNIQUE,
    SaltpanId        INT           NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    Name             NVARCHAR(120) NOT NULL,
    AreaAcres        DECIMAL(12,4) NOT NULL CHECK (AreaAcres > 0),
    AreaHectares     DECIMAL(12,4) NOT NULL CHECK (AreaHectares > 0),
    CapacityMT       DECIMAL(14,2) NOT NULL CHECK (CapacityMT >= 0),
    Status           NVARCHAR(20)  NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE', 'MAINTENANCE', 'INACTIVE')),
    IsActive         BIT           NOT NULL DEFAULT 1,
    CreatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.Equipment', 'U') IS NULL
CREATE TABLE dbo.Equipment (
    EquipmentId      INT IDENTITY(1,1) PRIMARY KEY,
    EquipmentCode    NVARCHAR(30)  NOT NULL UNIQUE,
    EquipmentType    NVARCHAR(30)  NOT NULL CHECK (EquipmentType IN ('PUMP', 'MOTOR', 'PIPELINE', 'VALVE', 'OTHER')),
    EquipmentName    NVARCHAR(120) NOT NULL,
    SaltpanId        INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    ReservoirId      INT           NULL FOREIGN KEY REFERENCES dbo.Reservoirs(ReservoirId),
    Location         NVARCHAR(150) NOT NULL,
    InstallationDate DATE          NULL,
    Status           NVARCHAR(30)  NOT NULL DEFAULT 'WORKING' CHECK (Status IN ('WORKING', 'UNDER_MAINTENANCE', 'BREAKDOWN', 'RETIRED')),
    IsActive         BIT           NOT NULL DEFAULT 1,
    CreatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.Products', 'U') IS NULL
CREATE TABLE dbo.Products (
    ProductId            INT IDENTITY(1,1) PRIMARY KEY,
    ProductCode          NVARCHAR(30)  NOT NULL UNIQUE,
    ProductName          NVARCHAR(100) NOT NULL UNIQUE,
    Unit                 NVARCHAR(20)  NOT NULL DEFAULT 'MT',
    Category             NVARCHAR(40)  NOT NULL CHECK (Category IN ('SALT', 'GYPSUM', 'BITTERN', 'OTHER')),
    StockTrackingEnabled BIT           NOT NULL DEFAULT 1,
    ReorderLevelMT       DECIMAL(12,2) NOT NULL DEFAULT 50.00 CHECK (ReorderLevelMT >= 0),
    Status               NVARCHAR(20)  NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE', 'INACTIVE')),
    IsActive             BIT           NOT NULL DEFAULT 1,
    CreatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.Customers', 'U') IS NULL
CREATE TABLE dbo.Customers (
    CustomerId      INT IDENTITY(1,1) PRIMARY KEY,
    CustomerCode    NVARCHAR(30)  NOT NULL UNIQUE,
    CustomerName    NVARCHAR(150) NOT NULL,
    ContactPerson   NVARCHAR(100) NULL,
    Phone           NVARCHAR(25)  NULL,
    Address         NVARCHAR(300) NULL,
    Location        NVARCHAR(120) NOT NULL,
    Status          NVARCHAR(20)  NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE', 'INACTIVE')),
    IsActive        BIT           NOT NULL DEFAULT 1,
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.Vehicles', 'U') IS NULL
CREATE TABLE dbo.Vehicles (
    VehicleId       INT IDENTITY(1,1) PRIMARY KEY,
    VehicleNumber   NVARCHAR(30)  NOT NULL UNIQUE,
    VehicleType     NVARCHAR(50)  NOT NULL,
    DriverName      NVARCHAR(100) NULL,
    DriverPhone     NVARCHAR(25)  NULL,
    CapacityMT      DECIMAL(10,2) NOT NULL DEFAULT 25.00 CHECK (CapacityMT > 0),
    TransporterName NVARCHAR(120) NULL,
    Status          NVARCHAR(20)  NOT NULL DEFAULT 'ACTIVE' CHECK (Status IN ('ACTIVE', 'MAINTENANCE', 'INACTIVE')),
    IsActive        BIT           NOT NULL DEFAULT 1,
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- 3. DAILY OPERATIONS & WORKFLOW
-- ============================================================================

IF OBJECT_ID('dbo.DailyEntries', 'U') IS NULL
CREATE TABLE dbo.DailyEntries (
    DailyEntryId             INT IDENTITY(1,1) PRIMARY KEY,
    EntryDate                DATE          NOT NULL,
    SaltpanId                INT           NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    Shift                    NVARCHAR(20)  NOT NULL DEFAULT 'DAY' CHECK (Shift IN ('DAY', 'MORNING', 'EVENING', 'NIGHT')),
    SupervisorId             INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    PansInOperation          INT           NOT NULL DEFAULT 1 CHECK (PansInOperation >= 0),
    RawSeawaterReceivedKL    DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (RawSeawaterReceivedKL >= 0),
    WaterLevelCm             DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (WaterLevelCm >= 0),
    BrineDensityBe           DECIMAL(6,2)  NOT NULL DEFAULT 0 CHECK (BrineDensityBe >= 0),
    GypsumFormationObserved  BIT           NOT NULL DEFAULT 0,
    GypsumFormationRemarks   NVARCHAR(300) NULL,
    SaltProductionMT         DECIMAL(14,3) NOT NULL DEFAULT 0 CHECK (SaltProductionMT >= 0),
    GypsumCollectedMT        DECIMAL(14,3) NOT NULL DEFAULT 0 CHECK (GypsumCollectedMT >= 0),
    WeatherCondition         NVARCHAR(60)  NULL,
    RainfallMm               DECIMAL(8,2)  NOT NULL DEFAULT 0 CHECK (RainfallMm >= 0),
    WaterLeakageNotes        NVARCHAR(300) NULL,
    PumpBreakdownNotes       NVARCHAR(300) NULL,
    LabourIssuesNotes        NVARCHAR(300) NULL,
    MaintenanceRequiredNotes NVARCHAR(300) NULL,
    OtherObservations        NVARCHAR(500) NULL,
    TomorrowsPlan            NVARCHAR(500) NULL,
    Status                   NVARCHAR(30)  NOT NULL DEFAULT 'DRAFT'
        CHECK (Status IN ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED')),
    SubmittedAt              DATETIME2(3)  NULL,
    VerifiedBy               INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    VerifiedAt               DATETIME2(3)  NULL,
    ApprovedBy               INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ApprovedAt               DATETIME2(3)  NULL,
    RejectionReason          NVARCHAR(500) NULL,
    IsDailyClosed            BIT           NOT NULL DEFAULT 0,
    DailyClosedAt            DATETIME2(3)  NULL,
    DailyClosedBy            INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    IdempotencyKey           NVARCHAR(80)  NULL,
    CreatedAt                DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt                DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_DailyEntry_DatePanShift UNIQUE (EntryDate, SaltpanId, Shift)
);
GO

IF OBJECT_ID('dbo.DailyWaterEntries', 'U') IS NULL
CREATE TABLE dbo.DailyWaterEntries (
    WaterEntryId     INT IDENTITY(1,1) PRIMARY KEY,
    EntryDate        DATE          NOT NULL,
    ReservoirId      INT           NULL FOREIGN KEY REFERENCES dbo.Reservoirs(ReservoirId),
    SaltpanId        INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    OpeningBalanceKL DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (OpeningBalanceKL >= 0),
    IntakeKL         DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (IntakeKL >= 0),
    OutflowKL        DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (OutflowKL >= 0),
    LossKL           DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (LossKL >= 0),
    ClosingBalanceKL DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (ClosingBalanceKL >= 0),
    WaterLevelCm     DECIMAL(10,2) NOT NULL DEFAULT 0 CHECK (WaterLevelCm >= 0),
    DailyEntryId     INT           NULL FOREIGN KEY REFERENCES dbo.DailyEntries(DailyEntryId),
    RecordedBy       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Remarks          NVARCHAR(400) NULL,
    Status           NVARCHAR(30)  NOT NULL DEFAULT 'SUBMITTED'
        CHECK (Status IN ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED')),
    IdempotencyKey   NVARCHAR(80)  NULL,
    CreatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_WaterEntry_Target CHECK (ReservoirId IS NOT NULL OR SaltpanId IS NOT NULL)
);
GO

IF OBJECT_ID('dbo.WaterTransfers', 'U') IS NULL
CREATE TABLE dbo.WaterTransfers (
    TransferId           INT IDENTITY(1,1) PRIMARY KEY,
    TransferDateTime     DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    SourceType           NVARCHAR(20)  NOT NULL CHECK (SourceType IN ('RESERVOIR', 'SALTPAN')),
    SourceReservoirId    INT           NULL FOREIGN KEY REFERENCES dbo.Reservoirs(ReservoirId),
    SourceSaltpanId      INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    DestinationSaltpanId INT           NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    TransferQuantityKL   DECIMAL(14,2) NOT NULL CHECK (TransferQuantityKL > 0),
    LossKL               DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (LossKL >= 0),
    WaterLevelAfterCm    DECIMAL(10,2) NULL CHECK (WaterLevelAfterCm >= 0),
    DailyEntryId         INT           NULL FOREIGN KEY REFERENCES dbo.DailyEntries(DailyEntryId),
    RecordedBy           INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Remarks              NVARCHAR(400) NULL,
    Status               NVARCHAR(30)  NOT NULL DEFAULT 'APPROVED'
        CHECK (Status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED')),
    IdempotencyKey       NVARCHAR(80)  NULL,
    CreatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT CK_WaterTransfer_NotSamePan CHECK (SourceSaltpanId IS NULL OR SourceSaltpanId <> DestinationSaltpanId)
);
GO

IF OBJECT_ID('dbo.PanReadings', 'U') IS NULL
CREATE TABLE dbo.PanReadings (
    ReadingId        INT IDENTITY(1,1) PRIMARY KEY,
    ReadingDate      DATE          NOT NULL,
    SaltpanId        INT           NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    ReadingTime      TIME(0)       NOT NULL,
    SessionType      NVARCHAR(20)  NOT NULL DEFAULT 'MORNING' CHECK (SessionType IN ('MORNING', 'EVENING', 'CUSTOM')),
    MorningDensityBe DECIMAL(6,2)  NULL CHECK (MorningDensityBe >= 0 AND MorningDensityBe <= 45),
    EveningDensityBe DECIMAL(6,2)  NULL CHECK (EveningDensityBe >= 0 AND EveningDensityBe <= 45),
    DensityBe        DECIMAL(6,2)  NOT NULL CHECK (DensityBe >= 0 AND DensityBe <= 45),
    WaterLevelCm     DECIMAL(10,2) NOT NULL CHECK (WaterLevelCm >= 0),
    TemperatureC     DECIMAL(5,2)  NULL,
    WeatherCondition NVARCHAR(60)  NULL,
    IsAbnormal       BIT           NOT NULL DEFAULT 0,
    DailyEntryId     INT           NULL FOREIGN KEY REFERENCES dbo.DailyEntries(DailyEntryId),
    RecordedBy       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Remarks          NVARCHAR(400) NULL,
    Status           NVARCHAR(30)  NOT NULL DEFAULT 'SUBMITTED'
        CHECK (Status IN ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED')),
    CreatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.WeatherLogs', 'U') IS NULL
CREATE TABLE dbo.WeatherLogs (
    WeatherLogId     INT IDENTITY(1,1) PRIMARY KEY,
    LogDate          DATE          NOT NULL,
    SaltpanId        INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    RainfallMm       DECIMAL(8,2)  NOT NULL DEFAULT 0 CHECK (RainfallMm >= 0),
    TemperatureMinC  DECIMAL(5,2)  NULL,
    TemperatureMaxC  DECIMAL(5,2)  NULL,
    HumidityPct      DECIMAL(5,2)  NULL,
    WindSpeedKmh     DECIMAL(6,2)  NULL,
    WeatherCondition NVARCHAR(60)  NOT NULL,
    Remarks          NVARCHAR(400) NULL,
    RecordedBy       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.GypsumEntries', 'U') IS NULL
CREATE TABLE dbo.GypsumEntries (
    GypsumEntryId       INT IDENTITY(1,1) PRIMARY KEY,
    EntryDate           DATE          NOT NULL,
    SaltpanId           INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    CrystallizerId      INT           NULL FOREIGN KEY REFERENCES dbo.Crystallizers(CrystallizerId),
    CollectionArea      NVARCHAR(120) NULL,
    FormationQuantityMT DECIMAL(14,3) NOT NULL DEFAULT 0 CHECK (FormationQuantityMT >= 0),
    CollectedQuantityMT DECIMAL(14,3) NOT NULL DEFAULT 0 CHECK (CollectedQuantityMT >= 0),
    QualityGrade        NVARCHAR(40)  NULL,
    DailyEntryId        INT           NULL FOREIGN KEY REFERENCES dbo.DailyEntries(DailyEntryId),
    RecordedBy          INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Remarks             NVARCHAR(400) NULL,
    Status              NVARCHAR(30)  NOT NULL DEFAULT 'SUBMITTED'
        CHECK (Status IN ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED')),
    IdempotencyKey      NVARCHAR(80)  NULL,
    CreatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.ProductionTargets', 'U') IS NULL
CREATE TABLE dbo.ProductionTargets (
    TargetId         INT IDENTITY(1,1) PRIMARY KEY,
    TargetYear       INT           NOT NULL CHECK (TargetYear BETWEEN 2020 AND 2100),
    TargetMonth      INT           NOT NULL CHECK (TargetMonth BETWEEN 1 AND 12),
    SaltpanId        INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    ProductId        INT           NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    TargetQuantityMT DECIMAL(14,3) NOT NULL CHECK (TargetQuantityMT > 0),
    SetBy            INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Remarks          NVARCHAR(300) NULL,
    IsActive         BIT           NOT NULL DEFAULT 1,
    CreatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.SaltProduction', 'U') IS NULL
CREATE TABLE dbo.SaltProduction (
    SaltProductionId     INT IDENTITY(1,1) PRIMARY KEY,
    ProductionDate       DATE          NOT NULL,
    SaltpanId            INT           NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    CrystallizerId       INT           NULL FOREIGN KEY REFERENCES dbo.Crystallizers(CrystallizerId),
    ProductId            INT           NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    ProductionQuantityMT DECIMAL(14,3) NOT NULL CHECK (ProductionQuantityMT >= 0),
    HarvestedQuantityMT  DECIMAL(14,3) NOT NULL DEFAULT 0 CHECK (HarvestedQuantityMT >= 0),
    QualityGrade         NVARCHAR(40)  NULL,
    TargetQuantityMT     DECIMAL(14,3) NULL CHECK (TargetQuantityMT >= 0),
    DailyEntryId         INT           NULL FOREIGN KEY REFERENCES dbo.DailyEntries(DailyEntryId),
    RecordedBy           INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Remarks              NVARCHAR(400) NULL,
    Status               NVARCHAR(30)  NOT NULL DEFAULT 'SUBMITTED'
        CHECK (Status IN ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED')),
    IdempotencyKey       NVARCHAR(80)  NULL,
    CreatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.LabourAttendance', 'U') IS NULL
CREATE TABLE dbo.LabourAttendance (
    AttendanceId     INT IDENTITY(1,1) PRIMARY KEY,
    AttendanceDate   DATE          NOT NULL,
    EmployeeId       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Employees(EmployeeId),
    SaltpanId        INT           NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    Shift            NVARCHAR(20)  NOT NULL DEFAULT 'DAY' CHECK (Shift IN ('DAY', 'MORNING', 'EVENING', 'NIGHT')),
    AttendanceStatus NVARCHAR(20)  NOT NULL CHECK (AttendanceStatus IN ('PRESENT', 'ABSENT', 'HALF_DAY')),
    WorkMultiplier   DECIMAL(4,2)  NOT NULL CHECK (WorkMultiplier IN (0.00, 0.50, 1.00)),
    DailyWageRate    DECIMAL(12,2) NOT NULL CHECK (DailyWageRate >= 0),
    CalculatedWage   DECIMAL(12,2) NOT NULL CHECK (CalculatedWage >= 0),
    WorkDescription  NVARCHAR(300) NULL,
    DailyEntryId     INT           NULL FOREIGN KEY REFERENCES dbo.DailyEntries(DailyEntryId),
    RecordedBy       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Remarks          NVARCHAR(300) NULL,
    Status           NVARCHAR(30)  NOT NULL DEFAULT 'SUBMITTED'
        CHECK (Status IN ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED')),
    CreatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_LabourAttendance_DateEmpShift UNIQUE (AttendanceDate, EmployeeId, Shift)
);
GO

IF OBJECT_ID('dbo.WorkAllocations', 'U') IS NULL
CREATE TABLE dbo.WorkAllocations (
    AllocationId    INT IDENTITY(1,1) PRIMARY KEY,
    AllocationDate  DATE          NOT NULL,
    EmployeeId      INT           NOT NULL FOREIGN KEY REFERENCES dbo.Employees(EmployeeId),
    SaltpanId       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    Shift           NVARCHAR(20)  NOT NULL DEFAULT 'DAY',
    TaskTitle       NVARCHAR(120) NOT NULL,
    WorkDescription NVARCHAR(400) NULL,
    AllocatedBy     INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Status          NVARCHAR(20)  NOT NULL DEFAULT 'ASSIGNED' CHECK (Status IN ('ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.WageRecords', 'U') IS NULL
CREATE TABLE dbo.WageRecords (
    WageRecordId    INT IDENTITY(1,1) PRIMARY KEY,
    PeriodYear      INT           NOT NULL,
    PeriodMonth     INT           NOT NULL CHECK (PeriodMonth BETWEEN 1 AND 12),
    EmployeeId      INT           NOT NULL FOREIGN KEY REFERENCES dbo.Employees(EmployeeId),
    SaltpanId       INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    DaysPresent     DECIMAL(6,2)  NOT NULL DEFAULT 0,
    HalfDays        INT           NOT NULL DEFAULT 0,
    DaysAbsent      INT           NOT NULL DEFAULT 0,
    TotalWageAmount DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (TotalWageAmount >= 0),
    PaymentStatus   NVARCHAR(20)  NOT NULL DEFAULT 'PENDING' CHECK (PaymentStatus IN ('PENDING', 'APPROVED', 'PAID')),
    GeneratedBy     INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ApprovedBy      INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_WageRecord_PeriodEmp UNIQUE (PeriodYear, PeriodMonth, EmployeeId)
);
GO

IF OBJECT_ID('dbo.MaintenanceLogs', 'U') IS NULL
CREATE TABLE dbo.MaintenanceLogs (
    MaintenanceId      INT IDENTITY(1,1) PRIMARY KEY,
    EquipmentId        INT           NOT NULL FOREIGN KEY REFERENCES dbo.Equipment(EquipmentId),
    SaltpanId          INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    MaintenanceType    NVARCHAR(20)  NOT NULL CHECK (MaintenanceType IN ('PREVENTIVE', 'CORRECTIVE', 'EMERGENCY')),
    RequestDate        DATE          NOT NULL,
    IssueDescription   NVARCHAR(500) NOT NULL,
    AssignedTechnician NVARCHAR(120) NULL,
    RepairCost         DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (RepairCost >= 0),
    DowntimeHours      DECIMAL(8,2)  NOT NULL DEFAULT 0 CHECK (DowntimeHours >= 0),
    CompletionDate     DATE          NULL,
    Status             NVARCHAR(20)  NOT NULL DEFAULT 'PENDING' CHECK (Status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED')),
    ReportedBy         INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ApprovedBy         INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Remarks            NVARCHAR(400) NULL,
    CreatedAt          DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt          DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.BreakdownRecords', 'U') IS NULL
CREATE TABLE dbo.BreakdownRecords (
    BreakdownId            INT IDENTITY(1,1) PRIMARY KEY,
    EquipmentId            INT           NOT NULL FOREIGN KEY REFERENCES dbo.Equipment(EquipmentId),
    SaltpanId              INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    BreakdownDate          DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    ProblemDescription     NVARCHAR(500) NOT NULL,
    Severity               NVARCHAR(20)  NOT NULL DEFAULT 'MEDIUM' CHECK (Severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    AssignedTechnician     NVARCHAR(120) NULL,
    EstimatedDowntimeHours DECIMAL(8,2)  NULL CHECK (EstimatedDowntimeHours >= 0),
    ActualDowntimeHours    DECIMAL(8,2)  NOT NULL DEFAULT 0 CHECK (ActualDowntimeHours >= 0),
    RepairCost             DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK (RepairCost >= 0),
    CompletionDate         DATETIME2(3)  NULL,
    ResolutionNotes        NVARCHAR(500) NULL,
    Status                 NVARCHAR(20)  NOT NULL DEFAULT 'OPEN' CHECK (Status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED')),
    ReportedBy             INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt              DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt              DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- 4. INVENTORY, DISPATCH & FINANCIAL EXPENSES
-- ============================================================================

IF OBJECT_ID('dbo.StockRegister', 'U') IS NULL
CREATE TABLE dbo.StockRegister (
    StockId               INT IDENTITY(1,1) PRIMARY KEY,
    ProductId             INT           NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    SaltpanId             INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    OpeningStockMT        DECIMAL(14,3) NOT NULL DEFAULT 0 CHECK (OpeningStockMT >= 0),
    ProductionReceiptsMT  DECIMAL(14,3) NOT NULL DEFAULT 0 CHECK (ProductionReceiptsMT >= 0),
    PurchaseReceiptsMT    DECIMAL(14,3) NOT NULL DEFAULT 0 CHECK (PurchaseReceiptsMT >= 0),
    DispatchOutMT         DECIMAL(14,3) NOT NULL DEFAULT 0 CHECK (DispatchOutMT >= 0),
    ApprovedAdjustmentsMT DECIMAL(14,3) NOT NULL DEFAULT 0,
    ClosingStockMT        DECIMAL(14,3) NOT NULL DEFAULT 0 CHECK (ClosingStockMT >= 0),
    LastUpdatedAt         DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedBy             INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt             DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_StockRegister_Central' AND object_id = OBJECT_ID('dbo.StockRegister'))
    CREATE UNIQUE INDEX UQ_StockRegister_Central ON dbo.StockRegister(ProductId) WHERE SaltpanId IS NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_StockRegister_Pan' AND object_id = OBJECT_ID('dbo.StockRegister'))
    CREATE UNIQUE INDEX UQ_StockRegister_Pan ON dbo.StockRegister(ProductId, SaltpanId) WHERE SaltpanId IS NOT NULL;
GO

IF OBJECT_ID('dbo.StockTransactions', 'U') IS NULL
CREATE TABLE dbo.StockTransactions (
    TransactionId   BIGINT IDENTITY(1,1) PRIMARY KEY,
    TransactionDate DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    ProductId       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    SaltpanId       INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    TransactionType NVARCHAR(30)  NOT NULL
        CHECK (TransactionType IN ('OPENING', 'PRODUCTION_RECEIPT', 'GYPSUM_COLLECTION', 'PURCHASE_RECEIPT', 'DISPATCH', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT')),
    QuantityMT      DECIMAL(14,3) NOT NULL CHECK (QuantityMT > 0),
    BalanceBeforeMT DECIMAL(14,3) NOT NULL,
    BalanceAfterMT  DECIMAL(14,3) NOT NULL,
    ReferenceType   NVARCHAR(40)  NULL,
    ReferenceId     INT           NULL,
    Reason          NVARCHAR(400) NULL,
    IdempotencyKey  NVARCHAR(80)  NULL,
    CreatedBy       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ApprovedBy      INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.DispatchRegister', 'U') IS NULL
CREATE TABLE dbo.DispatchRegister (
    DispatchId      INT IDENTITY(1,1) PRIMARY KEY,
    DispatchNumber  NVARCHAR(40)  NOT NULL UNIQUE,
    DispatchDate    DATE          NOT NULL,
    ProductId       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    SaltpanId       INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    CustomerId      INT           NOT NULL FOREIGN KEY REFERENCES dbo.Customers(CustomerId),
    VehicleId       INT           NULL FOREIGN KEY REFERENCES dbo.Vehicles(VehicleId),
    VehicleNumber   NVARCHAR(30)  NOT NULL,
    DriverName      NVARCHAR(100) NULL,
    DriverPhone     NVARCHAR(25)  NULL,
    WeighmentSlipNo NVARCHAR(50)  NULL,
    GrossWeightMT   DECIMAL(12,3) NULL CHECK (GrossWeightMT >= 0),
    TareWeightMT    DECIMAL(12,3) NULL CHECK (TareWeightMT >= 0),
    QuantityMT      DECIMAL(14,3) NOT NULL CHECK (QuantityMT > 0),
    RatePerMT       DECIMAL(12,2) NOT NULL CHECK (RatePerMT >= 0),
    TotalAmount     DECIMAL(16,2) NOT NULL CHECK (TotalAmount >= 0),
    DeliveryStatus  NVARCHAR(20)  NOT NULL DEFAULT 'DISPATCHED'
        CHECK (DeliveryStatus IN ('PENDING', 'DISPATCHED', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED')),
    Remarks         NVARCHAR(400) NULL,
    CreatedBy       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ApprovedBy      INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    IdempotencyKey  NVARCHAR(80)  NULL,
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.ExpenseCategories', 'U') IS NULL
CREATE TABLE dbo.ExpenseCategories (
    CategoryId           INT IDENTITY(1,1) PRIMARY KEY,
    CategoryCode         NVARCHAR(30)  NOT NULL UNIQUE,
    CategoryName         NVARCHAR(100) NOT NULL UNIQUE,
    Description          NVARCHAR(300) NULL,
    IsProductionExpense  BIT           NOT NULL DEFAULT 1,
    IsActive             BIT           NOT NULL DEFAULT 1,
    CreatedAt            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.ExpenseRegister', 'U') IS NULL
CREATE TABLE dbo.ExpenseRegister (
    ExpenseId       INT IDENTITY(1,1) PRIMARY KEY,
    ExpenseNumber   NVARCHAR(40)  NOT NULL UNIQUE,
    ExpenseDate     DATE          NOT NULL,
    CategoryId      INT           NOT NULL FOREIGN KEY REFERENCES dbo.ExpenseCategories(CategoryId),
    SaltpanId       INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    Description     NVARCHAR(400) NOT NULL,
    Amount          DECIMAL(16,2) NOT NULL CHECK (Amount > 0),
    PaymentMethod   NVARCHAR(30)  NOT NULL CHECK (PaymentMethod IN ('CASH', 'BANK_TRANSFER', 'CHEQUE', 'UPI', 'OTHER')),
    ReferenceNumber NVARCHAR(80)  NULL,
    VendorName      NVARCHAR(120) NULL,
    EnteredBy       INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ApprovedBy      INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ApprovedAt      DATETIME2(3)  NULL,
    Status          NVARCHAR(30)  NOT NULL DEFAULT 'SUBMITTED'
        CHECK (Status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED')),
    Remarks         NVARCHAR(400) NULL,
    IdempotencyKey  NVARCHAR(80)  NULL,
    CreatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt       DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- 5. APPROVALS, AUDIT LOGS, NOTIFICATIONS & SETTINGS
-- ============================================================================

IF OBJECT_ID('dbo.Approvals', 'U') IS NULL
CREATE TABLE dbo.Approvals (
    ApprovalId          INT IDENTITY(1,1) PRIMARY KEY,
    ModuleName          NVARCHAR(50)  NOT NULL,
    RecordId            INT           NOT NULL,
    DailyEntryId        INT           NULL FOREIGN KEY REFERENCES dbo.DailyEntries(DailyEntryId),
    SaltpanId           INT           NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    SubmittedBy         INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    SubmittedAt         DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    AssignedManagerId   INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CurrentStatus       NVARCHAR(30)  NOT NULL DEFAULT 'SUBMITTED'
        CHECK (CurrentStatus IN ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CORRECTION_REQUESTED')),
    ActionBy            INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    ActionAt            DATETIME2(3)  NULL,
    RejectionReason     NVARCHAR(500) NULL,
    CorrectionReason    NVARCHAR(500) NULL,
    ProposedChangesJson NVARCHAR(MAX) NULL,
    CreatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.ApprovalHistory', 'U') IS NULL
CREATE TABLE dbo.ApprovalHistory (
    HistoryId   BIGINT IDENTITY(1,1) PRIMARY KEY,
    ApprovalId  INT           NOT NULL FOREIGN KEY REFERENCES dbo.Approvals(ApprovalId),
    Action      NVARCHAR(40)  NOT NULL,
    FromStatus  NVARCHAR(30)  NULL,
    ToStatus    NVARCHAR(30)  NOT NULL,
    ActionBy    INT           NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Comments    NVARCHAR(500) NULL,
    ActionAt    DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.AuditLogs', 'U') IS NULL
CREATE TABLE dbo.AuditLogs (
    AuditId       BIGINT IDENTITY(1,1) PRIMARY KEY,
    UserId        INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    Username      NVARCHAR(60)  NOT NULL,
    Action        NVARCHAR(40)  NOT NULL,
    Module        NVARCHAR(60)  NOT NULL,
    RecordId      NVARCHAR(60)  NULL,
    PreviousValue NVARCHAR(MAX) NULL,
    NewValue      NVARCHAR(MAX) NULL,
    ChangeReason  NVARCHAR(500) NULL,
    IpAddress     NVARCHAR(64)  NULL,
    CreatedAt     DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.Notifications', 'U') IS NULL
CREATE TABLE dbo.Notifications (
    NotificationId   BIGINT IDENTITY(1,1) PRIMARY KEY,
    UserId           INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    RoleTarget       NVARCHAR(30)  NULL,
    Title            NVARCHAR(150) NOT NULL,
    Message          NVARCHAR(500) NOT NULL,
    NotificationType NVARCHAR(30)  NOT NULL
        CHECK (NotificationType IN ('SUBMISSION', 'PENDING_VERIFICATION', 'APPROVAL', 'REJECTION', 'CORRECTION', 'BREAKDOWN', 'LOW_STOCK', 'ABNORMAL_DENSITY', 'ALERT')),
    RelatedModule    NVARCHAR(50)  NULL,
    RelatedRecordId  INT           NULL,
    IsRead           BIT           NOT NULL DEFAULT 0,
    ReadAt           DATETIME2(3)  NULL,
    CreatedAt        DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF OBJECT_ID('dbo.ReportSettings', 'U') IS NULL
CREATE TABLE dbo.ReportSettings (
    SettingId    INT IDENTITY(1,1) PRIMARY KEY,
    SettingKey   NVARCHAR(80)  NOT NULL UNIQUE,
    SettingValue NVARCHAR(500) NOT NULL,
    SettingGroup NVARCHAR(50)  NOT NULL DEFAULT 'GENERAL',
    Description  NVARCHAR(300) NULL,
    UpdatedBy    INT           NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    UpdatedAt    DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ============================================================================
-- 6. PERFORMANCE INDEXES
-- ============================================================================

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_DailyEntries_DateStatus' AND object_id = OBJECT_ID('dbo.DailyEntries'))
    CREATE INDEX IX_DailyEntries_DateStatus ON dbo.DailyEntries(EntryDate, Status) INCLUDE (SaltpanId, SaltProductionMT, GypsumCollectedMT);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_PanReadings_PanDate' AND object_id = OBJECT_ID('dbo.PanReadings'))
    CREATE INDEX IX_PanReadings_PanDate ON dbo.PanReadings(SaltpanId, ReadingDate DESC) INCLUDE (DensityBe, WaterLevelCm, IsAbnormal);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_WaterTransfers_Date' AND object_id = OBJECT_ID('dbo.WaterTransfers'))
    CREATE INDEX IX_WaterTransfers_Date ON dbo.WaterTransfers(TransferDateTime DESC, DestinationSaltpanId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SaltProduction_DatePan' AND object_id = OBJECT_ID('dbo.SaltProduction'))
    CREATE INDEX IX_SaltProduction_DatePan ON dbo.SaltProduction(ProductionDate DESC, SaltpanId, Status);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_GypsumEntries_DatePan' AND object_id = OBJECT_ID('dbo.GypsumEntries'))
    CREATE INDEX IX_GypsumEntries_DatePan ON dbo.GypsumEntries(EntryDate DESC, SaltpanId, Status);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_LabourAttendance_Date' AND object_id = OBJECT_ID('dbo.LabourAttendance'))
    CREATE INDEX IX_LabourAttendance_Date ON dbo.LabourAttendance(AttendanceDate DESC, SaltpanId) INCLUDE (AttendanceStatus, CalculatedWage);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_StockTransactions_ProdDate' AND object_id = OBJECT_ID('dbo.StockTransactions'))
    CREATE INDEX IX_StockTransactions_ProdDate ON dbo.StockTransactions(ProductId, TransactionDate DESC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_DispatchRegister_DateProd' AND object_id = OBJECT_ID('dbo.DispatchRegister'))
    CREATE INDEX IX_DispatchRegister_DateProd ON dbo.DispatchRegister(DispatchDate DESC, ProductId, CustomerId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ExpenseRegister_DateCat' AND object_id = OBJECT_ID('dbo.ExpenseRegister'))
    CREATE INDEX IX_ExpenseRegister_DateCat ON dbo.ExpenseRegister(ExpenseDate DESC, CategoryId, SaltpanId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Approvals_Status' AND object_id = OBJECT_ID('dbo.Approvals'))
    CREATE INDEX IX_Approvals_Status ON dbo.Approvals(CurrentStatus, SubmittedAt DESC);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_AuditLogs_Created' AND object_id = OBJECT_ID('dbo.AuditLogs'))
    CREATE INDEX IX_AuditLogs_Created ON dbo.AuditLogs(CreatedAt DESC, Module);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_Notifications_UserRead' AND object_id = OBJECT_ID('dbo.Notifications'))
    CREATE INDEX IX_Notifications_UserRead ON dbo.Notifications(UserId, IsRead, CreatedAt DESC);
GO

-- Filtered unique indexes for optional IdempotencyKey columns (allows multiple NULLs)
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_DailyEntries_IdempotencyKey' AND object_id = OBJECT_ID('dbo.DailyEntries'))
    CREATE UNIQUE INDEX UQ_DailyEntries_IdempotencyKey ON dbo.DailyEntries(IdempotencyKey) WHERE IdempotencyKey IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_DailyWaterEntries_IdempotencyKey' AND object_id = OBJECT_ID('dbo.DailyWaterEntries'))
    CREATE UNIQUE INDEX UQ_DailyWaterEntries_IdempotencyKey ON dbo.DailyWaterEntries(IdempotencyKey) WHERE IdempotencyKey IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_WaterTransfers_IdempotencyKey' AND object_id = OBJECT_ID('dbo.WaterTransfers'))
    CREATE UNIQUE INDEX UQ_WaterTransfers_IdempotencyKey ON dbo.WaterTransfers(IdempotencyKey) WHERE IdempotencyKey IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_GypsumEntries_IdempotencyKey' AND object_id = OBJECT_ID('dbo.GypsumEntries'))
    CREATE UNIQUE INDEX UQ_GypsumEntries_IdempotencyKey ON dbo.GypsumEntries(IdempotencyKey) WHERE IdempotencyKey IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_SaltProduction_IdempotencyKey' AND object_id = OBJECT_ID('dbo.SaltProduction'))
    CREATE UNIQUE INDEX UQ_SaltProduction_IdempotencyKey ON dbo.SaltProduction(IdempotencyKey) WHERE IdempotencyKey IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_StockTransactions_IdempotencyKey' AND object_id = OBJECT_ID('dbo.StockTransactions'))
    CREATE UNIQUE INDEX UQ_StockTransactions_IdempotencyKey ON dbo.StockTransactions(IdempotencyKey) WHERE IdempotencyKey IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_DispatchRegister_IdempotencyKey' AND object_id = OBJECT_ID('dbo.DispatchRegister'))
    CREATE UNIQUE INDEX UQ_DispatchRegister_IdempotencyKey ON dbo.DispatchRegister(IdempotencyKey) WHERE IdempotencyKey IS NOT NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_ExpenseRegister_IdempotencyKey' AND object_id = OBJECT_ID('dbo.ExpenseRegister'))
    CREATE UNIQUE INDEX UQ_ExpenseRegister_IdempotencyKey ON dbo.ExpenseRegister(IdempotencyKey) WHERE IdempotencyKey IS NOT NULL;
GO

PRINT 'All SBM_SALTPAN_ERP tables and indexes verified/created.';
GO
