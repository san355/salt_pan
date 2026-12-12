-- ============================================================================
-- SBM SALTPAN ERP - Explicit Demo & Baseline Seed Script
-- Database: SBM_SALTPAN_ERP (Microsoft SQL Server 2022)
-- Demo Logins (change passwords after first login):
--   md_admin    / SbmMd@2026   (Role: MD)
--   mgr_ops     / SbmMgr@2026  (Role: MANAGER)
--   sup_north   / SbmSup@2026  (Role: SUPERVISOR - Pans 01..08)
--   sup_south   / SbmSup@2026  (Role: SUPERVISOR - Pans 09..15)
-- ============================================================================

USE [SBM_SALTPAN_ERP];
GO

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- 1. ROLES
IF NOT EXISTS (SELECT 1 FROM dbo.Roles WHERE RoleName = 'SUPERVISOR')
    INSERT INTO dbo.Roles (RoleName, Description) VALUES ('SUPERVISOR', 'Saltpan field supervisor: daily entries, water/density readings, production & labour logs');
IF NOT EXISTS (SELECT 1 FROM dbo.Roles WHERE RoleName = 'MANAGER')
    INSERT INTO dbo.Roles (RoleName, Description) VALUES ('MANAGER', 'Operations manager: verification, approvals, targets, controlled corrections');
IF NOT EXISTS (SELECT 1 FROM dbo.Roles WHERE RoleName = 'MD')
    INSERT INTO dbo.Roles (RoleName, Description) VALUES ('MD', 'Managing Director: full consolidated analytics, financials, audit logs & administration');
GO

-- 2. REPORT & SYSTEM SETTINGS
MERGE dbo.ReportSettings AS target
USING (VALUES
    ('ORG_NAME', 'SBM Group', 'GENERAL', 'Organization name displayed on reports and headers'),
    ('SYSTEM_NAME', 'SBM SALTPAN ERP', 'GENERAL', 'Application display title'),
    ('CURRENCY_CODE', 'INR', 'FINANCE', 'Default reporting currency code'),
    ('CURRENCY_SYMBOL', N'₹', 'FINANCE', 'Default reporting currency symbol'),
    ('LAND_UNIT_PRIMARY', 'ACRES', 'OPERATIONS', 'Primary land area display unit (ACRES or HECTARES)'),
    ('DENSITY_MIN_BE', '3.00', 'ALERTS', 'Minimum normal brine density in Be before abnormal alert'),
    ('DENSITY_MAX_BE', '29.00', 'ALERTS', 'Maximum normal brine density in Be before abnormal alert'),
    ('ALLOW_HALF_DAY_ATTENDANCE', 'true', 'LABOUR', 'Enable half-day attendance status (0.5x wage)'),
    ('ALLOW_SHIFT_ATTENDANCE', 'false', 'LABOUR', 'Allow multiple attendance entries per employee/day across shifts'),
    ('ALLOW_NEGATIVE_STOCK', 'false', 'INVENTORY', 'Prevent negative stock balances unless authorized adjustment'),
    ('BITTERN_ENABLED', 'true', 'PRODUCTS', 'Enable Bittern as configurable secondary product')
) AS src (SettingKey, SettingValue, SettingGroup, Description)
ON target.SettingKey = src.SettingKey
WHEN NOT MATCHED THEN
    INSERT (SettingKey, SettingValue, SettingGroup, Description)
    VALUES (src.SettingKey, src.SettingValue, src.SettingGroup, src.Description);
GO

-- 3. EXPENSE CATEGORIES
MERGE dbo.ExpenseCategories AS target
USING (VALUES
    ('LABOUR', 'Labour', 'Permanent, contract and operator labour wages', 1),
    ('MAINTENANCE', 'Machinery Maintenance', 'Pump, motor, pipeline and valve repair & servicing', 1),
    ('ELECTRICITY', 'Electricity', 'Pumping station and plant power bills', 1),
    ('FUEL', 'Fuel', 'Diesel and generator fuel for dewatering pumps and tractors', 1),
    ('TRANSPORT', 'Transportation', 'Internal haulage and material movement', 1),
    ('MATERIALS', 'Materials', 'Consumables, polythene lining, tools and bags', 1),
    ('OTHER', 'Other Operating Expenses', 'Miscellaneous site operational expenses', 1)
) AS src (CategoryCode, CategoryName, Description, IsProductionExpense)
ON target.CategoryCode = src.CategoryCode
WHEN NOT MATCHED THEN
    INSERT (CategoryCode, CategoryName, Description, IsProductionExpense)
    VALUES (src.CategoryCode, src.CategoryName, src.Description, src.IsProductionExpense);
GO

-- 4. PRODUCTS (Salt, Gypsum, configurable Bittern)
MERGE dbo.Products AS target
USING (VALUES
    ('PROD-SALT', 'Industrial Salt', 'MT', 'SALT', 1, 150.00),
    ('PROD-GYP', 'Marine Gypsum', 'MT', 'GYPSUM', 1, 40.00),
    ('PROD-BIT', 'Bittern', 'KL', 'BITTERN', 1, 20.00)
) AS src (ProductCode, ProductName, Unit, Category, StockTrackingEnabled, ReorderLevelMT)
ON target.ProductCode = src.ProductCode
WHEN NOT MATCHED THEN
    INSERT (ProductCode, ProductName, Unit, Category, StockTrackingEnabled, ReorderLevelMT)
    VALUES (src.ProductCode, src.ProductName, src.Unit, src.Category, src.StockTrackingEnabled, src.ReorderLevelMT);
GO

