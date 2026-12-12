const { executeQuery, sql } = require('../config/db');
const { round, calculateCostPerMT } = require('../utils/calculations');

const TANGLISH_WORDS = new Set([
  'evlo', 'evvalavu', 'ethana', 'eththanai', 'eppadi', 'epdi', 'enna', 'ennavendru',
  'inniki', 'innaikku', 'intha', 'indha', 'nethu', 'matham', 'maatham', 'varam', 'vaaram',
  'naal', 'uppu', 'urpaththi', 'urpathi', 'selavu', 'varumanam', 'panam', 'patthy', 'paathi',
  'theppam', 'thozhilalar', 'aal', 'aatkal', 'iruppu', 'virpanai', 'vikka', 'sollu',
  'sollunga', 'kaattu', 'kaattunga', 'tharu', 'niluvai', 'iyanthiram', 'thanni', 'thaneer',
  'neer', 'adarthi', 'mazhai', 'echcharikkai', 'yaar', 'enga', 'engae', 'ellam', 'moththam',
  'motham', 'aruvadai', 'ilai', 'ilaippu', 'kanakku', 'vivaram', 'thakaval', 'thanglish',
]);

/**
 * Detect whether the MD's question is Tamil (Unicode or Tanglish) or English.
 */
function detectQuestionLanguage(question = '', preferredLanguage = 'auto') {
  if (preferredLanguage === 'ta' || preferredLanguage === 'en') {
    return preferredLanguage;
  }
  const text = String(question || '').trim();
  if (/[\u0B80-\u0BFF]/.test(text)) {
    return 'ta';
  }
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  let tanglishHits = 0;
  for (const tok of tokens) {
    if (TANGLISH_WORDS.has(tok)) tanglishHits += 1;
  }
  if (tanglishHits >= 1) {
    return 'ta';
  }
  return 'en';
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

/**
 * Parse natural date range expressions in English and Tamil.
 */
function parseDateWindow(question = '') {
  const q = question.toLowerCase();
  const now = new Date();
  const today = isoDate(now);
  const monthStart = `${today.slice(0, 8)}01`;

  // Explicit YYYY-MM-DD dates in question
  const dateMatches = q.match(/\b\d{4}-\d{2}-\d{2}\b/g);
  if (dateMatches && dateMatches.length >= 2) {
    return {
      startDate: dateMatches[0],
      endDate: dateMatches[1],
      periodEn: `${dateMatches[0]} to ${dateMatches[1]}`,
      periodTa: `${dateMatches[0]} முதல் ${dateMatches[1]} வரை`,
      isToday: false,
    };
  }
  if (dateMatches && dateMatches.length === 1) {
    return {
      startDate: dateMatches[0],
      endDate: dateMatches[0],
      periodEn: dateMatches[0],
      periodTa: `${dateMatches[0]} அன்று`,
      isToday: dateMatches[0] === today,
    };
  }

  if (/\b(today|todays|today's|inniki|innaikku)\b/.test(q) || /இன்று|இன்றைய/.test(question)) {
    return { startDate: today, endDate: today, periodEn: `Today (${today})`, periodTa: `இன்று (${today})`, isToday: true };
  }

  if (/\b(yesterday|nethu)\b/.test(q) || /நேற்று|நேற்றைய/.test(question)) {
    const y = new Date(now);
    y.setUTCDate(y.getUTCDate() - 1);
    const yStr = isoDate(y);
    return { startDate: yStr, endDate: yStr, periodEn: `Yesterday (${yStr})`, periodTa: `நேற்று (${yStr})`, isToday: false };
  }

  if (/\b(week|7 days|varam|vaaram)\b/.test(q) || /வாரம்|வார/.test(question)) {
    const w = new Date(now);
    w.setUTCDate(w.getUTCDate() - 6);
    const wStr = isoDate(w);
    return { startDate: wStr, endDate: today, periodEn: `Last 7 days (${wStr} to ${today})`, periodTa: `கடந்த 7 நாட்கள் (${wStr} - ${today})`, isToday: false };
  }

  if (/\b(last month)\b/.test(q) || /கடந்த மாதம்|போன மாதம்/.test(question)) {
    const firstThis = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const lastPrev = new Date(firstThis.getTime() - 86400000);
    const firstPrev = new Date(Date.UTC(lastPrev.getUTCFullYear(), lastPrev.getUTCMonth(), 1));
    return {
      startDate: isoDate(firstPrev),
      endDate: isoDate(lastPrev),
      periodEn: `Last Month (${isoDate(firstPrev)} to ${isoDate(lastPrev)})`,
      periodTa: `கடந்த மாதம் (${isoDate(firstPrev)} - ${isoDate(lastPrev)})`,
      isToday: false,
    };
  }

  if (/\b(all time|overall|total|history|ever|ellam|moththam|motham)\b/.test(q) || /மொத்தம்|அனைத்து|இதுவரை/.test(question)) {
    return {
      startDate: '2020-01-01',
      endDate: today,
      periodEn: `All recorded dates (up to ${today})`,
      periodTa: `இதுவரை உள்ள அனைத்து பதிவுகள் (${today} வரை)`,
      isToday: false,
    };
  }

  return {
    startDate: monthStart,
    endDate: today,
    periodEn: `This Month (${monthStart} to ${today})`,
    periodTa: `இந்த மாதம் (${monthStart} முதல் ${today} வரை)`,
    isToday: false,
  };
}

/**
 * Format numbers & INR currency nicely.
 */
function fmtNum(val, decimals = 2) {
  return Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

function fmtInr(val) {
  return `₹${fmtNum(val, 2)}`;
}

/**
 * Validate LLM-generated SQL to guarantee strictly read-only SELECT execution.
 */
function validateReadOnlySql(rawSql) {
  if (!rawSql || typeof rawSql !== 'string') return null;
  let cleaned = rawSql.trim()
    .replace(/^```sql\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  if (cleaned.endsWith(';')) cleaned = cleaned.slice(0, -1).trim();

  if (!/^(SELECT|WITH)\b/i.test(cleaned)) return null;
  if (cleaned.includes(';')) return null;

  const forbidden = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|EXEC|EXECUTE|MERGE|TRUNCATE|CREATE|GRANT|REVOKE|DENY|BACKUP|RESTORE|INTO|OPENROWSET|XP_|SP_)\b/i;
  if (forbidden.test(cleaned)) return null;
  return cleaned;
}

const SCHEMA_GUIDE = `
Microsoft SQL Server 2022 tables in SBM_ERP_SYSTEM:
- dbo.Saltpans(SaltpanId, PanNumber, PanName, AreaAcres, AreaHectares, PanType, CapacityKL, CurrentWaterLevelCm, CurrentWaterVolKL, Location, Status, IsActive, PanCategory)
- dbo.LocationPlots(PlotId, LocationCode, LocationName, PlotName, PlotOrder, AreaType, PatthyCount, TheppamCount, SaltpanId, PanHeightM, PanWidthM, IsActive)
- dbo.SaltProduction(SaltProductionId, ProductionDate, SaltpanId, ProductId, ProductionQuantityMT, HarvestedQuantityMT, QualityGrade, TargetQuantityMT, Status)
- dbo.GypsumEntries(GypsumEntryId, EntryDate, SaltpanId, FormationQuantityMT, CollectedQuantityMT, QualityGrade, Status)
- dbo.DailyEntries(DailyEntryId, EntryDate, SaltpanId, Shift, SupervisorId, RawSeawaterReceivedKL, WaterLevelCm, BrineDensityBe, SaltProductionMT, GypsumCollectedMT, WeatherCondition, RainfallMm, Status)
- dbo.DailyPlotEntries(PlotEntryId, EntryDate, PlotId, LocationCode, PlotName, PatthyCount, TheppamCount, BrineLevelCm, BrineDensityBe, TemperatureC, PanCondition, SaltProductionMT, GypsumCollectedMT, IsInvalidData, HarvestCompleted, IsDeleted)
- dbo.ExpenseRegister(ExpenseId, ExpenseNumber, ExpenseDate, CategoryId, SaltpanId, Description, Amount, PaymentMethod, VendorName, Status)
- dbo.ExpenseCategories(CategoryId, CategoryName, IsProductionExpense, IsActive)
- dbo.StockRegister(StockId, ProductId, SaltpanId, OpeningStockMT, ProductionReceiptsMT, DispatchOutMT, ClosingStockMT)
- dbo.Products(ProductId, ProductCode, ProductName, Unit, Category, ReorderLevelMT, IsActive)
- dbo.DispatchRegister(DispatchId, DispatchNumber, DispatchDate, ProductId, SaltpanId, CustomerId, VehicleNumber, QuantityMT, RatePerMT, TotalAmount, DeliveryStatus)
- dbo.Customers(CustomerId, CustomerCode, CustomerName, Location, Status)
- dbo.LabourAttendance(AttendanceId, AttendanceDate, EmployeeId, SaltpanId, Shift, AttendanceStatus, CalculatedWage, Status)
- dbo.Employees(EmployeeId, EmployeeCode, Name, Department, Designation, EmploymentType, WageRate, Status, IsActive, Location, SaltpanId)
- dbo.Approvals(ApprovalId, ModuleName, RecordId, SaltpanId, SubmittedBy, SubmittedAt, CurrentStatus)
- dbo.BreakdownRecords(BreakdownId, EquipmentId, SaltpanId, BreakdownDate, ProblemDescription, Severity, RepairCost, Status)
- dbo.Equipment(EquipmentId, EquipmentCode, EquipmentType, EquipmentName, Location, Status, IsActive)
- dbo.Machines(MachineId, MachineCode, MachineName, MachineType, Location, TotalCount, IsActive)
- dbo.MachineDailyStatusLogs(StatusLogId, MachineId, SaltpanId, EntryDate, InUseCount, NotInUseCount, IssueNotWorkingCount, IssueDetails, GivenForRepairCount, RepairCost, VendorOrTechnician, RepairStatus, ExpectedReturnDate, Remarks)
- dbo.DailyWaterEntries(WaterEntryId, EntryDate, SaltpanId, OpeningBalanceKL, IntakeKL, OutflowKL, LossKL, ClosingBalanceKL, WaterLevelCm, Status)
- dbo.PanReadings(ReadingId, ReadingDate, SaltpanId, DensityBe, WaterLevelCm, TemperatureC, WeatherCondition, IsAbnormal, Status)
- dbo.AlertEvents(AlertId, AlertType, Severity, PanId, Title, Message, DeliveryStatus, AcknowledgedAt, CreatedAt)
- dbo.CrystallizerCycles(CycleId, CrystallizerPanId, PatthyPanId, StartingDegree, ActualStartDate, ReminderDate, CycleStatus)
- dbo.Users(UserId, Username, FullName, RoleId, IsActive, LastLoginAt)
- dbo.Roles(RoleId, RoleName)
`.trim();

/**
 * Optional Gemini LLM query + bilingual narration if GEMINI_API_KEY is configured.
 */
async function tryGeminiAssistant(question, lang) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const sqlPrompt = [
    'You are a Microsoft SQL Server 2022 data analyst for SBM Saltpan ERP.',
    'Generate ONE safe, read-only T-SQL SELECT query (with TOP 25 if returning rows) to answer the Managing Director question.',
    'Return ONLY JSON: {"sql":"SELECT ...","titleEn":"...","titleTa":"..."}',
    `Today's date is ${isoDate(new Date())}.`,
    SCHEMA_GUIDE,
    `Question: ${question}`,
  ].join('\n\n');

  const sqlResp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: sqlPrompt }] }],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
    }),
  });
  if (!sqlResp.ok) return null;
  const sqlJson = await sqlResp.json();
  const rawPlan = sqlJson?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawPlan) return null;

  const plan = JSON.parse(rawPlan);
  const safeSql = validateReadOnlySql(plan.sql);
  if (!safeSql) return null;

  const queryResult = await executeQuery(safeSql);
  const rows = (queryResult.recordset || []).slice(0, 25);

  const langInstruction = lang === 'ta'
    ? 'Respond ONLY in clear, natural Tamil (தமிழ்). Do not reply in English sentences (numbers, units like MT/Be, and pan codes can stay readable).'
    : 'Respond ONLY in clear, concise executive English.';

  const answerPrompt = [
    'You are the Executive AI Assistant for the Managing Director of SBM Saltpan ERP.',
    langInstruction,
    'Use ONLY the actual SQL query results provided below. If rows are empty, state clearly in the requested language that no matching records exist.',
    'Return ONLY JSON: {"answer":"...","highlights":[{"label":"...","value":"..."}]}',
    `Question: ${question}`,
    `SQL Result Rows (${rows.length}): ${JSON.stringify(rows)}`,
  ].join('\n\n');

  const ansResp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: answerPrompt }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
    }),
  });
  if (!ansResp.ok) return null;
  const ansJson = await ansResp.json();
  const rawAns = ansJson?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawAns) return null;

  const parsed = JSON.parse(rawAns);
  const cols = rows.length > 0
    ? Object.keys(rows[0]).map((k) => ({ key: k, label: k }))
    : [];

  return {
    language: lang,
    mode: 'gemini-sql',
    answer: parsed.answer,
    highlights: Array.isArray(parsed.highlights) ? parsed.highlights.slice(0, 6) : [],
    table: rows.length > 0
      ? {
          title: lang === 'ta' ? (plan.titleTa || 'தரவு விவரங்கள்') : (plan.titleEn || 'Query Results'),
          columns: cols,
          rows,
        }
      : null,
  };
}

