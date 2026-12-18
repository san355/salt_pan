const { executeQuery, sql } = require('../config/db');
const { createNotification } = require('../utils/notificationHelper');

function addDaysIso(baseDateValue, days) {
  if (!baseDateValue || !(Number(days) > 0)) return null;
  const d = new Date(baseDateValue);
  if (Number.isNaN(d.getTime())) return null;
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  utc.setUTCDate(utc.getUTCDate() + Number(days));
  return utc.toISOString().slice(0, 10);
}

function computeMachineMaintenanceState(machine) {
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = addDaysIso(today, 1);

  const intervalDays = Number(machine.MaintenanceIntervalDays || 0);
  const intervalHours = Number(machine.MaintenanceIntervalHours || 0);
  const operatingHours = Number(machine.OperatingHoursSinceMaint || 0);

  const baseDate = machine.LastMaintenanceDate || machine.PurchaseDate || null;
  const existingNextDue = machine.NextMaintenanceDueDate
    ? new Date(machine.NextMaintenanceDueDate).toISOString().slice(0, 10)
    : null;
  const nextDueDate = intervalDays > 0 && baseDate
    ? addDaysIso(baseDate, intervalDays)
    : existingNextDue;

  const isDaysOverdue = Boolean(nextDueDate && nextDueDate < today);
  const isDaysDueSoon = Boolean(nextDueDate && !isDaysOverdue && nextDueDate <= tomorrow);
  const isHoursOverdue = Boolean(intervalHours > 0 && operatingHours >= intervalHours);
  const isHoursDueSoon = Boolean(intervalHours > 0 && !isHoursOverdue && operatingHours >= Math.max(0, intervalHours - 12));

  let maintenanceStatus = 'UP_TO_DATE';
  if (isDaysOverdue || isHoursOverdue) {
    maintenanceStatus = 'OVERDUE';
  } else if (isDaysDueSoon || isHoursDueSoon) {
    maintenanceStatus = 'DUE_SOON';
  }

  return {
    nextDueDate,
    maintenanceStatus,
    isDaysOverdue,
    isHoursOverdue,
  };
}

/**
 * Evaluate maintenance reminders (Supervisor), overdue escalations (MD & Manager),
 * and zero substitute machine count alerts (MD). Safe and deduplicated per cycle.
 */