-- 5. EMPLOYEES (16 realistic personnel across roles and employment types)
IF NOT EXISTS (SELECT 1 FROM dbo.Employees)
BEGIN
    INSERT INTO dbo.Employees (EmployeeCode, Name, Department, Designation, EmploymentType, ContactNumber, WageRate, JoiningDate, Status)
    VALUES
    ('EMP-001', 'S. Balasubramanian', 'Executive', 'Managing Director', 'PERMANENT', '9842100001', 0.00, '2018-01-10', 'ACTIVE'),
    ('EMP-002', 'R. Karthikeyan', 'Operations', 'Operations Manager', 'PERMANENT', '9842100002', 1800.00, '2019-04-15', 'ACTIVE'),
    ('EMP-003', 'M. Murugan', 'Field Operations', 'Senior Supervisor (North)', 'PERMANENT', '9842100003', 950.00, '2020-02-01', 'ACTIVE'),
    ('EMP-004', 'K. Selvam', 'Field Operations', 'Supervisor (South)', 'PERMANENT', '9842100004', 900.00, '2021-06-12', 'ACTIVE'),
    ('EMP-005', 'P. Arumugam', 'Harvesting', 'Saltpan Worker', 'PERMANENT', '9842100005', 550.00, '2020-08-20', 'ACTIVE'),
    ('EMP-006', 'V. Velmurugan', 'Harvesting', 'Saltpan Worker', 'PERMANENT', '9842100006', 550.00, '2020-09-05', 'ACTIVE'),
    ('EMP-007', 'A. Muthu', 'Harvesting', 'Saltpan Worker', 'PERMANENT', '9842100007', 550.00, '2021-01-18', 'ACTIVE'),
    ('EMP-008', 'D. Senthil', 'Harvesting', 'Saltpan Worker', 'CONTRACT', '9842100008', 480.00, '2023-03-01', 'ACTIVE'),
    ('EMP-009', 'N. Ramesh', 'Harvesting', 'Saltpan Worker', 'CONTRACT', '9842100009', 480.00, '2023-03-01', 'ACTIVE'),
    ('EMP-010', 'T. Prakash', 'Gypsum Recovery', 'Gypsum Collector', 'CONTRACT', '9842100010', 500.00, '2023-05-10', 'ACTIVE'),
    ('EMP-011', 'G. Kannan', 'Gypsum Recovery', 'Gypsum Collector', 'CONTRACT', '9842100011', 500.00, '2023-05-10', 'ACTIVE'),
    ('EMP-012', 'S. Rajesh', 'Machinery', 'Pump Operator', 'OPERATOR', '9842100012', 700.00, '2021-11-01', 'ACTIVE'),
    ('EMP-013', 'B. Mani', 'Machinery', 'Pump & Motor Operator', 'OPERATOR', '9842100013', 700.00, '2022-02-14', 'ACTIVE'),
    ('EMP-014', 'E. Perumal', 'Water Control', 'Brine Line Attendant', 'PERMANENT', '9842100014', 580.00, '2022-07-01', 'ACTIVE'),
    ('EMP-015', 'L. Pandian', 'Harvesting', 'Saltpan Worker', 'CONTRACT', '9842100015', 480.00, '2024-01-15', 'ACTIVE'),
    ('EMP-016', 'C. Kumar', 'Harvesting', 'Saltpan Worker', 'CONTRACT', '9842100016', 480.00, '2024-02-01', 'ACTIVE');
END
GO

-- 6. USERS
DECLARE @MdRole INT = (SELECT RoleId FROM dbo.Roles WHERE RoleName = 'MD');
DECLARE @MgrRole INT = (SELECT RoleId FROM dbo.Roles WHERE RoleName = 'MANAGER');
DECLARE @SupRole INT = (SELECT RoleId FROM dbo.Roles WHERE RoleName = 'SUPERVISOR');

IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE Username = 'md_admin')
    INSERT INTO dbo.Users (EmployeeId, Username, Email, FullName, PasswordHash, RoleId)
    VALUES ((SELECT EmployeeId FROM dbo.Employees WHERE EmployeeCode='EMP-001'), 'md_admin', 'md@sbmgroup.in', 'S. Balasubramanian (MD)', '$2b$10$jJT21ZR/K7GT39bQa8KwGe6T7TyDHotvC2S2DOH24VaU1Wt5WvKwK', @MdRole);

IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE Username = 'mgr_ops')
    INSERT INTO dbo.Users (EmployeeId, Username, Email, FullName, PasswordHash, RoleId)
    VALUES ((SELECT EmployeeId FROM dbo.Employees WHERE EmployeeCode='EMP-002'), 'mgr_ops', 'manager@sbmgroup.in', 'R. Karthikeyan (Manager)', '$2b$10$u9XboV35yotsuVpMcGii/.Q/Jao3PhcAd7M5MKyHlUCpWwarcO462', @MgrRole);

IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE Username = 'sup_north')
    INSERT INTO dbo.Users (EmployeeId, Username, Email, FullName, PasswordHash, RoleId)
    VALUES ((SELECT EmployeeId FROM dbo.Employees WHERE EmployeeCode='EMP-003'), 'sup_north', 'sup.north@sbmgroup.in', 'M. Murugan (Supervisor North)', '$2b$10$GBsJRiCSMFykpnhTvSTX1OoMpWdqNMXFPztpxZ8eb0y1pzIJR4hmm', @SupRole);

