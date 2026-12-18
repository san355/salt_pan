const { executeQuery, sql } = require('../config/db');
const { round, calculateCostPerMT } = require('../utils/calculations');
const { syncDailySalaryLedger } = require('./salaryLedgerService');
const { resolveUploadFilePath } = require('./pipeInspectionService');

const TANGLISH_WORDS = new Set([
  'evlo', 'evvalavu', 'ethana', 'eththanai', 'eppadi', 'epdi', 'enna', 'ennavendru',
  'inniki', 'innaikku', 'intha', 'indha', 'nethu', 'matham', 'maatham', 'varam', 'vaaram',
  'naal', 'uppu', 'urpaththi', 'urpathi', 'selavu', 'varumanam', 'panam', 'patthy', 'paathi',
  'theppam', 'thozhilalar', 'aal', 'aatkal', 'iruppu', 'virpanai', 'vikka', 'sollu',
  'sollunga', 'kaattu', 'kaattunga', 'tharu', 'niluvai', 'iyanthiram', 'thanni', 'thaneer',
  'neer', 'adarthi', 'mazhai', 'echcharikkai', 'yaar', 'enga', 'engae', 'ellam', 'moththam',
  'motham', 'aruvadai', 'ilai', 'ilaippu', 'kanakku', 'vivaram', 'thakaval', 'thanglish',
  'sambalam', 'kooli',
]);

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

