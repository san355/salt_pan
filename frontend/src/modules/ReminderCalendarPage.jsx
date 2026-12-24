import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, RefreshCw, Wrench,
} from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';
import { useToast } from '../hooks/useToast';
import PageHeader from '../components/PageHeader';
import Modal from '../components/Modal';
import { formatDate, todayIso } from '../utils/formatters';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

function isoOfDate(y, mZero, d) {
  return `${y}-${String(mZero + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function getEventStyle(ev) {
  if (ev.status === 'COMPLETED') {
    return { bg: '#dcfce7', color: '#166534', border: '#86efac', dot: '#16a34a' };
  }
  if (ev.status === 'OVERDUE') {
    return { bg: '#fee2e2', color: '#991b1b', border: '#fca5a5', dot: '#dc2626' };
  }
  if (ev.kind === 'HARVEST') {
    return { bg: '#fef3c7', color: '#92400e', border: '#fcd34d', dot: '#d97706' };
  }
  return { bg: '#dbeafe', color: '#1e40af', border: '#93c5fd', dot: '#2563eb' };
}

export default function ReminderCalendarPage() {
  const { toast } = useToast();
  const navigate = useNavigate();

  const today = todayIso();
  const now = new Date();
  const [viewYear, setViewYear] = useState(now.getFullYear());
  const [viewMonth, setViewMonth] = useState(now.getMonth()); // 0-indexed
  const [viewMode, setViewMode] = useState('month'); // 'month' | 'week' | 'day'
  const [filterKind, setFilterKind] = useState('ALL'); // 'ALL' | 'MACHINE' | 'HARVEST'
  const [selectedDate, setSelectedDate] = useState(null);

  const [loading, setLoading] = useState(true);
  const [machines, setMachines] = useState([]);
  const [harvestRows, setHarvestRows] = useState([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [mRes, hRes] = await Promise.all([
        axiosClient.get('/machines?limit=300').catch(() => ({ data: { data: [] } })),
        axiosClient.get(`/salt-harvest/schedule?today=${encodeURIComponent(today)}`).catch(() => ({ data: { data: { rows: [] } } })),
      ]);
      setMachines(mRes.data?.data || []);
      setHarvestRows(hRes.data?.data?.rows || []);
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [today, toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Build unified reminder events (Machinery Maintenance + Harvesting Dates)
  const allEvents = useMemo(() => {
    const list = [];

    // 1. Machinery Maintenance Events (scheduled & completed)
    for (const m of machines) {
      const due = m.NextMaintenanceDueDate ? String(m.NextMaintenanceDueDate).slice(0, 10) : null;
      const last = m.LastMaintenanceDate ? String(m.LastMaintenanceDate).slice(0, 10) : null;
      if (due) {
        const status = due < today ? 'OVERDUE' : due === today ? 'PENDING' : 'SCHEDULED';
        list.push({
          id: `m-due-${m.MachineId}`,
          date: due,
          kind: 'MACHINE',
          status,
          label: `PM: ${m.MachineName}`,
          title: `${m.MachineCode} — ${m.MachineName}`,
          detail: m.MaintenanceIntervalDays
            ? `Interval: ${m.MaintenanceIntervalDays} days · Location: ${m.Location || '—'}`
            : `Location: ${m.Location || '—'}`,
          machineName: m.MachineName,
          route: '/expenses?tab=maintenance',
        });
      }
      if (last && last !== due) {
        list.push({
          id: `m-done-${m.MachineId}`,
          date: last,
          kind: 'MACHINE',
          status: 'COMPLETED',
          label: `✓ ${m.MachineName}`,
          title: `Completed: ${m.MachineCode} — ${m.MachineName}`,
          detail: `Last maintenance completed`,
          machineName: m.MachineName,
          route: '/expenses?tab=maintenance',
        });
      }
    }

    // 2. Harvesting Date Reminders (grouped by Area + Section + Date so calendar stays crisp!)
    const hGroupMap = new Map();
    for (const r of harvestRows) {
      if (!r.isActive) continue;
      if (r.nextDueDate) {
        const dueDate = String(r.nextDueDate).slice(0, 10);
        const key = `h-due-${dueDate}-${r.area}-${r.section}-${r.pathi}`;
        if (!hGroupMap.has(key)) {
          hGroupMap.set(key, {
            id: key,
            date: dueDate,
            kind: 'HARVEST',
            status: dueDate < today ? 'OVERDUE' : dueDate === today ? 'PENDING' : 'SCHEDULED',
            area: r.area,
            section: r.section,
            pathi: r.pathi,
            count: 0,
            route: '/salt-harvest',
          });
        }
        hGroupMap.get(key).count += 1;
      }
      if (r.status === 'COMPLETED' && r.lastHarvestDate) {
        const doneDate = String(r.lastHarvestDate).slice(0, 10);
        const key = `h-done-${doneDate}-${r.area}-${r.section}-${r.pathi}`;
        if (!hGroupMap.has(key)) {
          hGroupMap.set(key, {
            id: key,
            date: doneDate,
            kind: 'HARVEST',
            status: 'COMPLETED',
            area: r.area,
            section: r.section,
            pathi: r.pathi,
            count: 0,
            route: '/salt-harvest',
          });
        }
        hGroupMap.get(key).count += 1;
      }
    }
    for (const grp of hGroupMap.values()) {
      list.push({
        id: grp.id,
        date: grp.date,
        kind: 'HARVEST',
        status: grp.status,
        label: `${grp.status === 'COMPLETED' ? '✓ ' : ''}Harvest: ${grp.area} ${grp.section} (${grp.count})`,
        title: `${grp.status === 'COMPLETED' ? 'Harvested' : 'Harvest Due'}: ${grp.area} — ${grp.section} (${grp.pathi})`,
        detail: `${grp.count} pan(s) scheduled`,
        route: grp.route,
      });
    }

    return list;
  }, [machines, harvestRows, today]);

  const filteredEvents = useMemo(
    () => allEvents.filter((ev) => filterKind === 'ALL' || ev.kind === filterKind),
    [allEvents, filterKind]
  );

  const eventsByDate = useMemo(() => {
    const map = new Map();
    for (const ev of filteredEvents) {
      if (!map.has(ev.date)) map.set(ev.date, []);
      map.get(ev.date).push(ev);
    }
    return map;
  }, [filteredEvents]);

  // Calendar Grid Days (Monday-first 6 rows max)
  const calendarCells = useMemo(() => {
    const first = new Date(viewYear, viewMonth, 1);
    const startOffset = (first.getDay() + 6) % 7; // Mon=0 .. Sun=6
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();

    const cells = [];
    for (let i = startOffset - 1; i >= 0; i -= 1) {
      const d = prevMonthDays - i;
      const dt = new Date(viewYear, viewMonth - 1, d);
      cells.push({
        day: d,
        iso: isoOfDate(dt.getFullYear(), dt.getMonth(), d),
        inMonth: false,
      });
    }
    for (let d = 1; d <= daysInMonth; d += 1) {
      cells.push({ day: d, iso: isoOfDate(viewYear, viewMonth, d), inMonth: true });
    }
    while (cells.length % 7 !== 0) {
      const nextDay = cells.length - startOffset - daysInMonth + 1;
      const dt = new Date(viewYear, viewMonth + 1, nextDay);
      cells.push({
        day: nextDay,
        iso: isoOfDate(dt.getFullYear(), dt.getMonth(), nextDay),
        inMonth: false,
      });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const monthPrefix = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}`;
  const monthEvents = useMemo(
    () => filteredEvents.filter((ev) => ev.date.startsWith(monthPrefix)),
    [filteredEvents, monthPrefix]
  );

  const monthSummary = useMemo(() => {
    let scheduled = 0; let completed = 0; let pending = 0; let overdue = 0;
    for (const ev of monthEvents) {
      scheduled += 1;
      if (ev.status === 'COMPLETED') completed += 1;
      else if (ev.status === 'OVERDUE') overdue += 1;
      else pending += 1;
    }
    return { scheduled, completed, pending, overdue };
  }, [monthEvents]);

  const todayEvents = useMemo(
    () => filteredEvents.filter((ev) => ev.date === today),
    [filteredEvents, today]
  );

  const machineLoad = useMemo(() => {
    const map = new Map();
    for (const ev of monthEvents) {
      if (ev.kind !== 'MACHINE') continue;
      const name = ev.machineName || ev.label;
      map.set(name, (map.get(name) || 0) + 1);
    }
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [monthEvents]);

  const goPrevMonth = () => {
    if (viewMonth === 0) { setViewMonth(11); setViewYear((y) => y - 1); }
    else setViewMonth((m) => m - 1);
  };
  const goNextMonth = () => {
    if (viewMonth === 11) { setViewMonth(0); setViewYear((y) => y + 1); }
    else setViewMonth((m) => m + 1);
  };

  const selectedDayEvents = selectedDate ? (eventsByDate.get(selectedDate) || []) : [];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Maintenance & Reminder Calendar"
        subtitle="Monthly calendar showing Machine-wise Maintenance schedules and Salt/Gypsum Harvesting reminders."
        actions={
          <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate('/expenses?tab=maintenance')}>
              <Wrench size={14} /> Log Maintenance
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={loadData} disabled={loading}>
              <RefreshCw size={14} /> Refresh
            </button>
          </div>
        }
      />

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 300px', gap: 16, alignItems: 'start' }}>
        {/* ── Main Calendar Card ── */}
        <div className="card" style={{ overflow: 'hidden' }}>
          <div className="card-header" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <div className="flex-gap" style={{ alignItems: 'center' }}>
              <button type="button" className="btn btn-outline btn-sm" onClick={goPrevMonth} aria-label="Previous month">
                <ChevronLeft size={15} />
              </button>
              <strong style={{ fontSize: 16, minWidth: 150, textAlign: 'center', color: '#0f2942' }}>
                {MONTH_NAMES[viewMonth]} {viewYear}
              </strong>
              <button type="button" className="btn btn-outline btn-sm" onClick={goNextMonth} aria-label="Next month">
                <ChevronRight size={15} />
              </button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={() => { setViewYear(now.getFullYear()); setViewMonth(now.getMonth()); }}
              >
                Today
              </button>
            </div>

            <div className="flex-gap" style={{ flexWrap: 'wrap' }}>
              {[
                { key: 'ALL', label: 'All' },
                { key: 'MACHINE', label: 'Machinery' },
                { key: 'HARVEST', label: 'Harvesting' },
              ].map((f) => (
                <button
                  key={f.key}
                  type="button"
                  className={`btn btn-sm ${filterKind === f.key ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => setFilterKind(f.key)}
                >
                  {f.label}
                </button>
              ))}
              {['day', 'week', 'month'].map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`btn btn-sm ${viewMode === m ? 'btn-teal' : 'btn-outline'}`}
                  style={{ textTransform: 'capitalize' }}
                  onClick={() => setViewMode(m)}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {viewMode === 'month' && (
            <div style={{ overflowX: 'auto' }}>
              <div style={{ minWidth: 680 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                  {WEEKDAYS.map((wd) => (
                    <div key={wd} style={{ padding: '8px 10px', fontSize: 11, fontWeight: 700, color: '#64748b', textAlign: 'center', letterSpacing: '0.04em' }}>
                      {wd}
                    </div>
                  ))}
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)' }}>
                  {calendarCells.map((cell) => {
                    const dayEvs = eventsByDate.get(cell.iso) || [];
                    const isToday = cell.iso === today;
                    return (
                      <div
                        key={cell.iso}
                        onClick={() => setSelectedDate(cell.iso)}
                        style={{
                          minHeight: 102,
                          padding: 6,
                          borderRight: '1px solid #f1f5f9',
                          borderBottom: '1px solid #e2e8f0',
                          background: cell.inMonth ? '#ffffff' : '#f8fafc',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                          <span
                            style={{
                              fontSize: 12,
                              fontWeight: isToday ? 800 : 600,
                              color: isToday ? '#ffffff' : (cell.inMonth ? '#0f172a' : '#94a3b8'),
                              background: isToday ? '#1d4ed8' : 'transparent',
                              width: 24,
                              height: 24,
                              borderRadius: '50%',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            {cell.day}
                          </span>
                          {dayEvs.length > 3 && (
                            <span style={{ fontSize: 10, fontWeight: 700, color: '#64748b' }}>+{dayEvs.length - 3}</span>
                          )}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          {dayEvs.slice(0, 3).map((ev) => {
                            const st = getEventStyle(ev);
                            return (
                              <div
                                key={ev.id}
                                style={{
                                  padding: '2px 5px',
                                  borderRadius: 4,
                                  fontSize: 10.5,
                                  fontWeight: 600,
                                  background: st.bg,
                                  color: st.color,
                                  border: `1px solid ${st.border}`,
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                                title={ev.title}
                              >
                                {ev.label}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {viewMode === 'day' && (
            <div className="card-body space-y-2">
              <strong style={{ fontSize: 14 }}>Today ({formatDate(today)})</strong>
              {todayEvents.length === 0 ? (
                <div className="state-box-sm">No reminders scheduled for today.</div>
              ) : todayEvents.map((ev) => {
                const st = getEventStyle(ev);
                return (
                  <div
                    key={ev.id}
                    onClick={() => navigate(ev.route)}
                    style={{ padding: '10px 12px', borderRadius: 8, background: st.bg, border: `1px solid ${st.border}`, cursor: 'pointer' }}
                  >
                    <div style={{ fontWeight: 700, fontSize: 13, color: st.color }}>{ev.title}</div>
                    <div style={{ fontSize: 12, color: '#475569' }}>{ev.detail}</div>
                  </div>
                );
              })}
            </div>
          )}

          {viewMode === 'week' && (
            <div className="card-body space-y-2">
              <strong style={{ fontSize: 14 }}>This Month Agenda ({monthEvents.length} reminders)</strong>
              {monthEvents.length === 0 ? (
                <div className="state-box-sm">No reminders in {MONTH_NAMES[viewMonth]} {viewYear}.</div>
              ) : monthEvents.slice(0, 40).map((ev) => {
                const st = getEventStyle(ev);
                return (
                  <div
                    key={ev.id}
                    onClick={() => navigate(ev.route)}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '8px 12px',
                      borderRadius: 6,
                      border: `1px solid ${st.border}`,
                      background: st.bg,
                      cursor: 'pointer',
                      fontSize: 12.5,
                    }}
                  >
                    <span><strong style={{ color: st.color }}>{ev.title}</strong> — {ev.detail}</span>
                    <span style={{ fontWeight: 700, color: '#334155' }}>{formatDate(ev.date)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* ── Right Sidebar (Matching Reference Layout) ── */}
        <div className="space-y-4">
          {/* Today's Reminders */}
          <div className="card">
            <div className="card-header" style={{ justifyContent: 'space-between' }}>
              <span className="card-title"><CalendarDays size={14} /> Today&apos;s Reminders</span>
              <span className="status-badge badge-info">{todayEvents.length}</span>
            </div>
            <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {todayEvents.length === 0 ? (
                <span className="text-muted" style={{ fontSize: 12.5 }}>No reminders due today.</span>
              ) : todayEvents.slice(0, 6).map((ev) => {
                const st = getEventStyle(ev);
                return (
                  <div
                    key={ev.id}
                    onClick={() => navigate(ev.route)}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}
                  >
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: st.dot, flexShrink: 0 }} />
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {ev.title}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* This Month Summary */}
          <div className="card">
            <div className="card-header">
              <span className="card-title">This Month Summary</span>
            </div>
            <div className="card-body" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {[
                { label: 'SCHEDULED', val: monthSummary.scheduled, color: '#0f2942', bg: '#f8fafc' },
                { label: 'COMPLETED', val: monthSummary.completed, color: '#16a34a', bg: '#f0fdf4' },
                { label: 'PENDING', val: monthSummary.pending, color: '#d97706', bg: '#fffbeb' },
                { label: 'OVERDUE', val: monthSummary.overdue, color: '#dc2626', bg: '#fef2f2' },
              ].map((s) => (
                <div key={s.label} style={{ padding: '12px 10px', borderRadius: 8, background: s.bg, textAlign: 'center', border: '1px solid #e2e8f0' }}>
                  <div style={{ fontSize: 22, fontWeight: 800, color: s.color }}>{s.val}</div>
                  <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', marginTop: 2 }}>{s.label}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Machine-wise Load */}
          <div className="card">
            <div className="card-header">
              <span className="card-title">Machine-wise Schedule</span>
            </div>
            <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {machineLoad.length === 0 ? (
                <span className="text-muted" style={{ fontSize: 12.5 }}>No machines scheduled this month.</span>
              ) : machineLoad.map((m) => (
                <div key={m.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5 }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <CheckCircle2 size={13} color="#2563eb" />
                    <strong>{m.name}</strong>
                  </span>
                  <span className="text-muted">{m.count} event(s)</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Day Detail Modal */}
      <Modal
        isOpen={Boolean(selectedDate)}
        onClose={() => setSelectedDate(null)}
        title={`Reminders — ${selectedDate ? formatDate(selectedDate) : ''}`}
      >
        {selectedDayEvents.length === 0 ? (
          <div className="state-box-sm">No maintenance or harvesting reminders on this date.</div>
        ) : (
          <div className="space-y-2">
            {selectedDayEvents.map((ev) => {
              const st = getEventStyle(ev);
              return (
                <div
                  key={ev.id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: 8,
                    background: st.bg,
                    border: `1px solid ${st.border}`,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13, color: st.color }}>{ev.title}</div>
                    <div style={{ fontSize: 12, color: '#475569' }}>{ev.detail}</div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => { setSelectedDate(null); navigate(ev.route); }}
                  >
                    Open
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </Modal>
    </div>
  );
}