IF NOT EXISTS (SELECT 1 FROM dbo.Users WHERE Username = 'sup_south')
    INSERT INTO dbo.Users (EmployeeId, Username, Email, FullName, PasswordHash, RoleId)
    VALUES ((SELECT EmployeeId FROM dbo.Employees WHERE EmployeeCode='EMP-004'), 'sup_south', 'sup.south@sbmgroup.in', 'K. Selvam (Supervisor South)', '$2b$10$GBsJRiCSMFykpnhTvSTX1OoMpWdqNMXFPztpxZ8eb0y1pzIJR4hmm', @SupRole);
GO

-- 7. SALTPANS (15 Saltpans - within 10-20 initial capacity)
IF NOT EXISTS (SELECT 1 FROM dbo.Saltpans)
BEGIN
    INSERT INTO dbo.Saltpans (PanNumber, PanName, AreaAcres, AreaHectares, PanType, CapacityKL, CurrentWaterLevelCm, CurrentWaterVolKL, Location, Status, OpeningDate, Remarks)
    VALUES
    ('PAN-01', 'Pan 01 - North Intake Condenser', 12.5000, ROUND(12.5000 * 0.404686, 4), 'EVAPORATION', 15000.00, 28.5, 4200.00, 'North Block - Zone A', 'ACTIVE', '2020-01-15', 'Primary seawater condenser'),
    ('PAN-02', 'Pan 02 - North Condenser II', 11.0000, ROUND(11.0000 * 0.404686, 4), 'EVAPORATION', 13500.00, 26.0, 3850.00, 'North Block - Zone A', 'ACTIVE', '2020-01-15', NULL),
    ('PAN-03', 'Pan 03 - North Gypsum Bed', 10.0000, ROUND(10.0000 * 0.404686, 4), 'EVAPORATION', 12000.00, 22.0, 3100.00, 'North Block - Zone B', 'ACTIVE', '2020-01-15', 'High gypsum precipitation zone'),
    ('PAN-04', 'Pan 04 - North Crystallizer A', 8.5000, ROUND(8.5000 * 0.404686, 4), 'CRYSTALLIZER', 9500.00, 18.0, 2200.00, 'North Block - Zone B', 'ACTIVE', '2020-02-01', NULL),
    ('PAN-05', 'Pan 05 - North Crystallizer B', 8.5000, ROUND(8.5000 * 0.404686, 4), 'CRYSTALLIZER', 9500.00, 17.5, 2150.00, 'North Block - Zone B', 'ACTIVE', '2020-02-01', NULL),
    ('PAN-06', 'Pan 06 - Central Feeder I', 14.0000, ROUND(14.0000 * 0.404686, 4), 'EVAPORATION', 17000.00, 30.0, 5100.00, 'Central Block', 'ACTIVE', '2020-03-01', NULL),
    ('PAN-07', 'Pan 07 - Central Feeder II', 13.0000, ROUND(13.0000 * 0.404686, 4), 'EVAPORATION', 16000.00, 27.0, 4400.00, 'Central Block', 'ACTIVE', '2020-03-01', NULL),
    ('PAN-08', 'Pan 08 - Central Crystallizer', 9.0000, ROUND(9.0000 * 0.404686, 4), 'CRYSTALLIZER', 10500.00, 19.0, 2400.00, 'Central Block', 'ACTIVE', '2020-03-10', NULL),
    ('PAN-09', 'Pan 09 - South Condenser I', 12.0000, ROUND(12.0000 * 0.404686, 4), 'EVAPORATION', 14500.00, 29.0, 4300.00, 'South Block - Zone A', 'ACTIVE', '2021-01-20', NULL),
    ('PAN-10', 'Pan 10 - South Condenser II', 11.5000, ROUND(11.5000 * 0.404686, 4), 'EVAPORATION', 14000.00, 25.0, 3900.00, 'South Block - Zone A', 'ACTIVE', '2021-01-20', NULL),
    ('PAN-11', 'Pan 11 - South Gypsum Bed', 10.5000, ROUND(10.5000 * 0.404686, 4), 'EVAPORATION', 12500.00, 21.5, 2950.00, 'South Block - Zone B', 'ACTIVE', '2021-02-10', NULL),
    ('PAN-12', 'Pan 12 - South Crystallizer A', 9.5000, ROUND(9.5000 * 0.404686, 4), 'CRYSTALLIZER', 11000.00, 18.5, 2350.00, 'South Block - Zone B', 'ACTIVE', '2021-02-10', NULL),
    ('PAN-13', 'Pan 13 - South Crystallizer B', 9.5000, ROUND(9.5000 * 0.404686, 4), 'CRYSTALLIZER', 11000.00, 18.0, 2300.00, 'South Block - Zone B', 'ACTIVE', '2021-02-15', NULL),
    ('PAN-14', 'Pan 14 - East Reserve Pan', 15.0000, ROUND(15.0000 * 0.404686, 4), 'COMBINED', 18000.00, 24.0, 4100.00, 'East Extension', 'ACTIVE', '2022-04-01', NULL),
    ('PAN-15', 'Pan 15 - East Bund Maintenance', 10.0000, ROUND(10.0000 * 0.404686, 4), 'EVAPORATION', 12000.00, 10.0, 1100.00, 'East Extension', 'MAINTENANCE', '2022-04-01', 'Bund reinforcement ongoing');
END
GO

-- 8. USER-SALTPAN ASSIGNMENTS
DECLARE @SupNorth INT = (SELECT UserId FROM dbo.Users WHERE Username = 'sup_north');
DECLARE @SupSouth INT = (SELECT UserId FROM dbo.Users WHERE Username = 'sup_south');
DECLARE @MgrUser  INT = (SELECT UserId FROM dbo.Users WHERE Username = 'mgr_ops');
DECLARE @MdUser   INT = (SELECT UserId FROM dbo.Users WHERE Username = 'md_admin');

