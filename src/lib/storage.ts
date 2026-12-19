import { User, Site, Attendance, Payroll, Complaint, Notice, SystemSettings, DocumentItem, RolePermissionMatrix, Company } from '../types';
import { LanguageCode } from './i18n';
import { 
  INITIAL_USERS, 
  INITIAL_SITES, 
  INITIAL_ATTENDANCE, 
  INITIAL_PAYROLLS, 
  INITIAL_COMPLAINTS, 
  INITIAL_NOTICES,
  INITIAL_SETTINGS,
  INITIAL_DOCUMENTS
} from '../data/mockData';

export const CLIENT_APP_MODE = String((import.meta as any).env?.VITE_APP_MODE || 'production').trim().toLowerCase();
export const IS_CLIENT_PRODUCTION_MODE = CLIENT_APP_MODE !== 'demo' && CLIENT_APP_MODE !== 'sample';

export const DEFAULT_PRODUCTION_COMPANY: Company = {
  id: 'comp-001',
  name: 'Company Workspace',
  companyCode: 'COMP-001',
  company_code: 'COMP-001',
  crNumber: '',
  address: '',
  logoUrl: '',
  adminName: 'Master Owner',
  adminEmail: '',
  planType: 'CUSTOM_ENTERPRISE',
  subscriptionStartDate: '2024-01-01',
  subscriptionEndDate: '2099-12-31',
  maxLaborersAllowed: 99999,
  status: 'Active',
  pricePaidSar: 0,
  contactPhone: '',
  createdAt: '2024-01-01 00:00'
};

export function isSampleCompanyText(value?: string | null): boolean {
  const norm = String(value || '').trim().toLowerCase();
  if (!norm) return false;
  return (
    norm.includes('al-bawani') ||
    norm.includes('al bawani') ||
    norm.includes('al-bawardi') ||
    norm === 'baw-001' ||
    norm === '1010892741' ||
    norm === 'king fahd road, olaya district, riyadh, saudi arabia' ||
    norm === 'sitelabor workforce' ||
    norm === 'sitelabor workforce official payslip'
  );
}

export const DEFAULT_ROLE_PERMISSIONS_MATRIX: RolePermissionMatrix = {
  'Owner': {
    can_create_sites: true,
    can_delete_sites: true,
    can_add_staff_workers: true,
    can_manage_attendance: true,
    can_view_payroll: true
  },
  'Super Admin': {
    can_create_sites: true,
    can_delete_sites: true,
    can_add_staff_workers: true,
    can_manage_attendance: true,
    can_view_payroll: true
  },
  'HR Admin': {
    can_create_sites: false,
    can_delete_sites: false,
    can_add_staff_workers: true,
    can_manage_attendance: true,
    can_view_payroll: true
  },
  'Site Supervisor': {
    can_create_sites: false,
    can_delete_sites: false,
    can_add_staff_workers: false,
    can_manage_attendance: true,
    can_view_payroll: false
  },
  'Labor': {
    can_create_sites: false,
    can_delete_sites: false,
    can_add_staff_workers: false,
    can_manage_attendance: false,
    can_view_payroll: false
  }
};

const STORAGE_KEYS = {
  USERS: 'labor_admin_users_v1',
  SITES: 'labor_admin_sites_v1',
  ATTENDANCE: 'labor_admin_attendance_v1',
  PAYROLL: 'labor_admin_payroll_v1',
  COMPLAINTS: 'labor_admin_complaints_v1',
  NOTICES: 'labor_admin_notices_v1',
  SETTINGS: 'labor_admin_settings_v1',
  DOCUMENTS: 'labor_admin_documents_v1',
  COMPANY: 'lms_tenant_company_v1',
  PERMISSIONS_MATRIX: 'lms_role_permissions_matrix',
  CURRENT_USER_ID: 'labor_admin_current_user_id_v1',
  CURRENT_LANG: 'labor_admin_current_lang_v1',
  MOBILE_FRAME: 'labor_admin_mobile_frame_v1'
};

export const loadFromStorage = <T>(key: string, defaultValue: T): T => {
  try {
    const item = localStorage.getItem(key);
    return item ? JSON.parse(item) : defaultValue;
  } catch (e) {
    console.error(`Error loading key ${key} from localStorage:`, e);
    return defaultValue;
  }
};

export const saveToStorage = <T>(key: string, value: T): void => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.error(`Error saving key ${key} to localStorage:`, e);
  }
};

export const clearStaleCompanyBrandingStorage = () => {
  try {
    const legacyKeys = [
      'companyName',
      'company_name',
      'lms_company_name',
      'tenant_company',
      'tenantCompany',
      'companyCode',
      'company_code',
      'crNumber',
      'companyLogo'
    ];
    for (const k of legacyKeys) {
      localStorage.removeItem(k);
      sessionStorage.removeItem(k);
    }

    const cachedRaw = localStorage.getItem(STORAGE_KEYS.COMPANY);
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw) as Partial<Company>;
      if (
        isSampleCompanyText(parsed?.name) ||
        isSampleCompanyText(parsed?.crNumber) ||
        isSampleCompanyText(parsed?.companyCode) ||
        isSampleCompanyText(parsed?.address)
      ) {
        localStorage.removeItem(STORAGE_KEYS.COMPANY);
      }
    }
  } catch {
    // ignore storage access issues
  }
};

