-- ============================================================================
-- SBM SALTPAN ERP - Seed Script 003
-- Seeds ADMIN user (admin/admin), 10 Production Sites (100 acres each),
-- Areas, Sections, Pans, Grid Layouts/Cells, Monitoring, Cycles, Raking, Audits
-- ============================================================================

USE [SBM_SALTPAN_ERP];
GO

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- 1. ADMIN USER (username: admin, password: admin)
DECLARE @AdminRoleId INT = (SELECT RoleId FROM dbo.Roles WHERE RoleName = 'ADMIN');
IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE Username = 'admin')
BEGIN
    INSERT INTO dbo.Users (EmployeeId, Username, Email, FullName, PasswordHash, RoleId, IsActive)
    VALUES (NULL, 'admin', 'admin@sbmgroup.in', 'System Administrator', '$2b$10$0kcFKKFt09Zz0gFiE7Rsn.v8XUKAsUuVavdkzL4m3nwkoJaF6FWrS', @AdminRoleId, 1);
END
GO

DECLARE @AdminId INT = (SELECT UserId FROM dbo.Users WHERE Username = 'admin');
DECLARE @MgrId   INT = (SELECT UserId FROM dbo.Users WHERE Username = 'mgr_ops');
DECLARE @SupN    INT = (SELECT UserId FROM dbo.Users WHERE Username = 'sup_north');
DECLARE @SupS    INT = (SELECT UserId FROM dbo.Users WHERE Username = 'sup_south');

-- 2. 10 PRODUCTION SITES (1 Location = 100 Acres)
IF NOT EXISTS (SELECT 1 FROM dbo.Sites)
BEGIN
    INSERT INTO dbo.Sites (SiteCode, SiteName, Location, TotalAreaAcres, TotalAreaHectares, ManagerUserId, Status, Remarks)
    VALUES
    ('SITE-01', 'SBM Site 01 - Tuticorin North',     'Thoothukudi North',     100.0000, 40.4686, @MgrId, 'ACTIVE', 'Primary 100-acre solar saltpan unit'),
    ('SITE-02', 'SBM Site 02 - Tuticorin South',     'Thoothukudi South',     100.0000, 40.4686, @MgrId, 'ACTIVE', '100-acre coastal expansion unit'),
    ('SITE-03', 'SBM Site 03 - Veppalodai East',     'Veppalodai',            100.0000, 40.4686, @MgrId, 'ACTIVE', '100-acre production site'),
    ('SITE-04', 'SBM Site 04 - Veppalodai West',     'Veppalodai West',       100.0000, 40.4686, @MgrId, 'ACTIVE', '100-acre production site'),
    ('SITE-05', 'SBM Site 05 - Arasadi Tidal Block', 'Arasadi',               100.0000, 40.4686, @MgrId, 'ACTIVE', '100-acre production site'),
    ('SITE-06', 'SBM Site 06 - Mullakadu Saltworks', 'Mullakadu',             100.0000, 40.4686, @MgrId, 'ACTIVE', '100-acre production site'),
    ('SITE-07', 'SBM Site 07 - Kayalpattinam North', 'Kayalpattinam North',   100.0000, 40.4686, @MgrId, 'ACTIVE', '100-acre production site'),
    ('SITE-08', 'SBM Site 08 - Kayalpattinam South', 'Kayalpattinam South',   100.0000, 40.4686, @MgrId, 'ACTIVE', '100-acre production site'),
    ('SITE-09', 'SBM Site 09 - Kulasekarapattinam',  'Kulasekarapattinam',    100.0000, 40.4686, @MgrId, 'ACTIVE', '100-acre production site'),
    ('SITE-10', 'SBM Site 10 - Tiruchendur Coastal', 'Tiruchendur Coast',     100.0000, 40.4686, @MgrId, 'ACTIVE', '100-acre production site');
END
GO