INSERT INTO dbo.UserSaltpanAssignments (UserId, SaltpanId, AssignedBy)
SELECT @SupNorth, SaltpanId, @MdUser FROM dbo.Saltpans WHERE PanNumber IN ('PAN-01','PAN-02','PAN-03','PAN-04','PAN-05','PAN-06','PAN-07','PAN-08')
  AND NOT EXISTS (SELECT 1 FROM dbo.UserSaltpanAssignments a WHERE a.UserId = @SupNorth AND a.SaltpanId = dbo.Saltpans.SaltpanId);

INSERT INTO dbo.UserSaltpanAssignments (UserId, SaltpanId, AssignedBy)
SELECT @SupSouth, SaltpanId, @MdUser FROM dbo.Saltpans WHERE PanNumber IN ('PAN-09','PAN-10','PAN-11','PAN-12','PAN-13','PAN-14','PAN-15')
  AND NOT EXISTS (SELECT 1 FROM dbo.UserSaltpanAssignments a WHERE a.UserId = @SupSouth AND a.SaltpanId = dbo.Saltpans.SaltpanId);

INSERT INTO dbo.UserSaltpanAssignments (UserId, SaltpanId, AssignedBy)
SELECT @MgrUser, SaltpanId, @MdUser FROM dbo.Saltpans
  WHERE NOT EXISTS (SELECT 1 FROM dbo.UserSaltpanAssignments a WHERE a.UserId = @MgrUser AND a.SaltpanId = dbo.Saltpans.SaltpanId);
GO

-- 9. RESERVOIRS & CRYSTALLIZERS
IF NOT EXISTS (SELECT 1 FROM dbo.Reservoirs)
BEGIN
    INSERT INTO dbo.Reservoirs (ReservoirCode, ReservoirName, CapacityKL, CurrentWaterLevelCm, CurrentVolumeKL, Location, Status)
    VALUES
    ('RES-01', 'Main Tidal Seawater Reservoir', 85000.00, 165.00, 58000.00, 'North Tidal Creek Gate', 'ACTIVE'),
    ('RES-02', 'South Secondary Storage Reservoir', 50000.00, 140.00, 34500.00, 'South Intake Channel', 'ACTIVE');
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.Crystallizers)
BEGIN
    INSERT INTO dbo.Crystallizers (CrystallizerCode, SaltpanId, Name, AreaAcres, AreaHectares, CapacityMT, Status)
    SELECT 'CRY-01', SaltpanId, 'North Crystallizer Bed 1', 4.25, ROUND(4.25*0.404686,4), 450.00, 'ACTIVE' FROM dbo.Saltpans WHERE PanNumber='PAN-04'
    UNION ALL
    SELECT 'CRY-02', SaltpanId, 'North Crystallizer Bed 2', 4.25, ROUND(4.25*0.404686,4), 450.00, 'ACTIVE' FROM dbo.Saltpans WHERE PanNumber='PAN-05'
    UNION ALL
    SELECT 'CRY-03', SaltpanId, 'Central Crystallizer Bed', 6.50, ROUND(6.50*0.404686,4), 650.00, 'ACTIVE' FROM dbo.Saltpans WHERE PanNumber='PAN-08'
    UNION ALL
    SELECT 'CRY-04', SaltpanId, 'South Crystallizer Bed 1', 5.00, ROUND(5.00*0.404686,4), 520.00, 'ACTIVE' FROM dbo.Saltpans WHERE PanNumber='PAN-12'
    UNION ALL
    SELECT 'CRY-05', SaltpanId, 'South Crystallizer Bed 2', 5.00, ROUND(5.00*0.404686,4), 520.00, 'ACTIVE' FROM dbo.Saltpans WHERE PanNumber='PAN-13';
END
GO

