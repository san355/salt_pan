-- ============================================================================
-- SBM SALTPAN ERP - Stored Procedures (Microsoft SQL Server 2022)
-- Database: SBM_SALTPAN_ERP
-- ============================================================================

USE [SBM_SALTPAN_ERP];
GO

-- 1. Production & Target Achievement Summary
CREATE OR ALTER PROCEDURE dbo.sp_GetProductionSummary
    @StartDate DATE,
    @EndDate   DATE,
    @SaltpanId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @TargetYear INT = YEAR(@EndDate);
    DECLARE @TargetMonth INT = MONTH(@EndDate);

    SELECT
        s.SaltpanId,
        s.PanNumber,
        s.PanName,
        s.AreaAcres,
        s.AreaHectares,
        ISNULL(spAgg.SaltProducedMT, 0) AS SaltProducedMT,
        ISNULL(spAgg.SaltHarvestedMT, 0) AS SaltHarvestedMT,
        ISNULL(gyAgg.GypsumFormedMT, 0) AS GypsumFormedMT,
        ISNULL(gyAgg.GypsumCollectedMT, 0) AS GypsumCollectedMT,
        ISNULL(pt.TargetQuantityMT, 0) AS MonthlySaltTargetMT,
        CASE
            WHEN ISNULL(pt.TargetQuantityMT, 0) > 0
            THEN CAST((ISNULL(spAgg.SaltProducedMT, 0) / pt.TargetQuantityMT) * 100.0 AS DECIMAL(8,2))
            ELSE CAST(0.00 AS DECIMAL(8,2))
        END AS TargetAchievementPct
    FROM dbo.Saltpans s
    LEFT JOIN (
        SELECT
            SaltpanId,
            SUM(ProductionQuantityMT) AS SaltProducedMT,
            SUM(HarvestedQuantityMT) AS SaltHarvestedMT
        FROM dbo.SaltProduction
        WHERE ProductionDate BETWEEN @StartDate AND @EndDate
          AND Status <> 'REJECTED'
        GROUP BY SaltpanId
    ) spAgg ON spAgg.SaltpanId = s.SaltpanId
    LEFT JOIN (
        SELECT
            SaltpanId,
            SUM(FormationQuantityMT) AS GypsumFormedMT,
            SUM(CollectedQuantityMT) AS GypsumCollectedMT
        FROM dbo.GypsumEntries
        WHERE EntryDate BETWEEN @StartDate AND @EndDate
          AND Status <> 'REJECTED'
        GROUP BY SaltpanId
    ) gyAgg ON gyAgg.SaltpanId = s.SaltpanId
    LEFT JOIN (
        SELECT pt1.SaltpanId, SUM(pt1.TargetQuantityMT) AS TargetQuantityMT
        FROM dbo.ProductionTargets pt1
        INNER JOIN dbo.Products pr ON pr.ProductId = pt1.ProductId AND pr.Category = 'SALT'
        WHERE pt1.TargetYear = @TargetYear AND pt1.TargetMonth = @TargetMonth AND pt1.IsActive = 1
        GROUP BY pt1.SaltpanId
    ) pt ON pt.SaltpanId = s.SaltpanId
    WHERE s.IsActive = 1
      AND (@SaltpanId IS NULL OR s.SaltpanId = @SaltpanId)
    ORDER BY s.PanNumber;
END;
GO

