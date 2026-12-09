-- ============================================================================
-- SBM SALTPAN ERP - Database Initialization Script (Microsoft SQL Server 2022)
-- Target Instance: DESKTOP-98AV7CI\SQLSERVER2022
-- Database Name:   SBM_SALTPAN_ERP
-- Execute in SSMS or via sqlcmd:
--   sqlcmd -S "DESKTOP-98AV7CI\SQLSERVER2022" -E -i database\init.sql
-- ============================================================================

IF NOT EXISTS (SELECT name FROM sys.databases WHERE name = N'SBM_SALTPAN_ERP')
BEGIN
    CREATE DATABASE [SBM_SALTPAN_ERP];
    PRINT 'Database SBM_SALTPAN_ERP created successfully.';
END
ELSE
BEGIN
    PRINT 'Database SBM_SALTPAN_ERP already exists.';
END
GO

ALTER DATABASE [SBM_SALTPAN_ERP] SET RECOVERY SIMPLE;
GO
ALTER DATABASE [SBM_SALTPAN_ERP] SET READ_COMMITTED_SNAPSHOT ON;
GO
PRINT 'Database SBM_SALTPAN_ERP initialized.';
GO