-- 10. EQUIPMENT MASTER
IF NOT EXISTS (SELECT 1 FROM dbo.Equipment)
BEGIN
    INSERT INTO dbo.Equipment (EquipmentCode, EquipmentType, EquipmentName, SaltpanId, ReservoirId, Location, InstallationDate, Status)
    VALUES
    ('EQ-PMP-01', 'PUMP', 'Kirloskar 40HP Centrifugal Pump #1', NULL, (SELECT ReservoirId FROM dbo.Reservoirs WHERE ReservoirCode='RES-01'), 'Main Creek Intake', '2021-03-12', 'WORKING'),
    ('EQ-PMP-02', 'PUMP', 'Kirloskar 40HP Centrifugal Pump #2', (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-01'), NULL, 'North Block Pump House', '2021-03-12', 'WORKING'),
    ('EQ-PMP-03', 'PUMP', 'Submersible Brine Pump #3', (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-09'), NULL, 'South Block Pump House', '2022-05-18', 'WORKING'),
    ('EQ-MTR-01', 'MOTOR', 'ABB 30kW Induction Motor #1', NULL, (SELECT ReservoirId FROM dbo.Reservoirs WHERE ReservoirCode='RES-01'), 'Main Creek Intake', '2021-03-12', 'WORKING'),
    ('EQ-MTR-02', 'MOTOR', 'Siemens 25kW Brine Motor #2', (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-06'), NULL, 'Central Transfer Station', '2022-01-10', 'UNDER_MAINTENANCE'),
    ('EQ-PIP-01', 'PIPELINE', 'HDPE 250mm Main Feeder Line', (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-01'), NULL, 'North Block Line', '2020-02-01', 'WORKING'),
    ('EQ-PIP-02', 'PIPELINE', 'HDPE 200mm South Distribution Line', (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-09'), NULL, 'South Block Line', '2021-02-15', 'WORKING'),
    ('EQ-VLV-01', 'VALVE', 'Sluice Gate Valve V1', NULL, (SELECT ReservoirId FROM dbo.Reservoirs WHERE ReservoirCode='RES-01'), 'Reservoir Outlet', '2020-01-20', 'WORKING'),
    ('EQ-VLV-02', 'VALVE', 'Butterfly Brine Control Valve V2', (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-04'), NULL, 'North Crystallizer Inlet', '2021-07-05', 'WORKING'),
    ('EQ-OTH-01', 'OTHER', 'Diesel Standby Generator 62.5 kVA', NULL, (SELECT ReservoirId FROM dbo.Reservoirs WHERE ReservoirCode='RES-02'), 'South Power Shed', '2022-08-01', 'WORKING');
END
GO

-- 11. CUSTOMERS & VEHICLES
IF NOT EXISTS (SELECT 1 FROM dbo.Customers)
BEGIN
    INSERT INTO dbo.Customers (CustomerCode, CustomerName, ContactPerson, Phone, Address, Location)
    VALUES
    ('CUST-01', 'Tuticorin Alkali Chemicals Ltd', 'R. Sundaram', '9842211001', 'Harbour Express Road, SIPCOT', 'Thoothukudi'),
    ('CUST-02', 'Southern Soda Ash & Chemicals', 'K. Venkat', '9842211002', 'Industrial Estate Phase II', 'Chennai'),
    ('CUST-03', 'Coromandel Cement Works', 'M. Natarajan', '9842211003', 'Cement Plant Road', 'Ariyalur'),
    ('CUST-04', 'Kaveri Agro & Gypsum Traders', 'S. Palani', '9842211004', 'Trichy Main Road', 'Tiruchirappalli'),
    ('CUST-05', 'Bharath Refined Salt Co.', 'P. Ganesh', '9842211005', 'Salt Market Complex', 'Madurai');
END
GO

IF NOT EXISTS (SELECT 1 FROM dbo.Vehicles)
BEGIN
    INSERT INTO dbo.Vehicles (VehicleNumber, VehicleType, DriverName, DriverPhone, CapacityMT, TransporterName)
    VALUES
    ('TN-69-AB-4412', 'Tipper Lorry (12 Wheeler)', 'Murugesan', '9789012301', 28.00, 'SBM Logistics'),
    ('TN-69-CD-8821', 'Taurus Truck (10 Wheeler)', 'Arjunan', '9789012302', 22.00, 'Sri Vel Transport'),
    ('TN-69-EF-1904', 'Trailer Bulk Carrier', 'Sivakumar', '9789012303', 35.00, 'Coastal Freight'),
    ('TN-72-GH-5530', 'Tipper Lorry', 'Karthik', '9789012304', 25.00, 'SBM Logistics'),
    ('TN-69-JK-7102', 'Medium Goods Carrier', 'Balu', '9789012305', 16.00, 'Southern Roadways');
END
GO

-- 12. STOCK REGISTER INITIALIZATION
DECLARE @SaltProdId INT = (SELECT ProductId FROM dbo.Products WHERE ProductCode='PROD-SALT');
DECLARE @GypProdId  INT = (SELECT ProductId FROM dbo.Products WHERE ProductCode='PROD-GYP');
DECLARE @BitProdId  INT = (SELECT ProductId FROM dbo.Products WHERE ProductCode='PROD-BIT');
DECLARE @MdU        INT = (SELECT UserId FROM dbo.Users WHERE Username='md_admin');

IF NOT EXISTS (SELECT 1 FROM dbo.StockRegister WHERE SaltpanId IS NULL)
BEGIN
    INSERT INTO dbo.StockRegister (ProductId, SaltpanId, OpeningStockMT, ProductionReceiptsMT, PurchaseReceiptsMT, DispatchOutMT, ApprovedAdjustmentsMT, ClosingStockMT, UpdatedBy)
    VALUES
    (@SaltProdId, NULL, 420.000, 145.500, 0.000, 72.000, 0.000, 493.500, @MdU),
    (@GypProdId,  NULL, 115.000,  38.250, 0.000, 22.000, 0.000, 131.250, @MdU),
    (@BitProdId,  NULL,  45.000,   0.000, 0.000,  0.000, 0.000,  45.000, @MdU);

    INSERT INTO dbo.StockTransactions (ProductId, SaltpanId, TransactionType, QuantityMT, BalanceBeforeMT, BalanceAfterMT, ReferenceType, Reason, CreatedBy, ApprovedBy)
    VALUES
    (@SaltProdId, NULL, 'OPENING', 420.000, 0.000, 420.000, 'SEED', 'Opening Salt Stock Register', @MdU, @MdU),
    (@GypProdId,  NULL, 'OPENING', 115.000, 0.000, 115.000, 'SEED', 'Opening Gypsum Stock Register', @MdU, @MdU),
    (@BitProdId,  NULL, 'OPENING',  45.000, 0.000,  45.000, 'SEED', 'Opening Bittern Stock Register', @MdU, @MdU);
END
GO

-- 13. PRODUCTION TARGETS FOR CURRENT MONTH
DECLARE @CurYear  INT = YEAR(GETDATE());
DECLARE @CurMonth INT = MONTH(GETDATE());
DECLARE @SaltId   INT = (SELECT ProductId FROM dbo.Products WHERE ProductCode='PROD-SALT');
DECLARE @GypId    INT = (SELECT ProductId FROM dbo.Products WHERE ProductCode='PROD-GYP');
DECLARE @MgrU     INT = (SELECT UserId FROM dbo.Users WHERE Username='mgr_ops');

IF NOT EXISTS (SELECT 1 FROM dbo.ProductionTargets WHERE TargetYear = @CurYear AND TargetMonth = @CurMonth)
BEGIN
    INSERT INTO dbo.ProductionTargets (TargetYear, TargetMonth, SaltpanId, ProductId, TargetQuantityMT, SetBy, Remarks)
    SELECT @CurYear, @CurMonth, SaltpanId, @SaltId,
           CASE WHEN PanType = 'CRYSTALLIZER' THEN 120.000 ELSE 40.000 END,
           @MgrU, 'Monthly Salt Target'
    FROM dbo.Saltpans WHERE IsActive = 1 AND Status = 'ACTIVE';

    INSERT INTO dbo.ProductionTargets (TargetYear, TargetMonth, SaltpanId, ProductId, TargetQuantityMT, SetBy, Remarks)
    SELECT @CurYear, @CurMonth, SaltpanId, @GypId, 18.000, @MgrU, 'Monthly Gypsum Target'
    FROM dbo.Saltpans WHERE PanNumber IN ('PAN-03','PAN-04','PAN-05','PAN-08','PAN-11','PAN-12','PAN-13');
END
GO

-- 14. SAMPLE OPERATIONAL RECORDS (Last 5 days up to yesterday/today) so charts & tables show real DB history
DECLARE @Today DATE = CAST(GETDATE() AS DATE);
DECLARE @Yest  DATE = DATEADD(DAY, -1, @Today);
DECLARE @Day2  DATE = DATEADD(DAY, -2, @Today);
DECLARE @Day3  DATE = DATEADD(DAY, -3, @Today);

DECLARE @SupN  INT = (SELECT UserId FROM dbo.Users WHERE Username='sup_north');
DECLARE @SupS  INT = (SELECT UserId FROM dbo.Users WHERE Username='sup_south');
DECLARE @Mgr   INT = (SELECT UserId FROM dbo.Users WHERE Username='mgr_ops');
DECLARE @Pan1  INT = (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-01');
DECLARE @Pan3  INT = (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-03');
DECLARE @Pan4  INT = (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-04');
DECLARE @Pan5  INT = (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-05');
DECLARE @Pan6  INT = (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-06');
DECLARE @Pan12 INT = (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-12');
DECLARE @Cry1  INT = (SELECT CrystallizerId FROM dbo.Crystallizers WHERE CrystallizerCode='CRY-01');
DECLARE @Cry4  INT = (SELECT CrystallizerId FROM dbo.Crystallizers WHERE CrystallizerCode='CRY-04');
DECLARE @Res1  INT = (SELECT ReservoirId FROM dbo.Reservoirs WHERE ReservoirCode='RES-01');
DECLARE @SaltP INT = (SELECT ProductId FROM dbo.Products WHERE ProductCode='PROD-SALT');
DECLARE @GypP  INT = (SELECT ProductId FROM dbo.Products WHERE ProductCode='PROD-GYP');

IF NOT EXISTS (SELECT 1 FROM dbo.DailyEntries)
BEGIN
    INSERT INTO dbo.DailyEntries (EntryDate, SaltpanId, Shift, SupervisorId, PansInOperation, RawSeawaterReceivedKL, WaterLevelCm, BrineDensityBe, GypsumFormationObserved, GypsumFormationRemarks, SaltProductionMT, GypsumCollectedMT, WeatherCondition, RainfallMm, TomorrowsPlan, Status, SubmittedAt, VerifiedBy, VerifiedAt, ApprovedBy, ApprovedAt, IsDailyClosed, DailyClosedAt, DailyClosedBy)
    VALUES
    (@Day3, @Pan4,  'DAY', @SupN, 1, 250.00, 18.5, 25.40, 1, 'Moderate crystal layer', 42.500, 8.200, 'Sunny & Windy', 0.00, 'Continue harvesting east bed', 'APPROVED', DATEADD(HOUR,-70,SYSUTCDATETIME()), @Mgr, DATEADD(HOUR,-68,SYSUTCDATETIME()), @Mgr, DATEADD(HOUR,-68,SYSUTCDATETIME()), 1, DATEADD(HOUR,-68,SYSUTCDATETIME()), @Mgr),
    (@Day2, @Pan4,  'DAY', @SupN, 1, 210.00, 18.0, 25.80, 1, 'Good crystallization',     46.000, 9.500, 'Clear Sky',     0.00, 'Pump fresh brine to PAN-05', 'APPROVED', DATEADD(HOUR,-46,SYSUTCDATETIME()), @Mgr, DATEADD(HOUR,-44,SYSUTCDATETIME()), @Mgr, DATEADD(HOUR,-44,SYSUTCDATETIME()), 1, DATEADD(HOUR,-44,SYSUTCDATETIME()), @Mgr),
    (@Yest, @Pan12, 'DAY', @SupS, 1, 300.00, 19.0, 26.10, 1, 'Thick gypsum crust',     57.000, 11.550, 'Sunny',        0.00, 'Schedule dispatch loading', 'APPROVED', DATEADD(HOUR,-22,SYSUTCDATETIME()), @Mgr, DATEADD(HOUR,-20,SYSUTCDATETIME()), @Mgr, DATEADD(HOUR,-20,SYSUTCDATETIME()), 1, DATEADD(HOUR,-20,SYSUTCDATETIME()), @Mgr),
    (@Today,@Pan5,  'DAY', @SupN, 1, 180.00, 17.5, 25.50, 1, 'Ready for raking',       38.000, 9.000, 'Sunny',         0.00, 'Harvest remaining heap', 'SUBMITTED', SYSUTCDATETIME(), NULL, NULL, NULL, NULL, 0, NULL, NULL);

    -- Matching Salt Production records
    INSERT INTO dbo.SaltProduction (ProductionDate, SaltpanId, CrystallizerId, ProductId, ProductionQuantityMT, HarvestedQuantityMT, QualityGrade, TargetQuantityMT, RecordedBy, Remarks, Status)
    VALUES
    (@Day3,  @Pan4,  @Cry1, @SaltP, 42.500, 40.000, 'Grade-A Industrial', 45.000, @SupN, 'Regular harvest', 'APPROVED'),
    (@Day2,  @Pan4,  @Cry1, @SaltP, 46.000, 46.000, 'Grade-A Industrial', 45.000, @SupN, 'Full harvest completed', 'APPROVED'),
    (@Yest,  @Pan12, @Cry4, @SaltP, 57.000, 55.000, 'Grade-A Industrial', 50.000, @SupS, 'High yield south bed', 'APPROVED'),
    (@Today, @Pan5,  NULL,  @SaltP, 38.000, 35.000, 'Grade-A Industrial', 40.000, @SupN, 'Pending manager review', 'SUBMITTED');

    -- Matching Gypsum Entries
    INSERT INTO dbo.GypsumEntries (EntryDate, SaltpanId, CrystallizerId, CollectionArea, FormationQuantityMT, CollectedQuantityMT, QualityGrade, RecordedBy, Remarks, Status)
    VALUES
    (@Day3,  @Pan3,  NULL,  'Pan 03 Gypsum Bed', 9.000,  8.200, 'Commercial-85%', @SupN, 'Collected along north bund', 'APPROVED'),
    (@Day2,  @Pan4,  @Cry1, 'North Crystallizer', 10.000, 9.500, 'Commercial-85%', @SupN, 'Clean recovery', 'APPROVED'),
    (@Yest,  @Pan12, @Cry4, 'Common Gypsum Yard', 12.000, 11.550,'Commercial-88%', @SupS, 'Stacked at yard', 'APPROVED'),
    (@Today, @Pan5,  NULL,  'Pan 05 Perimeter',  9.500,  9.000, 'Commercial-85%', @SupN, 'Awaiting verification', 'SUBMITTED');

    -- Brine Density & Water Level Pan Readings
    INSERT INTO dbo.PanReadings (ReadingDate, SaltpanId, ReadingTime, SessionType, MorningDensityBe, EveningDensityBe, DensityBe, WaterLevelCm, TemperatureC, WeatherCondition, IsAbnormal, RecordedBy, Status)
    VALUES
    (@Day3,  @Pan1, '07:30:00', 'MORNING', 6.50,  NULL,  6.50, 29.0, 29.5, 'Sunny', 0, @SupN, 'APPROVED'),
    (@Day3,  @Pan4, '07:45:00', 'MORNING', 25.10, 25.60, 25.40, 18.5, 33.0, 'Sunny', 0, @SupN, 'APPROVED'),
    (@Day2,  @Pan4, '07:30:00', 'MORNING', 25.50, 26.00, 25.80, 18.0, 34.0, 'Clear', 0, @SupN, 'APPROVED'),
    (@Yest,  @Pan12,'08:00:00', 'MORNING', 25.90, 26.30, 26.10, 19.0, 34.5, 'Sunny', 0, @SupS, 'APPROVED'),
    (@Today, @Pan5, '07:30:00', 'MORNING', 25.50, NULL,  25.50, 17.5, 33.2, 'Sunny', 0, @SupN, 'SUBMITTED');

    -- Reservoir Intake & Transfers
    INSERT INTO dbo.DailyWaterEntries (EntryDate, ReservoirId, SaltpanId, OpeningBalanceKL, IntakeKL, OutflowKL, LossKL, ClosingBalanceKL, WaterLevelCm, RecordedBy, Remarks, Status)
    VALUES
    (@Day2, @Res1, NULL, 57500.00, 1200.00, 700.00, 50.00, 57950.00, 165.00, @SupN, 'High tide intake', 'APPROVED'),
    (@Yest, NULL, @Pan1, 3950.00,  450.00,  200.00, 25.00, 4175.00,  28.50,  @SupN, 'Received from RES-01', 'APPROVED');

    INSERT INTO dbo.WaterTransfers (TransferDateTime, SourceType, SourceReservoirId, SourceSaltpanId, DestinationSaltpanId, TransferQuantityKL, LossKL, WaterLevelAfterCm, RecordedBy, Remarks, Status)
    VALUES
    (DATEADD(HOUR,-40,SYSUTCDATETIME()), 'RESERVOIR', @Res1, NULL, @Pan1, 450.00, 10.00, 28.50, @SupN, 'Tidal pump intake to Pan 01', 'APPROVED'),
    (DATEADD(HOUR,-18,SYSUTCDATETIME()), 'SALTPAN',   NULL, @Pan1, @Pan4, 200.00, 5.00, 19.50, @SupN, 'Brine transfer Pan 01 -> Pan 04', 'APPROVED');

    -- Expenses
    DECLARE @CatFuel INT = (SELECT CategoryId FROM dbo.ExpenseCategories WHERE CategoryCode='FUEL');
    DECLARE @CatElec INT = (SELECT CategoryId FROM dbo.ExpenseCategories WHERE CategoryCode='ELECTRICITY');
    DECLARE @CatLab  INT = (SELECT CategoryId FROM dbo.ExpenseCategories WHERE CategoryCode='LABOUR');
    DECLARE @CatMnt  INT = (SELECT CategoryId FROM dbo.ExpenseCategories WHERE CategoryCode='MAINTENANCE');

    INSERT INTO dbo.ExpenseRegister (ExpenseNumber, ExpenseDate, CategoryId, SaltpanId, Description, Amount, PaymentMethod, ReferenceNumber, VendorName, EnteredBy, ApprovedBy, ApprovedAt, Status)
    VALUES
    ('EXP-2026-0001', @Day3, @CatElec, NULL,  'Main Pump Station Electricity Charge', 18500.00, 'BANK_TRANSFER', 'UTR882910', 'TANGEDCO', @Mgr, @Mgr, SYSUTCDATETIME(), 'APPROVED'),
    ('EXP-2026-0002', @Day2, @CatFuel, @Pan1, 'Diesel for Reservoir Standby Pump',    9400.00,  'CASH',          'BILL-412',  'IndianOil Coastal', @SupN, @Mgr, SYSUTCDATETIME(), 'APPROVED'),
    ('EXP-2026-0003', @Yest, @CatLab,  @Pan12,'Contract Harvesting Labour Settlement', 14200.00, 'BANK_TRANSFER', 'UTR883044', 'South Labour Gang', @SupS, @Mgr, SYSUTCDATETIME(), 'APPROVED'),
    ('EXP-2026-0004', @Today,@CatMnt,  @Pan6, 'Motor Rewinding & Bearing Service',    6800.00,  'UPI',           'UPI901234', 'Balaji Electricals', @Mgr, @Mgr, SYSUTCDATETIME(), 'APPROVED');

    -- Dispatch sample
    INSERT INTO dbo.DispatchRegister (DispatchNumber, DispatchDate, ProductId, SaltpanId, CustomerId, VehicleId, VehicleNumber, DriverName, DriverPhone, WeighmentSlipNo, GrossWeightMT, TareWeightMT, QuantityMT, RatePerMT, TotalAmount, DeliveryStatus, Remarks, CreatedBy, ApprovedBy)
    VALUES
    ('DSP-2026-0001', @Day2, @SaltP, NULL, (SELECT CustomerId FROM dbo.Customers WHERE CustomerCode='CUST-01'), (SELECT VehicleId FROM dbo.Vehicles WHERE VehicleNumber='TN-69-AB-4412'), 'TN-69-AB-4412', 'Murugesan', '9789012301', 'WB-1041', 38.500, 10.500, 28.000, 1850.00, 51800.00, 'DELIVERED', 'Industrial grade bulk', @Mgr, @Mgr),
    ('DSP-2026-0002', @Yest, @SaltP, NULL, (SELECT CustomerId FROM dbo.Customers WHERE CustomerCode='CUST-02'), (SELECT VehicleId FROM dbo.Vehicles WHERE VehicleNumber='TN-69-CD-8821'), 'TN-69-CD-8821', 'Arjunan',   '9789012302', 'WB-1042', 54.000, 10.000, 44.000, 1900.00, 83600.00, 'DELIVERED', 'Two trip load', @Mgr, @Mgr),
    ('DSP-2026-0003', @Yest, @GypP,  NULL, (SELECT CustomerId FROM dbo.Customers WHERE CustomerCode='CUST-03'), (SELECT VehicleId FROM dbo.Vehicles WHERE VehicleNumber='TN-72-GH-5530'), 'TN-72-GH-5530', 'Karthik',   '9789012304', 'WB-1043', 32.000, 10.000, 22.000, 1150.00, 25300.00, 'IN_TRANSIT', 'Cement plant gypsum', @Mgr, @Mgr);

    -- Pending Approval & Notification for the SUBMITTED Today entry
    DECLARE @SubDailyId INT = (SELECT DailyEntryId FROM dbo.DailyEntries WHERE EntryDate = @Today AND SaltpanId = @Pan5);
    INSERT INTO dbo.Approvals (ModuleName, RecordId, DailyEntryId, SaltpanId, SubmittedBy, AssignedManagerId, CurrentStatus)
    VALUES ('DailyEntries', @SubDailyId, @SubDailyId, @Pan5, @SupN, @Mgr, 'SUBMITTED');

    INSERT INTO dbo.Notifications (UserId, RoleTarget, Title, Message, NotificationType, RelatedModule, RelatedRecordId)
    VALUES (@Mgr, 'MANAGER', 'New Daily Report Submitted', 'Supervisor M. Murugan submitted daily report for PAN-05 (' + CONVERT(VARCHAR(10), @Today, 120) + ').', 'PENDING_VERIFICATION', 'DailyEntries', @SubDailyId);

    -- Maintenance log for Motor #2
    INSERT INTO dbo.MaintenanceLogs (EquipmentId, SaltpanId, MaintenanceType, RequestDate, IssueDescription, AssignedTechnician, RepairCost, DowntimeHours, Status, ReportedBy)
    VALUES ((SELECT EquipmentId FROM dbo.Equipment WHERE EquipmentCode='EQ-MTR-02'), (SELECT SaltpanId FROM dbo.Saltpans WHERE PanNumber='PAN-06'), 'CORRECTIVE', @Yest, 'Bearing vibration and overheating noticed during transfer', 'Balaji Electricals', 6800.00, 6.50, 'IN_PROGRESS', @SupN);
END
GO

PRINT 'SBM_SALTPAN_ERP seed completed successfully.';
GO