/**
 * Determine which ERP domain intent(s) match the MD's question.
 */
function classifyIntent(question = '') {
  const q = question.toLowerCase();

  const rules = [
    {
      intent: 'approvals',
      score: [
        /\b(approval|approvals|pending|approve|rejected|correction|niluvai)\b/i,
        /ஒப்புதல்|நிலுவை|நிராகரி|திருத்தம்/,
      ],
    },
    {
      intent: 'saltProduction',
      score: [
        /\b(salt|production|produce|harvest|harvested|output|target|uppu|urpaththi|urpathi|aruvadai)\b/i,
        /உப்பு|உற்பத்தி|அறுவடை|இலக்கு/,
      ],
    },
    {
      intent: 'gypsum',
      score: [
        /\b(gypsum)\b/i,
        /ஜிப்சம்/,
      ],
    },
    {
      intent: 'expenses',
      score: [
        /\b(expense|expenses|cost|spend|spending|amount|budget|selavu|panam|kanakku)\b/i,
        /செலவு|பணம்|தொகை|கணக்கு|விலை/,
      ],
    },
    {
      intent: 'stock',
      score: [
        /\b(stock|inventory|reorder|warehouse|closing stock|iruppu)\b/i,
        /இருப்பு|ஸ்டாக்|சரக்கு|கையிருப்பு/,
      ],
    },
    {
      intent: 'dispatch',
      score: [
        /\b(dispatch|dispatched|sales|sale|delivery|customer|customers|vehicle|revenue|virpanai|vikka)\b/i,
        /விற்பனை|விநியோகம்|வாடிக்கையாளர்|அனுப்பிய|டெலிவரி/,
      ],
    },
    {
      intent: 'labour',
      score: [
        /\b(labour|labor|worker|workers|employee|employees|staff|attendance|wage|wages|salary|thozhilalar|aal|aatkal)\b/i,
        /தொழிலாளர்|ஆட்கள்|வருகை|கூலி|சம்பளம்|பணியாளர்/,
      ],
    },
    {
      intent: 'machinery',
      score: [
        /\b(machine|machines|machinery|equipment|pump|pumps|breakdown|breakdowns|repair|repairs|maintenance|iyanthiram|iyanthirangal)\b/i,
        /இயந்திர|பழுது|பராமரிப்பு|பம்ப்|மெஷின்/,
      ],
    },
    {
      intent: 'waterAndDensity',
      score: [
        /\b(water|seawater|brine|density|baume|be|weather|rain|rainfall|temperature|thanni|thaneer|neer|adarthi|mazhai)\b/i,
        /தண்ணீர்|நீர்|கடல்நீர்|அடர்த்தி|பாகை|வானிலை|மழை|வெப்பநிலை/,
      ],
    },
    {
      intent: 'alertsAndCycles',
      score: [
        /\b(alert|alerts|exception|exceptions|abnormal|warning|cycle|cycles|crystallizer|echcharikkai)\b/i,
        /எச்சரிக்கை|அசாதாரண|சுழற்சி|படிகமாக்கல்/,
      ],
    },
    {
      intent: 'pansAndPlots',
      score: [
        /\b(pan|pans|saltpan|saltpans|plot|plots|location|locations|patthy|paathi|theppam|acres|area|enga|engae)\b/i,
        /பாத்தி|தெப்பம்|பண்ணை|உப்பளம்|இடம்|நிலம்|பரப்பளவு/,
      ],
    },
    {
      intent: 'users',
      score: [
        /\b(user|users|supervisor|supervisors|manager|managers|login|role|roles|yaar)\b/i,
        /பயனர்|மேற்பார்வையாளர்|மேலாளர்|யார்/,
      ],
    },
  ];

  let bestIntent = 'overview';
  let bestHits = 0;

  for (const r of rules) {
    let hits = 0;
    for (const rx of r.score) {
      const m = question.match(new RegExp(rx.source, rx.flags.includes('i') ? 'gi' : 'g'));
      if (m) hits += m.length;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestIntent = r.intent;
    }
  }

  // If overview words are explicit without specific focus, use overview
  if (bestHits === 0 || (/\b(overview|summary|status|everything|full report)\b/i.test(q) && bestHits <= 1)) {
    if (bestHits === 0) bestIntent = 'overview';
  }
  return bestIntent;
}

