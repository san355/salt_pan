SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- 1. Extend existing Customers with GSTIN and balance tracking (no duplicate customer tables)
IF COL_LENGTH('dbo.Customers', 'GSTIN') IS NULL
  ALTER TABLE dbo.Customers ADD GSTIN NVARCHAR(30) NULL;
GO
IF COL_LENGTH('dbo.Customers', 'OpeningBalance') IS NULL
  ALTER TABLE dbo.Customers ADD OpeningBalance DECIMAL(16, 2) NOT NULL CONSTRAINT DF_Customers_OpeningBalance DEFAULT (0);
GO
IF COL_LENGTH('dbo.Customers', 'OutstandingBalance') IS NULL
  ALTER TABLE dbo.Customers ADD OutstandingBalance DECIMAL(16, 2) NOT NULL CONSTRAINT DF_Customers_OutstandingBalance DEFAULT (0);
GO

-- 2. Extend existing Products with configurable selling rate & GST rule
IF COL_LENGTH('dbo.Products', 'StandardRatePerMT') IS NULL
  ALTER TABLE dbo.Products ADD StandardRatePerMT DECIMAL(12, 2) NOT NULL CONSTRAINT DF_Products_StandardRatePerMT DEFAULT (0);
GO
IF COL_LENGTH('dbo.Products', 'GstRatePct') IS NULL
  ALTER TABLE dbo.Products ADD GstRatePct DECIMAL(5, 2) NOT NULL CONSTRAINT DF_Products_GstRatePct DEFAULT (0);
GO