-- 2. Water Balance Summary (Reservoir & Saltpan)
CREATE OR ALTER PROCEDURE dbo.sp_GetWaterBalanceSummary
    @StartDate DATE,
    @EndDate   DATE,
    @SaltpanId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    -- Pan-wise Water Balance: Opening + Received - TransferredOut - Losses
    SELECT
        s.SaltpanId,
        s.PanNumber,
        s.PanName,
        s.CapacityKL,
        s.CurrentWaterLevelCm,
        s.CurrentWaterVolKL,
        ISNULL(we.OpeningKL, 0) AS OpeningBalanceKL,
        ISNULL(we.IntakeKL, 0) + ISNULL(wtIn.ReceivedKL, 0) AS TotalReceivedKL,
        ISNULL(we.OutflowKL, 0) + ISNULL(wtOut.TransferredOutKL, 0) AS TotalTransferredOutKL,
        ISNULL(we.LossKL, 0) + ISNULL(wtOut.TransferLossKL, 0) AS TotalLossKL,
        (ISNULL(we.OpeningKL, 0) + ISNULL(we.IntakeKL, 0) + ISNULL(wtIn.ReceivedKL, 0)
         - ISNULL(we.OutflowKL, 0) - ISNULL(wtOut.TransferredOutKL, 0)
         - ISNULL(we.LossKL, 0) - ISNULL(wtOut.TransferLossKL, 0)) AS CalculatedClosingBalanceKL
    FROM dbo.Saltpans s
    LEFT JOIN (
        SELECT
            SaltpanId,
            MIN(OpeningBalanceKL) AS OpeningKL,
            SUM(IntakeKL) AS IntakeKL,
            SUM(OutflowKL) AS OutflowKL,
            SUM(LossKL) AS LossKL
        FROM dbo.DailyWaterEntries
        WHERE EntryDate BETWEEN @StartDate AND @EndDate AND SaltpanId IS NOT NULL AND Status <> 'REJECTED'
        GROUP BY SaltpanId
    ) we ON we.SaltpanId = s.SaltpanId
    LEFT JOIN (
        SELECT DestinationSaltpanId AS SaltpanId, SUM(TransferQuantityKL) AS ReceivedKL
        FROM dbo.WaterTransfers
        WHERE CAST(TransferDateTime AS DATE) BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'
        GROUP BY DestinationSaltpanId
    ) wtIn ON wtIn.SaltpanId = s.SaltpanId
    LEFT JOIN (
        SELECT SourceSaltpanId AS SaltpanId, SUM(TransferQuantityKL) AS TransferredOutKL, SUM(LossKL) AS TransferLossKL
        FROM dbo.WaterTransfers
        WHERE CAST(TransferDateTime AS DATE) BETWEEN @StartDate AND @EndDate AND SourceSaltpanId IS NOT NULL AND Status <> 'REJECTED'
        GROUP BY SourceSaltpanId
    ) wtOut ON wtOut.SaltpanId = s.SaltpanId
    WHERE s.IsActive = 1
      AND (@SaltpanId IS NULL OR s.SaltpanId = @SaltpanId)
    ORDER BY s.PanNumber;
END;
GO

-- 3. Production Cost per MT Calculation (Handles zero production safely)
CREATE OR ALTER PROCEDURE dbo.sp_GetProductionCostPerMT
    @StartDate DATE,
    @EndDate   DATE,
    @SaltpanId INT = NULL
AS
BEGIN
    SET NOCOUNT ON;

    DECLARE @TotalProductionExpenses DECIMAL(16,2) = 0;
    DECLARE @TotalLabourExpense DECIMAL(16,2) = 0;
    DECLARE @TotalSaltMT DECIMAL(14,3) = 0;
    DECLARE @TotalGypsumMT DECIMAL(14,3) = 0;

    SELECT @TotalProductionExpenses = ISNULL(SUM(er.Amount), 0)
    FROM dbo.ExpenseRegister er
    INNER JOIN dbo.ExpenseCategories ec ON ec.CategoryId = er.CategoryId
    WHERE er.ExpenseDate BETWEEN @StartDate AND @EndDate
      AND er.Status <> 'REJECTED'
      AND ec.IsProductionExpense = 1
      AND (@SaltpanId IS NULL OR er.SaltpanId = @SaltpanId);

    SELECT @TotalLabourExpense = ISNULL(SUM(CalculatedWage), 0)
    FROM dbo.LabourAttendance
    WHERE AttendanceDate BETWEEN @StartDate AND @EndDate
      AND Status <> 'REJECTED'
      AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId);

    SELECT @TotalSaltMT = ISNULL(SUM(ProductionQuantityMT), 0)
    FROM dbo.SaltProduction
    WHERE ProductionDate BETWEEN @StartDate AND @EndDate
      AND Status <> 'REJECTED'
      AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId);

    SELECT @TotalGypsumMT = ISNULL(SUM(CollectedQuantityMT), 0)
    FROM dbo.GypsumEntries
    WHERE EntryDate BETWEEN @StartDate AND @EndDate
      AND Status <> 'REJECTED'
      AND (@SaltpanId IS NULL OR SaltpanId = @SaltpanId);

    SELECT
        @TotalProductionExpenses AS OperatingProductionExpenses,
        @TotalLabourExpense AS AttendanceLabourWageTotal,
        @TotalSaltMT AS TotalSaltProductionMT,
        @TotalGypsumMT AS TotalGypsumCollectedMT,
        CASE
            WHEN @TotalSaltMT > 0
            THEN CAST(@TotalProductionExpenses / @TotalSaltMT AS DECIMAL(14,2))
            ELSE CAST(0.00 AS DECIMAL(14,2))
        END AS CostPerMTSaltOnly,
        CASE
            WHEN (@TotalSaltMT + @TotalGypsumMT) > 0
            THEN CAST(@TotalProductionExpenses / (@TotalSaltMT + @TotalGypsumMT) AS DECIMAL(14,2))
            ELSE CAST(0.00 AS DECIMAL(14,2))
        END AS CostPerMTCombined;
END;
GO

PRINT 'Stored procedures created/updated successfully.';
GO