async function syncMachineMaintenanceAndSubstituteAlerts() {
  const machinesRes = await executeQuery(`
    SELECT MachineId, MachineCode, MachineName, MachineType,
           PurchaseDate, LastMaintenanceDate, NextMaintenanceDueDate,
           MaintenanceIntervalHours, MaintenanceIntervalDays,
           OperatingHoursSinceMaint, MaintenanceStatus, LastMaintainedAt, CreatedAt
    FROM dbo.Machines
    WHERE IsActive = 1
  `);

  for (const m of machinesRes.recordset) {
    const state = computeMachineMaintenanceState(m);
    const existingDue = m.NextMaintenanceDueDate ? new Date(m.NextMaintenanceDueDate).toISOString().slice(0, 10) : null;

    if (existingDue !== state.nextDueDate || m.MaintenanceStatus !== state.maintenanceStatus) {
      await executeQuery(
        `UPDATE dbo.Machines
         SET NextMaintenanceDueDate = @NextDueDate,
             MaintenanceStatus = @MaintenanceStatus,
             UpdatedAt = SYSUTCDATETIME()
         WHERE MachineId = @MachineId`,
        [
          { name: 'MachineId', type: sql.Int, value: m.MachineId },
          { name: 'NextDueDate', type: sql.Date, value: state.nextDueDate },
          { name: 'MaintenanceStatus', type: sql.NVarChar(30), value: state.maintenanceStatus },
        ]
      );
    }

    const cycleSince = m.LastMaintainedAt || m.CreatedAt || new Date('2020-01-01T00:00:00Z');
    const codeLabel = m.MachineCode ? ` (${m.MachineCode})` : '';

    if (state.maintenanceStatus === 'DUE_SOON' || state.maintenanceStatus === 'OVERDUE') {
      const existingSupNotif = await executeQuery(
        `SELECT TOP 1 NotificationId
         FROM dbo.Notifications
         WHERE RelatedModule = 'MachinesMaintReminder'
           AND RelatedRecordId = @MachineId
           AND CreatedAt >= @Since`,
        [
          { name: 'MachineId', type: sql.Int, value: m.MachineId },
          { name: 'Since', type: sql.DateTime2(3), value: new Date(cycleSince) },
        ]
      );
      if (!existingSupNotif.recordset[0]) {
        const dueMsg = state.nextDueDate ? `Due date: ${state.nextDueDate}.` : '';
        await createNotification({
          roleTarget: 'SUPERVISOR',
          title: `Maintenance Reminder: ${m.MachineName}${codeLabel}`,
          message: `Scheduled maintenance is ${state.maintenanceStatus === 'OVERDUE' ? 'overdue' : 'due'} for ${m.MachineName}${codeLabel}. ${dueMsg} Please service and mark maintained.`,
          notificationType: 'ALERT',
          relatedModule: 'MachinesMaintReminder',
          relatedRecordId: m.MachineId,
        });
      }
    }

    if (state.maintenanceStatus === 'OVERDUE') {
      const existingEscNotif = await executeQuery(
        `SELECT TOP 1 NotificationId
         FROM dbo.Notifications
         WHERE RelatedModule = 'MachinesMaintOverdue'
           AND RelatedRecordId = @MachineId
           AND CreatedAt >= @Since`,
        [
          { name: 'MachineId', type: sql.Int, value: m.MachineId },
          { name: 'Since', type: sql.DateTime2(3), value: new Date(cycleSince) },
        ]
      );
      if (!existingEscNotif.recordset[0]) {
        for (const roleTarget of ['MANAGER', 'MD']) {
          await createNotification({
            roleTarget,
            title: `Unmaintained Machine Alert: ${m.MachineName}${codeLabel}`,
            message: `${m.MachineName}${codeLabel} was NOT maintained by its scheduled limit (${state.nextDueDate || `${m.MaintenanceIntervalHours} hrs`}). Immediate review needed.`,
            notificationType: 'ALERT',
            relatedModule: 'MachinesMaintOverdue',
            relatedRecordId: m.MachineId,
          });
        }
      }
    }
  }

  // Zero substitute machines alert -> MD, MANAGER, SUPERVISOR
  const zeroTypesRes = await executeQuery(`
    SELECT MachineTypeId, TypeCode, TypeName, SubstituteCount
    FROM dbo.MachineTypes
    WHERE IsActive = 1 AND SubstituteCount = 0
  `);

  for (const mt of zeroTypesRes.recordset) {
    for (const roleTarget of ['MD', 'MANAGER', 'SUPERVISOR']) {
      const existingZero = await executeQuery(
        `SELECT TOP 1 NotificationId
         FROM dbo.Notifications
         WHERE RelatedModule = 'MachineTypesZeroSub'
           AND RelatedRecordId = @TypeId
           AND RoleTarget = @RoleTarget
           AND CAST(CreatedAt AS DATE) = CAST(SYSUTCDATETIME() AS DATE)`,
        [
          { name: 'TypeId', type: sql.Int, value: mt.MachineTypeId },
          { name: 'RoleTarget', type: sql.NVarChar(30), value: roleTarget },
        ]
      );
      if (!existingZero.recordset[0]) {
        await createNotification({
          roleTarget,
          title: `Zero Substitute Machines: ${mt.TypeName}`,
          message: `Substitute machines count for machine type "${mt.TypeName}" is 0. Please arrange substitute/backup machinery.`,
          notificationType: 'ALERT',
          relatedModule: 'MachineTypesZeroSub',
          relatedRecordId: mt.MachineId ?? mt.MachineTypeId,
        });
      }
    }
  }
}

module.exports = {
  addDaysIso,
  computeMachineMaintenanceState,
  syncMachineMaintenanceAndSubstituteAlerts,
};