-- 3. CONFIGURABLE AREAS FOR SITE-01 AND SITE-02 (Plus core areas across Sites 3..10)
DECLARE @Site1 INT = (SELECT SiteId FROM dbo.Sites WHERE SiteCode = 'SITE-01');
DECLARE @Site2 INT = (SELECT SiteId FROM dbo.Sites WHERE SiteCode = 'SITE-02');

IF NOT EXISTS (SELECT 1 FROM dbo.Areas WHERE SiteId = @Site1)
BEGIN
    INSERT INTO dbo.Areas (SiteId, AreaCode, AreaName, AreaType, AreaAcres, AreaHectares)
    VALUES
    (@Site1, 'AR-RES',  'Reservoir Zone',    'RESERVOIR',    20.0000, 8.0937),
    (@Site1, 'AR-COND', 'Condenser Zone',    'CONDENSER',    30.0000, 12.1406),
    (@Site1, 'AR-CRYS', 'Crystallizer Zone', 'CRYSTALLIZER', 28.0000, 11.3312),
    (@Site1, 'AR-PATH', 'Internal Pathways', 'PATHWAY',       4.0000, 1.6187),
    (@Site1, 'AR-BUND', 'Perimeter Bunds',   'BUND',          4.0000, 1.6187),
    (@Site1, 'AR-DRN',  'Drainage Channels', 'DRAINAGE',      3.0000, 1.2141),
    (@Site1, 'AR-DRY',  'Drying Platforms',  'DRYING',        5.0000, 2.0234),
    (@Site1, 'AR-STR',  'Salt Storage Yard', 'STORAGE',       4.0000, 1.6187),
    (@Site1, 'AR-LDG',  'Loading Bay',       'LOADING',       2.0000, 0.8094);
END

-- Create Reservoir, Condenser & Crystallizer areas for Sites 2..10
INSERT INTO dbo.Areas (SiteId, AreaCode, AreaName, AreaType, AreaAcres, AreaHectares)
SELECT s.SiteId, v.AreaCode, v.AreaName, v.AreaType, v.AreaAcres, ROUND(v.AreaAcres * 0.404686, 4)
FROM dbo.Sites s
CROSS JOIN (VALUES
    ('AR-RES',  'Reservoir Zone',    'RESERVOIR',    20.0000),
    ('AR-COND', 'Condenser Zone',    'CONDENSER',    40.0000),
    ('AR-CRYS', 'Crystallizer Zone', 'CRYSTALLIZER', 30.0000),
    ('AR-STR',  'Storage & Loading', 'STORAGE',      10.0000)
) v(AreaCode, AreaName, AreaType, AreaAcres)
WHERE s.SiteCode <> 'SITE-01'
  AND NOT EXISTS (SELECT 1 FROM dbo.Areas a WHERE a.SiteId = s.SiteId AND a.AreaCode = v.AreaCode);
GO

-- 4. SECTIONS FOR SITE-01 & SITE-02
DECLARE @S1Res INT = (SELECT a.AreaId FROM dbo.Areas a INNER JOIN dbo.Sites s ON s.SiteId=a.SiteId WHERE s.SiteCode='SITE-01' AND a.AreaCode='AR-RES');
DECLARE @S1Con INT = (SELECT a.AreaId FROM dbo.Areas a INNER JOIN dbo.Sites s ON s.SiteId=a.SiteId WHERE s.SiteCode='SITE-01' AND a.AreaCode='AR-COND');
DECLARE @S1Cry INT = (SELECT a.AreaId FROM dbo.Areas a INNER JOIN dbo.Sites s ON s.SiteId=a.SiteId WHERE s.SiteCode='SITE-01' AND a.AreaCode='AR-CRYS');
DECLARE @S2Res INT = (SELECT a.AreaId FROM dbo.Areas a INNER JOIN dbo.Sites s ON s.SiteId=a.SiteId WHERE s.SiteCode='SITE-02' AND a.AreaCode='AR-RES');
DECLARE @S2Cry INT = (SELECT a.AreaId FROM dbo.Areas a INNER JOIN dbo.Sites s ON s.SiteId=a.SiteId WHERE s.SiteCode='SITE-02' AND a.AreaCode='AR-CRYS');
DECLARE @SupN  INT = (SELECT UserId FROM dbo.Users WHERE Username = 'sup_north');
DECLARE @SupS  INT = (SELECT UserId FROM dbo.Users WHERE Username = 'sup_south');