/**
 * Look up if the question mentions a specific saltpan or location code/name.
 */
async function detectLocationOrPanFilter(question = '') {
  const q = question.trim().toLowerCase();
  if (q.length < 2) return null;

  const locsRes = await executeQuery(`
    SELECT DISTINCT LocationCode, LocationName
    FROM dbo.LocationPlots
    WHERE IsActive = 1
  `);
  for (const loc of locsRes.recordset) {
    const code = (loc.LocationCode || '').toLowerCase();
    const name = (loc.LocationName || '').toLowerCase();
    if ((code && q.includes(code)) || (name && name.length >= 4 && q.includes(name))) {
      return { type: 'location', code: loc.LocationCode, label: loc.LocationName };
    }
  }

  const panMatch = question.match(/\b([A-Z]{2,6}-\d{1,3}|PAN-\d{1,3})\b/i);
  if (panMatch) {
    const panCode = panMatch[1].toUpperCase();
    const panRes = await executeQuery(
      `SELECT TOP 1 SaltpanId, PanNumber, PanName, Location FROM dbo.Saltpans WHERE UPPER(PanNumber) = @PanNumber`,
      [{ name: 'PanNumber', type: sql.NVarChar(50), value: panCode }]
    );
    if (panRes.recordset.length > 0) {
      return { type: 'saltpan', ...panRes.recordset[0] };
    }
  }

  return null;
}

/**
 * Execute built-in SQL queries and format bilingual English/Tamil executive answers.
 */
