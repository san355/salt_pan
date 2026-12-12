SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

IF OBJECT_ID('dbo.StockVerifications', 'U') IS NULL
CREATE TABLE dbo.StockVerifications (
    VerificationId      INT IDENTITY(1,1) PRIMARY KEY,
    ProductId           INT NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    SaltpanId           INT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    ComPort             NVARCHAR(30) NOT NULL DEFAULT 'COM7',
    BaudRate            INT NOT NULL DEFAULT 9600,
    DataBits            INT NOT NULL DEFAULT 8,
    Parity              NVARCHAR(20) NOT NULL DEFAULT 'None',
    StopBits            INT NOT NULL DEFAULT 1,
    FlowControl         NVARCHAR(20) NOT NULL DEFAULT 'None',
    ScaleWeightKg       DECIMAL(14, 3) NOT NULL DEFAULT 0,
    VerifiedQuantityMT  DECIMAL(14, 3) NOT NULL DEFAULT 0,
    ErpClosingStockMT   DECIMAL(14, 3) NOT NULL DEFAULT 0,
    VarianceMT          DECIMAL(14, 3) NOT NULL DEFAULT 0,
    VerificationStatus  NVARCHAR(30) NOT NULL DEFAULT 'MATCHED',
    Remarks             NVARCHAR(500) NULL,
    VerifiedBy          INT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    VerifiedAt          DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
