-- ============================================================================
-- Migration 016: Require proof photo when Supervisor marks dirty pipe cleaned
-- ============================================================================
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.PanPipeInspections', 'U') IS NOT NULL
BEGIN
  IF COL_LENGTH('dbo.PanPipeInspections', 'CleanedProofPhotoUrl') IS NULL
    ALTER TABLE dbo.PanPipeInspections ADD CleanedProofPhotoUrl NVARCHAR(500) NULL;

  IF COL_LENGTH('dbo.PanPipeInspections', 'CleanedAt') IS NULL
    ALTER TABLE dbo.PanPipeInspections ADD CleanedAt DATETIME2(3) NULL;
END
GO