IF NOT EXISTS (SELECT 1 FROM dbo.Sections)
BEGIN
    INSERT INTO dbo.Sections (AreaId, SectionCode, SectionName, SupervisorUserId)
    VALUES
    (@S1Res, 'SEC-R1', 'North Tidal Intake Section', @SupN),
    (@S1Con, 'SEC-C1', 'North Condenser Block A',    @SupN),
    (@S1Cry, 'SEC-K1', 'North Crystallizer Line 1',  @SupN),
    (@S2Res, 'SEC-R2', 'South Reservoir Section',    @SupS),
    (@S2Cry, 'SEC-K2', 'South Crystallizer Line 1',  @SupS);
END
GO

-- 5. REGISTER PANS & GENERATE INITIAL GRID LAYOUTS (V1) + CELLS
DECLARE @Site1 INT = (SELECT SiteId FROM dbo.Sites WHERE SiteCode='SITE-01');
DECLARE @Site2 INT = (SELECT SiteId FROM dbo.Sites WHERE SiteCode='SITE-02');
DECLARE @S1Res INT = (SELECT AreaId FROM dbo.Areas WHERE SiteId=@Site1 AND AreaCode='AR-RES');
DECLARE @S1Con INT = (SELECT AreaId FROM dbo.Areas WHERE SiteId=@Site1 AND AreaCode='AR-COND');
DECLARE @S1Cry INT = (SELECT AreaId FROM dbo.Areas WHERE SiteId=@Site1 AND AreaCode='AR-CRYS');
DECLARE @S2Res INT = (SELECT AreaId FROM dbo.Areas WHERE SiteId=@Site2 AND AreaCode='AR-RES');
DECLARE @S2Cry INT = (SELECT AreaId FROM dbo.Areas WHERE SiteId=@Site2 AND AreaCode='AR-CRYS');
DECLARE @SecR1 INT = (SELECT SectionId FROM dbo.Sections WHERE SectionCode='SEC-R1');
DECLARE @SecC1 INT = (SELECT SectionId FROM dbo.Sections WHERE SectionCode='SEC-C1');
DECLARE @SecK1 INT = (SELECT SectionId FROM dbo.Sections WHERE SectionCode='SEC-K1');
DECLARE @SecR2 INT = (SELECT SectionId FROM dbo.Sections WHERE SectionCode='SEC-R2');
DECLARE @SecK2 INT = (SELECT SectionId FROM dbo.Sections WHERE SectionCode='SEC-K2');
DECLARE @SupN  INT = (SELECT UserId FROM dbo.Users WHERE Username='sup_north');
DECLARE @SupS  INT = (SELECT UserId FROM dbo.Users WHERE Username='sup_south');
DECLARE @AdminId INT = (SELECT UserId FROM dbo.Users WHERE Username='admin');