-- 3. Sales Invoices Header
IF OBJECT_ID('dbo.SalesInvoices', 'U') IS NULL
CREATE TABLE dbo.SalesInvoices (
    SalesInvoiceId        INT IDENTITY(1,1) PRIMARY KEY,
    InvoiceNumber         NVARCHAR(40) NOT NULL UNIQUE,
    InvoiceDate           DATE NOT NULL,
    CustomerId            INT NOT NULL FOREIGN KEY REFERENCES dbo.Customers(CustomerId),
    CustomerName          NVARCHAR(150) NOT NULL,
    CustomerGSTIN         NVARCHAR(30) NULL,
    SiteName              NVARCHAR(150) NULL,
    CashBankAccount       NVARCHAR(120) NULL,
    SalesAccount          NVARCHAR(120) NULL,
    PaymentMode           NVARCHAR(20) NOT NULL DEFAULT 'CASH',
    LorryNumber           NVARCHAR(40) NULL,
    DriverContact         NVARCHAR(30) NULL,
    LorrySet              NVARCHAR(60) NULL,
    UnloadingPoint        NVARCHAR(200) NULL,
    FreightCharges        DECIMAL(14, 2) NOT NULL DEFAULT 0,
    LoadingCharges        DECIMAL(14, 2) NOT NULL DEFAULT 0,
    TotalProductAmount    DECIMAL(16, 2) NOT NULL DEFAULT 0,
    DiscountAmount        DECIMAL(14, 2) NOT NULL DEFAULT 0,
    TaxableAmount         DECIMAL(16, 2) NOT NULL DEFAULT 0,
    GstAmount             DECIMAL(14, 2) NOT NULL DEFAULT 0,
    NetAmount             DECIMAL(16, 2) NOT NULL DEFAULT 0,
    GrandTotal            DECIMAL(16, 2) NOT NULL DEFAULT 0,
    PreviousBalance       DECIMAL(16, 2) NOT NULL DEFAULT 0,
    HidePrevBalanceInBill BIT NOT NULL DEFAULT 0,
    AdvanceAmount         DECIMAL(16, 2) NOT NULL DEFAULT 0,
    PaidAmount            DECIMAL(16, 2) NOT NULL DEFAULT 0,
    OutstandingBalance    DECIMAL(16, 2) NOT NULL DEFAULT 0,
    TotalQuantityMT       DECIMAL(14, 3) NOT NULL DEFAULT 0,
    InvoiceStatus         NVARCHAR(30) NOT NULL DEFAULT 'CONFIRMED',
    Remarks               NVARCHAR(500) NULL,
    IdempotencyKey        NVARCHAR(80) NULL,
    CreatedBy             INT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    UpdatedBy             INT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt             DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt             DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- 4. Sales Invoice Line Items (multi-product per invoice)
IF OBJECT_ID('dbo.SalesInvoiceItems', 'U') IS NULL
CREATE TABLE dbo.SalesInvoiceItems (
    ItemId          INT IDENTITY(1,1) PRIMARY KEY,
    SalesInvoiceId  INT NOT NULL FOREIGN KEY REFERENCES dbo.SalesInvoices(SalesInvoiceId) ON DELETE CASCADE,
    SerialNumber    INT NOT NULL,
    SiteId          INT NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    SiteName        NVARCHAR(150) NOT NULL,
    ProductId       INT NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    ProductCode     NVARCHAR(30) NOT NULL,
    ProductName     NVARCHAR(120) NOT NULL,
    Unit            NVARCHAR(20) NOT NULL DEFAULT 'MT',
    QuantityMT      DECIMAL(14, 3) NOT NULL,
    SellingRate     DECIMAL(14, 2) NOT NULL,
    ProductAmount   DECIMAL(16, 2) NOT NULL,
    GstRatePct      DECIMAL(5, 2) NOT NULL DEFAULT 0,
    GstAmount       DECIMAL(14, 2) NOT NULL DEFAULT 0,
    LineTotal       DECIMAL(16, 2) NOT NULL
);
GO

-- 5. Customer Balance & Payment Ledger (connected to Customers & SalesInvoices)
IF OBJECT_ID('dbo.CustomerPayments', 'U') IS NULL
CREATE TABLE dbo.CustomerPayments (
    PaymentId       INT IDENTITY(1,1) PRIMARY KEY,
    CustomerId      INT NOT NULL FOREIGN KEY REFERENCES dbo.Customers(CustomerId),
    SalesInvoiceId  INT NULL FOREIGN KEY REFERENCES dbo.SalesInvoices(SalesInvoiceId),
    TransactionDate DATE NOT NULL,
    EntryType       NVARCHAR(30) NOT NULL,
    PaymentMode     NVARCHAR(20) NULL,
    CashBankAccount NVARCHAR(120) NULL,
    DebitAmount     DECIMAL(16, 2) NOT NULL DEFAULT 0,
    CreditAmount    DECIMAL(16, 2) NOT NULL DEFAULT 0,
    BalanceAfter    DECIMAL(16, 2) NOT NULL DEFAULT 0,
    ReferenceNumber NVARCHAR(80) NULL,
    Remarks         NVARCHAR(400) NULL,
    CreatedBy       INT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt       DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- 6. Product Automatic Weighing Machine Entries
IF OBJECT_ID('dbo.ProductWeighments', 'U') IS NULL
CREATE TABLE dbo.ProductWeighments (
    WeighmentId           INT IDENTITY(1,1) PRIMARY KEY,
    SlipNumber            NVARCHAR(40) NOT NULL UNIQUE,
    WeighedAt             DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    EntryDate             DATE NOT NULL,
    SiteId                INT NULL FOREIGN KEY REFERENCES dbo.Sites(SiteId),
    SiteName              NVARCHAR(150) NOT NULL,
    PlotId                INT NULL FOREIGN KEY REFERENCES dbo.LocationPlots(PlotId),
    AreaPlotLabel         NVARCHAR(150) NOT NULL,
    SaltpanId             INT NOT NULL FOREIGN KEY REFERENCES dbo.Saltpans(SaltpanId),
    PanNumber             NVARCHAR(40) NOT NULL,
    ProductId             INT NOT NULL FOREIGN KEY REFERENCES dbo.Products(ProductId),
    ProductName           NVARCHAR(120) NOT NULL,
    ComPort               NVARCHAR(30) NULL,
    BaudRate              INT NULL,
    RawSerialLine         NVARCHAR(200) NULL,
    WeightKg              DECIMAL(14, 3) NOT NULL,
    WeightMT              DECIMAL(14, 3) NOT NULL,
    RatePerMT             DECIMAL(12, 2) NOT NULL DEFAULT 0,
    TotalCost             DECIMAL(16, 2) NOT NULL DEFAULT 0,
    CaptureSource         NVARCHAR(30) NOT NULL DEFAULT 'SERIAL_SCALE',
    ReadingHash           NVARCHAR(100) NULL,
    StockMovementApplied  BIT NOT NULL DEFAULT 1,
    Remarks               NVARCHAR(400) NULL,
    IsCancelled           BIT NOT NULL DEFAULT 0,
    CreatedBy             INT NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    UpdatedBy             INT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
    CreatedAt             DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME(),
    UpdatedAt             DATETIME2(3) NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_SalesInvoices_DateCustomer' AND object_id = OBJECT_ID('dbo.SalesInvoices'))
  CREATE INDEX IX_SalesInvoices_DateCustomer ON dbo.SalesInvoices(InvoiceDate DESC, CustomerId);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'IX_ProductWeighments_DateSitePlotPan' AND object_id = OBJECT_ID('dbo.ProductWeighments'))
  CREATE INDEX IX_ProductWeighments_DateSitePlotPan ON dbo.ProductWeighments(EntryDate DESC, SiteId, PlotId, SaltpanId, ProductId);
GO