async function runBuiltInErpAssistant(question, lang) {
  const win = parseDateWindow(question);
  const intent = classifyIntent(question);
  const entityFilter = await detectLocationOrPanFilter(question);
  const today = isoDate(new Date());

  const dateParams = [
    { name: 'Today', type: sql.Date, value: today },
    { name: 'StartDate', type: sql.Date, value: win.startDate },
    { name: 'EndDate', type: sql.Date, value: win.endDate },
  ];

  if (intent === 'saltProduction') {
    const prodRes = await executeQuery(
      `SELECT
         ISNULL(SUM(sp.ProductionQuantityMT), 0) AS TotalProducedMT,
         ISNULL(SUM(sp.HarvestedQuantityMT), 0) AS TotalHarvestedMT,
         COUNT(*) AS RecordCount
       FROM dbo.SaltProduction sp
       WHERE sp.ProductionDate BETWEEN @StartDate AND @EndDate
         AND sp.Status <> 'REJECTED'`,
      dateParams
    );
    const byPanRes = await executeQuery(
      `SELECT TOP 12
         s.PanNumber,
         s.PanName,
         ISNULL(s.Location, '-') AS Location,
         ISNULL(SUM(sp.ProductionQuantityMT), 0) AS ProducedMT,
         ISNULL(SUM(sp.HarvestedQuantityMT), 0) AS HarvestedMT
       FROM dbo.SaltProduction sp
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
       WHERE sp.ProductionDate BETWEEN @StartDate AND @EndDate
         AND sp.Status <> 'REJECTED'
       GROUP BY s.PanNumber, s.PanName, s.Location
       ORDER BY ProducedMT DESC`,
      dateParams
    );
    const targetRes = await executeQuery(
      `SELECT ISNULL(SUM(pt.TargetQuantityMT), 0) AS TargetMT
       FROM dbo.ProductionTargets pt
       INNER JOIN dbo.Products p ON p.ProductId = pt.ProductId AND p.Category = 'SALT'
       WHERE pt.TargetYear = YEAR(@EndDate) AND pt.TargetMonth = MONTH(@EndDate) AND pt.IsActive = 1`,
      dateParams
    );

    const row = prodRes.recordset[0];
    const targetMT = Number(targetRes.recordset[0]?.TargetMT || 0);
    const produced = round(row.TotalProducedMT, 2);
    const harvested = round(row.TotalHarvestedMT, 2);
    const achPct = targetMT > 0 ? round((produced / targetMT) * 100, 1) : 0;

    const answer = lang === 'ta'
      ? `${win.periodTa} காலத்திற்கான உப்பு உற்பத்தி விவரம்: மொத்தம் ${fmtNum(produced)} MT உப்பு உற்பத்தி செய்யப்பட்டுள்ளது (${row.RecordCount} பதிவுகள்). இதில் ${fmtNum(harvested)} MT அறுவடை செய்யப்பட்டுள்ளது.${targetMT > 0 ? ` மாதாந்திர இலக்கு ${fmtNum(targetMT)} MT (இலக்கு அடைவு: ${achPct}%).` : ''}`
      : `Salt production summary for ${win.periodEn}: Total produced is ${fmtNum(produced)} MT across ${row.RecordCount} record(s), with ${fmtNum(harvested)} MT harvested.${targetMT > 0 ? ` Monthly target is ${fmtNum(targetMT)} MT (${achPct}% achieved).` : ''}`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'உற்பத்தி (MT)' : 'Salt Produced', value: `${fmtNum(produced)} MT` },
        { label: lang === 'ta' ? 'அறுவடை (MT)' : 'Harvested', value: `${fmtNum(harvested)} MT` },
        { label: lang === 'ta' ? 'மாத இலக்கு' : 'Monthly Target', value: `${fmtNum(targetMT)} MT` },
        { label: lang === 'ta' ? 'இலக்கு %' : 'Achievement', value: `${achPct}%` },
      ],
      table: {
        title: lang === 'ta' ? 'பண்ணை வாரியான உப்பு உற்பத்தி' : 'Salt Production by Saltpan',
        columns: [
          { key: 'PanNumber', label: lang === 'ta' ? 'பண்ணை எண்' : 'Pan Code' },
          { key: 'PanName', label: lang === 'ta' ? 'பண்ணை பெயர்' : 'Pan Name' },
          { key: 'Location', label: lang === 'ta' ? 'இடம்' : 'Location' },
          { key: 'ProducedMT', label: lang === 'ta' ? 'உற்பத்தி (MT)' : 'Produced (MT)' },
          { key: 'HarvestedMT', label: lang === 'ta' ? 'அறுவடை (MT)' : 'Harvested (MT)' },
        ],
        rows: byPanRes.recordset,
      },
      routeHint: { label: lang === 'ta' ? 'உப்பு உற்பத்தி பக்கம்' : 'Open Salt Production', path: '/salt-production' },
    };
  }

  if (intent === 'gypsum') {
    const gypRes = await executeQuery(
      `SELECT
         ISNULL(SUM(FormationQuantityMT), 0) AS FormationMT,
         ISNULL(SUM(CollectedQuantityMT), 0) AS CollectedMT,
         COUNT(*) AS EntryCount
       FROM dbo.GypsumEntries
       WHERE EntryDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'`,
      dateParams
    );
    const listRes = await executeQuery(
      `SELECT TOP 12
         CONVERT(VARCHAR(10), ge.EntryDate, 120) AS EntryDate,
         s.PanNumber, s.PanName,
         ge.FormationQuantityMT, ge.CollectedQuantityMT, ge.QualityGrade, ge.Status
       FROM dbo.GypsumEntries ge
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = ge.SaltpanId
       WHERE ge.EntryDate BETWEEN @StartDate AND @EndDate AND ge.Status <> 'REJECTED'
       ORDER BY ge.EntryDate DESC`,
      dateParams
    );
    const g = gypRes.recordset[0];
    const answer = lang === 'ta'
      ? `${win.periodTa} காலத்திற்கான ஜிப்சம் விவரம்: உருவாக்கம் ${fmtNum(g.FormationMT)} MT, சேகரிக்கப்பட்டது ${fmtNum(g.CollectedMT)} MT (${g.EntryCount} பதிவுகள்).`
      : `Gypsum summary for ${win.periodEn}: Formation is ${fmtNum(g.FormationMT)} MT and collected quantity is ${fmtNum(g.CollectedMT)} MT across ${g.EntryCount} entry/entries.`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'உருவாக்கம் (MT)' : 'Formation', value: `${fmtNum(g.FormationMT)} MT` },
        { label: lang === 'ta' ? 'சேகரிப்பு (MT)' : 'Collected', value: `${fmtNum(g.CollectedMT)} MT` },
        { label: lang === 'ta' ? 'பதிவுகள்' : 'Entries', value: String(g.EntryCount) },
      ],
      table: {
        title: lang === 'ta' ? 'ஜிப்சம் பதிவுகள்' : 'Recent Gypsum Entries',
        columns: [
          { key: 'EntryDate', label: lang === 'ta' ? 'தேதி' : 'Date' },
          { key: 'PanNumber', label: lang === 'ta' ? 'பண்ணை' : 'Pan' },
          { key: 'FormationQuantityMT', label: lang === 'ta' ? 'உருவாக்கம் (MT)' : 'Formation (MT)' },
          { key: 'CollectedQuantityMT', label: lang === 'ta' ? 'சேகரிப்பு (MT)' : 'Collected (MT)' },
          { key: 'QualityGrade', label: lang === 'ta' ? 'தரம்' : 'Grade' },
          { key: 'Status', label: lang === 'ta' ? 'நிலை' : 'Status' },
        ],
        rows: listRes.recordset,
      },
      routeHint: { label: lang === 'ta' ? 'ஜிப்சம் பக்கம்' : 'Open Gypsum', path: '/gypsum' },
    };
  }

  if (intent === 'expenses') {
    const expSum = await executeQuery(
      `SELECT
         ISNULL(SUM(Amount), 0) AS TotalExpense,
         COUNT(*) AS ExpenseCount
       FROM dbo.ExpenseRegister
       WHERE ExpenseDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'`,
      dateParams
    );
    const byCat = await executeQuery(
      `SELECT ec.CategoryName, COUNT(er.ExpenseId) AS TxCount, ISNULL(SUM(er.Amount), 0) AS TotalAmount
       FROM dbo.ExpenseCategories ec
       LEFT JOIN dbo.ExpenseRegister er
         ON er.CategoryId = ec.CategoryId
         AND er.ExpenseDate BETWEEN @StartDate AND @EndDate
         AND er.Status <> 'REJECTED'
       WHERE ec.IsActive = 1
       GROUP BY ec.CategoryName
       ORDER BY TotalAmount DESC`,
      dateParams
    );
    const recentExp = await executeQuery(
      `SELECT TOP 12
         CONVERT(VARCHAR(10), er.ExpenseDate, 120) AS ExpenseDate,
         ec.CategoryName, er.Description, er.Amount, ISNULL(er.VendorName, '-') AS VendorName, er.Status
       FROM dbo.ExpenseRegister er
       INNER JOIN dbo.ExpenseCategories ec ON ec.CategoryId = er.CategoryId
       WHERE er.ExpenseDate BETWEEN @StartDate AND @EndDate AND er.Status <> 'REJECTED'
       ORDER BY er.ExpenseDate DESC, er.ExpenseId DESC`,
      dateParams
    );
    const saltRes = await executeQuery(
      `SELECT ISNULL(SUM(ProductionQuantityMT), 0) AS SaltMT FROM dbo.SaltProduction WHERE ProductionDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'`,
      dateParams
    );
    const e = expSum.recordset[0];
    const costPerMt = calculateCostPerMT(e.TotalExpense, saltRes.recordset[0]?.SaltMT || 0);
    const topCat = byCat.recordset.find((c) => Number(c.TotalAmount) > 0);

    const answer = lang === 'ta'
      ? `${win.periodTa} காலத்திற்கான மொத்த செலவு ${fmtInr(e.TotalExpense)} (${e.ExpenseCount} செலவு பதிவுகள்).${topCat ? ` அதிகபட்ச செலவு வகை: ${topCat.CategoryName} (${fmtInr(topCat.TotalAmount)}).` : ''}${costPerMt > 0 ? ` ஒரு டன் (MT) உற்பத்தி செலவு: ${fmtInr(costPerMt)}.` : ''}`
      : `Operating expenses for ${win.periodEn} total ${fmtInr(e.TotalExpense)} across ${e.ExpenseCount} entry/entries.${topCat ? ` Highest category is ${topCat.CategoryName} (${fmtInr(topCat.TotalAmount)}).` : ''}${costPerMt > 0 ? ` Cost per MT of salt produced is ${fmtInr(costPerMt)}.` : ''}`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'மொத்த செலவு' : 'Total Expenses', value: fmtInr(e.TotalExpense) },
        { label: lang === 'ta' ? 'செலவு பதிவுகள்' : 'Transactions', value: String(e.ExpenseCount) },
        { label: lang === 'ta' ? 'டன் ஒன்றுக்கு செலவு' : 'Cost / MT', value: fmtInr(costPerMt) },
      ],
      table: {
        title: lang === 'ta' ? 'சமீபத்திய செலவு விவரங்கள்' : 'Expense Breakdown',
        columns: [
          { key: 'ExpenseDate', label: lang === 'ta' ? 'தேதி' : 'Date' },
          { key: 'CategoryName', label: lang === 'ta' ? 'வகை' : 'Category' },
          { key: 'Description', label: lang === 'ta' ? 'விவரம்' : 'Description' },
          { key: 'VendorName', label: lang === 'ta' ? 'விற்பனையாளர்' : 'Vendor' },
          { key: 'Amount', label: lang === 'ta' ? 'தொகை (₹)' : 'Amount (₹)' },
          { key: 'Status', label: lang === 'ta' ? 'நிலை' : 'Status' },
        ],
        rows: recentExp.recordset,
      },
      routeHint: { label: lang === 'ta' ? 'செலவுகள் பக்கம்' : 'Open Expenses', path: '/expenses' },
    };
  }

  if (intent === 'stock') {
    const stockRes = await executeQuery(
      `SELECT
         p.ProductCode, p.ProductName, p.Category, p.Unit,
         ISNULL(SUM(sr.OpeningStockMT), 0) AS OpeningMT,
         ISNULL(SUM(sr.ProductionReceiptsMT), 0) AS ReceiptsMT,
         ISNULL(SUM(sr.DispatchOutMT), 0) AS DispatchedMT,
         ISNULL(SUM(sr.ClosingStockMT), 0) AS ClosingStockMT,
         p.ReorderLevelMT
       FROM dbo.Products p
       LEFT JOIN dbo.StockRegister sr ON sr.ProductId = p.ProductId
       WHERE p.IsActive = 1
       GROUP BY p.ProductCode, p.ProductName, p.Category, p.Unit, p.ReorderLevelMT
       ORDER BY ClosingStockMT DESC`
    );
    const totalClosing = stockRes.recordset.reduce((acc, r) => acc + Number(r.ClosingStockMT || 0), 0);
    const lowStock = stockRes.recordset.filter((r) => Number(r.ClosingStockMT || 0) <= Number(r.ReorderLevelMT || 0));

    const answer = lang === 'ta'
      ? `தற்போதைய மொத்த சரக்கு கையிருப்பு ${fmtNum(totalClosing)} MT (${stockRes.recordset.length} பொருட்கள்). ${lowStock.length > 0 ? `${lowStock.length} பொருள்(கள்) குறைந்தபட்ச இருப்பு எல்லைக்கு கீழ் உள்ளன.` : 'அனைத்து பொருட்களும் போதுமான அளவில் கையிருப்பில் உள்ளன.'}`
      : `Current total closing stock across ${stockRes.recordset.length} active product(s) is ${fmtNum(totalClosing)} MT. ${lowStock.length > 0 ? `${lowStock.length} product(s) are at or below reorder level.` : 'All products are above their reorder threshold.'}`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'மொத்த கையிருப்பு' : 'Total Closing Stock', value: `${fmtNum(totalClosing)} MT` },
        { label: lang === 'ta' ? 'பொருட்கள்' : 'Active Products', value: String(stockRes.recordset.length) },
        { label: lang === 'ta' ? 'குறைந்த இருப்பு எச்சரிக்கை' : 'Low Stock Items', value: String(lowStock.length) },
      ],
      table: {
        title: lang === 'ta' ? 'பொருள் வாரியான கையிருப்பு நிலை' : 'Inventory Stock Summary',
        columns: [
          { key: 'ProductCode', label: lang === 'ta' ? 'குறியீடு' : 'Code' },
          { key: 'ProductName', label: lang === 'ta' ? 'பொருள்' : 'Product' },
          { key: 'OpeningMT', label: lang === 'ta' ? 'ஆரம்ப இருப்பு' : 'Opening (MT)' },
          { key: 'ReceiptsMT', label: lang === 'ta' ? 'வரவு' : 'Receipts (MT)' },
          { key: 'DispatchedMT', label: lang === 'ta' ? 'அனுப்பியது' : 'Dispatch (MT)' },
          { key: 'ClosingStockMT', label: lang === 'ta' ? 'நிறைவு இருப்பு' : 'Closing (MT)' },
          { key: 'ReorderLevelMT', label: lang === 'ta' ? 'மறுஆர்டர் எல்லை' : 'Reorder Level' },
        ],
        rows: stockRes.recordset,
      },
      routeHint: { label: lang === 'ta' ? 'கையிருப்பு பக்கம்' : 'Open Inventory', path: '/inventory' },
    };
  }

  if (intent === 'dispatch') {
    const sumRes = await executeQuery(
      `SELECT
         COUNT(*) AS DispatchCount,
         ISNULL(SUM(QuantityMT), 0) AS TotalQtyMT,
         ISNULL(SUM(TotalAmount), 0) AS TotalRevenue
       FROM dbo.DispatchRegister
       WHERE DispatchDate BETWEEN @StartDate AND @EndDate AND DeliveryStatus <> 'CANCELLED'`,
      dateParams
    );
    const listRes = await executeQuery(
      `SELECT TOP 15
         d.DispatchNumber,
         CONVERT(VARCHAR(10), d.DispatchDate, 120) AS DispatchDate,
         c.CustomerName, p.ProductName, d.QuantityMT, d.TotalAmount, d.DeliveryStatus
       FROM dbo.DispatchRegister d
       INNER JOIN dbo.Customers c ON c.CustomerId = d.CustomerId
       INNER JOIN dbo.Products p ON p.ProductId = d.ProductId
       WHERE d.DispatchDate BETWEEN @StartDate AND @EndDate AND d.DeliveryStatus <> 'CANCELLED'
       ORDER BY d.DispatchDate DESC, d.DispatchId DESC`,
      dateParams
    );
    const s = sumRes.recordset[0];
    const answer = lang === 'ta'
      ? `${win.periodTa} காலத்திற்கான விற்பனை / விநியோகம்: ${s.DispatchCount} அனுப்புதல்களில் மொத்தம் ${fmtNum(s.TotalQtyMT)} MT சரக்கு அனுப்பப்பட்டுள்ளது. மொத்த மதிப்பு ${fmtInr(s.TotalRevenue)}.`
      : `Dispatch & sales summary for ${win.periodEn}: ${fmtNum(s.TotalQtyMT)} MT dispatched across ${s.DispatchCount} shipment(s), generating ${fmtInr(s.TotalRevenue)} in total billing.`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'அனுப்பிய அளவு' : 'Dispatched Qty', value: `${fmtNum(s.TotalQtyMT)} MT` },
        { label: lang === 'ta' ? 'மொத்த மதிப்பு' : 'Total Value', value: fmtInr(s.TotalRevenue) },
        { label: lang === 'ta' ? 'அனுப்புதல் எண்ணிக்கை' : 'Dispatches', value: String(s.DispatchCount) },
      ],
      table: {
        title: lang === 'ta' ? 'சமீபத்திய விநியோக பதிவுகள்' : 'Recent Dispatches',
        columns: [
          { key: 'DispatchNumber', label: lang === 'ta' ? 'விநியோக எண்' : 'Dispatch #' },
          { key: 'DispatchDate', label: lang === 'ta' ? 'தேதி' : 'Date' },
          { key: 'CustomerName', label: lang === 'ta' ? 'வாடிக்கையாளர்' : 'Customer' },
          { key: 'ProductName', label: lang === 'ta' ? 'பொருள்' : 'Product' },
          { key: 'QuantityMT', label: lang === 'ta' ? 'அளவு (MT)' : 'Qty (MT)' },
          { key: 'TotalAmount', label: lang === 'ta' ? 'தொகை (₹)' : 'Amount (₹)' },
          { key: 'DeliveryStatus', label: lang === 'ta' ? 'நிலை' : 'Status' },
        ],
        rows: listRes.recordset,
      },
      routeHint: { label: lang === 'ta' ? 'விநியோக பக்கம்' : 'Open Dispatch', path: '/dispatch' },
    };
  }

  if (intent === 'labour') {
    const empRes = await executeQuery(
      `SELECT COUNT(*) AS TotalEmployees, SUM(CASE WHEN Status = 'ACTIVE' THEN 1 ELSE 0 END) AS ActiveEmployees FROM dbo.Employees WHERE IsActive = 1`
    );
    const attRes = await executeQuery(
      `SELECT
         COUNT(*) AS AttendanceRows,
         SUM(CASE WHEN AttendanceStatus IN ('PRESENT','HALF_DAY') THEN 1 ELSE 0 END) AS PresentCount,
         ISNULL(SUM(CalculatedWage), 0) AS TotalWages
       FROM dbo.LabourAttendance
       WHERE AttendanceDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'`,
      dateParams
    );
    const empList = await executeQuery(
      `SELECT TOP 15 EmployeeCode, Name, Department, Designation, EmploymentType, WageRate, ISNULL(Location, '-') AS Location, Status
       FROM dbo.Employees WHERE IsActive = 1 ORDER BY EmployeeId`
    );
    const emp = empRes.recordset[0];
    const att = attRes.recordset[0];
    const answer = lang === 'ta'
      ? `மொத்தம் ${emp.TotalEmployees} பதிவு செய்யப்பட்ட தொழிலாளர்கள் உள்ளனர் (செயலில்: ${emp.ActiveEmployees}). ${win.periodTa} காலத்தில் ${att.PresentCount || 0} வருகை பதிவுகளும், மொத்த கூலி ${fmtInr(att.TotalWages)} கணக்கிடப்பட்டுள்ளது.`
      : `There are ${emp.TotalEmployees} active employee record(s) (${emp.ActiveEmployees} currently ACTIVE). For ${win.periodEn}, ${att.PresentCount || 0} attendance record(s) were logged with total calculated wages of ${fmtInr(att.TotalWages)}.`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'மொத்த பணியாளர்கள்' : 'Total Employees', value: String(emp.TotalEmployees) },
        { label: lang === 'ta' ? 'வருகை எண்ணிக்கை' : 'Present Logs', value: String(att.PresentCount || 0) },
        { label: lang === 'ta' ? 'மொத்த கூலி' : 'Total Wages', value: fmtInr(att.TotalWages) },
      ],
      table: {
        title: lang === 'ta' ? 'தொழிலாளர்கள் பட்டியல்' : 'Employees Directory',
        columns: [
          { key: 'EmployeeCode', label: lang === 'ta' ? 'குறியீடு' : 'Code' },
          { key: 'Name', label: lang === 'ta' ? 'பெயர்' : 'Name' },
          { key: 'Department', label: lang === 'ta' ? 'துறை' : 'Department' },
          { key: 'Designation', label: lang === 'ta' ? 'பதவி' : 'Designation' },
          { key: 'WageRate', label: lang === 'ta' ? 'தினசரி கூலி' : 'Wage Rate' },
          { key: 'Location', label: lang === 'ta' ? 'இடம்' : 'Location' },
          { key: 'Status', label: lang === 'ta' ? 'நிலை' : 'Status' },
        ],
        rows: empList.recordset,
      },
      routeHint: { label: lang === 'ta' ? 'தொழிலாளர்கள் பக்கம்' : 'Open Labour & Wages', path: '/labour' },
    };
  }

  if (intent === 'approvals') {
    const appRes = await executeQuery(
      `SELECT TOP 20
         a.ApprovalId, a.ModuleName, a.RecordId, a.CurrentStatus,
         CONVERT(VARCHAR(16), a.SubmittedAt, 120) AS SubmittedAt,
         ISNULL(s.PanNumber, '-') AS PanNumber,
         u.FullName AS SubmittedByName
       FROM dbo.Approvals a
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = a.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = a.SubmittedBy
       WHERE a.CurrentStatus IN ('SUBMITTED','UNDER_REVIEW','CORRECTION_REQUESTED')
       ORDER BY a.SubmittedAt DESC`
    );
    const totalPending = appRes.recordset.length;
    const answer = lang === 'ta'
      ? `தற்போது ${totalPending} ஒப்புதல்(கள்) நிலுவையில் உள்ளன.${totalPending > 0 ? ' கீழே உள்ள அட்டவணையில் விவரங்களைப் பார்க்கலாம்.' : ''}`
      : `There are currently ${totalPending} pending approval(s) awaiting review/action.${totalPending > 0 ? ' Details are shown in the table below.' : ''}`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'நிலுவையில் உள்ள ஒப்புதல்கள்' : 'Pending Approvals', value: String(totalPending) },
      ],
      table: {
        title: lang === 'ta' ? 'நிலுவையில் உள்ள ஒப்புதல்கள்' : 'Pending Approval Queue',
        columns: [
          { key: 'ApprovalId', label: lang === 'ta' ? 'எண்' : 'ID' },
          { key: 'ModuleName', label: lang === 'ta' ? 'பிரிவு' : 'Module' },
          { key: 'PanNumber', label: lang === 'ta' ? 'பண்ணை' : 'Pan' },
          { key: 'SubmittedByName', label: lang === 'ta' ? 'சமர்ப்பித்தவர்' : 'Submitted By' },
          { key: 'CurrentStatus', label: lang === 'ta' ? 'நிலை' : 'Status' },
          { key: 'SubmittedAt', label: lang === 'ta' ? 'நேரம்' : 'Submitted At' },
        ],
        rows: appRes.recordset,
      },
      routeHint: { label: lang === 'ta' ? 'தினசரி அறிக்கைகள்' : 'Open Daily Reports', path: '/daily-entries' },
    };
  }

  if (intent === 'machinery') {
    const machinesRes = await executeQuery(`
      SELECT
        m.MachineName,
        m.TotalCount AS FixedTotal,
        ISNULL(latest.InUseCount, 0) AS InUse,
        ISNULL(latest.NotInUseCount, 0) AS NotInUse,
        ISNULL(latest.IssueNotWorkingCount, 0) AS IssueNotWorking,
        ISNULL(latest.GivenForRepairCount, 0) AS GivenForRepair,
        ISNULL(agg.TotalRepairCost, 0) AS RepairCost,
        ISNULL(latest.IssueDetails, '-') AS IssueDetails
      FROM dbo.Machines m
      OUTER APPLY (
        SELECT TOP 1 l.*
        FROM dbo.MachineDailyStatusLogs l
        WHERE l.MachineId = m.MachineId
        ORDER BY l.EntryDate DESC, l.StatusLogId DESC
      ) latest
      OUTER APPLY (
        SELECT ISNULL(SUM(l2.RepairCost), 0) AS TotalRepairCost
        FROM dbo.MachineDailyStatusLogs l2
        WHERE l2.MachineId = m.MachineId
      ) agg
      WHERE m.IsActive = 1
      ORDER BY m.MachineName
    `);

    const rows = machinesRes.recordset;
    const totalFixed = rows.reduce((a, r) => a + Number(r.FixedTotal || 0), 0);
    const totalInUse = rows.reduce((a, r) => a + Number(r.InUse || 0), 0);
    const totalNotInUse = rows.reduce((a, r) => a + Number(r.NotInUse || 0), 0);
    const totalIssue = rows.reduce((a, r) => a + Number(r.IssueNotWorking || 0), 0);
    const totalRepair = rows.reduce((a, r) => a + Number(r.GivenForRepair || 0), 0);
    const totalCost = rows.reduce((a, r) => a + Number(r.RepairCost || 0), 0);

    const answer = rows.length > 0
      ? (lang === 'ta'
        ? `மொத்த இயந்திர வகைகள்: ${rows.length} (நிரந்தர மொத்த எண்ணிக்கை: ${totalFixed}). பயன்பாட்டில் உள்ளவை: ${totalInUse}, பயன்பாட்டில் இல்லாதவை: ${totalNotInUse}, பழுது/வேலை செய்யாதவை: ${totalIssue}, பழுது பார்க்க அனுப்பியவை: ${totalRepair}, மொத்த பழுது செலவு: ${fmtInr(totalCost)}.`
        : `Machinery fleet summary (${rows.length} machine type(s), fixed total count: ${totalFixed}): ${totalInUse} in use, ${totalNotInUse} not in use, ${totalIssue} with issues/not working, ${totalRepair} given for repair, and total repair cost ${fmtInr(totalCost)}.`)
      : (lang === 'ta'
        ? 'இன்னும் இயந்திரப் பட்டியல் (Machines) பதிவு செய்யப்படவில்லை.'
        : 'No machines have been added in the machine master yet.');

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'மொத்த இயந்திரங்கள் (Fixed)' : 'Fixed Total', value: String(totalFixed) },
        { label: lang === 'ta' ? 'பயன்பாட்டில் (In Use)' : 'In Use', value: String(totalInUse) },
        { label: lang === 'ta' ? 'பயன்பாட்டில் இல்லை' : 'Not In Use', value: String(totalNotInUse) },
        { label: lang === 'ta' ? 'பழுது / வேலை இல்லை' : 'Issue / Not Working', value: String(totalIssue) },
        { label: lang === 'ta' ? 'பழுது பார்க்க அனுப்பியது' : 'Given for Repair', value: String(totalRepair) },
        { label: lang === 'ta' ? 'பழுது செலவு' : 'Repair Cost', value: fmtInr(totalCost) },
      ],
      table: {
        title: lang === 'ta' ? 'இயந்திரங்களின் தற்போதைய நிலை' : 'Machine Fleet & Live Status',
        columns: [
          { key: 'MachineName', label: lang === 'ta' ? 'இயந்திரம்' : 'Machine' },
          { key: 'FixedTotal', label: lang === 'ta' ? 'மொத்தம்' : 'Total' },
          { key: 'InUse', label: lang === 'ta' ? 'பயன்பாட்டில்' : 'In Use' },
          { key: 'NotInUse', label: lang === 'ta' ? 'இல்லை' : 'Not In Use' },
          { key: 'IssueNotWorking', label: lang === 'ta' ? 'பழுது' : 'Issue' },
          { key: 'GivenForRepair', label: lang === 'ta' ? 'பழுதுக்கு அனுப்பியது' : 'In Repair' },
          { key: 'RepairCost', label: lang === 'ta' ? 'செலவு (₹)' : 'Cost (₹)' },
          { key: 'IssueDetails', label: lang === 'ta' ? 'பிரச்சனை விவரம்' : 'Issue Details' },
        ],
        rows,
      },
      routeHint: { label: lang === 'ta' ? 'இயந்திரங்கள் பக்கம்' : 'Open Machinery', path: '/machinery' },
    };
  }

  if (intent === 'waterAndDensity') {
    const waterRes = await executeQuery(
      `SELECT
         ISNULL(SUM(IntakeKL), 0) AS TotalIntakeKL,
         ISNULL(SUM(OutflowKL), 0) AS TotalOutflowKL,
         ISNULL(SUM(LossKL), 0) AS TotalLossKL,
         COUNT(*) AS EntryCount
       FROM dbo.DailyWaterEntries
       WHERE EntryDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'`,
      dateParams
    );
    const densityRes = await executeQuery(
      `SELECT
         ISNULL(AVG(DensityBe), 0) AS AvgDensityBe,
         ISNULL(MAX(DensityBe), 0) AS MaxDensityBe,
         ISNULL(MIN(DensityBe), 0) AS MinDensityBe,
         SUM(CASE WHEN IsAbnormal = 1 THEN 1 ELSE 0 END) AS AbnormalCount
       FROM dbo.PanReadings
       WHERE ReadingDate BETWEEN @StartDate AND @EndDate`,
      dateParams
    );
    const recentReadings = await executeQuery(
      `SELECT TOP 12
         CONVERT(VARCHAR(10), pr.ReadingDate, 120) AS ReadingDate,
         s.PanNumber, pr.DensityBe, pr.WaterLevelCm, pr.TemperatureC, pr.WeatherCondition, pr.IsAbnormal
       FROM dbo.PanReadings pr
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = pr.SaltpanId
       WHERE pr.ReadingDate BETWEEN @StartDate AND @EndDate
       ORDER BY pr.ReadingDate DESC, pr.ReadingId DESC`,
      dateParams
    );
    const w = waterRes.recordset[0];
    const d = densityRes.recordset[0];
    const answer = lang === 'ta'
      ? `${win.periodTa} காலத்திற்கான நீர் & உப்பு அடர்த்தி விவரம்: நீர் வரவு ${fmtNum(w.TotalIntakeKL)} KL, வெளியேற்றம் ${fmtNum(w.TotalOutflowKL)} KL. சராசரி உப்பு அடர்த்தி ${round(d.AvgDensityBe, 2)}° Bé (அதிகபட்சம் ${round(d.MaxDensityBe, 2)}° Bé), அசாதாரண அளவீடுகள்: ${d.AbnormalCount || 0}.`
      : `Water & brine density summary for ${win.periodEn}: Total water intake ${fmtNum(w.TotalIntakeKL)} KL, outflow ${fmtNum(w.TotalOutflowKL)} KL. Average brine density is ${round(d.AvgDensityBe, 2)}° Bé (max ${round(d.MaxDensityBe, 2)}° Bé) with ${d.AbnormalCount || 0} abnormal reading(s).`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'நீர் வரவு (KL)' : 'Water Intake', value: `${fmtNum(w.TotalIntakeKL)} KL` },
        { label: lang === 'ta' ? 'சராசரி அடர்த்தி' : 'Avg Density', value: `${round(d.AvgDensityBe, 2)}° Bé` },
        { label: lang === 'ta' ? 'அசாதாரண அளவீடுகள்' : 'Abnormal Readings', value: String(d.AbnormalCount || 0) },
      ],
      table: {
        title: lang === 'ta' ? 'சமீபத்திய அடர்த்தி & வானிலை அளவீடுகள்' : 'Recent Brine & Weather Readings',
        columns: [
          { key: 'ReadingDate', label: lang === 'ta' ? 'தேதி' : 'Date' },
          { key: 'PanNumber', label: lang === 'ta' ? 'பண்ணை' : 'Pan' },
          { key: 'DensityBe', label: lang === 'ta' ? 'அடர்த்தி (°Bé)' : 'Density (°Bé)' },
          { key: 'WaterLevelCm', label: lang === 'ta' ? 'நீர்மட்டம் (cm)' : 'Water Level (cm)' },
          { key: 'TemperatureC', label: lang === 'ta' ? 'வெப்பம் (°C)' : 'Temp (°C)' },
          { key: 'WeatherCondition', label: lang === 'ta' ? 'வானிலை' : 'Weather' },
        ],
        rows: recentReadings.recordset,
      },
      routeHint: { label: lang === 'ta' ? 'நீர் மேலாண்மை' : 'Open Water Management', path: '/water' },
    };
  }

  if (intent === 'alertsAndCycles') {
    const alertsRes = await executeQuery(
      `SELECT TOP 12 AlertId, AlertType, Severity, Title, Message, DeliveryStatus, CONVERT(VARCHAR(16), CreatedAt, 120) AS CreatedAt
       FROM dbo.AlertEvents
       ORDER BY CreatedAt DESC`
    );
    const cyclesRes = await executeQuery(
      `SELECT
         COUNT(*) AS TotalCycles,
         SUM(CASE WHEN CycleStatus = 'CYCLE ACTIVE' THEN 1 ELSE 0 END) AS ActiveCycles,
         SUM(CASE WHEN CycleStatus IN ('DUE FOR REVIEW','OVERDUE') THEN 1 ELSE 0 END) AS DueOrOverdue
       FROM dbo.CrystallizerCycles`
    );
    const cy = cyclesRes.recordset[0];
    const answer = lang === 'ta'
      ? `எச்சரிக்கைகள் & படிகமாக்கல் சுழற்சி நிலை: தற்போது ${alertsRes.recordset.length} சமீபத்திய எச்சரிக்கை பதிவுகள் உள்ளன. மொத்த சுழற்சிகள்: ${cy.TotalCycles} (செயலில்: ${cy.ActiveCycles || 0}, ஆய்வுக்குரியவை/தாமதமானவை: ${cy.DueOrOverdue || 0}).`
      : `Alerts & crystallizer cycle status: Showing ${alertsRes.recordset.length} recent alert event(s). Crystallizer cycles: ${cy.TotalCycles} total (${cy.ActiveCycles || 0} active, ${cy.DueOrOverdue || 0} due/overdue for review).`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'எச்சரிக்கைகள்' : 'Recent Alerts', value: String(alertsRes.recordset.length) },
        { label: lang === 'ta' ? 'செயலில் உள்ள சுழற்சிகள்' : 'Active Cycles', value: String(cy.ActiveCycles || 0) },
        { label: lang === 'ta' ? 'ஆய்வுக்குரிய சுழற்சிகள்' : 'Due / Overdue Cycles', value: String(cy.DueOrOverdue || 0) },
      ],
      table: {
        title: lang === 'ta' ? 'சமீபத்திய எச்சரிக்கைகள்' : 'Recent System Alerts',
        columns: [
          { key: 'AlertType', label: lang === 'ta' ? 'வகை' : 'Type' },
          { key: 'Severity', label: lang === 'ta' ? 'தீவிரம்' : 'Severity' },
          { key: 'Title', label: lang === 'ta' ? 'தலைப்பு' : 'Title' },
          { key: 'Message', label: lang === 'ta' ? 'செய்தி' : 'Message' },
          { key: 'CreatedAt', label: lang === 'ta' ? 'நேரம்' : 'Created At' },
        ],
        rows: alertsRes.recordset,
      },
      routeHint: { label: lang === 'ta' ? 'விதிவிலக்குகள் பக்கம்' : 'Open Exceptions', path: '/exceptions' },
    };
  }

  if (intent === 'pansAndPlots') {
    const locFilterSql = entityFilter?.type === 'location'
      ? `AND lp.LocationCode = @LocationCode`
      : '';
    const locParams = entityFilter?.type === 'location'
      ? [{ name: 'LocationCode', type: sql.NVarChar(40), value: entityFilter.code }]
      : [];

    const summaryRes = await executeQuery(
      `SELECT
         COUNT(*) AS PlotCount,
         ISNULL(SUM(lp.PatthyCount), 0) AS TotalPatthy,
         ISNULL(SUM(lp.TheppamCount), 0) AS TotalTheppam
       FROM dbo.LocationPlots lp
       WHERE lp.IsActive = 1 ${locFilterSql}`,
      locParams
    );
    const activePansRes = await executeQuery(
      `SELECT COUNT(*) AS TotalSaltpans, SUM(CASE WHEN Status = 'ACTIVE' THEN 1 ELSE 0 END) AS ActiveSaltpans FROM dbo.Saltpans WHERE IsActive = 1`
    );
    const plotRows = await executeQuery(
      `SELECT TOP 20
         lp.LocationCode, lp.LocationName, lp.PlotName, lp.AreaType, lp.PatthyCount, lp.TheppamCount, lp.PanHeightM, lp.PanWidthM
       FROM dbo.LocationPlots lp
       WHERE lp.IsActive = 1 ${locFilterSql}
       ORDER BY lp.LocationCode, lp.PlotOrder`,
      locParams
    );
    const sp = summaryRes.recordset[0];
    const ap = activePansRes.recordset[0];
    const scopeEn = entityFilter?.type === 'location' ? ` for ${entityFilter.label} (${entityFilter.code})` : '';
    const scopeTa = entityFilter?.type === 'location' ? ` (${entityFilter.label} / ${entityFilter.code})` : '';

    const answer = lang === 'ta'
      ? `உப்பளப் பண்ணைகள் & பாத்தி விவரம்${scopeTa}: மொத்தம் ${sp.PlotCount} செயல்பாட்டு நிலப்பிரிவுகள் (Plots) உள்ளன. மொத்த பாத்திகள்: ${sp.TotalPatthy}, மொத்த தெப்பங்கள்: ${sp.TotalTheppam}. (நிறுவனத்தில் மொத்தம் ${ap.ActiveSaltpans}/${ap.TotalSaltpans} பண்ணைகள் செயலில் உள்ளன).`
      : `Saltpan & plot breakdown${scopeEn}: ${sp.PlotCount} active plot(s) with ${fmtNum(sp.TotalPatthy, 0)} Patthy units and ${fmtNum(sp.TotalTheppam, 0)} Theppam units (across ${ap.ActiveSaltpans}/${ap.TotalSaltpans} active saltpan records).`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'செயலில் உள்ள பண்ணைகள்' : 'Active Saltpans', value: `${ap.ActiveSaltpans} / ${ap.TotalSaltpans}` },
        { label: lang === 'ta' ? 'நிலப்பிரிவுகள் (Plots)' : 'Active Plots', value: String(sp.PlotCount) },
        { label: lang === 'ta' ? 'மொத்த பாத்திகள்' : 'Total Patthy', value: fmtNum(sp.TotalPatthy, 0) },
        { label: lang === 'ta' ? 'மொத்த தெப்பங்கள்' : 'Total Theppam', value: fmtNum(sp.TotalTheppam, 0) },
      ],
      table: {
        title: lang === 'ta' ? 'இடம் வாரியான பாத்தி & தெப்பம் விவரம்' : 'Location Plots (Patthy & Theppam)',
        columns: [
          { key: 'LocationCode', label: lang === 'ta' ? 'குறியீடு' : 'Loc Code' },
          { key: 'LocationName', label: lang === 'ta' ? 'இடம்' : 'Location' },
          { key: 'PlotName', label: lang === 'ta' ? 'பிரிவு பெயர்' : 'Plot Name' },
          { key: 'PatthyCount', label: lang === 'ta' ? 'பாத்தி' : 'Patthy' },
          { key: 'TheppamCount', label: lang === 'ta' ? 'தெப்பம்' : 'Theppam' },
          { key: 'AreaType', label: lang === 'ta' ? 'வகை' : 'Type' },
        ],
        rows: plotRows.recordset,
      },
      routeHint: { label: lang === 'ta' ? 'அனைத்து பண்ணைகள்' : 'Open All Pans', path: '/all-pans' },
    };
  }

  if (intent === 'users') {
    const usersRes = await executeQuery(
      `SELECT u.UserId, u.Username, u.FullName, r.RoleName, u.IsActive,
              CONVERT(VARCHAR(16), u.LastLoginAt, 120) AS LastLoginAt
       FROM dbo.Users u
       INNER JOIN dbo.Roles r ON r.RoleId = u.RoleId
       ORDER BY r.RoleName, u.UserId`
    );
    const activeCount = usersRes.recordset.filter((u) => u.IsActive).length;
    const answer = lang === 'ta'
      ? `கணினியில் மொத்தம் ${usersRes.recordset.length} பயனர்கள் பதிவு செய்யப்பட்டுள்ளனர் (செயலில் உள்ளவர்கள்: ${activeCount}). அனைத்து பயனர் விவரங்களும் கீழே கொடுக்கப்பட்டுள்ளன.`
      : `There are ${usersRes.recordset.length} registered user(s) in SBM ERP (${activeCount} active). User details are displayed below.`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'மொத்த பயனர்கள்' : 'Total Users', value: String(usersRes.recordset.length) },
        { label: lang === 'ta' ? 'செயலில் உள்ளவர்கள்' : 'Active Users', value: String(activeCount) },
      ],
      table: {
        title: lang === 'ta' ? 'பயனர்கள் மற்றும் பொறுப்புகள்' : 'ERP Users & Roles',
        columns: [
          { key: 'Username', label: lang === 'ta' ? 'பயனர் பெயர்' : 'Username' },
          { key: 'FullName', label: lang === 'ta' ? 'முழு பெயர்' : 'Full Name' },
          { key: 'RoleName', label: lang === 'ta' ? 'பதவி / பங்கு' : 'Role' },
          { key: 'LastLoginAt', label: lang === 'ta' ? 'கடைசி உள்நுழைவு' : 'Last Login' },
        ],
        rows: usersRes.recordset,
      },
      routeHint: { label: lang === 'ta' ? 'பயனர் மேலாண்மை' : 'Open User Management', path: '/users' },
    };
  }

  // Default: Executive Overview (all key KPIs + recent daily reports)
  const kpiRes = await executeQuery(
    `SELECT
      (SELECT COUNT(*) FROM dbo.Saltpans WHERE IsActive = 1) AS TotalSaltpans,
      (SELECT COUNT(*) FROM dbo.Saltpans WHERE IsActive = 1 AND Status = 'ACTIVE') AS ActiveSaltpans,
      (SELECT COUNT(*) FROM dbo.LocationPlots WHERE IsActive = 1) AS ActivePlots,
      (SELECT ISNULL(SUM(ProductionQuantityMT),0) FROM dbo.SaltProduction WHERE ProductionDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED') AS SaltProductionMT,
      (SELECT ISNULL(SUM(CollectedQuantityMT),0) FROM dbo.GypsumEntries WHERE EntryDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED') AS GypsumCollectedMT,
      (SELECT ISNULL(SUM(Amount),0) FROM dbo.ExpenseRegister WHERE ExpenseDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED') AS OperatingExpenses,
      (SELECT ISNULL(SUM(ClosingStockMT),0) FROM dbo.StockRegister) AS TotalClosingStockMT,
      (SELECT ISNULL(SUM(TotalAmount),0) FROM dbo.DispatchRegister WHERE DispatchDate BETWEEN @StartDate AND @EndDate AND DeliveryStatus <> 'CANCELLED') AS DispatchRevenue,
      (SELECT COUNT(*) FROM dbo.Approvals WHERE CurrentStatus IN ('SUBMITTED','UNDER_REVIEW','CORRECTION_REQUESTED')) AS PendingApprovals,
      (SELECT COUNT(*) FROM dbo.BreakdownRecords WHERE Status <> 'RESOLVED') AS OpenBreakdowns`,
    dateParams
  );
  const recentRes = await executeQuery(
    `SELECT TOP 10
       CONVERT(VARCHAR(10), de.EntryDate, 120) AS EntryDate,
       s.PanNumber, s.PanName, u.FullName AS SupervisorName,
       de.SaltProductionMT, de.GypsumCollectedMT, de.BrineDensityBe, de.Status
     FROM dbo.DailyEntries de
     INNER JOIN dbo.Saltpans s ON s.SaltpanId = de.SaltpanId
     INNER JOIN dbo.Users u ON u.UserId = de.SupervisorId
     ORDER BY de.EntryDate DESC, de.DailyEntryId DESC`
  );

  const k = kpiRes.recordset[0];
  const answer = lang === 'ta'
    ? `${win.periodTa} காலத்திற்கான SBM Saltpan ERP தலைமைச் சுருக்கம்: செயலில் உள்ள பண்ணைகள் ${k.ActiveSaltpans}/${k.TotalSaltpans} (${k.ActivePlots} நிலப்பிரிவுகள்). உப்பு உற்பத்தி ${fmtNum(k.SaltProductionMT)} MT, ஜிப்சம் சேகரிப்பு ${fmtNum(k.GypsumCollectedMT)} MT, மொத்த செலவு ${fmtInr(k.OperatingExpenses)}, விற்பனை மதிப்பு ${fmtInr(k.DispatchRevenue)}, தற்போதைய கையிருப்பு ${fmtNum(k.TotalClosingStockMT)} MT. நிலுவையில் உள்ள ஒப்புதல்கள்: ${k.PendingApprovals}, தீர்க்கப்படாத இயந்திர பழுதுகள்: ${k.OpenBreakdowns}.`
    : `Executive overview for ${win.periodEn}: ${k.ActiveSaltpans}/${k.TotalSaltpans} active saltpans (${k.ActivePlots} active plots). Salt produced: ${fmtNum(k.SaltProductionMT)} MT, Gypsum collected: ${fmtNum(k.GypsumCollectedMT)} MT, Operating expenses: ${fmtInr(k.OperatingExpenses)}, Dispatch billing: ${fmtInr(k.DispatchRevenue)}, Closing stock: ${fmtNum(k.TotalClosingStockMT)} MT. Pending approvals: ${k.PendingApprovals}, Open machinery breakdowns: ${k.OpenBreakdowns}.`;

  return {
    language: lang,
    mode: 'erp-sql-engine',
    intent: 'overview',
    answer,
    highlights: [
      { label: lang === 'ta' ? 'செயலில் பண்ணைகள்' : 'Active Saltpans', value: `${k.ActiveSaltpans} / ${k.TotalSaltpans}` },
      { label: lang === 'ta' ? 'உப்பு உற்பத்தி' : 'Salt Produced', value: `${fmtNum(k.SaltProductionMT)} MT` },
      { label: lang === 'ta' ? 'ஜிப்சம்' : 'Gypsum Collected', value: `${fmtNum(k.GypsumCollectedMT)} MT` },
      { label: lang === 'ta' ? 'செலவுகள்' : 'Expenses', value: fmtInr(k.OperatingExpenses) },
      { label: lang === 'ta' ? 'விற்பனை மதிப்பு' : 'Dispatch Value', value: fmtInr(k.DispatchRevenue) },
      { label: lang === 'ta' ? 'கையிருப்பு' : 'Closing Stock', value: `${fmtNum(k.TotalClosingStockMT)} MT` },
    ],
    table: {
      title: lang === 'ta' ? 'சமீபத்திய தினசரி அறிக்கைகள்' : 'Recent Daily Reports',
      columns: [
        { key: 'EntryDate', label: lang === 'ta' ? 'தேதி' : 'Date' },
        { key: 'PanNumber', label: lang === 'ta' ? 'பண்ணை' : 'Pan' },
        { key: 'SupervisorName', label: lang === 'ta' ? 'மேற்பார்வையாளர்' : 'Supervisor' },
        { key: 'SaltProductionMT', label: lang === 'ta' ? 'உப்பு (MT)' : 'Salt (MT)' },
        { key: 'GypsumCollectedMT', label: lang === 'ta' ? 'ஜிப்சம் (MT)' : 'Gypsum (MT)' },
        { key: 'BrineDensityBe', label: lang === 'ta' ? 'அடர்த்தி (°Bé)' : 'Density (°Bé)' },
        { key: 'Status', label: lang === 'ta' ? 'நிலை' : 'Status' },
      ],
      rows: recentRes.recordset,
    },
    routeHint: { label: lang === 'ta' ? 'தினசரி அறிக்கைகள்' : 'Open Daily Reports', path: '/daily-entries' },
  };
}