export const getInitialState = () => {
  clearStaleCompanyBrandingStorage();

  const defaultUsers = IS_CLIENT_PRODUCTION_MODE ? [] : INITIAL_USERS;
  const defaultSites = IS_CLIENT_PRODUCTION_MODE ? [] : INITIAL_SITES;
  const defaultAttendance = IS_CLIENT_PRODUCTION_MODE ? [] : INITIAL_ATTENDANCE;
  const defaultPayrolls = IS_CLIENT_PRODUCTION_MODE ? [] : INITIAL_PAYROLLS;
  const defaultComplaints = IS_CLIENT_PRODUCTION_MODE ? [] : INITIAL_COMPLAINTS;
  const defaultNotices = IS_CLIENT_PRODUCTION_MODE ? [] : INITIAL_NOTICES;
  const defaultDocuments = IS_CLIENT_PRODUCTION_MODE ? [] : INITIAL_DOCUMENTS;

  return {
    users: loadFromStorage<User[]>(STORAGE_KEYS.USERS, defaultUsers),
    sites: loadFromStorage<Site[]>(STORAGE_KEYS.SITES, defaultSites),
    attendance: loadFromStorage<Attendance[]>(STORAGE_KEYS.ATTENDANCE, defaultAttendance),
    payroll: loadFromStorage<Payroll[]>(STORAGE_KEYS.PAYROLL, defaultPayrolls),
    complaints: loadFromStorage<Complaint[]>(STORAGE_KEYS.COMPLAINTS, defaultComplaints),
    notices: loadFromStorage<Notice[]>(STORAGE_KEYS.NOTICES, defaultNotices),
    settings: loadFromStorage<SystemSettings>(STORAGE_KEYS.SETTINGS, INITIAL_SETTINGS),
    documents: loadFromStorage<DocumentItem[]>(STORAGE_KEYS.DOCUMENTS, defaultDocuments),
    company: loadFromStorage<Company | null>(STORAGE_KEYS.COMPANY, null),
    permissionsMatrix: loadFromStorage<RolePermissionMatrix>(STORAGE_KEYS.PERMISSIONS_MATRIX, DEFAULT_ROLE_PERMISSIONS_MATRIX),
    currentUserId: loadFromStorage<string | null>(STORAGE_KEYS.CURRENT_USER_ID, null),
    currentLang: loadFromStorage<LanguageCode>(STORAGE_KEYS.CURRENT_LANG, 'en'),
    isMobileFrame: loadFromStorage<boolean>(STORAGE_KEYS.MOBILE_FRAME, false)
  };
};

export const clearLocalEntityCache = () => {
  localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify([]));
  localStorage.setItem(STORAGE_KEYS.SITES, JSON.stringify([]));
  localStorage.setItem(STORAGE_KEYS.ATTENDANCE, JSON.stringify([]));
  localStorage.setItem(STORAGE_KEYS.PAYROLL, JSON.stringify([]));
  localStorage.setItem(STORAGE_KEYS.COMPLAINTS, JSON.stringify([]));
  localStorage.setItem(STORAGE_KEYS.NOTICES, JSON.stringify([]));
  localStorage.setItem(STORAGE_KEYS.DOCUMENTS, JSON.stringify([]));
  clearStaleCompanyBrandingStorage();
};

export const resetAllData = () => {
  if (IS_CLIENT_PRODUCTION_MODE) {
    clearLocalEntityCache();
    localStorage.removeItem(STORAGE_KEYS.COMPANY);
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(INITIAL_SETTINGS));
  } else {
    localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(INITIAL_USERS));
    localStorage.setItem(STORAGE_KEYS.SITES, JSON.stringify(INITIAL_SITES));
    localStorage.setItem(STORAGE_KEYS.ATTENDANCE, JSON.stringify(INITIAL_ATTENDANCE));
    localStorage.setItem(STORAGE_KEYS.PAYROLL, JSON.stringify(INITIAL_PAYROLLS));
    localStorage.setItem(STORAGE_KEYS.COMPLAINTS, JSON.stringify(INITIAL_COMPLAINTS));
    localStorage.setItem(STORAGE_KEYS.NOTICES, JSON.stringify(INITIAL_NOTICES));
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(INITIAL_SETTINGS));
    localStorage.setItem(STORAGE_KEYS.DOCUMENTS, JSON.stringify(INITIAL_DOCUMENTS));
  }
  localStorage.removeItem(STORAGE_KEYS.CURRENT_USER_ID);
};

export { STORAGE_KEYS };