function parseDateWindow(question = '') {
  const q = question.toLowerCase();
  const now = new Date();
  const today = isoDate(now);
  const monthStart = `${today.slice(0, 8)}01`;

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

function fmtNum(val, decimals = 2) {
  return Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

function fmtInr(val) {
  return `₹${fmtNum(val, 2)}`;
}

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
- dbo.Saltpans(SaltpanId, PanNumber, PanName, AreaAcres, AreaHectares, PanType, CapacityKL, CurrentWaterLevelCm, CurrentWaterVolKL, Location, PlotId, PanCategory, PanWidthM, PanHeightM, WaterSupplyDone, WaterSuppliedDate, ExpectedHarvestDate, LastIntervalEntryDate, NextIntervalDueDate, Status, IsActive)
- dbo.LocationPlots(PlotId, LocationCode, LocationName, PlotName, PlotOrder, AreaType, PatthyCount, TheppamCount, SaltpanId, PanHeightM, PanWidthM, IsActive)
- dbo.SaltProduction(SaltProductionId, ProductionDate, SaltpanId, ProductId, ProductionQuantityMT, HarvestedQuantityMT, QualityGrade, TargetQuantityMT, Status)
- dbo.PanDailyEntries(PanEntryId, SaltpanId, EntryDate, EntryType /* 'DAILY' | 'INTERVAL' */, PanCategory, CurrentDegree, BrineDensity, WaterLevelCm, WaterDepth, TemperatureC, HarvestedSaltMT, GypsumCollectedMT, CompletedVerticalLines, CompletedHorizontalLines, WaterSupplyDone, WaterSuppliedDate, ExpectedHarvestDate, ApprovalStatus, ValidationStatus, IsDraft)
- dbo.PanPipeInspections(InspectionId, SaltpanId, InspectionDate, InspectionMonth, PhotoUrl, AiStatus /* 'CLEAN' | 'DIRTY' */, DirtPercentage, CleanPercentage, ConfidencePct, DetectedDetails, ActionRecommendation, SupervisorCleaned, Remarks, UploadedBy)
- dbo.GypsumEntries(GypsumEntryId, EntryDate, SaltpanId, FormationQuantityMT, CollectedQuantityMT, QualityGrade, Status)
- dbo.DailyEntries(DailyEntryId, EntryDate, SaltpanId, Shift, SupervisorId, RawSeawaterReceivedKL, WaterLevelCm, BrineDensityBe, SaltProductionMT, GypsumCollectedMT, WeatherCondition, RainfallMm, Status)
- dbo.ExpenseRegister(ExpenseId, ExpenseNumber, ExpenseDate, CategoryId, SaltpanId, Description, Amount, PaymentMethod, VendorName, Status)
- dbo.ExpenseCategories(CategoryId, CategoryName, IsProductionExpense, IsActive)
- dbo.StockRegister(StockId, ProductId, SaltpanId, OpeningStockMT, ProductionReceiptsMT, DispatchOutMT, ClosingStockMT)
- dbo.Products(ProductId, ProductCode, ProductName, Unit, Category, ReorderLevelMT, IsActive)
- dbo.ReportSettings(SettingKey, SettingValue)
- dbo.DispatchRegister(DispatchId, DispatchNumber, DispatchDate, ProductId, SaltpanId, CustomerId, VehicleNumber, QuantityMT, RatePerMT, TotalAmount, DeliveryStatus)
- dbo.Customers(CustomerId, CustomerCode, CustomerName, Location, Status)
- dbo.LabourAttendance(AttendanceId, AttendanceDate, EmployeeId, SaltpanId, Shift, AttendanceStatus, CalculatedWage, Status)
- dbo.Employees(EmployeeId, EmployeeCode, Name, Department, Designation, EmploymentType, WageRate, Status, IsActive, Location, SaltpanId)
- dbo.DailySalaryLedger(LedgerId, LedgerDate, OldPendingBalance, TodayWagesEarned, TodaySalarySent, NewPendingBalance, TotalCumulativeWages, TotalCumulativeSalarySent, UpdatedAt)
- dbo.WorkerSalaryPayments(PaymentId, PaymentDate, EmployeeId, SaltpanId, Location, AmountPaid, PaymentMethod, ReferenceNumber, Remarks, PaidBy)
- dbo.WorkerPermissionRequests(RequestId, RequestDate, SaltpanId, Location, RequestedWorkersCount, Reason, ProofPhotoUrl, Status, RequestedBy, ReviewedBy, ManagerRemarks)
- dbo.Approvals(ApprovalId, ModuleName, RecordId, SaltpanId, SubmittedBy, SubmittedAt, CurrentStatus)
- dbo.BreakdownRecords(BreakdownId, EquipmentId, SaltpanId, BreakdownDate, ProblemDescription, Severity, RepairCost, Status)
- dbo.Equipment(EquipmentId, EquipmentCode, EquipmentType, EquipmentName, Location, Status, IsActive)
- dbo.MachineTypes(MachineTypeId, TypeCode, TypeName, SubstituteCount, Description, IsActive)
- dbo.Machines(MachineId, MachineCode, MachineName, MachineType, Location, TotalCount, PurchaseDate, PurchaseCost, PurchasedFrom, MaintenanceIntervalHours, MaintenanceIntervalDays, LastMaintenanceDate, NextMaintenanceDueDate, OperatingHoursSinceMaint, MaintenanceStatus, IsActive)
- dbo.MachineDailyStatusLogs(StatusLogId, MachineId, SaltpanId, EntryDate, InUseCount, NotInUseCount, IssueNotWorkingCount, IssueDetails, GivenForRepairCount, RepairCost, VendorOrTechnician, RepairStatus, ExpectedReturnDate, OperatingHoursLogged, Remarks)
- dbo.DailyWaterEntries(WaterEntryId, EntryDate, SaltpanId, OpeningBalanceKL, IntakeKL, OutflowKL, LossKL, ClosingBalanceKL, WaterLevelCm, Status)
- dbo.PanReadings(ReadingId, ReadingDate, SaltpanId, DensityBe, WaterLevelCm, TemperatureC, WeatherCondition, IsAbnormal, Status)
- dbo.AlertEvents(AlertId, AlertType, Severity, PanId, Title, Message, DeliveryStatus, AcknowledgedAt, CreatedAt)
- dbo.CrystallizerCycles(CycleId, CrystallizerPanId, PatthyPanId, StartingDegree, ActualStartDate, ReminderDate, CycleStatus)
- dbo.Users(UserId, Username, FullName, RoleId, IsActive, LastLoginAt)
- dbo.Roles(RoleId, RoleName)
`.trim();

async function tryGeminiAssistant(question, lang) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const sqlPrompt = [
    'You are a Microsoft SQL Server 2022 data analyst for SBM Saltpan ERP.',
    'Generate ONE safe, read-only T-SQL SELECT query (with TOP 25 if returning rows) to answer the Managing Director question.',
    'Note: Areas/Locations are in dbo.LocationPlots.LocationCode and Plots are in dbo.LocationPlots.PlotName; individual pans link via dbo.Saltpans.PlotId = dbo.LocationPlots.PlotId.',
    'Note: Pending salary balances are in dbo.DailySalaryLedger (order by LedgerDate DESC for latest OldPendingBalance, TodayWagesEarned, TodaySalarySent, NewPendingBalance).',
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
 * Determine which ERP domain intent matches the MD's question.
 * Specific metrics outweigh structural words like plot/area/pan so
 * "production in west plot of a area" routes to saltProduction (filtered by West Plot).
 */
function classifyIntent(question = '') {
  const q = question.toLowerCase();

  const rules = [
    {
      intent: 'pipeInspections',
      weight: 3,
      score: [
        /\b(pipe|pipes|dirt|dirty|clean pipe|pipe photo|pipe inspection|mud in pipe|kuzhai)\b/i,
        /குழாய்|அழுக்கு|சுத்தம்/,
      ],
    },
    {
      intent: 'salaryLedger',
      weight: 3,
      score: [
        /\b(salary|salaries|pending salary|old balance|new balance|salary sent|payout|paid to workers|wage balance|sambalam|kooli|niluvai)\b/i,
        /சம்பளம்|நிலுவை சம்பளம்|கூலி பாக்கி/,
      ],
    },
    {
      intent: 'approvals',
      weight: 2.5,
      score: [
        /\b(approval|approvals|unapproved|pending approval|permission|permissions|approve|rejected|correction|niluvai)\b/i,
        /ஒப்புதல்|நிலுவை|நிராகரி|திருத்தம்|அனுமதி/,
      ],
    },
    {
      intent: 'saltProduction',
      weight: 2.5,
      score: [
        /\b(salt|production|produce|harvest|harvested|output|shortage|old production|new production|target|uppu|urpaththi|urpathi|aruvadai)\b/i,
        /உப்பு|உற்பத்தி|அறுவடை|இலக்கு|குறைபாடு/,
      ],
    },
    {
      intent: 'gypsum',
      weight: 2.5,
      score: [
        /\b(gypsum)\b/i,
        /ஜிப்சம்/,
      ],
    },
    {
      intent: 'expenses',
      weight: 2.5,
      score: [
        /\b(expense|expenses|cost|spend|spending|amount|budget|selavu|panam|kanakku)\b/i,
        /செலவு|பணம்|தொகை|கணக்கு|விலை/,
      ],
    },
    {
      intent: 'stock',
      weight: 2.5,
      score: [
        /\b(stock|inventory|reorder|warehouse|closing stock|iruppu)\b/i,
        /இருப்பு|ஸ்டாக்|சரக்கு|கையிருப்பு/,
      ],
    },
    {
      intent: 'dispatch',
      weight: 2.5,
      score: [
        /\b(dispatch|dispatched|sales|sale|delivery|customer|customers|vehicle|revenue|virpanai|vikka)\b/i,
        /விற்பனை|விநியோகம்|வாடிக்கையாளர்|அனுப்பிய|டெலிவரி/,
      ],
    },
    {
      intent: 'labour',
      weight: 2,
      score: [
        /\b(labour|labor|worker|workers|employee|employees|staff|attendance|absent|absences|present|wage|wages|thozhilalar|aal|aatkal)\b/i,
        /தொழிலாளர்|ஆட்கள்|வருகை|வராதவர்கள்|பணியாளர்/,
      ],
    },
    {
      intent: 'machinery',
      weight: 2.5,
      score: [
        /\b(machine|machines|machinery|equipment|pump|pumps|motor|substitute|substitutes|breakdown|breakdowns|repair|repairs|maintenance|overdue|iyanthiram|iyanthirangal)\b/i,
        /இயந்திர|பழுது|பராமரிப்பு|பம்ப்|மெஷின்|மாற்று/,
      ],
    },
    {
      intent: 'waterAndDensity',
      weight: 2,
      score: [
        /\b(water|seawater|brine|density|baume|be|weather|rain|rainfall|temperature|water depth|water level|thanni|thaneer|neer|adarthi|mazhai)\b/i,
        /தண்ணீர்|நீர்|கடல்நீர்|அடர்த்தி|பாகை|வானிலை|மழை|வெப்பநிலை/,
      ],
    },
    {
      intent: 'alertsAndCycles',
      weight: 2,
      score: [
        /\b(alert|alerts|reminder|reminders|exception|exceptions|abnormal|warning|cycle|cycles|crystallizer|interval|echcharikkai)\b/i,
        /எச்சரிக்கை|நினைவூட்டல்|அசாதாரண|சுழற்சி|படிகமாக்கல்/,
      ],
    },
    {
      intent: 'pansAndPlots',
      weight: 1,
      score: [
        /\b(pan|pans|saltpan|saltpans|plot|plots|location|locations|patthy|paathi|theppam|acres|area|enga|engae)\b/i,
        /பாத்தி|தெப்பம்|பண்ணை|உப்பளம்|இடம்|நிலம்|பரப்பளவு/,
      ],
    },
    {
      intent: 'users',
      weight: 2,
      score: [
        /\b(user|users|supervisor|supervisors|manager|managers|login|role|roles|yaar)\b/i,
        /பயனர்|மேற்பார்வையாளர்|மேலாளர்|யார்/,
      ],
    },
  ];

  let bestIntent = 'overview';
  let bestScore = 0;

  for (const r of rules) {
    let hits = 0;
    for (const rx of r.score) {
      const m = question.match(new RegExp(rx.source, rx.flags.includes('i') ? 'gi' : 'g'));
      if (m) hits += m.length;
    }
    const weighted = hits * r.weight;
    if (weighted > bestScore) {
      bestScore = weighted;
      bestIntent = r.intent;
    }
  }

  if (bestScore === 0 || (/\b(overview|summary|everything|full report)\b/i.test(q) && bestScore <= 2)) {
    if (bestScore === 0) bestIntent = 'overview';
  }
  return bestIntent;
}

/**
 * Detect specific Area (LocationCode/Name), Plot(s) (PlotName), Saltpan, or Active/Inactive scope.
 */
async function detectEntityFilters(question = '') {
  const rawLower = question.trim().toLowerCase();
  const norm = (s = '') => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const qNorm = norm(question);
  const res = {
    locationCode: null,
    locationLabel: null,
    plotIds: [],
    plotLabels: [],
    saltpanId: null,
    panNumber: null,
    panName: null,
    panStatus: null, // 'ACTIVE' | 'INACTIVE' | null
    panCategory: null, // 'PATTHY' | 'THEPPAM' | null
  };
  if (rawLower.length < 2) return res;

  if (/\b(inactive pans?|inactive saltpans?)\b/i.test(rawLower)) {
    res.panStatus = 'INACTIVE';
  } else if (/\b(active pans?|active saltpans?)\b/i.test(rawLower)) {
    res.panStatus = 'ACTIVE';
  }

  if (/\b(patthy|paathi|pathi)\b/i.test(rawLower) || /பாத்தி/.test(question)) {
    res.panCategory = 'PATTHY';
  } else if (/\b(theppam|thippam)\b/i.test(rawLower) || /தெப்பம்/.test(question)) {
    res.panCategory = 'THEPPAM';
  }

  const plotsRes = await executeQuery(`
    SELECT PlotId, LocationCode, LocationName, PlotName, SaltpanId
    FROM dbo.LocationPlots
    WHERE IsActive = 1
    ORDER BY LEN(PlotName) DESC, PlotId ASC
  `);
  const allPlots = plotsRes.recordset || [];

  // 1. Match Area / LocationCode / LocationName (handles hyphens/spaces like "tsm 1" -> "TSM-1")
  const distinctLocs = [];
  const seenLoc = new Set();
  for (const row of allPlots) {
    const code = (row.LocationCode || '').trim();
    if (code && !seenLoc.has(code.toLowerCase())) {
      seenLoc.add(code.toLowerCase());
      distinctLocs.push({ code, name: (row.LocationName || code).trim() });
    }
  }
  distinctLocs.sort((a, b) => b.code.length - a.code.length);

  for (const loc of distinctLocs) {
    const lcRaw = loc.code.toLowerCase();
    const lcNorm = norm(loc.code);
    const lnNorm = norm(loc.name);
    const rxRaw = lcRaw ? new RegExp(`(^|[^a-z0-9])${lcRaw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i') : null;
    const rxNorm = lcNorm ? new RegExp(`(^|\\s)${lcNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`, 'i') : null;
    const rxTight = lcNorm.includes(' ')
      ? new RegExp(`(^|\\s)${lcNorm.replace(/\s+/g, '')}(\\s|$)`, 'i')
      : null;

    if ((rxRaw && rxRaw.test(rawLower)) || (rxNorm && rxNorm.test(qNorm)) || (rxTight && rxTight.test(qNorm))) {
      res.locationCode = loc.code;
      res.locationLabel = loc.name;
      break;
    }
    if (lnNorm && lnNorm.length >= 3 && new RegExp(`(^|\\s)${lnNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`, 'i').test(qNorm)) {
      res.locationCode = loc.code;
      res.locationLabel = loc.name;
      break;
    }
  }

  // 2. Match PlotName (e.g., "aks north plot" -> "AKS"/"NORTH", "melmanthai north" -> "North Plot", "west plot", "plot 2", "plot a")
  const matchedPlots = [];
  for (const pl of allPlots) {
    if (res.locationCode && pl.LocationCode !== res.locationCode) continue;
    const pName = (pl.PlotName || '').trim().toLowerCase();
    const pNorm = norm(pName);
    if (!pNorm) continue;

    const pCore = pNorm.replace(/\bplot\b/g, '').trim();

    if (pNorm.length >= 3 && new RegExp(`(^|\\s)${pNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`, 'i').test(qNorm)) {
      matchedPlots.push(pl);
    } else if (res.locationCode && pCore.length >= 3 && new RegExp(`(^|\\s)${pCore.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`, 'i').test(qNorm)) {
      matchedPlots.push(pl);
    } else if (pNorm.length <= 2) {
      const escaped = pNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const shortRx = res.locationCode
        ? new RegExp(`\\b(?:plot\\s+${escaped}|${escaped}\\s+plot)\\b|(?:^|\\s)${escaped}(?:\\s|$)`, 'i')
        : new RegExp(`\\b(?:plot\\s+${escaped}|${escaped}\\s+plot)\\b`, 'i');
      if (shortRx.test(qNorm)) {
        matchedPlots.push(pl);
      }
    }
  }
  if (matchedPlots.length > 0) {
    res.plotIds = matchedPlots.map((p) => p.PlotId);
    res.plotLabels = matchedPlots.map((p) => `${p.LocationCode} / ${p.PlotName}`);
    if (!res.locationCode) {
      const uniqueLocs = [...new Set(matchedPlots.map((p) => p.LocationCode).filter(Boolean))];
      if (uniqueLocs.length === 1) {
        res.locationCode = uniqueLocs[0];
        res.locationLabel = matchedPlots[0].LocationName || uniqueLocs[0];
      }
    }
  }

  // 3. Match exact PanNumber e.g. TSM-1-PAT-01 or AKS-NORTH-T01-69-438 or PAN-01
  const panMatch = question.match(/\b([A-Z0-9]+(?:-[A-Z0-9]+){2,}|PAN-\d{1,3})\b/i);
  if (panMatch) {
    const panCode = panMatch[1].toUpperCase();
    const panRes = await executeQuery(
      `SELECT TOP 1 SaltpanId, PanNumber, PanName, Location FROM dbo.Saltpans WHERE UPPER(PanNumber) = @PanNumber`,
      [{ name: 'PanNumber', type: sql.NVarChar(60), value: panCode }]
    );
    if (panRes.recordset[0]) {
      res.saltpanId = panRes.recordset[0].SaltpanId;
      res.panNumber = panRes.recordset[0].PanNumber;
      res.panName = panRes.recordset[0].PanName;
    }
  }

  return res;
}

function buildSaltpanScopeClause(entityFilter, panAlias = 's') {
  const conds = [];
  const params = [];

  if (entityFilter?.saltpanId) {
    conds.push(`${panAlias}.SaltpanId = @FilterSaltpanId`);
    params.push({ name: 'FilterSaltpanId', type: sql.Int, value: entityFilter.saltpanId });
  }
  if (entityFilter?.locationCode) {
    conds.push(`${panAlias}.Location = @FilterLocationCode`);
    params.push({ name: 'FilterLocationCode', type: sql.NVarChar(150), value: entityFilter.locationCode });
  }
  if (entityFilter?.plotIds && entityFilter.plotIds.length > 0) {
    const idCsv = entityFilter.plotIds.map(Number).filter(Boolean).join(',');
    conds.push(`(${panAlias}.PlotId IN (${idCsv}) OR ${panAlias}.SaltpanId IN (SELECT SaltpanId FROM dbo.LocationPlots WHERE PlotId IN (${idCsv}) AND SaltpanId IS NOT NULL))`);
  }
  if (entityFilter?.panStatus) {
    conds.push(`${panAlias}.Status = @FilterPanStatus`);
    params.push({ name: 'FilterPanStatus', type: sql.NVarChar(30), value: entityFilter.panStatus });
  }
  if (entityFilter?.panCategory) {
    conds.push(`${panAlias}.PanCategory = @FilterPanCategory`);
    params.push({ name: 'FilterPanCategory', type: sql.NVarChar(30), value: entityFilter.panCategory });
  }

  const scopeParts = [];
  if (entityFilter?.plotLabels?.length) scopeParts.push(entityFilter.plotLabels.join(', '));
  else if (entityFilter?.locationCode) scopeParts.push(`Area ${entityFilter.locationCode}`);
  if (entityFilter?.panCategory) scopeParts.push(entityFilter.panCategory === 'PATTHY' ? 'Patthy' : 'Theppam');
  if (entityFilter?.panNumber) scopeParts.push(entityFilter.panNumber);
  if (entityFilter?.panStatus) scopeParts.push(`${entityFilter.panStatus} pans`);

  return {
    sqlClause: conds.length > 0 ? ` AND ${conds.join(' AND ')}` : '',
    params,
    scopeLabel: scopeParts.join(' • '),
  };
}

async function runBuiltInErpAssistant(question, lang) {
  const win = parseDateWindow(question);
  const intent = classifyIntent(question);
  const entityFilter = await detectEntityFilters(question);
  const scope = buildSaltpanScopeClause(entityFilter, 's');
  const today = isoDate(new Date());

  const dateParams = [
    { name: 'Today', type: sql.Date, value: today },
    { name: 'StartDate', type: sql.Date, value: win.startDate },
    { name: 'EndDate', type: sql.Date, value: win.endDate },
    ...scope.params,
  ];

  if (intent === 'pipeInspections') {
    const pipesRes = await executeQuery(
      `SELECT TOP 50
         p.InspectionId,
         CONVERT(VARCHAR(10), p.InspectionDate, 120) AS InspectionDate,
         p.InspectionMonth, s.Location, s.PanNumber, p.AiStatus, p.DirtPercentage,
         p.DetectedDetails, p.ActionRecommendation, p.PhotoUrl, u.FullName AS UploadedByName
       FROM dbo.PanPipeInspections p
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = p.SaltpanId
       INNER JOIN dbo.Users u ON u.UserId = p.UploadedBy
       WHERE ISNULL(LTRIM(RTRIM(p.PhotoUrl)), '') <> '' ${scope.sqlClause}
       ORDER BY p.InspectionDate DESC, p.InspectionId DESC`,
      dateParams
    );
    const uploadedRows = (pipesRes.recordset || []).filter((r) => Boolean(resolveUploadFilePath(r.PhotoUrl)));
    const dirtyCount = uploadedRows.filter((r) => r.AiStatus === 'DIRTY').length;
    const cleanCount = uploadedRows.filter((r) => r.AiStatus === 'CLEAN').length;
    const totalCount = uploadedRows.length;

    const answer = totalCount === 0
      ? (lang === 'ta'
          ? 'இதுவரை எந்த பண்ணைக்கும் மாதாந்திர குழாய் புகைப்படம் பதிவேற்றப்படவில்லை.'
          : 'No monthly pipe photos have been uploaded yet.')
      : (lang === 'ta'
          ? `மாதாந்திர குழாய் (Pipe) AI ஆய்வு விவரம்: மொத்தம் ${totalCount} புகைப்பட ஆய்வுகள். சுத்தமானவை (CLEAN): ${cleanCount}, அழுக்கு கண்டறியப்பட்டவை (DIRTY): ${dirtyCount}.`
          : `Monthly Pipe AI Inspection summary: ${totalCount} photo inspection(s) recorded — ${cleanCount} CLEAN, ${dirtyCount} DIRTY requiring pipe cleaning.`);

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'மொத்த ஆய்வுகள்' : 'Uploaded Photo Inspections', value: String(totalCount) },
        { label: lang === 'ta' ? 'சுத்தமானவை' : 'Clean Pipes', value: String(cleanCount) },
        { label: lang === 'ta' ? 'அழுக்கு (சுத்தம் தேவை)' : 'Dirty (Clean Needed)', value: String(dirtyCount) },
      ],
      table: totalCount > 0 ? {
        title: lang === 'ta' ? 'மாதாந்திர குழாய் AI ஆய்வுகள்' : 'Monthly Pipe Photo & AI Analysis',
        columns: [
          { key: 'InspectionDate', label: 'Date' },
          { key: 'Location', label: 'Area' },
          { key: 'PanNumber', label: 'Pan' },
          { key: 'AiStatus', label: 'AI Status' },
          { key: 'DirtPercentage', label: 'Dirt %' },
          { key: 'DetectedDetails', label: 'AI Detected Details' },
        ],
        rows: uploadedRows.slice(0, 20),
      } : null,
      routeHint: { label: lang === 'ta' ? 'தினசரி பண்ணை அறிக்கைகள்' : 'Open Daily Pan Reports', path: '/pan-data' },
    };
  }

  if (intent === 'salaryLedger') {
    const summary = await syncDailySalaryLedger(today);
    const [ledgerRes, paymentsRes] = await Promise.all([
      executeQuery(`
        SELECT TOP 15
          CONVERT(VARCHAR(10), LedgerDate, 120) AS LedgerDate,
          OldPendingBalance, TodayWagesEarned, TodaySalarySent, NewPendingBalance,
          TotalCumulativeWages, TotalCumulativeSalarySent
        FROM dbo.DailySalaryLedger
        ORDER BY LedgerDate DESC
      `),
      executeQuery(`
        SELECT TOP 12
          CONVERT(VARCHAR(10), p.PaymentDate, 120) AS PaymentDate,
          p.AmountPaid, p.PaymentMethod,
          COALESCE(e.Name, p.Location, 'All Workers Batch') AS PaidTo,
          ISNULL(p.ReferenceNumber, '-') AS Reference,
          u.FullName AS PaidBy
        FROM dbo.WorkerSalaryPayments p
        LEFT JOIN dbo.Employees e ON e.EmployeeId = p.EmployeeId
        INNER JOIN dbo.Users u ON u.UserId = p.PaidBy
        ORDER BY p.PaymentDate DESC, p.PaymentId DESC
      `),
    ]);

    const answer = lang === 'ta'
      ? `தொழிலாளர் சம்பள நிலுவை விவரம் (${summary.ledgerDate}): பழைய நிலுவை ${fmtInr(summary.oldBalance)}, இன்றைய கூலி ${fmtInr(summary.todayWagesEarned)}, இன்று அனுப்பிய சம்பளம் ${fmtInr(summary.todaySalarySent)}, புதிய நிலுவை (Pending Salary) ${fmtInr(summary.newBalance)}. இதுவரை மொத்த கூலி ${fmtInr(summary.totalCumulativeWages)}, மொத்தம் அனுப்பிய சம்பளம் ${fmtInr(summary.totalCumulativeSalarySent)}.`
      : `Worker salary balance summary (${summary.ledgerDate}): Old pending balance is ${fmtInr(summary.oldBalance)}, today's wages earned ${fmtInr(summary.todayWagesEarned)}, salary sent today ${fmtInr(summary.todaySalarySent)}, and new pending salary balance is ${fmtInr(summary.newBalance)}. Cumulative wages: ${fmtInr(summary.totalCumulativeWages)}, total salary sent: ${fmtInr(summary.totalCumulativeSalarySent)}.`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'பழைய நிலுவை' : 'Old Balance', value: fmtInr(summary.oldBalance) },
        { label: lang === 'ta' ? 'இன்றைய கூலி' : "Today's Wages", value: fmtInr(summary.todayWagesEarned) },
        { label: lang === 'ta' ? 'அனுப்பிய சம்பளம் (மொத்தம்)' : 'Salary Sent (Total)', value: fmtInr(summary.totalCumulativeSalarySent) },
        { label: lang === 'ta' ? 'புதிய நிலுவை (Pending)' : 'New Pending Salary', value: fmtInr(summary.newBalance) },
      ],
      table: ledgerRes.recordset.length > 0
        ? {
            title: lang === 'ta' ? 'தினசரி சம்பள நிலுவை கணக்கு' : 'Daily Auto-Updated Salary Ledger',
            columns: [
              { key: 'LedgerDate', label: lang === 'ta' ? 'தேதி' : 'Date' },
              { key: 'OldPendingBalance', label: lang === 'ta' ? 'பழைய நிலுவை (₹)' : 'Old Balance (₹)' },
              { key: 'TodayWagesEarned', label: lang === 'ta' ? 'கூலி (₹)' : 'Wages Earned (₹)' },
              { key: 'TodaySalarySent', label: lang === 'ta' ? 'அனுப்பியது (₹)' : 'Salary Sent (₹)' },
              { key: 'NewPendingBalance', label: lang === 'ta' ? 'புதிய நிலுவை (₹)' : 'New Pending (₹)' },
            ],
            rows: ledgerRes.recordset,
          }
        : {
            title: lang === 'ta' ? 'சம்பள பணம் அனுப்பிய பதிவுகள்' : 'Salary Payments Sent',
            columns: [
              { key: 'PaymentDate', label: lang === 'ta' ? 'தேதி' : 'Date' },
              { key: 'AmountPaid', label: lang === 'ta' ? 'தொகை (₹)' : 'Amount (₹)' },
              { key: 'PaymentMethod', label: lang === 'ta' ? 'முறை' : 'Method' },
              { key: 'PaidTo', label: lang === 'ta' ? 'பெறுநர்' : 'Paid To' },
              { key: 'PaidBy', label: lang === 'ta' ? 'அனுப்பியவர்' : 'Sent By' },
            ],
            rows: paymentsRes.recordset,
          },
      routeHint: { label: lang === 'ta' ? 'சம்பளம் & தொழிலாளர் பக்கம்' : 'Open Salary & Labour', path: '/labour?tab=wages' },
    };
  }

  if (intent === 'saltProduction') {
    const [
      prodRes, activeSplitRes, settingsRes, oldNewRes, panDailyRes,
      byPlotRes, byPanRes, targetRes, scopeMetaRes, allTimeProdRes, scopedDailyBreakdownRes,
    ] = await Promise.all([
      executeQuery(
        `SELECT
           ISNULL(SUM(sp.ProductionQuantityMT), 0) AS TotalProducedMT,
           ISNULL(SUM(sp.HarvestedQuantityMT), 0) AS TotalHarvestedMT,
           COUNT(*) AS RecordCount
         FROM dbo.SaltProduction sp
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
         WHERE sp.ProductionDate BETWEEN @StartDate AND @EndDate
           AND sp.Status <> 'REJECTED'
           ${scope.sqlClause}`,
        dateParams
      ),
      executeQuery(
        `SELECT
           ISNULL(SUM(CASE WHEN s.IsActive = 1 AND s.Status = 'ACTIVE' THEN sp.ProductionQuantityMT ELSE 0 END), 0) AS ActiveMT,
           ISNULL(SUM(CASE WHEN s.IsActive = 0 OR s.Status <> 'ACTIVE' THEN sp.ProductionQuantityMT ELSE 0 END), 0) AS InactiveMT
         FROM dbo.SaltProduction sp
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
         WHERE sp.ProductionDate BETWEEN @StartDate AND @EndDate
           AND sp.Status <> 'REJECTED'
           ${scope.sqlClause}`,
        dateParams
      ),
      executeQuery(`SELECT SettingKey, SettingValue FROM dbo.ReportSettings WHERE SettingKey IN ('MD_LOAD_IN_COST_PER_MT')`),
      executeQuery(
        `SELECT
           ISNULL(SUM(CASE WHEN sp.ProductionDate = DATEADD(DAY, -1, @EndDate) THEN sp.ProductionQuantityMT ELSE 0 END), 0) AS OldProdMT,
           ISNULL(SUM(CASE WHEN sp.ProductionDate = @EndDate THEN sp.ProductionQuantityMT ELSE 0 END), 0) AS NewProdMT
         FROM dbo.SaltProduction sp
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
         WHERE sp.ProductionDate IN (DATEADD(DAY, -1, @EndDate), @EndDate)
           AND sp.Status <> 'REJECTED' AND s.Status = 'ACTIVE'
           ${scope.sqlClause}`,
        dateParams
      ),
      executeQuery(
        `SELECT
           ISNULL(SUM(pde.HarvestedSaltMT), 0) AS PanDailySaltMT,
           ISNULL(SUM(pde.GypsumCollectedMT), 0) AS PanDailyGypsumMT,
           ISNULL(AVG(CAST(pde.CurrentDegree AS FLOAT)), 0) AS AvgDensityBe,
           COUNT(*) AS PanEntryCount,
           CONVERT(VARCHAR(10), MAX(pde.EntryDate), 120) AS LatestEntryDate
         FROM dbo.PanDailyEntries pde
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = pde.SaltpanId
         WHERE pde.EntryDate BETWEEN @StartDate AND @EndDate
           AND pde.IsDraft = 0 AND pde.ApprovalStatus <> 'REJECTED'
           ${scope.sqlClause}`,
        dateParams
      ),
      executeQuery(
        `SELECT TOP 15
           ISNULL(lp.LocationCode, ISNULL(s.Location, '-')) AS AreaCode,
           ISNULL(lp.PlotName, 'Direct Pan') AS PlotName,
           ISNULL(SUM(sp.ProductionQuantityMT), 0) AS ProducedMT,
           ISNULL(SUM(sp.HarvestedQuantityMT), 0) AS HarvestedMT
         FROM dbo.SaltProduction sp
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
         LEFT JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId
         WHERE sp.ProductionDate BETWEEN @StartDate AND @EndDate
           AND sp.Status <> 'REJECTED'
           ${scope.sqlClause}
         GROUP BY ISNULL(lp.LocationCode, ISNULL(s.Location, '-')), ISNULL(lp.PlotName, 'Direct Pan')
         ORDER BY ProducedMT DESC`,
        dateParams
      ),
      executeQuery(
        `SELECT TOP 15
           s.PanNumber,
           s.PanName,
           ISNULL(s.Location, '-') AS Location,
           ISNULL(lp.PlotName, '-') AS PlotName,
           s.Status AS PanStatus,
           ISNULL(SUM(sp.ProductionQuantityMT), 0) AS ProducedMT,
           ISNULL(SUM(sp.HarvestedQuantityMT), 0) AS HarvestedMT
         FROM dbo.SaltProduction sp
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
         LEFT JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId
         WHERE sp.ProductionDate BETWEEN @StartDate AND @EndDate
           AND sp.Status <> 'REJECTED'
           ${scope.sqlClause}
         GROUP BY s.PanNumber, s.PanName, s.Location, lp.PlotName, s.Status
         ORDER BY ProducedMT DESC`,
        dateParams
      ),
      executeQuery(
        `SELECT ISNULL(SUM(pt.TargetQuantityMT), 0) AS TargetMT
         FROM dbo.ProductionTargets pt
         INNER JOIN dbo.Products p ON p.ProductId = pt.ProductId AND p.Category = 'SALT'
         WHERE pt.TargetYear = YEAR(@EndDate) AND pt.TargetMonth = MONTH(@EndDate) AND pt.IsActive = 1`,
        dateParams
      ),
      executeQuery(
        `SELECT
           COUNT(*) AS TotalPans,
           SUM(CASE WHEN s.Status = 'ACTIVE' THEN 1 ELSE 0 END) AS ActivePans,
           SUM(CASE WHEN s.PanCategory = 'PATTHY' THEN 1 ELSE 0 END) AS PatthyCount,
           SUM(CASE WHEN s.PanCategory = 'THEPPAM' THEN 1 ELSE 0 END) AS TheppamCount,
           ISNULL(SUM(s.AreaAcres), 0) AS TotalAcres
         FROM dbo.Saltpans s
         WHERE s.IsActive = 1 AND ISNULL(s.PanCategory, '') <> 'PLOT_MASTER'
           ${scope.sqlClause}`,
        dateParams
      ),
      executeQuery(
        `SELECT
           ISNULL(SUM(sp.ProductionQuantityMT), 0) AS AllTimeSaltMT,
           ISNULL(SUM(sp.HarvestedQuantityMT), 0) AS AllTimeHarvestedMT,
           COUNT(*) AS AllTimeRecords,
           CONVERT(VARCHAR(10), MAX(sp.ProductionDate), 120) AS LatestProdDate
         FROM dbo.SaltProduction sp
         INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
         WHERE sp.Status <> 'REJECTED'
           ${scope.sqlClause}`,
        dateParams
      ),
      scope.scopeLabel
        ? executeQuery(
            `SELECT TOP 15
               s.PanNumber,
               ISNULL(lp.PlotName, '-') AS PlotName,
               ISNULL(s.PanCategory, s.PanType) AS Category,
               s.Status AS PanStatus,
               ISNULL(SUM(pde.HarvestedSaltMT), 0) AS SaltMT,
               ISNULL(SUM(pde.GypsumCollectedMT), 0) AS GypsumMT,
               MAX(pde.CurrentDegree) AS LatestDensityBe,
               CONVERT(VARCHAR(10), MAX(pde.EntryDate), 120) AS LastEntryDate
             FROM dbo.Saltpans s
             LEFT JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId
             LEFT JOIN dbo.PanDailyEntries pde
               ON pde.SaltpanId = s.SaltpanId
               AND pde.IsDraft = 0
               AND pde.ApprovalStatus <> 'REJECTED'
               AND pde.EntryDate BETWEEN @StartDate AND @EndDate
             WHERE s.IsActive = 1 AND ISNULL(s.PanCategory, '') <> 'PLOT_MASTER'
               ${scope.sqlClause}
             GROUP BY s.PanNumber, lp.PlotName, ISNULL(s.PanCategory, s.PanType), s.Status
             ORDER BY SaltMT DESC, GypsumMT DESC, LatestDensityBe DESC, s.PanNumber ASC`,
            dateParams
          )
        : Promise.resolve({ recordset: [] }),
    ]);

    const row = prodRes.recordset[0];
    const split = activeSplitRes.recordset[0] || {};
    const rateVal = Number(settingsRes.recordset?.[0]?.SettingValue);
    const loadInRate = Number.isFinite(rateVal) ? rateVal : 10000;
    const activeMT = round(split.ActiveMT || 0, 2);
    const inactiveMT = round(split.InactiveMT || 0, 2);
    const activeMoney = round(activeMT * loadInRate, 2);
    const inactiveMoney = round(inactiveMT * loadInRate, 2);
    const on = oldNewRes.recordset[0] || {};
    const pd = panDailyRes.recordset[0] || {};
    const meta = scopeMetaRes.recordset[0] || {};
    const allTime = allTimeProdRes.recordset[0] || {};
    const targetMT = Number(targetRes.recordset[0]?.TargetMT || 0);
    const produced = round(row.TotalProducedMT, 2);
    const harvested = round(row.TotalHarvestedMT, 2);
    const panDailySalt = round(pd.PanDailySaltMT, 2);
    const panDailyGypsum = round(pd.PanDailyGypsumMT, 2);
    const avgDensity = round(pd.AvgDensityBe, 2);
    const oldProd = round(on.OldProdMT, 2);
    const newProd = round(on.NewProdMT, 2);
    const shortage = round(Math.max(0, oldProd - newProd), 2);
    const achPct = targetMT > 0 ? round((produced / targetMT) * 100, 1) : 0;

    const scopeEn = scope.scopeLabel ? ` for ${scope.scopeLabel}` : '';
    const scopeTa = scope.scopeLabel ? ` (${scope.scopeLabel})` : '';

    let answer;
    if (scope.scopeLabel) {
      const panCountSummaryEn = `${fmtNum(meta.PatthyCount || 0, 0)} Patthy, ${fmtNum(meta.TheppamCount || 0, 0)} Theppam (${fmtNum(meta.TotalPans || 0, 0)} pans, ${fmtNum(meta.TotalAcres || 0, 2)} Acres)`;
      const panCountSummaryTa = `${fmtNum(meta.PatthyCount || 0, 0)} பாத்தி, ${fmtNum(meta.TheppamCount || 0, 0)} தெப்பம் (${fmtNum(meta.TotalPans || 0, 0)} பண்ணைகள், ${fmtNum(meta.TotalAcres || 0, 2)} ஏக்கர்)`;
      if (produced === 0 && harvested === 0 && panDailySalt === 0) {
        const extraDailyEn = pd.PanEntryCount > 0
          ? ` However, ${pd.PanEntryCount} daily pan entry/entries were logged here (Gypsum collected: ${fmtNum(panDailyGypsum)} MT, Avg Brine Density: ${avgDensity}° Bé, latest entry: ${pd.LatestEntryDate}).`
          : '';
        const extraDailyTa = pd.PanEntryCount > 0
          ? ` ஆனால் ${pd.PanEntryCount} தினசரி பண்ணை பதிவுகள் உள்ளன (ஜிப்சம்: ${fmtNum(panDailyGypsum)} MT, சராசரி அடர்த்தி: ${avgDensity}° Bé, கடைசி தேதி: ${pd.LatestEntryDate}).`
          : '';
        const allTimeEn = Number(allTime.AllTimeSaltMT || 0) > 0
          ? ` All-time recorded salt production here is ${fmtNum(allTime.AllTimeSaltMT)} MT (latest: ${allTime.LatestProdDate}).`
          : ' Total all-time salt production recorded for this plot/area is 0 MT.';
        const allTimeTa = Number(allTime.AllTimeSaltMT || 0) > 0
          ? ` இதுவரை மொத்த உப்பு உற்பத்தி: ${fmtNum(allTime.AllTimeSaltMT)} MT (கடைசி தேதி: ${allTime.LatestProdDate}).`
          : ' இதுவரை இப்பகுதி/பிரிவில் உப்பு உற்பத்தி எதுவும் பதிவு செய்யப்படவில்லை (0 MT).';
        answer = lang === 'ta'
          ? `${scope.scopeLabel} (${panCountSummaryTa}): ${win.periodTa} காலத்தில் உப்பு உற்பத்தி பதிவுகள் எதுவும் இல்லை (0 MT).${allTimeTa}${extraDailyTa}`
          : `In ${scope.scopeLabel} (${panCountSummaryEn}): Salt production for ${win.periodEn} is 0 MT (no salt production entries recorded for this period).${allTimeEn}${extraDailyEn}`;
      } else {
        answer = lang === 'ta'
          ? `${scope.scopeLabel} (${panCountSummaryTa}) — ${win.periodTa} உப்பு உற்பத்தி விவரம்: மொத்த உற்பத்தி ${fmtNum(produced)} MT (${row.RecordCount} பதிவுகள்), அறுவடை ${fmtNum(harvested)} MT.${panDailySalt > 0 || panDailyGypsum > 0 ? ` தினசரி பண்ணை அறிக்கை: உப்பு ${fmtNum(panDailySalt)} MT, ஜிப்சம் ${fmtNum(panDailyGypsum)} MT.` : ''} செயல் பண்ணை: ${fmtNum(activeMT)} MT (${fmtInr(activeMoney)}), செயலற்ற பண்ணை: ${fmtNum(inactiveMT)} MT (${fmtInr(inactiveMoney)}). பழைய நாள்: ${fmtNum(oldProd)} MT, புதிய நாள்: ${fmtNum(newProd)} MT, பற்றாக்குறை: ${fmtNum(shortage)} MT.`
          : `In ${scope.scopeLabel} (${panCountSummaryEn}) — Salt production for ${win.periodEn}: Total produced is ${fmtNum(produced)} MT across ${row.RecordCount} record(s), with ${fmtNum(harvested)} MT harvested.${panDailySalt > 0 || panDailyGypsum > 0 ? ` Daily pan entries logged ${fmtNum(panDailySalt)} MT salt & ${fmtNum(panDailyGypsum)} MT gypsum (Avg Density: ${avgDensity}° Bé).` : ''} Active pans: ${fmtNum(activeMT)} MT (${fmtInr(activeMoney)}), Inactive pans: ${fmtNum(inactiveMT)} MT (${fmtInr(inactiveMoney)}). Previous day: ${fmtNum(oldProd)} MT, Current day: ${fmtNum(newProd)} MT, Shortage: ${fmtNum(shortage)} MT.`;
      }
    } else {
      answer = lang === 'ta'
        ? `${win.periodTa}${scopeTa} உப்பு உற்பத்தி விவரம்: மொத்தம் ${fmtNum(produced)} MT உற்பத்தி (${row.RecordCount} பதிவுகள்), அறுவடை ${fmtNum(harvested)} MT.${panDailySalt > 0 ? ` தினசரி பண்ணை அறிக்கைகளில் ${fmtNum(panDailySalt)} MT பதிவு செய்யப்பட்டுள்ளது.` : ''} செயல் பண்ணை: ${fmtNum(activeMT)} MT (${fmtInr(activeMoney)}), செயலற்ற பண்ணை: ${fmtNum(inactiveMT)} MT (${fmtInr(inactiveMoney)}). பழைய நாள்: ${fmtNum(oldProd)} MT, புதிய நாள்: ${fmtNum(newProd)} MT, பற்றாக்குறை (Shortage): ${fmtNum(shortage)} MT.`
        : `Salt production summary${scopeEn} (${win.periodEn}): Total produced is ${fmtNum(produced)} MT across ${row.RecordCount} record(s), with ${fmtNum(harvested)} MT harvested.${panDailySalt > 0 ? ` Daily pan entries logged ${fmtNum(panDailySalt)} MT.` : ''} Active pans: ${fmtNum(activeMT)} MT (${fmtInr(activeMoney)}), Inactive pans: ${fmtNum(inactiveMT)} MT (${fmtInr(inactiveMoney)}). Previous day (Old): ${fmtNum(oldProd)} MT, Current day (New): ${fmtNum(newProd)} MT, Shortage: ${fmtNum(shortage)} MT${targetMT > 0 ? ` | Monthly target: ${fmtNum(targetMT)} MT (${achPct}%)` : ''}.`;
    }

    const usePanProd = byPanRes.recordset.length > 0;
    const usePlotProd = !usePanProd && byPlotRes.recordset.length > 0;
    const useScopedDaily = !usePanProd && !usePlotProd && scopedDailyBreakdownRes.recordset.length > 0;
    const useRows = usePanProd
      ? byPanRes.recordset
      : usePlotProd
        ? byPlotRes.recordset
        : scopedDailyBreakdownRes.recordset;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: scope.scopeLabel
        ? [
            { label: lang === 'ta' ? 'உப்பு உற்பத்தி (MT)' : 'Salt Produced', value: `${fmtNum(produced)} MT` },
            { label: lang === 'ta' ? 'பண்ணைகள் (பாத்தி/தெப்பம்)' : 'Pans (Patthy/Theppam)', value: `${meta.PatthyCount || 0} P / ${meta.TheppamCount || 0} T` },
            { label: lang === 'ta' ? 'தினசரி பதிவு / ஜிப்சம்' : 'Daily Logs / Gypsum', value: `${pd.PanEntryCount || 0} logs · ${fmtNum(panDailyGypsum)} MT` },
            { label: lang === 'ta' ? 'சராசரி அடர்த்தி' : 'Avg Brine Density', value: `${avgDensity}° Bé` },
          ]
        : [
            { label: lang === 'ta' ? 'உப்பு உற்பத்தி (MT)' : 'Salt Produced', value: `${fmtNum(produced)} MT` },
            { label: lang === 'ta' ? 'அறுவடை (MT)' : 'Harvested', value: `${fmtNum(harvested)} MT` },
            { label: lang === 'ta' ? 'செயல் பண்ணை' : 'Active Pan Prod.', value: `${fmtNum(activeMT)} MT (${fmtInr(activeMoney)})` },
            { label: lang === 'ta' ? 'பற்றாக்குறை (Shortage)' : 'Shortage (Old - New)', value: `${fmtNum(shortage)} MT` },
          ],
      table: {
        title: scope.scopeLabel
          ? `${lang === 'ta' ? 'பண்ணை / பிரிவு உற்பத்தி' : 'Plot & Pan Breakdown'} — ${scope.scopeLabel}`
          : (lang === 'ta' ? 'பண்ணை வாரியான உப்பு உற்பத்தி' : 'Salt Production by Saltpan & Plot'),
        columns: usePanProd
          ? [
              { key: 'Location', label: lang === 'ta' ? 'பகுதி' : 'Area' },
              { key: 'PlotName', label: lang === 'ta' ? 'பிரிவு' : 'Plot' },
              { key: 'PanNumber', label: lang === 'ta' ? 'பண்ணை' : 'Pan Code' },
              { key: 'PanStatus', label: lang === 'ta' ? 'நிலை' : 'Status' },
              { key: 'ProducedMT', label: lang === 'ta' ? 'உற்பத்தி (MT)' : 'Produced (MT)' },
              { key: 'HarvestedMT', label: lang === 'ta' ? 'அறுவடை (MT)' : 'Harvested (MT)' },
            ]
          : useScopedDaily
            ? [
                { key: 'PanNumber', label: lang === 'ta' ? 'பண்ணை' : 'Pan Code' },
                { key: 'PlotName', label: lang === 'ta' ? 'பிரிவு' : 'Plot' },
                { key: 'Category', label: lang === 'ta' ? 'வகை' : 'Category' },
                { key: 'SaltMT', label: lang === 'ta' ? 'உப்பு (MT)' : 'Salt (MT)' },
                { key: 'GypsumMT', label: lang === 'ta' ? 'ஜிப்சம் (MT)' : 'Gypsum (MT)' },
                { key: 'LatestDensityBe', label: lang === 'ta' ? 'அடர்த்தி (°Bé)' : 'Density (°Bé)' },
                { key: 'LastEntryDate', label: lang === 'ta' ? 'கடைசி தேதி' : 'Last Entry' },
              ]
            : [
                { key: 'AreaCode', label: lang === 'ta' ? 'பகுதி' : 'Area' },
                { key: 'PlotName', label: lang === 'ta' ? 'பிரிவு' : 'Plot' },
                { key: 'ProducedMT', label: lang === 'ta' ? 'உற்பத்தி (MT)' : 'Produced (MT)' },
                { key: 'HarvestedMT', label: lang === 'ta' ? 'அறுவடை (MT)' : 'Harvested (MT)' },
              ],
        rows: useRows,
      },
      routeHint: { label: lang === 'ta' ? 'உப்பு உற்பத்தி பக்கம்' : 'Open Salt Production', path: '/salt-production' },
    };
  }

  if (intent === 'gypsum') {
    const gypRes = await executeQuery(
      `SELECT
         ISNULL(SUM(ge.FormationQuantityMT), 0) AS FormationMT,
         ISNULL(SUM(ge.CollectedQuantityMT), 0) AS CollectedMT,
         COUNT(*) AS EntryCount
       FROM dbo.GypsumEntries ge
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = ge.SaltpanId
       WHERE ge.EntryDate BETWEEN @StartDate AND @EndDate AND ge.Status <> 'REJECTED'
         ${scope.sqlClause}`,
      dateParams
    );
    const listRes = await executeQuery(
      `SELECT TOP 15
         CONVERT(VARCHAR(10), ge.EntryDate, 120) AS EntryDate,
         s.Location, ISNULL(lp.PlotName, '-') AS PlotName, s.PanNumber,
         ge.FormationQuantityMT, ge.CollectedQuantityMT, ge.QualityGrade, ge.Status
       FROM dbo.GypsumEntries ge
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = ge.SaltpanId
       LEFT JOIN dbo.LocationPlots lp ON lp.PlotId = s.PlotId
       WHERE ge.EntryDate BETWEEN @StartDate AND @EndDate AND ge.Status <> 'REJECTED'
         ${scope.sqlClause}
       ORDER BY ge.EntryDate DESC`,
      dateParams
    );
    const g = gypRes.recordset[0];
    const scopeEn = scope.scopeLabel ? ` for ${scope.scopeLabel}` : '';
    const scopeTa = scope.scopeLabel ? ` (${scope.scopeLabel})` : '';
    const answer = lang === 'ta'
      ? `${win.periodTa}${scopeTa} ஜிப்சம் விவரம்: உருவாக்கம் ${fmtNum(g.FormationMT)} MT, சேகரிக்கப்பட்டது ${fmtNum(g.CollectedMT)} MT (${g.EntryCount} பதிவுகள்).`
      : `Gypsum summary${scopeEn} (${win.periodEn}): Formation is ${fmtNum(g.FormationMT)} MT and collected quantity is ${fmtNum(g.CollectedMT)} MT across ${g.EntryCount} entry/entries.`;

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
          { key: 'Location', label: lang === 'ta' ? 'பகுதி' : 'Area' },
          { key: 'PlotName', label: lang === 'ta' ? 'பிரிவு' : 'Plot' },
          { key: 'PanNumber', label: lang === 'ta' ? 'பண்ணை' : 'Pan' },
          { key: 'CollectedQuantityMT', label: lang === 'ta' ? 'சேகரிப்பு (MT)' : 'Collected (MT)' },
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
         ISNULL(SUM(er.Amount), 0) AS TotalExpense,
         COUNT(*) AS ExpenseCount
       FROM dbo.ExpenseRegister er
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = er.SaltpanId
       WHERE er.ExpenseDate BETWEEN @StartDate AND @EndDate AND er.Status <> 'REJECTED'
         ${scope.sqlClause}`,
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
       LEFT JOIN dbo.Saltpans s ON s.SaltpanId = er.SaltpanId
       WHERE er.ExpenseDate BETWEEN @StartDate AND @EndDate AND er.Status <> 'REJECTED'
         ${scope.sqlClause}
       ORDER BY er.ExpenseDate DESC, er.ExpenseId DESC`,
      dateParams
    );
    const saltRes = await executeQuery(
      `SELECT ISNULL(SUM(sp.ProductionQuantityMT), 0) AS SaltMT
       FROM dbo.SaltProduction sp
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId
       WHERE sp.ProductionDate BETWEEN @StartDate AND @EndDate AND sp.Status <> 'REJECTED' ${scope.sqlClause}`,
      dateParams
    );
    const e = expSum.recordset[0];
    const costPerMt = calculateCostPerMT(e.TotalExpense, saltRes.recordset[0]?.SaltMT || 0);
    const topCat = byCat.recordset.find((c) => Number(c.TotalAmount) > 0);
    const scopeEn = scope.scopeLabel ? ` for ${scope.scopeLabel}` : '';
    const scopeTa = scope.scopeLabel ? ` (${scope.scopeLabel})` : '';

    const answer = lang === 'ta'
      ? `${win.periodTa}${scopeTa} மொத்த செலவு ${fmtInr(e.TotalExpense)} (${e.ExpenseCount} செலவு பதிவுகள்).${topCat ? ` அதிகபட்ச செலவு வகை: ${topCat.CategoryName} (${fmtInr(topCat.TotalAmount)}).` : ''}${costPerMt > 0 ? ` ஒரு டன் (MT) உற்பத்தி செலவு: ${fmtInr(costPerMt)}.` : ''}`
      : `Operating expenses${scopeEn} for ${win.periodEn} total ${fmtInr(e.TotalExpense)} across ${e.ExpenseCount} entry/entries.${topCat ? ` Highest category is ${topCat.CategoryName} (${fmtInr(topCat.TotalAmount)}).` : ''}${costPerMt > 0 ? ` Cost per MT of salt produced is ${fmtInr(costPerMt)}.` : ''}`;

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
    const [empRes, attRes, permRes, ledgerSummary, empList] = await Promise.all([
      executeQuery(`SELECT COUNT(*) AS TotalEmployees, SUM(CASE WHEN Status = 'ACTIVE' THEN 1 ELSE 0 END) AS ActiveEmployees FROM dbo.Employees WHERE IsActive = 1`),
      executeQuery(
        `SELECT
           COUNT(*) AS AttendanceRows,
           SUM(CASE WHEN AttendanceStatus IN ('PRESENT','HALF_DAY') THEN 1 ELSE 0 END) AS PresentCount,
           SUM(CASE WHEN AttendanceStatus = 'ABSENT' THEN 1 ELSE 0 END) AS AbsentCount,
           ISNULL(SUM(CalculatedWage), 0) AS TotalWages
         FROM dbo.LabourAttendance
         WHERE AttendanceDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED'`,
        dateParams
      ),
      executeQuery(`SELECT COUNT(*) AS PendingPerms, ISNULL(SUM(RequestedWorkersCount), 0) AS RequestedWorkers FROM dbo.WorkerPermissionRequests WHERE Status = 'PENDING'`),
      syncDailySalaryLedger(today),
      executeQuery(
        `SELECT TOP 15 EmployeeCode, Name, Department, Designation, EmploymentType, WageRate, ISNULL(Location, '-') AS Location, Status
         FROM dbo.Employees WHERE IsActive = 1 ORDER BY EmployeeId`
      ),
    ]);

    const emp = empRes.recordset[0];
    const att = attRes.recordset[0];
    const perm = permRes.recordset[0];
    const answer = lang === 'ta'
      ? `மொத்தம் ${emp.TotalEmployees} தொழிலாளர்கள் (செயலில்: ${emp.ActiveEmployees}). ${win.periodTa} காலத்தில் வருகை: ${att.PresentCount || 0}, வராதவர்கள் (Absent): ${att.AbsentCount || 0}, மொத்த கூலி ${fmtInr(att.TotalWages)}. நிலுவை சம்பளம்: ${fmtInr(ledgerSummary.newBalance)}, மேலாளர் ஒப்புதலுக்கு உள்ள அனுமதி கோரிக்கைகள்: ${perm.PendingPerms || 0}.`
      : `Labour summary: ${emp.TotalEmployees} active employee(s) (${emp.ActiveEmployees} ACTIVE). For ${win.periodEn}: ${att.PresentCount || 0} present/half-day, ${att.AbsentCount || 0} absent, total wages ${fmtInr(att.TotalWages)}. Current pending salary balance: ${fmtInr(ledgerSummary.newBalance)} (salary sent today: ${fmtInr(ledgerSummary.todaySalarySent)}). Pending worker permission requests: ${perm.PendingPerms || 0} (${perm.RequestedWorkers || 0} extra workers requested).`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'மொத்த பணியாளர்கள்' : 'Total Employees', value: String(emp.TotalEmployees) },
        { label: lang === 'ta' ? 'வருகை / வராதவர்கள்' : 'Present / Absent', value: `${att.PresentCount || 0} / ${att.AbsentCount || 0}` },
        { label: lang === 'ta' ? 'நிலுவை சம்பளம்' : 'Pending Salary', value: fmtInr(ledgerSummary.newBalance) },
        { label: lang === 'ta' ? 'அனுமதி கோரிக்கைகள்' : 'Pending Worker Perms', value: String(perm.PendingPerms || 0) },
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
    const [appRes, permRes, panPendRes] = await Promise.all([
      executeQuery(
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
      ),
      executeQuery(
        `SELECT TOP 20
           w.RequestId, CONVERT(VARCHAR(10), w.RequestDate, 120) AS RequestDate,
           COALESCE(w.Location, s.Location, '-') AS AreaLocation,
           ISNULL(s.PanNumber, '-') AS PanNumber,
           w.RequestedWorkersCount, w.Reason, ru.FullName AS SupervisorName, w.Status
         FROM dbo.WorkerPermissionRequests w
         LEFT JOIN dbo.Saltpans s ON s.SaltpanId = w.SaltpanId
         INNER JOIN dbo.Users ru ON ru.UserId = w.RequestedBy
         WHERE w.Status = 'PENDING'
         ORDER BY w.RequestDate DESC, w.RequestId DESC`
      ),
      executeQuery(
        `SELECT COUNT(*) AS Cnt FROM dbo.PanDailyEntries WHERE ApprovalStatus = 'PENDING' AND IsDraft = 0`
      ),
    ]);

    const wfCount = appRes.recordset.length;
    const permCount = permRes.recordset.length;
    const panCount = Number(panPendRes.recordset[0]?.Cnt || 0);
    const totalPending = wfCount + permCount + panCount;

    const answer = lang === 'ta'
      ? `மேலாளர் ஒப்புதல் நிலுவையில் மொத்தம் ${totalPending} உருப்படிய(கள்) உள்ளன: பணிப்பாய்வு ஒப்புதல்கள் ${wfCount}, தொழிலாளர் அனுமதி கோரிக்கைகள் ${permCount}, தினசரி பண்ணை அறிக்கைகள் ${panCount}.`
      : `There are currently ${totalPending} total item(s) unapproved by Manager: ${wfCount} workflow approval(s), ${permCount} supervisor worker permission request(s), and ${panCount} pending pan daily report review(s).`;

    const displayRows = permCount > 0 && /permission|worker/i.test(question)
      ? permRes.recordset
      : appRes.recordset;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'மொத்த நிலுவை' : 'Total Unapproved', value: String(totalPending) },
        { label: lang === 'ta' ? 'பணிப்பாய்வு ஒப்புதல்கள்' : 'Workflow Queue', value: String(wfCount) },
        { label: lang === 'ta' ? 'தொழிலாளர் அனுமதி' : 'Worker Permissions', value: String(permCount) },
        { label: lang === 'ta' ? 'பண்ணை ஆய்வுகள்' : 'Pan Reports Pending', value: String(panCount) },
      ],
      table: permCount > 0 && /permission|worker/i.test(question)
        ? {
            title: lang === 'ta' ? 'மேலாளர் ஒப்புதலுக்கு உள்ள தொழிலாளர் அனுமதி கோரிக்கைகள்' : 'Pending Worker Permission Requests',
            columns: [
              { key: 'RequestDate', label: 'Date' },
              { key: 'SupervisorName', label: 'Supervisor' },
              { key: 'AreaLocation', label: 'Area' },
              { key: 'RequestedWorkersCount', label: 'Workers Needed' },
              { key: 'Reason', label: 'Reason' },
            ],
            rows: permRes.recordset,
          }
        : {
            title: lang === 'ta' ? 'நிலுவையில் உள்ள ஒப்புதல்கள்' : 'Pending Approval Queue',
            columns: [
              { key: 'ApprovalId', label: lang === 'ta' ? 'எண்' : 'ID' },
              { key: 'ModuleName', label: lang === 'ta' ? 'பிரிவு' : 'Module' },
              { key: 'PanNumber', label: lang === 'ta' ? 'பண்ணை' : 'Pan' },
              { key: 'SubmittedByName', label: lang === 'ta' ? 'சமர்ப்பித்தவர்' : 'Submitted By' },
              { key: 'CurrentStatus', label: lang === 'ta' ? 'நிலை' : 'Status' },
              { key: 'SubmittedAt', label: lang === 'ta' ? 'நேரம்' : 'Submitted At' },
            ],
            rows: displayRows,
          },
      routeHint: { label: lang === 'ta' ? 'ஒப்புதல்கள் பக்கம்' : 'Open Approvals', path: '/approvals' },
    };
  }

  if (intent === 'machinery') {
    const [machinesRes, typesRes] = await Promise.all([
      executeQuery(`
        SELECT
          m.MachineCode,
          m.MachineName,
          m.MachineType,
          m.TotalCount AS FixedTotal,
          m.MaintenanceStatus,
          CONVERT(VARCHAR(10), m.NextMaintenanceDueDate, 120) AS NextDue,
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
        ORDER BY m.MachineId DESC
      `),
      executeQuery(`SELECT TypeName, TypeCode, SubstituteCount FROM dbo.MachineTypes WHERE IsActive = 1 ORDER BY TypeName`),
    ]);

    const rows = machinesRes.recordset;
    const types = typesRes.recordset;
    const totalFixed = rows.reduce((a, r) => a + Number(r.FixedTotal || 0), 0);
    const totalInUse = rows.reduce((a, r) => a + Number(r.InUse || 0), 0);
    const totalNotInUse = rows.reduce((a, r) => a + Number(r.NotInUse || 0), 0);
    const totalIssue = rows.reduce((a, r) => a + Number(r.IssueNotWorking || 0), 0);
    const totalRepair = rows.reduce((a, r) => a + Number(r.GivenForRepair || 0), 0);
    const totalCost = rows.reduce((a, r) => a + Number(r.RepairCost || 0), 0);
    const overdueMaint = rows.filter((r) => r.MaintenanceStatus === 'OVERDUE').length;
    const zeroSubTypes = types.filter((t) => Number(t.SubstituteCount || 0) === 0).map((t) => t.TypeName);

    const answer = rows.length > 0 || types.length > 0
      ? (lang === 'ta'
        ? `இயந்திர நிலை: மொத்தம் ${rows.length} இயந்திர பதிவுகள் (எண்ணிக்கை: ${totalFixed}). பயன்பாட்டில்: ${totalInUse}, பயன்பாட்டில் இல்லை: ${totalNotInUse}, பழுது/வேலை இல்லை: ${totalIssue}, பழுதுக்கு அனுப்பியவை: ${totalRepair}, பராமரிப்பு தாமதம் (Overdue): ${overdueMaint}, பழுது செலவு: ${fmtInr(totalCost)}.${zeroSubTypes.length > 0 ? ` மாற்று இயந்திரம் 0 உள்ள வகைகள்: ${zeroSubTypes.join(', ')}.` : ''}`
        : `Machinery summary (${rows.length} machine record(s), fixed count: ${totalFixed}): ${totalInUse} in use, ${totalNotInUse} not in use, ${totalIssue} with issue/not working, ${totalRepair} given for repair, ${overdueMaint} overdue for maintenance, total repair cost ${fmtInr(totalCost)}.${zeroSubTypes.length > 0 ? ` Zero-substitute alert for type(s): ${zeroSubTypes.join(', ')}.` : ''}`)
      : (lang === 'ta'
        ? 'இன்னும் இயந்திரப் பட்டியல் (Machines) பதிவு செய்யப்படவில்லை.'
        : 'No machines have been added in the machine master yet.');

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'மொத்த இயந்திரங்கள்' : 'Fixed Total', value: String(totalFixed) },
        { label: lang === 'ta' ? 'பயன்பாட்டில் (In Use)' : 'In Use', value: String(totalInUse) },
        { label: lang === 'ta' ? 'பழுது / வேலை இல்லை' : 'Issues / Repair', value: `${totalIssue} / ${totalRepair}` },
        { label: lang === 'ta' ? 'பராமரிப்பு தாமதம்' : 'Overdue Maint.', value: String(overdueMaint) },
        { label: lang === 'ta' ? 'பூஜ்ஜிய மாற்று வகைகள்' : 'Zero Substitute Types', value: zeroSubTypes.length > 0 ? zeroSubTypes.join(', ') : 'None (0)' },
        { label: lang === 'ta' ? 'பழுது செலவு' : 'Repair Cost', value: fmtInr(totalCost) },
      ],
      table: /substitute/i.test(question) && types.length > 0
        ? {
            title: lang === 'ta' ? 'இயந்திர வகை வாரியான மாற்று எண்ணிக்கை' : 'Substitute Machines by Machine Type',
            columns: [
              { key: 'TypeName', label: 'Machine Type' },
              { key: 'TypeCode', label: 'Code' },
              { key: 'SubstituteCount', label: 'Substitute Count' },
            ],
            rows: types,
          }
        : {
            title: lang === 'ta' ? 'இயந்திரங்களின் தற்போதைய நிலை' : 'Machine Fleet, Schedule & Live Status',
            columns: [
              { key: 'MachineCode', label: lang === 'ta' ? 'குறியீடு' : 'Code' },
              { key: 'MachineName', label: lang === 'ta' ? 'இயந்திரம்' : 'Machine' },
              { key: 'MachineType', label: lang === 'ta' ? 'வகை' : 'Type' },
              { key: 'MaintenanceStatus', label: lang === 'ta' ? 'பராமரிப்பு நிலை' : 'Maint. Status' },
              { key: 'InUse', label: lang === 'ta' ? 'பயன்பாட்டில்' : 'In Use' },
              { key: 'IssueNotWorking', label: lang === 'ta' ? 'பழுது' : 'Issue' },
              { key: 'RepairCost', label: lang === 'ta' ? 'செலவு (₹)' : 'Cost (₹)' },
            ],
            rows,
          },
      routeHint: { label: lang === 'ta' ? 'இயந்திரங்கள் பக்கம்' : 'Open Machinery', path: '/machinery' },
    };
  }

  if (intent === 'waterAndDensity') {
    const waterRes = await executeQuery(
      `SELECT
         ISNULL(SUM(dwe.IntakeKL), 0) AS TotalIntakeKL,
         ISNULL(SUM(dwe.OutflowKL), 0) AS TotalOutflowKL,
         ISNULL(SUM(dwe.LossKL), 0) AS TotalLossKL,
         COUNT(*) AS EntryCount
       FROM dbo.DailyWaterEntries dwe
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = dwe.SaltpanId
       WHERE dwe.EntryDate BETWEEN @StartDate AND @EndDate AND dwe.Status <> 'REJECTED' ${scope.sqlClause}`,
      dateParams
    );
    const densityRes = await executeQuery(
      `SELECT
         ISNULL(AVG(pr.DensityBe), 0) AS AvgDensityBe,
         ISNULL(MAX(pr.DensityBe), 0) AS MaxDensityBe,
         ISNULL(MIN(pr.DensityBe), 0) AS MinDensityBe,
         SUM(CASE WHEN pr.IsAbnormal = 1 THEN 1 ELSE 0 END) AS AbnormalCount
       FROM dbo.PanReadings pr
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = pr.SaltpanId
       WHERE pr.ReadingDate BETWEEN @StartDate AND @EndDate ${scope.sqlClause}`,
      dateParams
    );
    const recentReadings = await executeQuery(
      `SELECT TOP 12
         CONVERT(VARCHAR(10), pr.ReadingDate, 120) AS ReadingDate,
         s.Location, s.PanNumber, pr.DensityBe, pr.WaterLevelCm, pr.TemperatureC, pr.WeatherCondition
       FROM dbo.PanReadings pr
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = pr.SaltpanId
       WHERE pr.ReadingDate BETWEEN @StartDate AND @EndDate ${scope.sqlClause}
       ORDER BY pr.ReadingDate DESC, pr.ReadingId DESC`,
      dateParams
    );
    const w = waterRes.recordset[0];
    const d = densityRes.recordset[0];
    const scopeEn = scope.scopeLabel ? ` for ${scope.scopeLabel}` : '';
    const scopeTa = scope.scopeLabel ? ` (${scope.scopeLabel})` : '';
    const answer = lang === 'ta'
      ? `${win.periodTa}${scopeTa} நீர் & உப்பு அடர்த்தி விவரம்: நீர் வரவு ${fmtNum(w.TotalIntakeKL)} KL, வெளியேற்றம் ${fmtNum(w.TotalOutflowKL)} KL. சராசரி உப்பு அடர்த்தி ${round(d.AvgDensityBe, 2)}° Bé (அதிகபட்சம் ${round(d.MaxDensityBe, 2)}° Bé), அசாதாரண அளவீடுகள்: ${d.AbnormalCount || 0}.`
      : `Water & brine density summary${scopeEn} (${win.periodEn}): Total water intake ${fmtNum(w.TotalIntakeKL)} KL, outflow ${fmtNum(w.TotalOutflowKL)} KL. Average brine density is ${round(d.AvgDensityBe, 2)}° Bé (max ${round(d.MaxDensityBe, 2)}° Bé) with ${d.AbnormalCount || 0} abnormal reading(s).`;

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
        title: lang === 'ta' ? 'சமீபத்திய அடர்த்தி & வானிலை அளவீடுகள்' : 'Recent Brine & Water Readings',
        columns: [
          { key: 'ReadingDate', label: lang === 'ta' ? 'தேதி' : 'Date' },
          { key: 'Location', label: lang === 'ta' ? 'பகுதி' : 'Area' },
          { key: 'PanNumber', label: lang === 'ta' ? 'பண்ணை' : 'Pan' },
          { key: 'DensityBe', label: lang === 'ta' ? 'அடர்த்தி (°Bé)' : 'Density (°Bé)' },
          { key: 'WaterLevelCm', label: lang === 'ta' ? 'நீர்மட்டம் (cm)' : 'Water Level (cm)' },
          { key: 'TemperatureC', label: lang === 'ta' ? 'வெப்பம் (°C)' : 'Temp (°C)' },
        ],
        rows: recentReadings.recordset,
      },
      routeHint: { label: lang === 'ta' ? 'நீர் மேலாண்மை' : 'Open Water Management', path: '/water' },
    };
  }

  if (intent === 'alertsAndCycles') {
    const [alertsRes, cyclesRes, harvestRes, intervalRes] = await Promise.all([
      executeQuery(
        `SELECT TOP 12 AlertId, AlertType, Severity, Title, Message, DeliveryStatus, CONVERT(VARCHAR(16), CreatedAt, 120) AS CreatedAt
         FROM dbo.AlertEvents
         ORDER BY CreatedAt DESC`
      ),
      executeQuery(
        `SELECT
           COUNT(*) AS TotalCycles,
           SUM(CASE WHEN CycleStatus = 'CYCLE ACTIVE' THEN 1 ELSE 0 END) AS ActiveCycles,
           SUM(CASE WHEN CycleStatus IN ('DUE FOR REVIEW','OVERDUE') THEN 1 ELSE 0 END) AS DueOrOverdue
         FROM dbo.CrystallizerCycles`
      ),
      executeQuery(
        `SELECT COUNT(*) AS HarvestDueToday
         FROM dbo.Saltpans WHERE IsActive = 1 AND PanCategory = 'PATTHY' AND WaterSupplyDone = 1 AND ExpectedHarvestDate = @Today`,
        dateParams
      ),
      executeQuery(
        `SELECT COUNT(*) AS IntervalDue
         FROM dbo.Saltpans WHERE IsActive = 1 AND PlotId IS NOT NULL AND PanCategory IN ('PATTHY', 'THEPPAM')
           AND (NextIntervalDueDate <= @Today OR (LastIntervalEntryDate IS NULL AND DATEDIFF(DAY, CAST(CreatedAt AS DATE), @Today) >= 7))`,
        dateParams
      ),
    ]);
    const cy = cyclesRes.recordset[0];
    const hDue = Number(harvestRes.recordset[0]?.HarvestDueToday || 0);
    const iDue = Number(intervalRes.recordset[0]?.IntervalDue || 0);
    const answer = lang === 'ta'
      ? `எச்சரிக்கைகள் & சுழற்சி நிலை: ${alertsRes.recordset.length} சமீபத்திய எச்சரிக்கைகள். இன்று 15-நாள் அறுவடைக்கு தயார் பண்ணைகள்: ${hDue}, 7-நாள் இடைவெளி அளவீடு (Interval Entry) நிலுவை பண்ணைகள்: ${iDue}. படிகமாக்கல் சுழற்சிகள்: ${cy.TotalCycles} (செயலில்: ${cy.ActiveCycles || 0}).`
      : `Alerts & reminders: ${alertsRes.recordset.length} recent alert event(s). 15-day harvest due today: ${hDue} Patthy pan(s); 7-day interval entry due: ${iDue} pan(s). Crystallizer cycles: ${cy.TotalCycles} total (${cy.ActiveCycles || 0} active, ${cy.DueOrOverdue || 0} due/overdue).`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'எச்சரிக்கைகள்' : 'Recent Alerts', value: String(alertsRes.recordset.length) },
        { label: lang === 'ta' ? '15-நாள் அறுவடை' : '15-Day Harvest Today', value: String(hDue) },
        { label: lang === 'ta' ? '7-நாள் இடைவெளி நிலுவை' : '7-Day Interval Due', value: String(iDue) },
        { label: lang === 'ta' ? 'செயலில் சுழற்சிகள்' : 'Active Cycles', value: String(cy.ActiveCycles || 0) },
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
    const conds = ['lp.IsActive = 1'];
    const pParams = [];
    if (entityFilter.locationCode) {
      conds.push('lp.LocationCode = @LocCode');
      pParams.push({ name: 'LocCode', type: sql.NVarChar(40), value: entityFilter.locationCode });
    }
    if (entityFilter.plotIds.length > 0) {
      conds.push(`lp.PlotId IN (${entityFilter.plotIds.map(Number).filter(Boolean).join(',')})`);
    }
    const whereSql = conds.join(' AND ');

    const [summaryRes, activePansRes, plotRows] = await Promise.all([
      executeQuery(
        `SELECT COUNT(*) AS PlotCount, ISNULL(SUM(lp.PatthyCount), 0) AS TotalPatthy, ISNULL(SUM(lp.TheppamCount), 0) AS TotalTheppam
         FROM dbo.LocationPlots lp WHERE ${whereSql}`,
        pParams
      ),
      executeQuery(
        `SELECT COUNT(*) AS TotalSaltpans, SUM(CASE WHEN s.Status = 'ACTIVE' THEN 1 ELSE 0 END) AS ActiveSaltpans
         FROM dbo.Saltpans s WHERE s.IsActive = 1 ${scope.sqlClause}`,
        scope.params
      ),
      executeQuery(
        `SELECT TOP 20 lp.LocationCode, lp.LocationName, lp.PlotName, lp.AreaType, lp.PatthyCount, lp.TheppamCount
         FROM dbo.LocationPlots lp WHERE ${whereSql} ORDER BY lp.LocationCode, lp.PlotOrder`,
        pParams
      ),
    ]);
    const sp = summaryRes.recordset[0];
    const ap = activePansRes.recordset[0];
    const scopeEn = scope.scopeLabel ? ` for ${scope.scopeLabel}` : '';
    const scopeTa = scope.scopeLabel ? ` (${scope.scopeLabel})` : '';

    const answer = lang === 'ta'
      ? `உப்பளப் பண்ணைகள் & பாத்தி விவரம்${scopeTa}: மொத்தம் ${sp.PlotCount} செயல்பாட்டு நிலப்பிரிவுகள் (Plots). மொத்த பாத்திகள்: ${sp.TotalPatthy}, மொத்த தெப்பங்கள்: ${sp.TotalTheppam} (செயலில்: ${ap.ActiveSaltpans || 0}/${ap.TotalSaltpans || 0}).`
      : `Saltpan & plot breakdown${scopeEn}: ${sp.PlotCount} active plot(s) with ${fmtNum(sp.TotalPatthy, 0)} Patthy units and ${fmtNum(sp.TotalTheppam, 0)} Theppam units (${ap.ActiveSaltpans || 0}/${ap.TotalSaltpans || 0} active saltpan records).`;

    return {
      language: lang,
      mode: 'erp-sql-engine',
      intent,
      answer,
      highlights: [
        { label: lang === 'ta' ? 'செயலில் உள்ள பண்ணைகள்' : 'Active Saltpans', value: `${ap.ActiveSaltpans || 0} / ${ap.TotalSaltpans || 0}` },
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
      routeHint: { label: lang === 'ta' ? 'அனைத்து பண்ணைகள்' : 'Open Pan Data', path: '/pan-data' },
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

  // Default: Executive Overview (all key KPIs + Salary Ledger + Approvals + Machinery + Recent Pan Entries)
  const [salarySummary, kpiRes, recentRes] = await Promise.all([
    syncDailySalaryLedger(today),
    executeQuery(
      `SELECT
        (SELECT COUNT(*) FROM dbo.Saltpans s WHERE s.IsActive = 1 ${scope.sqlClause}) AS TotalSaltpans,
        (SELECT COUNT(*) FROM dbo.Saltpans s WHERE s.IsActive = 1 AND s.Status = 'ACTIVE' ${scope.sqlClause}) AS ActiveSaltpans,
        (SELECT COUNT(*) FROM dbo.LocationPlots WHERE IsActive = 1) AS ActivePlots,
        (SELECT ISNULL(SUM(sp.ProductionQuantityMT),0) FROM dbo.SaltProduction sp INNER JOIN dbo.Saltpans s ON s.SaltpanId = sp.SaltpanId WHERE sp.ProductionDate BETWEEN @StartDate AND @EndDate AND sp.Status <> 'REJECTED' ${scope.sqlClause}) AS SaltProductionMT,
        (SELECT ISNULL(SUM(ge.CollectedQuantityMT),0) FROM dbo.GypsumEntries ge INNER JOIN dbo.Saltpans s ON s.SaltpanId = ge.SaltpanId WHERE ge.EntryDate BETWEEN @StartDate AND @EndDate AND ge.Status <> 'REJECTED' ${scope.sqlClause}) AS GypsumCollectedMT,
        (SELECT ISNULL(SUM(Amount),0) FROM dbo.ExpenseRegister WHERE ExpenseDate BETWEEN @StartDate AND @EndDate AND Status <> 'REJECTED') AS OperatingExpenses,
        (SELECT ISNULL(SUM(ClosingStockMT),0) FROM dbo.StockRegister) AS TotalClosingStockMT,
        (SELECT ISNULL(SUM(TotalAmount),0) FROM dbo.DispatchRegister WHERE DispatchDate BETWEEN @StartDate AND @EndDate AND DeliveryStatus <> 'CANCELLED') AS DispatchRevenue,
        (SELECT COUNT(*) FROM dbo.Approvals WHERE CurrentStatus IN ('SUBMITTED','UNDER_REVIEW','CORRECTION_REQUESTED'))
          + (SELECT COUNT(*) FROM dbo.WorkerPermissionRequests WHERE Status = 'PENDING')
          + (SELECT COUNT(*) FROM dbo.PanDailyEntries WHERE ApprovalStatus = 'PENDING' AND IsDraft = 0) AS PendingApprovals,
        (SELECT COUNT(*) FROM dbo.LabourAttendance WHERE AttendanceDate = @Today AND AttendanceStatus = 'ABSENT' AND Status <> 'REJECTED') AS WorkersAbsentToday,
        (SELECT COUNT(*) FROM dbo.BreakdownRecords WHERE Status <> 'RESOLVED') AS OpenBreakdowns`,
      dateParams
    ),
    executeQuery(
      `SELECT TOP 10
         CONVERT(VARCHAR(10), pde.EntryDate, 120) AS EntryDate,
         pde.EntryType,
         s.Location, s.PanNumber,
         pde.HarvestedSaltMT, pde.GypsumCollectedMT, pde.CurrentDegree, pde.ValidationStatus
       FROM dbo.PanDailyEntries pde
       INNER JOIN dbo.Saltpans s ON s.SaltpanId = pde.SaltpanId
       WHERE pde.IsDraft = 0 ${scope.sqlClause}
       ORDER BY pde.EntryDate DESC, pde.PanEntryId DESC`,
      dateParams
    ),
  ]);

  const k = kpiRes.recordset[0];
  const scopeEn = scope.scopeLabel ? ` (${scope.scopeLabel})` : '';
  const scopeTa = scope.scopeLabel ? ` (${scope.scopeLabel})` : '';
  const answer = lang === 'ta'
    ? `${win.periodTa}${scopeTa} SBM Saltpan ERP தலைமைச் சுருக்கம்: செயலில் உள்ள பண்ணைகள் ${k.ActiveSaltpans}/${k.TotalSaltpans}. உப்பு உற்பத்தி ${fmtNum(k.SaltProductionMT)} MT, ஜிப்சம் ${fmtNum(k.GypsumCollectedMT)} MT, செலவு ${fmtInr(k.OperatingExpenses)}, விற்பனை ${fmtInr(k.DispatchRevenue)}, கையிருப்பு ${fmtNum(k.TotalClosingStockMT)} MT. தொழிலாளர் நிலுவை சம்பளம்: ${fmtInr(salarySummary.newBalance)}, இன்று வராதவர்கள்: ${k.WorkersAbsentToday}, நிலுவை ஒப்புதல்கள்: ${k.PendingApprovals}, பழுதுகள்: ${k.OpenBreakdowns}.`
    : `Executive overview${scopeEn} for ${win.periodEn}: ${k.ActiveSaltpans}/${k.TotalSaltpans} active saltpans (${k.ActivePlots} total plots). Salt produced: ${fmtNum(k.SaltProductionMT)} MT, Gypsum: ${fmtNum(k.GypsumCollectedMT)} MT, Operating expenses: ${fmtInr(k.OperatingExpenses)}, Dispatch billing: ${fmtInr(k.DispatchRevenue)}, Closing stock: ${fmtNum(k.TotalClosingStockMT)} MT. Pending worker salary balance: ${fmtInr(salarySummary.newBalance)}, Workers absent today: ${k.WorkersAbsentToday}, Total unapproved items: ${k.PendingApprovals}, Open breakdowns: ${k.OpenBreakdowns}.`;

  return {
    language: lang,
    mode: 'erp-sql-engine',
    intent: 'overview',
    answer,
    highlights: [
      { label: lang === 'ta' ? 'உப்பு உற்பத்தி' : 'Salt Produced', value: `${fmtNum(k.SaltProductionMT)} MT` },
      { label: lang === 'ta' ? 'நிலுவை சம்பளம்' : 'Pending Salary', value: fmtInr(salarySummary.newBalance) },
      { label: lang === 'ta' ? 'நிலுவை ஒப்புதல்கள்' : 'Pending Approvals', value: String(k.PendingApprovals) },
      { label: lang === 'ta' ? 'செலவுகள் / விற்பனை' : 'Expenses / Sales', value: `${fmtInr(k.OperatingExpenses)} / ${fmtInr(k.DispatchRevenue)}` },
      { label: lang === 'ta' ? 'கையிருப்பு' : 'Closing Stock', value: `${fmtNum(k.TotalClosingStockMT)} MT` },
      { label: lang === 'ta' ? 'இன்று வராதவர்கள்' : 'Absent Today', value: String(k.WorkersAbsentToday) },
    ],
    table: {
      title: lang === 'ta' ? 'சமீபத்திய பண்ணை அறிக்கைகள்' : 'Recent Daily & Interval Pan Entries',
      columns: [
        { key: 'EntryDate', label: lang === 'ta' ? 'தேதி' : 'Date' },
        { key: 'EntryType', label: lang === 'ta' ? 'வகை' : 'Type' },
        { key: 'Location', label: lang === 'ta' ? 'பகுதி' : 'Area' },
        { key: 'PanNumber', label: lang === 'ta' ? 'பண்ணை' : 'Pan' },
        { key: 'HarvestedSaltMT', label: lang === 'ta' ? 'உப்பு (MT)' : 'Salt (MT)' },
        { key: 'CurrentDegree', label: lang === 'ta' ? 'அடர்த்தி (°Bé)' : 'Density (°Bé)' },
        { key: 'ValidationStatus', label: lang === 'ta' ? 'நிலை' : 'Status' },
      ],
      rows: recentRes.recordset,
    },
    routeHint: { label: lang === 'ta' ? 'தினசரி பண்ணை அறிக்கைகள்' : 'Open Daily Pan Reports', path: '/pan-data' },
  };
}

async function askMdAssistant({ question, preferredLanguage = 'auto' }) {
  const detectedLang = detectQuestionLanguage(question, preferredLanguage);

  // Built-in ERP engine provides deterministic, multi-table plot/area/salary/machinery answers;
  // use Gemini SQL when configured ONLY for complex ad-hoc queries that don't match known deterministic queries,
  // OR try built-in first when specific plot/salary/machinery/approval queries match, falling back seamlessly.
  const intent = classifyIntent(question);
  if (process.env.GEMINI_API_KEY && intent === 'overview') {
    try {
      const llmResult = await tryGeminiAssistant(question, detectedLang);
      if (llmResult && (llmResult.table?.rows?.length > 0 || llmResult.highlights?.length > 0)) {
        return llmResult;
      }
    } catch (err) {
      console.warn('[MD AI] Gemini fallback to built-in SQL engine:', err.message);
    }
  }

  return runBuiltInErpAssistant(question, detectedLang);
}

function getSuggestedPrompts() {
  return {
    en: [
      'What is the production in West Plot?',
      'What is the pending worker salary balance?',
      'Which approvals and worker permissions are pending?',
      'Show machinery status, overdue maintenance, and substitute counts',
      'What is our active vs inactive pan production and shortage?',
      'Give me an executive overview for this month',
    ],
    ta: [
      'மேற்கு பிரிவு (West Plot) உப்பு உற்பத்தி எவ்வளவு?',
      'தொழிலாளர் நிலுவை சம்பளம் எவ்வளவு?',
      'நிலுவையில் உள்ள ஒப்புதல்கள் மற்றும் அனுமதி கோரிக்கைகள் என்ன?',
      'இயந்திரங்கள் மற்றும் மாற்று இயந்திர எண்ணிக்கை விவரம் காட்டு',
      'செயல் மற்றும் செயலற்ற பண்ணை உற்பத்தி & பற்றாக்குறை எவ்வளவு?',
      'இந்த மாத மொத்த செயல்பாட்டு சுருக்கம் என்ன?',
    ],
  };
}

module.exports = {
  askMdAssistant,
  detectQuestionLanguage,
  getSuggestedPrompts,
};
