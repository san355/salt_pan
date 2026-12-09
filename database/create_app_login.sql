-- ============================================================================
-- SBM SALTPAN ERP - SQL Server Authentication Setup Template
-- Run in SSMS as sysadmin if you want to connect via SQL Auth (tedious driver)
-- instead of Windows Authentication. Replace <STRONG_PASSWORD> before running!
-- Also ensure TCP/IP is enabled in SQL Server Configuration Manager (port 1433).
-- ============================================================================

USE [master];
GO

IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'sbm_erp_app')
BEGIN
    CREATE LOGIN [sbm_erp_app] WITH PASSWORD = N'<REPLACE_WITH_STRONG_PASSWORD>',
        DEFAULT_DATABASE = [SBM_SALTPAN_ERP],
        CHECK_EXPIRATION = OFF,
        CHECK_POLICY = ON;
END
GO

USE [SBM_SALTPAN_ERP];
GO

IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'sbm_erp_app')
BEGIN
    CREATE USER [sbm_erp_app] FOR LOGIN [sbm_erp_app];
END
GO

ALTER ROLE [db_datareader] ADD MEMBER [sbm_erp_app];
ALTER ROLE [db_datawriter] ADD MEMBER [sbm_erp_app];
GRANT EXECUTE TO [sbm_erp_app];
GO