IF NOT EXISTS (SELECT 1 FROM dbo.Pans)
BEGIN
    INSERT INTO dbo.Pans (PanCode, PanName, SiteId, AreaId, SectionId, SaltpanId, PanCategory, LengthM, WidthM, DepthM, TotalAreaSqM, TotalAreaAcres, TotalAreaHectares, VerticalLines, HorizontalLines, VerticalSpacingM, HorizontalSpacingM, SupervisorId, OperationalStatus)
    VALUES
    ('RS-01', 'Reservoir Pan 01 - Tidal Intake',    @Site1, @S1Res, @SecR1, (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-01'), 'RESERVOIR',    200.00, 100.00, 1.80, 20000.00, ROUND(20000.00/4046.8564,4), ROUND(20000.00/10000.0,4), 4, 3, 50.00, 33.33, @SupN, 'ACTIVE'),
    ('RS-02', 'Reservoir Pan 02 - Settling Basin',  @Site1, @S1Res, @SecR1, (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-02'), 'RESERVOIR',    180.00,  90.00, 1.60, 16200.00, ROUND(16200.00/4046.8564,4), ROUND(16200.00/10000.0,4), 4, 3, 45.00, 30.00, @SupN, 'ACTIVE'),
    ('CN-01', 'Condenser Pan 01 - North Evaporation',@Site1,@S1Con, @SecC1, (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-03'), 'CONDENSER',    160.00,  80.00, 0.50, 12800.00, ROUND(12800.00/4046.8564,4), ROUND(12800.00/10000.0,4), 5, 4, 32.00, 20.00, @SupN, 'ACTIVE'),
    ('CR-01', 'Crystallizer Pan 01 - North Bed A',  @Site1, @S1Cry, @SecK1, (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-04'), 'CRYSTALLIZER', 120.00,  60.00, 0.35,  7200.00, ROUND( 7200.00/4046.8564,4), ROUND( 7200.00/10000.0,4), 4, 3, 30.00, 20.00, @SupN, 'ACTIVE'),
    ('CR-02', 'Crystallizer Pan 02 - North Bed B',  @Site1, @S1Cry, @SecK1, (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-05'), 'CRYSTALLIZER', 120.00,  60.00, 0.35,  7200.00, ROUND( 7200.00/4046.8564,4), ROUND( 7200.00/10000.0,4), 4, 3, 30.00, 20.00, @SupN, 'ACTIVE'),
    ('RS-03', 'Reservoir Pan 03 - South Creek',     @Site2, @S2Res, @SecR2, (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-09'), 'RESERVOIR',    190.00, 100.00, 1.75, 19000.00, ROUND(19000.00/4046.8564,4), ROUND(19000.00/10000.0,4), 4, 3, 47.50, 33.33, @SupS, 'ACTIVE'),
    ('CR-03', 'Crystallizer Pan 03 - South Bed A',  @Site2, @S2Cry, @SecK2, (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-12'), 'CRYSTALLIZER', 125.00,  60.00, 0.35,  7500.00, ROUND( 7500.00/4046.8564,4), ROUND( 7500.00/10000.0,4), 5, 3, 25.00, 20.00, @SupS, 'ACTIVE'),
    ('CR-04', 'Crystallizer Pan 04 - South Bed B',  @Site2, @S2Cry, @SecK2, (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-13'), 'CRYSTALLIZER', 125.00,  60.00, 0.35,  7500.00, ROUND( 7500.00/4046.8564,4), ROUND( 7500.00/10000.0,4), 5, 3, 25.00, 20.00, @SupS, 'ACTIVE');

    -- Generate Layouts, Version 1, Lines, and Cells for every seeded Pan
    DECLARE @pId INT, @pCode NVARCHAR(30), @vLines INT, @hLines INT, @vSp DECIMAL(8,2), @hSp DECIMAL(8,2), @lenM DECIMAL(10,2), @widM DECIMAL(10,2);
    DECLARE pan_cur CURSOR FOR
        SELECT PanId, PanCode, VerticalLines, HorizontalLines, VerticalSpacingM, HorizontalSpacingM, LengthM, WidthM FROM dbo.Pans;
    OPEN pan_cur;
    FETCH NEXT FROM pan_cur INTO @pId, @pCode, @vLines, @hLines, @vSp, @hSp, @lenM, @widM;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        INSERT INTO dbo.PanLayouts (PanId, CurrentVersionNumber, VerticalLines, HorizontalLines, VerticalSpacingM, HorizontalSpacingM, Notes, CreatedBy)
        VALUES (@pId, 1, @vLines, @hLines, @vSp, @hSp, 'Initial engineered layout', @AdminId);
        DECLARE @lId INT = SCOPE_IDENTITY();

        INSERT INTO dbo.PanLayoutVersions (LayoutId, PanId, VersionNumber, VerticalLines, HorizontalLines, VerticalSpacingM, HorizontalSpacingM, ChangeReason, IsActive, CreatedBy)
        VALUES (@lId, @pId, 1, @vLines, @hLines, @vSp, @hSp, 'Initial layout version', 1, @AdminId);
        DECLARE @lvId INT = SCOPE_IDENTITY();

        DECLARE @vi INT = 1;
        WHILE @vi <= @vLines
        BEGIN
            INSERT INTO dbo.PanGridLines (LayoutVersionId, PanId, Axis, LineIndex, LineCode, SpacingM, LengthM)
            VALUES (@lvId, @pId, 'VERTICAL', @vi, @pCode + '-V' + RIGHT('0' + CAST(@vi AS VARCHAR(3)), 2), @vSp, @widM);
            SET @vi += 1;
        END

        DECLARE @hi INT = 1;
        WHILE @hi <= @hLines
        BEGIN
            INSERT INTO dbo.PanGridLines (LayoutVersionId, PanId, Axis, LineIndex, LineCode, SpacingM, LengthM)
            VALUES (@lvId, @pId, 'HORIZONTAL', @hi, @pCode + '-H' + RIGHT('0' + CAST(@hi AS VARCHAR(3)), 2), @hSp, @lenM);
            SET @hi += 1;
        END

        DECLARE @r INT = 1, @c INT, @cellSeq INT = 1;
        WHILE @r <= @hLines
        BEGIN
            SET @c = 1;
            WHILE @c <= @vLines
            BEGIN
                DECLARE @cellCode NVARCHAR(50) = @pCode + '-C' + RIGHT('00' + CAST(@cellSeq AS VARCHAR(4)), 2);
                INSERT INTO dbo.PanGridCells (LayoutVersionId, PanId, CellCode, RowIndex, ColIndex, RowLabel, ColLabel, WidthM, LengthM)
                VALUES (@lvId, @pId, @cellCode, @r, @c, 'R' + CAST(@r AS VARCHAR(3)), 'C' + CAST(@c AS VARCHAR(3)), @vSp, @hSp);
                SET @cellSeq += 1;
                SET @c += 1;
            END
            SET @r += 1;
        END

        FETCH NEXT FROM pan_cur INTO @pId, @pCode, @vLines, @hLines, @vSp, @hSp, @lenM, @widM;
    END
    CLOSE pan_cur;
    DEALLOCATE pan_cur;
END
GO

-- 6. INITIAL RESERVOIR & CRYSTALLIZER READINGS (SEPARATE PER PAN)
DECLARE @Today DATE = CAST(GETDATE() AS DATE);
DECLARE @Yest  DATE = DATEADD(DAY, -1, @Today);
DECLARE @SupN  INT = (SELECT UserId FROM dbo.Users WHERE Username='sup_north');
DECLARE @SupS  INT = (SELECT UserId FROM dbo.Users WHERE Username='sup_south');

IF NOT EXISTS (SELECT 1 FROM dbo.ReservoirReadings)
BEGIN
    INSERT INTO dbo.ReservoirReadings (PanId, SiteId, AreaId, ReadingDate, ReadingTime, WaterLevelCm, BrineDensityBe, TemperatureC, WaterCondition, Colour, Impurities, LeakageObserved, InletCondition, OutletCondition, DensityStatus, Remarks, RecordedBy)
    SELECT p.PanId, p.SiteId, p.AreaId, @Today, '07:30:00', 142.0, 12.80, 31.5, 'CLEAR', 'Pale Green', 'Minimal silt', 0, 'OPEN_FLOW', 'CONTROLLED', 'NORMAL', 'Morning intake steady', @SupN
    FROM dbo.Pans p WHERE p.PanCode = 'RS-01'
    UNION ALL
    SELECT p.PanId, p.SiteId, p.AreaId, @Today, '07:45:00', 128.0, 14.20, 32.0, 'CLEAR', 'Amber Clear', 'None', 0, 'NORMAL', 'FEEDING_CONDENSER', 'NORMAL', 'Ready to feed condenser', @SupN
    FROM dbo.Pans p WHERE p.PanCode = 'RS-02'
    UNION ALL
    SELECT p.PanId, p.SiteId, p.AreaId, @Today, '08:00:00', 135.0, 11.50, 31.8, 'CLEAR', 'Light Blue-Green', 'None', 0, 'NORMAL', 'NORMAL', 'NORMAL', 'South intake verified', @SupS
    FROM dbo.Pans p WHERE p.PanCode = 'RS-03';
END

IF NOT EXISTS (SELECT 1 FROM dbo.CrystallizerReadings)
BEGIN
    INSERT INTO dbo.CrystallizerReadings (PanId, SiteId, AreaId, ReadingDate, ReadingTime, BrineFillingDate, BrineDensityBe, WaterDepthCm, WaterLevelCm, TemperatureC, CrystalFormation, SaltBedThicknessCm, SaltQuality, Impurities, RakingStatus, HarvestingStatus, DensityStatus, Remarks, RecordedBy)
    SELECT p.PanId, p.SiteId, p.AreaId, @Today, '08:15:00', DATEADD(DAY,-9,@Today), 27.60, 16.5, 16.5, 34.5, 'UNIFORM_CRYSTALS', 4.80, 'Grade-A White', 'None', 'COMPLETED', 'READY', 'NORMAL', 'Good bed thickness achieved', @SupN
    FROM dbo.Pans p WHERE p.PanCode = 'CR-01'
    UNION ALL
    SELECT p.PanId, p.SiteId, p.AreaId, @Today, '08:30:00', DATEADD(DAY,-5,@Today), 26.80, 18.0, 18.0, 34.2, 'FINE_GRAINS', 2.40, 'Grade-A', 'None', 'IN_PROGRESS', 'NOT_READY', 'NORMAL', 'Raking vertical passes today', @SupN
    FROM dbo.Pans p WHERE p.PanCode = 'CR-02'
    UNION ALL
    SELECT p.PanId, p.SiteId, p.AreaId, @Today, '08:40:00', DATEADD(DAY,-10,@Today), 28.40, 15.0, 15.0, 35.0, 'DENSE_CRUST', 5.20, 'Grade-A Extra', 'None', 'COMPLETED', 'IN_PROGRESS', 'NORMAL', 'Harvesting active on CR-03', @SupS
    FROM dbo.Pans p WHERE p.PanCode = 'CR-03'
    UNION ALL
    SELECT p.PanId, p.SiteId, p.AreaId, @Today, '08:50:00', DATEADD(DAY,-3,@Today), 26.20, 19.5, 19.5, 33.8, 'INITIAL_NUCLEATION', 1.10, 'Standard', 'Low', 'PENDING', 'NOT_READY', 'NORMAL', 'Early crystallization phase', @SupS
    FROM dbo.Pans p WHERE p.PanCode = 'CR-04';
END

-- 7. PRODUCTION CYCLES & RAKING
IF NOT EXISTS (SELECT 1 FROM dbo.PanProductionCycles)
BEGIN
    INSERT INTO dbo.PanProductionCycles (PanId, CycleNumber, PreparationDate, CleaningDate, FirstFillingDate, CrystallizationStartDate, FirstCrystalDate, ExpectedHarvestDate, TargetCycleDaysMin, TargetCycleDaysMax, CycleStatus, CreatedBy)
    SELECT p.PanId, 1, DATEADD(DAY,-12,@Today), DATEADD(DAY,-11,@Today), DATEADD(DAY,-9,@Today), DATEADD(DAY,-8,@Today), DATEADD(DAY,-6,@Today), DATEADD(DAY,2,@Today), 7, 14, 'READY_FOR_HARVEST', @SupN
    FROM dbo.Pans p WHERE p.PanCode = 'CR-01'
    UNION ALL
    SELECT p.PanId, 1, DATEADD(DAY,-8,@Today), DATEADD(DAY,-7,@Today), DATEADD(DAY,-5,@Today), DATEADD(DAY,-4,@Today), DATEADD(DAY,-2,@Today), DATEADD(DAY,5,@Today), 7, 14, 'CRYSTALLIZING', @SupN
    FROM dbo.Pans p WHERE p.PanCode = 'CR-02'
    UNION ALL
    SELECT p.PanId, 1, DATEADD(DAY,-13,@Today), DATEADD(DAY,-12,@Today), DATEADD(DAY,-10,@Today), DATEADD(DAY,-9,@Today), DATEADD(DAY,-7,@Today), @Today, 7, 14, 'HARVESTING', @SupS
    FROM dbo.Pans p WHERE p.PanCode = 'CR-03';
END

IF NOT EXISTS (SELECT 1 FROM dbo.PanRakingEntries)
BEGIN
    INSERT INTO dbo.PanRakingEntries (RakingDate, SiteId, AreaId, PanId, Direction, PassesCount, CompletedLines, TotalLines, CompletionPct, WorkerCount, StartTime, EndTime, ConditionStatus, Remarks, RecordedBy)
    SELECT @Today, p.SiteId, p.AreaId, p.PanId, 'VERTICAL', 2, p.VerticalLines, p.VerticalLines, 100.00, 6, '06:30:00', '08:15:00', 'GOOD', 'Full vertical pass completed', @SupN
    FROM dbo.Pans p WHERE p.PanCode = 'CR-01'
    UNION ALL
    SELECT @Today, p.SiteId, p.AreaId, p.PanId, 'HORIZONTAL', 1, 2, p.HorizontalLines, CAST((2.0 / p.HorizontalLines) * 100.0 AS DECIMAL(5,2)), 4, '09:00:00', '10:30:00', 'IN_PROGRESS', 'Remaining line scheduled afternoon', @SupN
    FROM dbo.Pans p WHERE p.PanCode = 'CR-02';
END
GO

-- 8. AUDIT TEMPLATES, QUESTIONS, SCHEDULES & CURRENT WEEK ASSIGNMENTS
DECLARE @AdminId INT = (SELECT UserId FROM dbo.Users WHERE Username='admin');

IF NOT EXISTS (SELECT 1 FROM dbo.AuditTemplates)
BEGIN
    INSERT INTO dbo.AuditTemplates (TemplateCode, TemplateName, AreaType, Frequency, Description, CreatedBy)
    VALUES
    ('AUD-RES-WK', 'Weekly Reservoir Inspection Checklist', 'RESERVOIR', 'WEEKLY', 'Weekly inspection for seawater/brine reservoir pans', @AdminId),
    ('AUD-CRY-WK', 'Weekly Crystallizer Pan Audit Checklist', 'CRYSTALLIZER', 'WEEKLY', 'Weekly bed integrity, density, and salt quality audit', @AdminId),
    ('AUD-BND-WK', 'Weekly Bund & Pathway Integrity Check', 'BUND', 'WEEKLY', 'Structural bund seepage and pathway safety audit', @AdminId);

    DECLARE @TRes INT = (SELECT TemplateId FROM dbo.AuditTemplates WHERE TemplateCode='AUD-RES-WK');
    DECLARE @TCry INT = (SELECT TemplateId FROM dbo.AuditTemplates WHERE TemplateCode='AUD-CRY-WK');
    DECLARE @TBnd INT = (SELECT TemplateId FROM dbo.AuditTemplates WHERE TemplateCode='AUD-BND-WK');

    INSERT INTO dbo.AuditQuestions (TemplateId, SortOrder, QuestionText, QuestionType, ExpectedUnit, MinThreshold, MaxThreshold, FailureSeverity)
    VALUES
    (@TRes, 1, 'Are reservoir bund walls free from cracks, erosion, or water leakage?', 'CHECKLIST', NULL, NULL, NULL, 'HIGH'),
    (@TRes, 2, 'Are inlet and outlet sluice gates operating smoothly without blockage?', 'CHECKLIST', NULL, NULL, NULL, 'MEDIUM'),
    (@TRes, 3, 'Measured reservoir brine density (°Bé)', 'NUMERIC', '°Bé', 10.00, 16.00, 'MEDIUM'),
    (@TRes, 4, 'Is water free from oil sheen, debris, or foreign contamination?', 'CHECKLIST', NULL, NULL, NULL, 'CRITICAL'),

    (@TCry, 1, 'Is the crystallizer clay/liner bed level and free from damage or potholes?', 'CHECKLIST', NULL, NULL, NULL, 'HIGH'),
    (@TCry, 2, 'Measured crystallizer brine density (°Bé)', 'NUMERIC', '°Bé', 26.00, 29.50, 'MEDIUM'),
    (@TCry, 3, 'Are vertical and horizontal raking lines clean and uniformly maintained?', 'CHECKLIST', NULL, NULL, NULL, 'MEDIUM'),
    (@TCry, 4, 'Is harvested salt pile free from mud/gypsum contamination?', 'CHECKLIST', NULL, NULL, NULL, 'CRITICAL'),

    (@TBnd, 1, 'Are bund embankments stable without seepage or tidal breach risk?', 'CHECKLIST', NULL, NULL, NULL, 'CRITICAL'),
    (@TBnd, 2, 'Are pathway tracks clear for salt haulage carts and workers?', 'CHECKLIST', NULL, NULL, NULL, 'LOW');

    -- Create weekly schedules for all active Reservoir & Crystallizer pans
    INSERT INTO dbo.AuditSchedules (TemplateId, SiteId, AreaId, SectionId, PanId, Frequency, DayOfWeek, AssignedSupervisorId, CreatedBy)
    SELECT
        CASE WHEN p.PanCategory = 'RESERVOIR' THEN @TRes ELSE @TCry END,
        p.SiteId, p.AreaId, p.SectionId, p.PanId, 'WEEKLY', 5, p.SupervisorId, @AdminId
    FROM dbo.Pans p
    WHERE p.IsActive = 1 AND p.PanCategory IN ('RESERVOIR', 'CRYSTALLIZER');

    -- Generate current week AuditAssignments immediately
    DECLARE @IsoYear INT = DATEPART(YEAR, GETDATE());
    DECLARE @IsoWeek INT = DATEPART(ISO_WEEK, GETDATE());
    DECLARE @WeekKey NVARCHAR(15) = CAST(@IsoYear AS VARCHAR(4)) + '-W' + RIGHT('0' + CAST(@IsoWeek AS VARCHAR(2)), 2);
    DECLARE @DueDate DATE = DATEADD(DAY, 4, CAST(GETDATE() AS DATE));

    INSERT INTO dbo.AuditAssignments (ScheduleId, TemplateId, SiteId, AreaId, SectionId, PanId, WeekKey, DueDate, AssignedSupervisorId, Status)
    SELECT sch.ScheduleId, sch.TemplateId, sch.SiteId, sch.AreaId, sch.SectionId, sch.PanId, @WeekKey, @DueDate, sch.AssignedSupervisorId, 'PENDING'
    FROM dbo.AuditSchedules sch
    WHERE sch.IsActive = 1
      AND NOT EXISTS (
          SELECT 1 FROM dbo.AuditAssignments aa
          WHERE aa.TemplateId = sch.TemplateId AND aa.PanId = sch.PanId AND aa.WeekKey = @WeekKey
      );
END
GO

PRINT 'Seed 003 completed successfully.';
GO