/**
 * Main entry point for MD AI questions.
 */
async function askMdAssistant({ question, preferredLanguage = 'auto' }) {
  const detectedLang = detectQuestionLanguage(question, preferredLanguage);

  // If GEMINI_API_KEY is configured, try dynamic LLM -> safe SQL -> localized narration first
  if (process.env.GEMINI_API_KEY) {
    try {
      const llmResult = await tryGeminiAssistant(question, detectedLang);
      if (llmResult) return llmResult;
    } catch (err) {
      console.warn('[MD AI] Gemini fallback to built-in SQL engine:', err.message);
    }
  }

  return runBuiltInErpAssistant(question, detectedLang);
}

function getSuggestedPrompts() {
  return {
    en: [
      'Give me an executive overview for this month',
      'What is the total salt production and target achievement?',
      'Show operating expenses and cost per MT',
      'What is our current closing stock?',
      'Show recent dispatches and revenue',
      'Are there any pending approvals or breakdowns?',
    ],
    ta: [
      'இந்த மாத மொத்த உற்பத்தி மற்றும் செயல்பாட்டு சுருக்கம் என்ன?',
      'உப்பு உற்பத்தி எவ்வளவு மற்றும் இலக்கு நிலை என்ன?',
      'மொத்த செலவு மற்றும் டன் ஒன்றுக்கு செலவு எவ்வளவு?',
      'தற்போதைய சரக்கு கையிருப்பு எவ்வளவு உள்ளது?',
      'விற்பனை மற்றும் வாடிக்கையாளர் விநியோக விவரம் காட்டு',
      'நிலுவையில் உள்ள ஒப்புதல்கள் மற்றும் பழுதுகள் என்ன?',
    ],
  };
}

module.exports = {
  askMdAssistant,
  detectQuestionLanguage,
  getSuggestedPrompts,
};
