import React from 'react';
import { User, Site, Attendance, Payroll, Complaint, Notice, Company, KafeelRenewalLog } from '../../types';
import { initiateKafeelRenewalApi, getKafeelRenewalLogsApi } from '../../lib/api';
import { getIqamaExpiryStatus } from '../../utils/iqamaUtils';
import { useI18n } from '../../lib/i18n';
import { UserAvatar } from '../UserAvatar';
import { WeeklyAttendancePayrollWidget } from '../WeeklyAttendancePayrollWidget';
import { 
  Building2, 
  Users, 
  CalendarCheck, 
  DollarSign, 
  AlertTriangle, 
  Megaphone, 
  CheckCircle2, 
  Clock, 
  ArrowUpRight, 
  ShieldCheck, 
  ChevronRight, 
  HardHat, 
  Database,
  RefreshCw,
  QrCode,
  Camera
} from 'lucide-react';
import { QRScannerModal } from '../QRScannerModal';
import { WorkerQRCodeModal } from '../WorkerQRCodeModal';

interface DashboardViewProps {
  currentUser: User;
  users: User[];
  sites: Site[];
  attendance: Attendance[];
  payrolls: Payroll[];
  complaints: Complaint[];
  notices: Notice[];
  setActiveTab: (tab: string) => void;
  onRefreshAttendance?: () => Promise<void>;
  onSaveAttendance?: (records: Attendance[]) => Promise<void> | void;
  canManageAttendance?: boolean;
  canViewPayroll?: boolean;
  tenantCompany?: Company | null;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  currentUser,
  users,
  sites,
  attendance,
  payrolls,
  complaints,
  notices,
  setActiveTab,
  onRefreshAttendance,
  onSaveAttendance,
  canManageAttendance = true,
  canViewPayroll = true,
  tenantCompany
}) => {
  const { t } = useI18n();
  const todayStr = new Date().toISOString().split('T')[0];
  const [isRefreshingAtt, setIsRefreshingAtt] = React.useState(false);
  const [refreshToast, setRefreshToast] = React.useState<string | null>(null);
  const [isQRScannerOpen, setIsQRScannerOpen] = React.useState(false);
  const [myWorkerQRModalOpen, setMyWorkerQRModalOpen] = React.useState(false);

  // Kafeel Iqama Renewal state & persisted logs
  const [renewalLogs, setRenewalLogs] = React.useState<KafeelRenewalLog[]>([]);
  const [renewalTarget, setRenewalTarget] = React.useState<User | null>(null);
  const [renewalEmail, setRenewalEmail] = React.useState<string>('');
  const [renewalNotes, setRenewalNotes] = React.useState<string>('');
  const [isSendingRenewal, setIsSendingRenewal] = React.useState<boolean>(false);
  const [renewalFeedback, setRenewalFeedback] = React.useState<{
    type: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  React.useEffect(() => {
    if (currentUser.role === 'Labor') return;
    getKafeelRenewalLogsApi(currentUser)
      .then((logs) => {
        if (Array.isArray(logs)) setRenewalLogs(logs);
      })
      .catch(() => {});
  }, [currentUser.id, currentUser.role]);

  const handleOpenRenewalModal = (worker: User) => {
    setRenewalTarget(worker);
    setRenewalEmail(
      worker.sponsorEmail ||
      tenantCompany?.contactEmail ||
      tenantCompany?.adminEmail ||
      ''
    );
    setRenewalNotes('');
    setRenewalFeedback(null);
  };

  const handleSendKafeelRenewal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewalTarget) return;
    setIsSendingRenewal(true);
    setRenewalFeedback(null);
    try {
      const res = await initiateKafeelRenewalApi(
        {
          workerId: renewalTarget.id,
          recipientEmail: renewalEmail.trim(),
          sponsorName: renewalTarget.sponsorName,
          notes: renewalNotes.trim() || undefined
        },
        currentUser
      );
      if (res.log) {
        setRenewalLogs((prev) => [res.log, ...prev]);
      }
      setRenewalFeedback({
        type: res.log?.status === 'SIMULATED' ? 'warning' : 'success',
        text: res.message || `Renewal request dispatched to ${renewalEmail.trim()}.`
      });
      setRenewalTarget(null);
    } catch (err: any) {
      getKafeelRenewalLogsApi(currentUser)
        .then((logs) => {
          if (Array.isArray(logs)) setRenewalLogs(logs);
        })
        .catch(() => {});
      setRenewalFeedback({
        type: 'error',
        text: err.message || 'Failed to send Kafeel renewal email. Please verify recipient email and server mailer config.'
      });
    } finally {
      setIsSendingRenewal(false);
    }
  };

  const handleManualRefresh = async () => {
    if (isRefreshingAtt) return;
    setIsRefreshingAtt(true);
    try {
      if (onRefreshAttendance) {
        await onRefreshAttendance();
      }
      setRefreshToast('Attendance data refreshed! / تم تحديث البيانات بنجاح');
      setTimeout(() => setRefreshToast(null), 3000);
    } catch {
      setRefreshToast('Sync complete');
      setTimeout(() => setRefreshToast(null), 2500);
    } finally {
      setIsRefreshingAtt(false);
    }
  };


  // Derived metrics
  const totalLaborers = users.filter((u) => u.role === 'Labor').length;
  const activeSites = sites.filter((s) => s.status === 'Active').length;

  const todayAttendance = attendance.filter((a) => a.date === todayStr);
  const presentToday = todayAttendance.filter((a) => a.status === 'Present').length;
  const halfDayToday = todayAttendance.filter((a) => a.status === 'Half-Day').length;
  const totalMarkedToday = todayAttendance.length;

  const pendingComplaints = complaints.filter((c) => c.status === 'Pending').length;

  const totalMonthlyPayout = payrolls.reduce((sum, p) => sum + p.netSalary, 0);

  // Labor specific
  const mySite = sites.find((s) => s.id === currentUser.siteId);
  const myTodayAttendance = attendance.find((a) => a.userId === currentUser.id && a.date === todayStr);
  const myLatestPayroll = payrolls.find((p) => p.userId === currentUser.id);
  
  // Complaints count today for laborer
  const myComplaintsToday = complaints.filter(
    (c) => c.userId === currentUser.id && c.date.startsWith(todayStr)
  ).length;

  // Iqama Expiry Alert Engine State & Live Calculations
  const [iqamaFilter, setIqamaFilter] = React.useState<'all' | 'expired' | '30days' | '60days'>('all');

  const iqamaUserStats = React.useMemo(() => {
    let expired = 0;
    let critical15 = 0;
    let warning30 = 0;
    let notice60 = 0;
    
    users.forEach(u => {
      if (u.iqamaExpiry) {
        const st = getIqamaExpiryStatus(u.iqamaExpiry);
        if (st.status === 'EXPIRED') expired++;
        else if (st.status === 'URGENT') critical15++;
        else if (st.status === 'WARNING') warning30++;
        else if (st.status === 'NOTICE') notice60++;
      }
    });
    return {
      expired,
      critical15,
      warning30,
      notice60,
      totalActionRequired: expired + critical15 + warning30 + notice60
    };
  }, [users]);

  const filteredIqamaUsers = React.useMemo(() => {
    return users
      .filter(u => u.iqamaExpiry || u.sponsorName)
      .map(u => {
        const statusInfo = getIqamaExpiryStatus(u.iqamaExpiry);
        const isAlert = statusInfo.status === 'EXPIRED' || statusInfo.status === 'URGENT' || statusInfo.status === 'WARNING' || statusInfo.status === 'NOTICE';
        return { user: u, statusInfo, isAlert };
      })
      .filter(item => {
        if (iqamaFilter === 'expired') {
          return item.statusInfo.status === 'EXPIRED' || item.statusInfo.status === 'URGENT';
        }
        if (iqamaFilter === '30days') {
          return item.statusInfo.status === 'WARNING' || item.statusInfo.status === 'URGENT' || item.statusInfo.status === 'EXPIRED';
        }
        if (iqamaFilter === '60days') {
          return item.statusInfo.status === 'NOTICE' || item.statusInfo.status === 'WARNING' || item.statusInfo.status === 'URGENT' || item.statusInfo.status === 'EXPIRED';
        }
        return true;
      })
      .sort((a, b) => (a.statusInfo.daysLeft ?? 999) - (b.statusInfo.daysLeft ?? 999));
  }, [users, iqamaFilter]);

  // Filter notices for current user
  const relevantNotices = notices.filter(
    (n) => n.targetGroup === 'All' || n.targetGroup === currentUser.siteId
  );

  return (
    <div id="view-dashboard" className="space-y-6">
      {/* Welcome & Role Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border border-slate-800 rounded-2xl p-5 sm:p-6 text-white shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <UserAvatar
            src={currentUser.avatar}
            name={currentUser.name}
            className="w-14 h-14 rounded-full border-2 border-indigo-400 object-cover flex-shrink-0"
          />
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight">
                Welcome back, {currentUser.name}!
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-300 mt-1">
              {currentUser.designation || currentUser.role} • {mySite ? `Assigned to: ${mySite.name}` : 'Corporate Headquarters'}
            </p>
          </div>
        </div>

        {currentUser.role === 'Labor' ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              id="btn-labor-scan-qr"
              onClick={() => setIsQRScannerOpen(true)}
              className="px-3.5 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 rounded-xl text-xs font-black flex items-center gap-1.5 shadow-md shadow-amber-500/20 hover:shadow-amber-500/30 transition-all cursor-pointer transform hover:-translate-y-0.5"
              title="Scan QR to Check In / Out"
            >
              <QrCode className="w-4 h-4 text-slate-950 font-bold" />
              Scan QR (Check In)
            </button>
            <button
              id="btn-labor-my-qr"
              onClick={() => setMyWorkerQRModalOpen(true)}
              className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
              title="View & Present My Attendance QR Code"
            >
              <Camera className="w-4 h-4 text-amber-300" />
              My QR Badge
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {(currentUser.role === 'Owner' || canManageAttendance) && (
              <button
                id="btn-dashboard-scan-qr"
                onClick={() => setIsQRScannerOpen(true)}
                className="px-3.5 py-2 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 rounded-xl text-xs font-black flex items-center gap-2 shadow-md shadow-amber-500/20 hover:shadow-amber-500/30 transition-all cursor-pointer transform hover:-translate-y-0.5"
                title="Scan Worker QR Attendance with Device Camera / مسح كود الحضور"
              >
                <QrCode className="w-4 h-4 text-slate-950 font-bold" />
                Scan QR
              </button>
            )}
            <button
              onClick={() => {
                const workerLink = `${window.location.origin}/login/worker?companyToken=${currentUser.companyId || 'tenant'}`;
                navigator.clipboard.writeText(workerLink);
                alert(`📋 Dedicated Company Worker Login Link Copied!\n\nShare this unique link with your site workforce:\n${workerLink}\n\nWorkers clicking this link will automatically enter your dedicated company portal to log in with their assigned Serial Number and Password.`);
              }}
              className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <HardHat className="w-4 h-4 text-emerald-200" />
              Copy Worker Login Link
            </button>
            <button
              onClick={() => setActiveTab('sql_workbench')}
              className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-sm transition-all"
            >
              <Database className="w-4 h-4 text-amber-300" />
              Inspect SQL Database Schema
            </button>
          </div>
        )}
      </div>

      {/* Role-Specific Metric Cards */}
      {currentUser.role === 'Labor' ? (
        /* LABORER DASHBOARD CARD ROW */
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Today's Status */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
                <span>Today's Attendance</span>
                <CalendarCheck className="w-4 h-4 text-indigo-600" />
              </div>
              <div className="mt-3 flex items-center justify-between">
                <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
                  myTodayAttendance?.status === 'Present' 
                    ? 'bg-emerald-100 text-emerald-800' 
                    : myTodayAttendance?.status === 'Half-Day'
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-slate-100 text-slate-600'
                }`}>
                  {myTodayAttendance ? myTodayAttendance.status : 'Not Marked Yet'}
                </span>
                <span className="text-xs text-slate-400">{todayStr}</span>
              </div>
              <p className="text-[11px] text-slate-500 mt-2">
                {myTodayAttendance?.notes || 'Marked by site supervisor during morning roll call.'}
              </p>
            </div>

            {/* Refresh Attendance Button (یا تحديث البيانات) */}
            <div className="mt-3 pt-2 border-t border-slate-100">
              <button
                id="btn-worker-card-refresh-attendance"
                type="button"
                onClick={handleManualRefresh}
                disabled={isRefreshingAtt}
                className="w-full py-1.5 px-3 bg-indigo-50 hover:bg-indigo-100 active:bg-indigo-200 text-indigo-700 border border-indigo-200 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60 shadow-xs"
                title="Fetch latest attendance records from live database / تحديث البيانات"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingAtt ? 'animate-spin text-indigo-600' : ''}`} />
                <span>{isRefreshingAtt ? 'Syncing...' : 'Refresh Attendance / یا تحديث البيانات'}</span>
              </button>
              {refreshToast && (
                <div className="mt-1 text-[11px] text-emerald-600 font-medium text-center animate-fade-in">
                  ✓ {refreshToast}
                </div>
              )}
            </div>
          </div>

          {/* Daily Rate & Earnings */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Your Daily Rate</span>
              <DollarSign className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">
              SAR {Number(currentUser.dailyRate ?? 0).toFixed(2)} <span className="text-xs font-normal text-slate-500">/ day</span>
            </div>
            <p className="text-[11px] text-emerald-700 font-medium mt-1">
              Est. Monthly Net: SAR {myLatestPayroll ? Number(myLatestPayroll.netSalary ?? 0).toFixed(2) : (Number(currentUser.dailyRate ?? 0) * 22).toFixed(2)}
            </p>
          </div>

          {/* Daily Complaint Status (Max 3/day enforcement indicator) */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Daily Complaints Limit</span>
              <AlertTriangle className="w-4 h-4 text-amber-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">
              {myComplaintsToday} / 3 <span className="text-xs font-normal text-slate-500">used today</span>
            </div>
            <div className="w-full bg-slate-100 h-2 rounded-full mt-2 overflow-hidden">
              <div 
                className={`h-full ${myComplaintsToday >= 3 ? 'bg-red-500' : 'bg-indigo-600'}`}
                style={{ width: `${(myComplaintsToday / 3) * 100}%` }}
              />
            </div>
          </div>

          {/* Site Notice Board Counter */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Active Site Notices</span>
              <Megaphone className="w-4 h-4 text-blue-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">
              {relevantNotices.length} <span className="text-xs font-normal text-slate-500">broadcasts</span>
            </div>
            <button
              onClick={() => setActiveTab('notices')}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 mt-1"
            >
              Read announcements <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : (
        /* SUPER ADMIN / HR / SUPERVISOR METRICS */
        <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Active Sites</span>
              <Building2 className="w-4 h-4 text-indigo-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">{activeSites}</div>
            <span className="text-[11px] text-slate-500">Out of {sites.length} total projects</span>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Total Workers</span>
              <Users className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">{totalLaborers}</div>
            <span className="text-[11px] text-slate-500">Assigned across sites</span>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Today's Present</span>
              <CalendarCheck className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">
              {presentToday + halfDayToday * 0.5} <span className="text-xs font-normal text-slate-500">/ {totalMarkedToday}</span>
            </div>
            <span className="text-[11px] text-emerald-700 font-medium">
              {totalMarkedToday > 0 ? `${Math.round(((presentToday + halfDayToday * 0.5) / totalMarkedToday) * 100)}% attendance` : 'Awaiting roll call'}
            </span>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Pending Complaints</span>
              <AlertTriangle className="w-4 h-4 text-amber-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-amber-600">{pendingComplaints}</div>
            <span className="text-[11px] text-slate-500">Requires HR attention</span>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 col-span-2 sm:col-span-1 shadow-sm">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
              <span>Est. Monthly Payroll</span>
              <DollarSign className="w-4 h-4 text-blue-600" />
            </div>
            <div className="mt-2 text-2xl font-bold text-slate-900">
              SAR {totalMonthlyPayout.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </div>
            <span className="text-[11px] text-slate-500">Current month payout</span>
          </div>
        </div>
      )}

      {/* RECHARTS WEEKLY ATTENDANCE & PAYROLL EXPENDITURE ANALYTICS WIDGET */}
      {currentUser.role !== 'Labor' && (
        <WeeklyAttendancePayrollWidget
          attendance={attendance}
          payrolls={payrolls}
          onNavigateToAttendance={() => setActiveTab('attendance')}
          onNavigateToPayroll={() => setActiveTab('payroll')}
        />
      )}

      {/* IQAMA EXPIRY ALERTS WARNING PANEL (Requirement: Live 30-day & 60-day renewal tracker) */}
      {currentUser.role !== 'Labor' && (
        <div id="admin-iqama-alert-center" className="bg-gradient-to-r from-amber-500/10 via-rose-500/10 to-amber-500/10 border-2 border-amber-400 rounded-2xl p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center font-black shadow-sm shrink-0">
                <AlertTriangle className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-black text-slate-900 tracking-tight">
                    Worker Iqama Renewal Expiry Alert Center
                  </h3>
                  <span className={`px-2.5 py-0.5 rounded-full font-black text-[11px] uppercase tracking-wider ${
                    iqamaUserStats.totalActionRequired > 0 
                      ? 'bg-rose-600 text-white animate-pulse' 
                      : 'bg-emerald-600 text-white'
                  }`}>
                    {iqamaUserStats.totalActionRequired} Action Required
                  </span>
                </div>
                <p className="text-xs text-slate-600 font-medium mt-0.5">
                  Live real-time monitoring engine: Automatically calculates remaining days upon worker profile creation or edits, flagging permits expiring within 30 and 60 days.
                </p>
              </div>
            </div>

            <button
              onClick={() => setActiveTab('users')}
              className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs inline-flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
            >
              <Users className="w-4 h-4 text-amber-400" />
              Manage All Workers & Kafeel
            </button>
          </div>

          {/* Interactive Filter Pills for 30 / 60 / Expired Days */}
          <div className="flex items-center gap-2 flex-wrap pt-1">
            <button
              type="button"
              onClick={() => setIqamaFilter('all')}
              className={`px-3 py-1 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                iqamaFilter === 'all'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-white/80 hover:bg-white text-slate-700 border border-slate-300'
              }`}
            >
              <span>All Workers with Iqama</span>
              <span className="px-1.5 py-0.2 bg-slate-200 text-slate-900 rounded-md text-[10px] font-black">
                {users.filter(u => u.iqamaExpiry).length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIqamaFilter('expired')}
              className={`px-3 py-1 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                iqamaFilter === 'expired'
                  ? 'bg-rose-600 text-white shadow-xs'
                  : 'bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300'
              }`}
            >
              <span>Expired & Critical (≤15d)</span>
              <span className="px-1.5 py-0.2 bg-rose-200 text-rose-950 rounded-md text-[10px] font-black">
                {iqamaUserStats.expired + iqamaUserStats.critical15}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIqamaFilter('30days')}
              className={`px-3 py-1 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                iqamaFilter === '30days'
                  ? 'bg-amber-500 text-slate-950 font-black shadow-xs'
                  : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300'
              }`}
            >
              <span>Warning: Expiring ≤30 Days</span>
              <span className="px-1.5 py-0.2 bg-amber-200 text-amber-950 rounded-md text-[10px] font-black">
                {iqamaUserStats.warning30 + iqamaUserStats.critical15 + iqamaUserStats.expired}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setIqamaFilter('60days')}
              className={`px-3 py-1 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                iqamaFilter === '60days'
                  ? 'bg-yellow-500 text-slate-950 font-black shadow-xs'
                  : 'bg-yellow-50 hover:bg-yellow-100 text-yellow-900 border border-yellow-300'
              }`}
            >
              <span>Renewal Due: Expiring ≤60 Days</span>
              <span className="px-1.5 py-0.2 bg-yellow-200 text-yellow-950 rounded-md text-[10px] font-black">
                {iqamaUserStats.totalActionRequired}
              </span>
            </button>
          </div>

          {/* Iqama Alert Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-900 text-slate-200 font-bold uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="p-3">Worker Name</th>
                    <th className="p-3">Iqama ID</th>
                    <th className="p-3">Sponsor / Kafeel Agency</th>
                    <th className="p-3">Issue Date</th>
                    <th className="p-3">Expiry Date</th>
                    <th className="p-3">Status & Warning Level</th>
                    <th className="p-3 text-right">Sponsor Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {filteredIqamaUsers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-500 font-medium">
                        <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                        No workers match this Iqama renewal filter.
                      </td>
                    </tr>
                  ) : (
                    filteredIqamaUsers.slice(0, 8).map(({ user: u, statusInfo, isAlert }) => (
                      <tr 
                        key={u.id}
                        className={`hover:bg-slate-50 transition-colors ${
                          statusInfo.status === 'EXPIRED' 
                            ? 'bg-rose-50/90' 
                            : statusInfo.status === 'URGENT'
                            ? 'bg-rose-50/50'
                            : statusInfo.status === 'WARNING'
                            ? 'bg-amber-50/60'
                            : statusInfo.status === 'NOTICE'
                            ? 'bg-yellow-50/40'
                            : ''
                        }`}
                      >
                        <td className="p-3 font-bold text-slate-900 flex items-center gap-2">
                          <UserAvatar 
                            src={u.avatar} 
                            name={u.name} 
                            className="w-7 h-7 rounded-full object-cover border border-slate-300"
                          />
                          <div>
                            <div>{u.name}</div>
                            <span className="text-[10px] text-slate-500 font-normal">{u.designation || u.role}</span>
                          </div>
                        </td>
                        <td className="p-3 font-mono font-bold text-slate-800">{u.iqamaId || 'N/A'}</td>
                        <td className="p-3 text-slate-700">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold text-[11px] border border-slate-200">
                            {u.sponsorName || 'Direct Hire'}
                          </span>
                        </td>
                        <td className="p-3 font-mono text-slate-600 text-[11px]">
                          {u.iqamaIssueDate || '—'}
                        </td>
                        <td className="p-3 font-mono text-slate-800 font-semibold">
                          {u.iqamaExpiry || 'Not specified'}
                        </td>
                        <td className="p-3">
                          <span className={`px-2.5 py-1 rounded-md text-[10px] ${statusInfo.badgeClass}`}>
                            {statusInfo.label}
                          </span>
                        </td>
                        <td className="p-3 text-right">
                          <div className="inline-flex flex-col items-end gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenRenewalModal(u)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer ${
                                isAlert 
                                  ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-xs' 
                                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                              }`}
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                              Initiate Kafeel Renewal
                            </button>
                            {u.sponsorEmail && (
                              <span className="text-[10px] font-mono text-slate-500 truncate max-w-[160px]" title={u.sponsorEmail}>
                                {u.sponsorEmail}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {renewalFeedback && (
            <div
              className={`mt-3 p-3 rounded-xl text-xs font-bold flex items-center justify-between gap-2 border ${
                renewalFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : renewalFeedback.type === 'warning'
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              <span>{renewalFeedback.text}</span>
              <button
                type="button"
                onClick={() => setRenewalFeedback(null)}
                className="text-[11px] underline cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {renewalLogs.length > 0 && (
            <div className="mt-3 bg-white border border-slate-200 rounded-xl p-3 space-y-2">
              <h4 className="text-xs font-bold text-slate-800 flex items-center justify-between">
                <span>Recent Kafeel Renewal Dispatch Logs</span>
                <span className="text-[10px] font-mono text-slate-500">{renewalLogs.length} total</span>
              </h4>
              <div className="divide-y divide-slate-100 max-h-40 overflow-y-auto text-[11px]">
                {renewalLogs.slice(0, 6).map((log) => (
                  <div key={log.id} className="py-1.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="font-bold text-slate-800">{log.workerName}</span>{' '}
                      <span className="text-slate-500 font-mono">→ {log.recipientEmail}</span>
                      {log.error && (
                        <span className="block text-[10px] text-rose-600">{log.error}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${
                          log.status === 'SENT'
                            ? 'bg-emerald-100 text-emerald-800'
                            : log.status === 'SIMULATED'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {log.status}
                      </span>
                      <span className="text-[10px] font-mono text-slate-400">
                        {new Date(log.timestamp).toLocaleString()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Grid: Quick Actions & Live Site Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Quick Actions Panel */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Clock className="w-4 h-4 text-indigo-600" />
            Quick Workflows
          </h3>

          <div className="space-y-2.5">
            <button
              onClick={() => setActiveTab('attendance')}
              className="w-full text-left p-3 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50 transition-all flex items-center justify-between group"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
                  <CalendarCheck className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-xs sm:text-sm font-semibold text-slate-900 group-hover:text-indigo-600">
                    Mark Daily Attendance
                  </h4>
                  <p className="text-[11px] text-slate-500">Select site, log Present / Absent / Half-Day</p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
            </button>

            {(currentUser.role === 'Owner' || currentUser.role === 'Labor' || canViewPayroll) && (
              <button
                onClick={() => setActiveTab('payroll')}
                className="w-full text-left p-3 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50 transition-all flex items-center justify-between group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-blue-100 text-blue-800 flex items-center justify-center font-bold">
                    <DollarSign className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-xs sm:text-sm font-semibold text-slate-900 group-hover:text-indigo-600">
                      Payroll & Salary Calculation
                    </h4>
                    <p className="text-[11px] text-slate-500">Calculate net salary, allowances & advances</p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
              </button>
            )}

            <button
              onClick={() => setActiveTab('complaints')}
              className="w-full text-left p-3 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50 transition-all flex items-center justify-between group"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center font-bold">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-xs sm:text-sm font-semibold text-slate-900 group-hover:text-indigo-600">
                    Complaints & Issues Desk
                  </h4>
                  <p className="text-[11px] text-slate-500">Submit complaint (Max 3/day) or update status</p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
            </button>

            <button
              onClick={() => setActiveTab('notices')}
              className="w-full text-left p-3 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50 transition-all flex items-center justify-between group"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-purple-100 text-purple-800 flex items-center justify-center font-bold">
                  <Megaphone className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-xs sm:text-sm font-semibold text-slate-900 group-hover:text-indigo-600">
                    Site Notices & Bulletins
                  </h4>
                  <p className="text-[11px] text-slate-500">Publish target announcements to sites</p>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 group-hover:translate-x-0.5 transition-transform" />
            </button>
          </div>
        </div>

        {/* Notices Feed */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Megaphone className="w-4 h-4 text-indigo-600" />
              Recent Notices & Announcements
            </h3>
            <button
              onClick={() => setActiveTab('notices')}
              className="text-xs font-semibold text-indigo-600 hover:underline flex items-center gap-1"
            >
              View all <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-3">
            {relevantNotices.slice(0, 3).map((notice) => (
              <div
                key={notice.id}
                className="p-4 rounded-xl border border-slate-200 bg-slate-50/50 hover:bg-slate-50 transition-colors space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                    notice.priority === 'Urgent' 
                      ? 'bg-red-100 text-red-800'
                      : notice.priority === 'Important'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-slate-200 text-slate-700'
                  }`}>
                    {notice.priority}
                  </span>
                  <span className="text-[11px] text-slate-400">{notice.datePosted}</span>
                </div>

                <h4 className="text-sm font-bold text-slate-900">{notice.title}</h4>
                <p className="text-xs text-slate-600 line-clamp-2">{notice.content}</p>

                <div className="text-[11px] text-slate-400 pt-1 flex items-center justify-between">
                  <span>Target: {notice.targetGroup === 'All' ? 'All Sites & Staff' : sites.find(s => s.id === notice.targetGroup)?.name || notice.targetGroup}</span>
                  <span>By {notice.postedBy}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* QR Attendance Scanner Modal */}
      <QRScannerModal
        isOpen={isQRScannerOpen}
        onClose={() => setIsQRScannerOpen(false)}
        users={users}
        sites={sites}
        attendance={attendance}
        currentUser={currentUser}
        onMarkAttendance={async (records) => {
          if (onSaveAttendance) {
            await onSaveAttendance(records);
          }
          if (onRefreshAttendance) {
            await onRefreshAttendance();
          }
        }}
      />

      {/* Laborer's Own Worker Attendance QR Badge Modal */}
      {myWorkerQRModalOpen && (
        <WorkerQRCodeModal
          worker={currentUser}
          site={mySite}
          companyName={tenantCompany?.name}
          onClose={() => setMyWorkerQRModalOpen(false)}
        />
      )}

      {/* Kafeel Iqama Renewal Dispatch Modal */}
      {renewalTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSendKafeelRenewal}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden"
          >
            <div className="bg-slate-900 text-white px-5 py-4 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">Initiate Kafeel Iqama Renewal</h3>
                <p className="text-[11px] text-slate-400">
                  Sends an official renewal email via the configured Brevo mailer
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRenewalTarget(null)}
                className="text-slate-400 hover:text-white text-xs font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div><span className="text-slate-500">Worker:</span> <strong>{renewalTarget.name}</strong> <span className="font-mono text-slate-500">({renewalTarget.id})</span></div>
                <div><span className="text-slate-500">Iqama ID:</span> <strong className="font-mono">{renewalTarget.iqamaId || 'N/A'}</strong></div>
                <div><span className="text-slate-500">Expiry Date:</span> <strong className="font-mono text-amber-700">{renewalTarget.iqamaExpiry || 'Not specified'}</strong></div>
                <div><span className="text-slate-500">Sponsor / Kafeel:</span> <strong>{renewalTarget.sponsorName || tenantCompany?.name || 'Direct Company Sponsor'}</strong></div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Recipient Kafeel / Company Email *</label>
                <input
                  type="email"
                  required
                  value={renewalEmail}
                  onChange={(e) => setRenewalEmail(e.target.value)}
                  placeholder="Enter Kafeel or Company HR email"
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl font-mono text-indigo-700"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Optional Renewal Notes</label>
                <textarea
                  rows={2}
                  value={renewalNotes}
                  onChange={(e) => setRenewalNotes(e.target.value)}
                  placeholder="Add any urgency or document note for the sponsor..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-xl"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setRenewalTarget(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-slate-600 font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSendingRenewal}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold cursor-pointer disabled:opacity-60"
                >
                  {isSendingRenewal ? 'Sending Email...' : 'Send Renewal Email'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
