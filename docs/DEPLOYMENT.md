# SBM Saltpan ERP — Production Deployment, Security & Backup Guide (Non-Docker)

## 1. Production Architecture (No Docker)
- **Frontend**: Static React production bundle (`frontend/dist/`) served by **Nginx** or **Microsoft IIS** over HTTPS.
- **Backend**: Node.js + Express (`backend/server.js`) managed by **PM2** (`pm2-windows-service`) or **NSSM** on Windows Server, bound to `127.0.0.1:5000` behind the reverse proxy.
- **Database**: Microsoft SQL Server 2022 on a private internal network / localhost — **never expose port 1433 or SQL Server directly to the public internet**.

---

## 2. Production Environment Configuration

### Backend (`backend/.env` — never commit to Git)
```env
NODE_ENV=production
PORT=5000
CORS_ORIGIN=https://erp.sbmgroup.example.com

DB_DRIVER=tedious
DB_AUTH_MODE=sql
DB_SERVER=10.0.1.25\SQLSERVER2022
DB_PORT=1433
DB_NAME=SBM_SALTPAN_ERP
DB_USER=sbm_erp_app
DB_PASSWORD=<STRONG_UNIQUE_PASSWORD>
DB_ENCRYPT=true
DB_TRUST_SERVER_CERTIFICATE=false

JWT_SECRET=<64_BYTE_RANDOM_HEX>
JWT_REFRESH_SECRET=<64_BYTE_RANDOM_HEX>
JWT_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d
RATE_LIMIT_WINDOW_MS=900000
RATE_LIMIT_MAX=500
```

### Frontend Build
```powershell
cd frontend
# Set VITE_API_URL=https://erp.sbmgroup.example.com/api in frontend/.env.production
npm ci
npm run build
# Output generated in frontend/dist/
```

---

## 3. Reverse Proxy & HTTPS (Nginx Example)
```nginx
server {
    listen 443 ssl http2;
    server_name erp.sbmgroup.example.com;

    ssl_certificate     /etc/ssl/certs/sbm_erp.crt;
    ssl_certificate_key /etc/ssl/private/sbm_erp.key;

    root D:/sbm-erp/frontend/dist;
    index index.html;

    location /api/ {
        proxy_pass http://127.0.0.1:5000/api/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```
*(In IIS, use URL Rewrite + Application Request Routing to proxy `/api/*` to `http://127.0.0.1:5000/api/*` and serve `frontend/dist` with SPA fallback to `index.html`.)*

---

## 4. Running Backend as a Persistent Service
```powershell
npm install -g pm2
cd "D:\logictech\SBM ERP System\backend"
pm2 start server.js --name sbm-saltpan-erp-api --env production
pm2 save
```

---

## 5. Database Migration & Update Procedure
1. Take a full SQL Server backup before any schema update.
2. Put incremental `ALTER TABLE` / `CREATE OR ALTER PROCEDURE` scripts in `database/migrations/` using idempotent `IF COL_LENGTH(...) IS NULL` or `IF OBJECT_ID(...) IS NULL` guards.
3. Execute unapplied migrations in numeric order via SSMS or `sqlcmd -I -b -i database\migrations\XXXX.sql`. Plot-wise operations require migrations 004–006 in order. Migration 006 links the 29 supplied location/plot records to operational pans, preserves legacy sample records as inactive, and adds temperatures, water-flow status, and harvest-cycle tracking. Unsupplied land area and capacity remain NULL; the daily entry assumption is one record per supplied location/plot row, and Patthy/Theppam counts do not represent land area or capacity.
4. Verify `GET /api/health` returns `status: "UP"`.

---

## 6. Automated Database Backup & Recovery (SQL Server 2022)

### Manual / Scheduled Full Backup Command
Create `D:\SQLBackups\backup_sbm_erp.sql`:
```sql
DECLARE @FileName NVARCHAR(300) = N'D:\SQLBackups\SBM_SALTPAN_ERP_' + FORMAT(GETDATE(), 'yyyyMMdd_HHmmss') + N'.bak';
BACKUP DATABASE [SBM_SALTPAN_ERP]
TO DISK = @FileName
WITH COMPRESSION, CHECKSUM, STATS = 10;
GO
```
Schedule daily at 02:00 AM via **Windows Task Scheduler**:
```powershell
sqlcmd -S "DESKTOP-98AV7CI\SQLSERVER2022" -E -i "D:\SQLBackups\backup_sbm_erp.sql"
```

### Recovery Verification Command
```sql
RESTORE VERIFYONLY FROM DISK = N'D:\SQLBackups\SBM_SALTPAN_ERP_YYYYMMDD_HHMMSS.bak';

-- Full Restore (requires single-user mode if overwriting active DB):
USE [master];
ALTER DATABASE [SBM_SALTPAN_ERP] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
RESTORE DATABASE [SBM_SALTPAN_ERP]
FROM DISK = N'D:\SQLBackups\SBM_SALTPAN_ERP_YYYYMMDD_HHMMSS.bak'
WITH REPLACE, STATS = 10;
ALTER DATABASE [SBM_SALTPAN_ERP] SET MULTI_USER;
```
