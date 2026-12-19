import React, { useState, useEffect, useRef } from 'react';
import { User, Site, Attendance, Payroll, Complaint, Notice, DocumentItem, SystemSettings, Company, RolePermissionMatrix, RolePrivilegeKey } from './types';
import { LanguageCode, I18nProvider } from './lib/i18n';
import { 
  getInitialState, 
  saveToStorage, 
  STORAGE_KEYS, 
  resetAllData,
  DEFAULT_ROLE_PERMISSIONS_MATRIX,
  DEFAULT_PRODUCTION_COMPANY,
  clearLocalEntityCache,
  clearStaleCompanyBrandingStorage,
  IS_CLIENT_PRODUCTION_MODE
} from './lib/storage';
import { HeaderBar } from './components/HeaderBar';
import { Navigation, isSuperOwner } from './components/Navigation';

// Views
import { DashboardView } from './components/views/DashboardView';
import { SitesView } from './components/views/SitesView';
import { AttendanceView } from './components/views/AttendanceView';
import { PayrollView } from './components/views/PayrollView';
import { ComplaintsView } from './components/views/ComplaintsView';
import { NoticesView } from './components/views/NoticesView';
import { DocumentView } from './components/views/DocumentView';
import { UsersView } from './components/views/UsersView';
import { LoginRequestsView } from './components/views/LoginRequestsView';
import { SqlSchemaView } from './components/views/SqlSchemaView';
import { ExpressApiView } from './components/views/ExpressApiView';
import { SettingsView } from './components/views/SettingsView';
import { SecuritySettingsView } from './components/views/SecuritySettingsView';
import { SubscriptionExpiredGuard } from './components/SubscriptionExpiredGuard';
import { AuthModal } from './components/auth/AuthModal';
import { PublicAuthGuardView } from './components/auth/PublicAuthGuardView';
import { CompleteProfileModal } from './components/CompleteProfileModal';
import { ForcePasswordChangeModal } from './components/auth/ForcePasswordChangeModal';
import { AccessControlMatrixView } from './components/views/AccessControlMatrixView';
import { 
  deleteUserApi, 
  updateUserPasswordApi, 
  saveUserApi, 
  getUsersApi, 
  getSitesApi, 
  saveSiteApi,
  deleteSiteApi,
  getAttendanceApi, 
  bulkUpdateAttendanceApi,
  getPayrollApi, 
  getComplaintsApi, 
  getNoticesApi, 
  registerUserApi,
  getMyCompanyApi,
  getDocumentsApi,
  saveDocumentApi,
  deleteDocumentApi,
  getPermissionsMatrixApi,
  savePermissionsMatrixApi
} from './lib/api';

export default function App() {
  const [initial] = useState(() => getInitialState());

  const [users, setUsers] = useState<User[]>(initial.users);
  const [sites, setSites] = useState<Site[]>(initial.sites);
  const [attendance, setAttendance] = useState<Attendance[]>(initial.attendance);
  const [payrolls, setPayrolls] = useState<Payroll[]>(initial.payroll);
  const [complaints, setComplaints] = useState<Complaint[]>(initial.complaints);
  const [notices, setNotices] = useState<Notice[]>(initial.notices);
  const [documents, setDocuments] = useState<DocumentItem[]>(initial.documents || []);
  const [permissionsMatrix, setPermissionsMatrix] = useState<RolePermissionMatrix>(
    initial.permissionsMatrix || DEFAULT_ROLE_PERMISSIONS_MATRIX
  );
  const [currentLang, setCurrentLang] = useState<LanguageCode>(initial.currentLang || 'en');
  const [settings, setSettings] = useState<SystemSettings>(initial.settings || {
    currency: 'SAR',
    fridayPaidHolidayEnabled: true,
    overtimeMultiplierRate: 2.0,
    absencePenaltyMultiplier: 1.0,
    maxDailyComplaints: 3,
    govHolidays: []
  });
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => {
    return localStorage.getItem('lms_current_user_id') || initial.currentUserId;
  });
  const usersRef = useRef<User[]>(users);
  useEffect(() => {
    usersRef.current = users;
  }, [users]);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'error' | 'success'; message: string } | null>(null);
  
  // Single Dedicated Company State (Loaded from local cache or persisted backend API)
  const [tenantCompany, setTenantCompany] = useState<Company | null>(() => {
    return initial.company || { ...DEFAULT_PRODUCTION_COMPANY };
  });

  const [isMobileFrame, setIsMobileFrame] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const path = window.location.pathname.toLowerCase();
      const hash = window.location.hash.toLowerCase();
      const params = new URLSearchParams(window.location.search);
      const tabParam = (params.get('tab') || '').toLowerCase();
      if (
        path.includes('access-matrix') ||
        path.includes('accessmatrix') ||
        hash.includes('access-matrix') ||
        hash.includes('accessmatrix') ||
        tabParam === 'accessmatrix' ||
        tabParam === 'access-matrix'
      ) {
        return 'accessMatrix';
      }
    }
    return 'dashboard';
  });
  const [isAuthModalOpen, setIsAuthModalOpen] = useState<boolean>(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    return (localStorage.getItem('lms_theme') as 'light' | 'dark') || 'light';
  });

  // Sync theme class to document element
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('lms_theme', theme);
  }, [theme]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  };

  const showFeedback = (type: 'error' | 'success', message: string) => {
    setActionFeedback({ type, message });
    setTimeout(() => {
      setActionFeedback((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  };

  // Load single-tenant datasets & persisted permissions matrix from backend
  useEffect(() => {
    const fetchBackendData = async () => {
      try {
        const uContext = usersRef.current.find(u => u.id === currentUserId) || undefined;
        const [
          backendUsers,
          backendSites,
          backendAttendance,
          backendPayrolls,
          backendComplaints,
          backendNotices,
          backendDocuments,
          permissionsRes
        ] = await Promise.all([
          getUsersApi(uContext).catch(() => null),
          getSitesApi(uContext).catch(() => null),
          getAttendanceApi(uContext).catch(() => null),
          getPayrollApi(uContext).catch(() => null),
          getComplaintsApi(uContext).catch(() => null),
          getNoticesApi(uContext).catch(() => null),
          getDocumentsApi(uContext).catch(() => null),
          getPermissionsMatrixApi(uContext).catch(() => null)
        ]);

        if (Array.isArray(backendUsers) && (backendUsers.length > 0 || !currentUserId)) {
          setUsers(backendUsers);
        }
        if (Array.isArray(backendSites)) setSites(backendSites);
        if (Array.isArray(backendAttendance)) setAttendance(backendAttendance);
        if (Array.isArray(backendPayrolls)) setPayrolls(backendPayrolls);
        if (Array.isArray(backendComplaints)) setComplaints(backendComplaints);
        if (Array.isArray(backendNotices)) setNotices(backendNotices);
        if (Array.isArray(backendDocuments)) setDocuments(backendDocuments);
        if (permissionsRes && permissionsRes.permissions) {
          setPermissionsMatrix(permissionsRes.permissions);
        }

        // Fetch dedicated single company settings & clear stale sample branding storage
        try {
          const myCompRes = await getMyCompanyApi(uContext);
          if (myCompRes && myCompRes.company) {
            clearStaleCompanyBrandingStorage();
            setTenantCompany(myCompRes.company);
          }
        } catch {
          // Keep current company state
        }
      } catch (err: any) {
        console.warn("Express backend data load notice:", err.message);
      }
    };

    fetchBackendData();
  }, [currentUserId]);

  // Real-Time Attendance, Permissions & Worker Status Synchronization (SSE Stream + Polling Fallback)
  useEffect(() => {
    if (!currentUserId) return;

    let eventSource: EventSource | null = null;
    try {
      eventSource = new EventSource(`/api/events/attendance?companyId=comp-001&userId=${encodeURIComponent(currentUserId)}`);

      eventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'ATTENDANCE_UPDATE' && Array.isArray(data.attendance)) {
            setAttendance((prev) => {
              const updatedMap = new Map(prev.map(a => [`${a.userId}:${a.date}`, a]));
              data.attendance.forEach((rec: Attendance) => {
                updatedMap.set(`${rec.userId}:${rec.date}`, rec);
              });
              return Array.from(updatedMap.values());
            });

            if (Array.isArray(data.recalculatedPayrolls) && data.recalculatedPayrolls.length > 0) {
              setPayrolls((prev) => {
                const payMap = new Map(prev.map(p => [`${p.userId}:${p.monthYear}`, p]));
                data.recalculatedPayrolls.forEach((p: Payroll) => {
                  payMap.set(`${p.userId}:${p.monthYear}`, p);
                });
                return Array.from(payMap.values());
              });
            }
          } else if (data.type === 'PERMISSIONS_UPDATE' && data.permissions) {
            setPermissionsMatrix(data.permissions);
          } else if (data.type === 'COMPANY_UPDATE' && data.company) {
            clearStaleCompanyBrandingStorage();
            setTenantCompany(data.company);
          } else if (data.type === 'DATA_PURGED') {
            clearLocalEntityCache();
            setSites([]);
            setAttendance([]);
            setPayrolls([]);
            setComplaints([]);
            setNotices([]);
            setDocuments([]);
            if (data.company) {
              setTenantCompany(data.company);
            }
            const u = usersRef.current.find(usr => usr.id === currentUserId) || undefined;
            getUsersApi(u).then((freshUsers) => {
              if (Array.isArray(freshUsers) && freshUsers.length > 0) {
                setUsers(freshUsers);
              }
            }).catch(() => {});
          }
        } catch {
          // ignore keepalive or parse errors
        }
      };
    } catch (sseErr) {
      console.warn("SSE connection error, relying on polling fallback:", sseErr);
    }

    // Backup sync every 15 seconds for consistent live updates across roles
    const pollInterval = setInterval(async () => {
      try {
        const u = usersRef.current.find(usr => usr.id === currentUserId) || undefined;
        const [freshAtt, freshPay, freshPerms, freshComp] = await Promise.all([
          getAttendanceApi(u).catch(() => null),
          getPayrollApi(u).catch(() => null),
          getPermissionsMatrixApi(u).catch(() => null),
          getMyCompanyApi(u).catch(() => null)
        ]);
        if (Array.isArray(freshAtt)) setAttendance(freshAtt);
        if (Array.isArray(freshPay)) setPayrolls(freshPay);
        if (freshPerms && freshPerms.permissions) setPermissionsMatrix(freshPerms.permissions);
        if (freshComp && freshComp.company) setTenantCompany(freshComp.company);
      } catch {
        // silent polling ignore
      }
    }, 15000);

    return () => {
      if (eventSource) eventSource.close();
      clearInterval(pollInterval);
    };
  }, [currentUserId]);

  const handleRefreshUsers = async (): Promise<User[]> => {
    try {
      const uContext = usersRef.current.find(u => u.id === currentUserId) || undefined;
      const backendUsers = await getUsersApi(uContext);
      if (Array.isArray(backendUsers)) {
        setUsers(backendUsers);
        return backendUsers;
      }
    } catch (err: any) {
      console.warn("Failed to refresh users:", err.message);
    }
    return usersRef.current;
  };

  // Sync to local storage
  useEffect(() => saveToStorage(STORAGE_KEYS.USERS, users), [users]);
  useEffect(() => saveToStorage(STORAGE_KEYS.SITES, sites), [sites]);
  useEffect(() => saveToStorage(STORAGE_KEYS.ATTENDANCE, attendance), [attendance]);
  useEffect(() => saveToStorage(STORAGE_KEYS.PAYROLL, payrolls), [payrolls]);
  useEffect(() => saveToStorage(STORAGE_KEYS.COMPLAINTS, complaints), [complaints]);
  useEffect(() => saveToStorage(STORAGE_KEYS.NOTICES, notices), [notices]);
  useEffect(() => saveToStorage(STORAGE_KEYS.DOCUMENTS, documents), [documents]);
  useEffect(() => saveToStorage(STORAGE_KEYS.COMPANY, tenantCompany), [tenantCompany]);
  useEffect(() => saveToStorage(STORAGE_KEYS.PERMISSIONS_MATRIX, permissionsMatrix), [permissionsMatrix]);
  useEffect(() => saveToStorage(STORAGE_KEYS.SETTINGS, settings), [settings]);
  useEffect(() => saveToStorage(STORAGE_KEYS.CURRENT_USER_ID, currentUserId), [currentUserId]);
  useEffect(() => saveToStorage(STORAGE_KEYS.CURRENT_LANG, currentLang), [currentLang]);
  useEffect(() => saveToStorage(STORAGE_KEYS.MOBILE_FRAME, isMobileFrame), [isMobileFrame]);

  // Current active user object or null if unauthenticated
  const currentUser = users.find((u) => u.id === currentUserId) || null;
  const isOwnerUser = isSuperOwner(currentUser) || currentUser?.role === 'Owner';

  const hasPrivilege = (privilege: RolePrivilegeKey): boolean => {
    if (!currentUser) return false;
    if (isOwnerUser) return true;
    if (currentUser.role === 'Labor') return false;
    return Boolean(permissionsMatrix[currentUser.role]?.[privilege]);
  };

  // Enforce role & Access Matrix route access controls (keep accessMatrix reachable so it renders its explicit 403 guard)
  useEffect(() => {
    if (!currentUser) return;
    if (activeTab === 'accessMatrix') return;
    const roleCanViewPayroll = isOwnerUser || currentUser.role === 'Labor' || Boolean(permissionsMatrix[currentUser.role]?.can_view_payroll);
    const roleCanAddStaff = isOwnerUser || Boolean(permissionsMatrix[currentUser.role]?.can_add_staff_workers);

    if (currentUser.role === 'Labor') {
      const pathLower = (window.location.pathname || '').toLowerCase();
      if (
        pathLower.includes('/scan') ||
        pathLower.includes('/scanner') ||
        pathLower.includes('/check-in') ||
        pathLower.includes('/check-out')
      ) {
        window.history.replaceState({}, '', '/');
        setActiveTab('dashboard');
        return;
      }
      const allowedLaborTabs = ['dashboard', 'attendance', 'payroll', 'complaints', 'notices', 'security'];
      if (!allowedLaborTabs.includes(activeTab)) {
        setActiveTab('dashboard');
      }
    } else if (currentUser.role === 'Site Supervisor') {
      const allowedSupervisorTabs = ['dashboard', 'sites', 'attendance', 'complaints', 'notices', 'documents', 'security'];
      if (roleCanViewPayroll) allowedSupervisorTabs.push('payroll');
      if (roleCanAddStaff) allowedSupervisorTabs.push('users');
      if (!allowedSupervisorTabs.includes(activeTab)) {
        setActiveTab('dashboard');
      }
    } else if (!isOwnerUser && activeTab === 'payroll' && !roleCanViewPayroll) {
      setActiveTab('dashboard');
    }
  }, [currentUser, activeTab, permissionsMatrix, isOwnerUser]);

  // Auth Handlers
  const handleLogin = (user: User) => {
    saveToStorage(STORAGE_KEYS.CURRENT_USER_ID, user.id);
    localStorage.setItem('lms_current_user_id', user.id);
    localStorage.setItem('lms_user_role', user.role);
    localStorage.setItem('lms_user_email', user.email);

    setUsers((prev) => {
      const idx = prev.findIndex((u) => u.id === user.id || (u.email && u.email.toLowerCase() === user.email.toLowerCase()));
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], ...user };
        return copy;
      }
      return [user, ...prev];
    });

    setCurrentUserId(user.id);
    setActiveTab('dashboard');
    setIsAuthModalOpen(false);
    window.history.replaceState({}, '', '/');
  };

  const handleLogout = () => {
    setCurrentUserId(null);
    saveToStorage(STORAGE_KEYS.CURRENT_USER_ID, null);
    localStorage.removeItem('lms_current_user_id');
    localStorage.removeItem('lms_user_role');
    localStorage.removeItem('lms_user_email');
    localStorage.removeItem('lms_auth_token');
    localStorage.removeItem('labor_admin_current_user_id_v1');
    sessionStorage.clear();
    setIsAuthModalOpen(false);
    window.history.replaceState({}, '', '/');
  };

  const handleSignUp = async (newUser: User) => {
    setUsers((prev) => [...prev, newUser]);
    try {
      await registerUserApi(newUser);
    } catch (e: any) {
      console.warn("Registration API call:", e.message);
    }
  };

  // Actions
  const handleResetData = () => {
    if (window.confirm('Reset local sample data to clean state?')) {
      resetAllData();
      window.location.reload();
    }
  };

  const handleSaveSite = async (newSite: Site) => {
    try {
      const saved = await saveSiteApi(newSite, currentUser || undefined);
      setSites((prev) => {
        const target = saved && saved.id ? saved : newSite;
        const idx = prev.findIndex((s) => s.id === target.id);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = target;
          return copy;
        }
        return [...prev, target];
      });
      showFeedback('success', `Site "${newSite.name}" saved.`);
    } catch (err: any) {
      showFeedback('error', err?.message || 'Permission denied or failed to save site.');
      await handleRefreshData().catch(() => {});
    }
  };

  const handleRefreshData = async () => {
    const uContext = usersRef.current.find(u => u.id === currentUserId) || undefined;
    const results = await Promise.allSettled([
      getUsersApi(uContext),
      getSitesApi(uContext),
      getAttendanceApi(uContext),
      getPayrollApi(uContext),
      getComplaintsApi(uContext),
      getNoticesApi(uContext),
      getDocumentsApi(uContext),
      getPermissionsMatrixApi(uContext)
    ]);

    const val = <T,>(idx: number): T | null =>
      results[idx].status === 'fulfilled' ? (results[idx] as PromiseFulfilledResult<T>).value : null;

    const backendUsers = val<User[]>(0);
    const backendSites = val<Site[]>(1);
    const backendAttendance = val<Attendance[]>(2);
    const backendPayrolls = val<Payroll[]>(3);
    const backendComplaints = val<Complaint[]>(4);
    const backendNotices = val<Notice[]>(5);
    const backendDocuments = val<DocumentItem[]>(6);
    const permissionsRes = val<{ permissions: RolePermissionMatrix }>(7);

    // If core public/authenticated endpoints all rejected, surface sync failure to top-bar toast
    if (results[0].status === 'rejected' && results[1].status === 'rejected' && results[7].status === 'rejected') {
      throw new Error('Unable to reach backend server for live sync.');
    }

    if (Array.isArray(backendUsers) && (backendUsers.length > 0 || !currentUserId)) setUsers(backendUsers);
    if (Array.isArray(backendSites)) setSites(backendSites);
    if (Array.isArray(backendAttendance)) setAttendance(backendAttendance);
    if (Array.isArray(backendPayrolls)) setPayrolls(backendPayrolls);
    if (Array.isArray(backendComplaints)) setComplaints(backendComplaints);
    if (Array.isArray(backendNotices)) setNotices(backendNotices);
    if (Array.isArray(backendDocuments)) setDocuments(backendDocuments);
    if (permissionsRes && permissionsRes.permissions) {
      setPermissionsMatrix(permissionsRes.permissions);
    }

    clearStaleCompanyBrandingStorage();
    try {
      const myCompRes = await getMyCompanyApi(uContext);
      if (myCompRes && myCompRes.company) {
        setTenantCompany(myCompRes.company);
      }
    } catch {
      // ignore
    }
  };

  const handleUpdateTenantCompany = (updatedCompany: Company) => {
    clearStaleCompanyBrandingStorage();
    setTenantCompany(updatedCompany);
    saveToStorage(STORAGE_KEYS.COMPANY, updatedCompany);
    handleRefreshData().catch(() => {});
  };

  const handleSavePermissionsMatrix = async (nextMatrix: RolePermissionMatrix): Promise<RolePermissionMatrix> => {
    const res = await savePermissionsMatrixApi(nextMatrix, currentUser || undefined);
    setPermissionsMatrix(res.permissions);
    return res.permissions;
  };

  const handlePurgeComplete = async () => {
    clearLocalEntityCache();
    setSites([]);
    setAttendance([]);
    setPayrolls([]);
    setComplaints([]);
    setNotices([]);
    setDocuments([]);
    await handleRefreshData().catch(() => {});
    showFeedback('success', 'All sample/company data purged. Master Owner and Access Matrix preserved.');
  };

  const handleDeleteSite = async (siteId: string) => {
    try {
      const uContext = usersRef.current.find(u => u.id === currentUserId) || undefined;
      await deleteSiteApi(siteId, uContext);
      setSites(prev => prev.filter(s => s.id !== siteId));
      setUsers(prev => prev.map(u => u.siteId === siteId ? { ...u, siteId: undefined } : u));
      showFeedback('success', 'Construction site permanently deleted.');
    } catch (err: any) {
      showFeedback('error', err?.message || 'Permission denied or failed to delete site.');
      await handleRefreshData().catch(() => {});
    }
  };

  const handleSaveAttendanceRecords = async (records: Attendance[]) => {
    try {
      await bulkUpdateAttendanceApi(records, currentUser || undefined);
    } catch (e: any) {
      showFeedback('error', e?.message || 'Permission denied or failed to update attendance.');
      await handleRefreshAttendance();
      return;
    }

    // Update local state after backend authorization succeeds
    let updatedAttendanceState: Attendance[] = [];
    setAttendance((prev) => {
      let copy = [...prev];
      records.forEach((rec) => {
        const isReset = !rec.status || (rec.status as string) === 'None' || (rec.status as string) === 'Empty' || (rec.status as string) === 'Clear' || (rec as any)._delete === true;
        const idx = copy.findIndex((a) => a.userId === rec.userId && a.date === rec.date);
        if (isReset) {
          if (idx >= 0) {
            copy.splice(idx, 1);
          }
        } else {
          if (idx >= 0) {
            copy[idx] = rec;
          } else {
            copy.push(rec);
          }
        }
      });
      updatedAttendanceState = copy;
      return copy;
    });

    // Automated Recalculation of Monthly Salary
    records.forEach((rec) => {
      const monthYear = rec.date.substring(0, 7);
      const worker = users.find((u) => u.id === rec.userId);
      if (!worker) return;

      const userAtt = updatedAttendanceState.filter(
        (a) => a.userId === rec.userId && a.date.startsWith(monthYear)
      );

      const presentDays = userAtt.filter((a) => a.status === 'Present').length;
      const halfDays = userAtt.filter((a) => a.status === 'Half-Day').length;
      const absentDays = userAtt.filter((a) => a.status === 'Absent').length;
      const leaveDays = userAtt.filter((a) => a.status === 'Leave').length;
      const holidayDays = userAtt.filter((a) => a.status === 'Holiday').length;
      // Effective worked days: full day + 0.5 half day + paid leave + holiday
      const totalWorked = presentDays + halfDays * 0.5 + leaveDays + holidayDays;

      setPayrolls((prevPayrolls) => {
        const existing = prevPayrolls.find((p) => p.userId === rec.userId && p.monthYear === monthYear);
        const allowances = existing?.allowances ?? 0;
        const advances = existing?.advances ?? 0;
        const penalties = existing?.penalties ?? 0;

        const netSalary = Math.max(0, worker.dailyRate * totalWorked + allowances - advances - penalties);

        const updated: Payroll = {
          id: existing?.id || `pay-${monthYear}-${rec.userId}`,
          companyId: 'comp-001',
          userId: rec.userId,
          monthYear,
          dailyRate: worker.dailyRate,
          totalDaysWorked: totalWorked,
          presentDays,
          halfDays,
          absentDays,
          leaveDays,
          holidayDays,
          allowances,
          advances,
          penalties,
          netSalary,
          status: existing?.status || 'Draft',
          generatedAt: new Date().toISOString().replace('T', ' ').substring(0, 16)
        };

        const idx = prevPayrolls.findIndex((p) => p.id === updated.id || (p.userId === rec.userId && p.monthYear === monthYear));
        if (idx >= 0) {
          const copy = [...prevPayrolls];
          copy[idx] = updated;
          return copy;
        }
        return [...prevPayrolls, updated];
      });
    });
  };

  const handleRefreshAttendance = async () => {
    if (!currentUser) return;
    try {
      const fresh = await getAttendanceApi(currentUser);
      if (fresh && Array.isArray(fresh)) {
        setAttendance(fresh);
      }
    } catch (e: any) {
      console.warn("Failed to fetch fresh attendance records:", e.message);
    }
  };

  const handleRefreshPayroll = async () => {
    if (!currentUser) return;
    try {
      const fresh = await getPayrollApi(currentUser);
      if (fresh && Array.isArray(fresh)) {
        setPayrolls(fresh);
      }
    } catch (e: any) {
      console.warn("Failed to fetch fresh payroll records:", e.message);
    }
  };

  const handleSavePayroll = (payroll: Payroll) => {
    setPayrolls((prev) => {
      const idx = prev.findIndex((p) => p.id === payroll.id || (p.userId === payroll.userId && p.monthYear === payroll.monthYear));
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = payroll;
        return copy;
      }
      return [...prev, payroll];
    });
  };

  const handleAddComplaint = (complaint: Complaint) => {
    setComplaints((prev) => [complaint, ...prev]);
  };

  const handleUpdateComplaintStatus = (
    id: string,
    status: Complaint['status'],
    responseNote?: string,
    resolvedBy?: string
  ) => {
    setComplaints((prev) =>
      prev.map((c) =>
        c.id === id
          ? {
              ...c,
              status,
              responseNote: responseNote || c.responseNote,
              resolvedBy: resolvedBy || c.resolvedBy
            }
          : c
      )
    );
  };

  const handleAddNotice = (notice: Notice) => {
    setNotices((prev) => [notice, ...prev]);
  };

  const handleUploadDocument = async (doc: DocumentItem) => {
    setDocuments((prev) => [doc, ...prev]);
    try {
      await saveDocumentApi(doc, currentUser || undefined);
    } catch (err: any) {
      console.warn("Save document warning:", err.message);
    }
  };

  const handleDeleteDocument = async (docId: string) => {
    if (window.confirm('Are you sure you want to delete this document from the vault?')) {
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      try {
        await deleteDocumentApi(docId, currentUser || undefined);
      } catch (err: any) {
        console.warn("Delete document warning:", err.message);
      }
    }
  };

  const handleSaveUser = async (user: User) => {
    try {
      const res = await saveUserApi(user, currentUser || undefined);
      const savedUser = (res as any)?.user || user;
      setUsers((prev) => {
        const idx = prev.findIndex((u) => u.id === savedUser.id);
        if (idx >= 0) {
          const copy = [...prev];
          copy[idx] = savedUser;
          return copy;
        }
        return [...prev, savedUser];
      });
    } catch (e: any) {
      showFeedback('error', e?.message || 'Permission denied or failed to save user.');
      await handleRefreshUsers();
    }
  };

  const handleDeleteUser = async (userId: string) => {
    if (!currentUser || (currentUser.role !== 'Super Admin' && currentUser.role !== 'Owner')) {
      showFeedback('error', 'Access Denied: Only Super Admin or Master Owner can permanently delete user records.');
      return;
    }
    setUsers((prev) => prev.filter((u) => u.id !== userId));
    setAttendance((prev) => prev.filter((a) => a.userId !== userId));
    setPayrolls((prev) => prev.filter((p) => p.userId !== userId));
    setComplaints((prev) => prev.filter((c) => c.userId !== userId));

    try {
      await deleteUserApi(userId, currentUser);
    } catch (e: any) {
      console.warn("Delete user warning:", e.message);
    }
  };

  const handleUpdatePassword = async (userId: string, newPassword: string) => {
    if (!currentUser || (currentUser.role !== 'Super Admin' && currentUser.role !== 'Owner')) {
      alert('Access Denied: Only Super Admin can manage staff passwords.');
      return;
    }

    try {
      const response = await updateUserPasswordApi(userId, newPassword, currentUser);
      if (response && response.hashedPassword) {
        setUsers((prev) =>
          prev.map((u) => (u.id === userId ? { ...u, loginPassword: response.hashedPassword! } : u))
        );
      } else {
        setUsers((prev) =>
          prev.map((u) => (u.id === userId ? { ...u, loginPassword: newPassword } : u))
        );
      }
    } catch (e: any) {
      console.warn("Password update warning:", e.message);
    }
  };

  const unresolvedComplaintsCount = complaints.filter((c) => c.status === 'Pending').length;

  // GLOBAL AUTHENTICATION GUARD: If unauthenticated, show Clean Dedicated Login
  if (!currentUser) {
    return (
      <I18nProvider currentLang={currentLang} onLanguageChange={setCurrentLang}>
        <PublicAuthGuardView
          users={users}
          onLogin={handleLogin}
          onSignUp={handleSignUp}
          onRefreshUsers={handleRefreshUsers}
          tenantCompany={tenantCompany}
          lang={currentLang}
          onLanguageChange={setCurrentLang}
        />
      </I18nProvider>
    );
  }

  const renderActiveView = () => {
    switch (activeTab) {
      case 'dashboard':
        return (
          <DashboardView
            currentUser={currentUser}
            users={users}
            sites={sites}
            attendance={attendance}
            payrolls={payrolls}
            complaints={complaints}
            notices={notices}
            setActiveTab={setActiveTab}
            onRefreshAttendance={handleRefreshAttendance}
            onSaveAttendance={handleSaveAttendanceRecords}
            canManageAttendance={hasPrivilege('can_manage_attendance')}
            canViewPayroll={hasPrivilege('can_view_payroll') || currentUser.role === 'Labor'}
            tenantCompany={tenantCompany}
          />
        );
      case 'sites':
        return (
          <SitesView
            sites={sites}
            users={users}
            attendance={attendance}
            onSaveSite={handleSaveSite}
            onDeleteSite={handleDeleteSite}
            currentUserRole={currentUser.role}
            canCreateSites={hasPrivilege('can_create_sites')}
            canDeleteSites={hasPrivilege('can_delete_sites')}
            tenantCompany={tenantCompany}
          />
        );
      case 'accessMatrix':
        return (
          <AccessControlMatrixView
            currentUser={currentUser}
            permissionsMatrix={permissionsMatrix}
            onSavePermissionsMatrix={handleSavePermissionsMatrix}
            onPurgeComplete={handlePurgeComplete}
            isProductionMode={IS_CLIENT_PRODUCTION_MODE}
            lang={currentLang}
          />
        );
      case 'attendance':
        return (
          <AttendanceView
            attendanceList={attendance}
            sites={sites}
            users={users}
            currentUser={currentUser}
            onSaveAttendance={handleSaveAttendanceRecords}
            payrolls={payrolls}
            onRefreshAttendance={handleRefreshAttendance}
            canManageAttendance={hasPrivilege('can_manage_attendance')}
            tenantCompany={tenantCompany}
          />
        );
      case 'payroll':
        return (
          <PayrollView
            payrolls={payrolls}
            users={users}
            attendance={attendance}
            onSavePayroll={handleSavePayroll}
            currentUserRole={currentUser.role}
            currentUser={currentUser}
            settings={settings}
            tenantCompany={tenantCompany}
            onRefreshPayroll={handleRefreshPayroll}
            canViewPayroll={hasPrivilege('can_view_payroll') || currentUser.role === 'Labor'}
          />
        );
      case 'complaints':
        return (
          <ComplaintsView
            complaints={complaints}
            users={users}
            sites={sites}
            currentUser={currentUser}
            onAddComplaint={handleAddComplaint}
            onUpdateComplaintStatus={handleUpdateComplaintStatus}
          />
        );
      case 'notices':
        return (
          <NoticesView
            notices={notices}
            sites={sites}
            currentUser={currentUser}
            onAddNotice={handleAddNotice}
          />
        );
      case 'documents':
        return (
          <DocumentView
            documents={documents}
            onUploadDocument={handleUploadDocument}
            onDeleteDocument={handleDeleteDocument}
            currentUser={currentUser}
            lang={currentLang}
          />
        );
      case 'users':
        return (
          <UsersView
            users={users}
            sites={sites}
            onSaveUser={handleSaveUser}
            onDeleteUser={handleDeleteUser}
            onUpdatePassword={handleUpdatePassword}
            currentUserRole={currentUser.role}
            canAddStaffWorkers={hasPrivilege('can_add_staff_workers')}
            tenantCompany={tenantCompany}
          />
        );
      case 'login_requests':
        return (
          <LoginRequestsView
            users={users}
            sites={sites}
            onSaveUser={handleSaveUser}
            currentUserRole={currentUser.role}
          />
        );
      case 'settings':
        return (
          <SettingsView
            settings={settings}
            onSaveSettings={setSettings}
            users={users}
            onSaveUser={handleSaveUser}
            currentUser={currentUser}
            tenantCompany={tenantCompany}
            onUpdateTenantCompany={handleUpdateTenantCompany}
          />
        );
      case 'security':
        return (
          <SecuritySettingsView
            currentUser={currentUser}
            onUpdateUser={handleSaveUser}
          />
        );
      case 'express_backend':
        return (
          <ExpressApiView
            currentUser={currentUser}
            users={users}
            sites={sites}
            payrolls={payrolls}
          />
        );
      case 'sql_workbench':
        return <SqlSchemaView />;
      default:
        return null;
    }
  };

  return (
    <I18nProvider currentLang={currentLang} onLanguageChange={setCurrentLang}>
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans antialiased selection:bg-indigo-500 selection:text-white">
        {isMobileFrame ? (
          /* Mobile Smartphone Device Simulation Frame */
          <div className="flex-1 flex items-center justify-center p-2 sm:p-6 bg-slate-950">
            <div className="w-full max-w-[420px] h-[860px] max-h-[95vh] bg-slate-900 border-4 border-slate-800 rounded-[40px] shadow-2xl flex flex-col overflow-hidden relative ring-1 ring-slate-700/50">
              {/* Mobile Status Bar Notch */}
              <div className="h-6 bg-slate-900 text-slate-400 text-[10px] px-6 flex items-center justify-between font-mono flex-shrink-0 border-b border-slate-800/80">
                <span>9:41 AM</span>
                <div className="w-16 h-3.5 bg-slate-800 rounded-full mx-auto" />
                <span>100% 🔋</span>
              </div>

              {/* App Header */}
              <HeaderBar
                currentUser={currentUser}
                allUsers={users}
                tenantCompany={tenantCompany}
                onSelectUser={setCurrentUserId}
                isMobileFrame={isMobileFrame}
                onToggleMobileFrame={() => setIsMobileFrame(!isMobileFrame)}
                onResetData={handleResetData}
                activeTab={activeTab}
                setActiveTab={setActiveTab}
                onOpenAuthModal={() => setIsAuthModalOpen(true)}
                onLogout={handleLogout}
                theme={theme}
                onToggleTheme={handleToggleTheme}
                currentLang={currentLang}
                onChangeLang={setCurrentLang}
                onRefreshData={handleRefreshData}
              />

              {/* Navigation */}
              <Navigation
                activeTab={activeTab}
                setActiveTab={setActiveTab}
                userRole={currentUser.role}
                currentUser={currentUser}
                permissionsMatrix={permissionsMatrix}
                unresolvedCount={unresolvedComplaintsCount}
                pendingLoginCount={users.filter(u => u.status === 'Pending').length}
                lang={currentLang}
              />

              {/* Mobile Content Area */}
              <main className="flex-1 overflow-y-auto p-4 bg-slate-100 text-slate-900">
                {actionFeedback && (
                  <div className={`mb-3 p-3 rounded-xl border text-xs font-bold ${
                    actionFeedback.type === 'error'
                      ? 'bg-rose-50 border-rose-300 text-rose-800'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  }`}>
                    {actionFeedback.message}
                  </div>
                )}
                <SubscriptionExpiredGuard 
                  currentUser={currentUser} 
                  company={tenantCompany || undefined}
                >
                  {renderActiveView()}
                </SubscriptionExpiredGuard>
              </main>

              {/* Phone Home Indicator Bar */}
              <div className="h-4 bg-slate-900 flex items-center justify-center flex-shrink-0">
                <div className="w-32 h-1 bg-slate-700 rounded-full" />
              </div>
            </div>
          </div>
        ) : (
          /* Responsive Full-Screen App Layout */
          <div className={`flex-1 flex flex-col min-h-screen transition-colors duration-300 ${
            theme === 'dark' ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'
          }`}>
            <HeaderBar
              currentUser={currentUser}
              allUsers={users}
              tenantCompany={tenantCompany}
              onSelectUser={setCurrentUserId}
              isMobileFrame={isMobileFrame}
              onToggleMobileFrame={() => setIsMobileFrame(!isMobileFrame)}
              onResetData={handleResetData}
              activeTab={activeTab}
              setActiveTab={setActiveTab}
              onOpenAuthModal={() => setIsAuthModalOpen(true)}
              onLogout={handleLogout}
              theme={theme}
              onToggleTheme={handleToggleTheme}
              currentLang={currentLang}
              onChangeLang={setCurrentLang}
              onRefreshData={handleRefreshData}
            />

            <Navigation
              activeTab={activeTab}
              setActiveTab={setActiveTab}
              userRole={currentUser.role}
              currentUser={currentUser}
              permissionsMatrix={permissionsMatrix}
              unresolvedCount={unresolvedComplaintsCount}
              pendingLoginCount={users.filter(u => u.status === 'Pending').length}
              lang={currentLang}
            />

            <main className="flex-1 w-full min-h-screen px-4 sm:px-6 lg:px-8 py-6">
              {actionFeedback && (
                <div className={`max-w-7xl mx-auto mb-4 p-3.5 rounded-2xl border text-xs font-bold shadow-sm ${
                  actionFeedback.type === 'error'
                    ? 'bg-rose-50 border-rose-300 text-rose-800'
                    : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                }`}>
                  {actionFeedback.message}
                </div>
              )}
              <SubscriptionExpiredGuard 
                currentUser={currentUser} 
                company={tenantCompany || undefined}
              >
                {renderActiveView()}
              </SubscriptionExpiredGuard>
            </main>
          </div>
        )}

        {/* Post-Login Mandatory Profile Completion Guard Modal */}
        {currentUser && currentUser.profileCompleted === false && (
          <CompleteProfileModal
            currentUser={currentUser}
            onProfileSaved={(updatedUser) => {
              setUsers(prev => prev.map(u => u.id === updatedUser.id ? updatedUser : u));
            }}
          />
        )}

        {/* Force Password Change Modal for First-Time Admin Logins */}
        {currentUser && currentUser.mustChangePassword === true && currentUser.role !== 'Labor' && (
          <ForcePasswordChangeModal
            currentUser={currentUser}
            onPasswordChanged={(updatedUser) => {
              setUsers(prev => prev.map(u => u.id === updatedUser.id ? updatedUser : u));
              saveToStorage(STORAGE_KEYS.CURRENT_USER_ID, updatedUser.id);
              localStorage.setItem('lms_current_user_id', updatedUser.id);
            }}
          />
        )}

        {/* Auth Portal Modal */}
        <AuthModal
          isOpen={isAuthModalOpen}
          onClose={() => setIsAuthModalOpen(false)}
          users={users}
          onLogin={handleLogin}
          onSignUp={handleSignUp}
        />
      </div>
    </I18nProvider>
  );
}
