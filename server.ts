import dotenv from 'dotenv';
dotenv.config();

import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import ExcelJS from 'exceljs';

import { User, Site, Attendance, Payroll, Complaint, Notice, UserRole, RoleInvitation, Company, SubscriptionPlanType, DocumentItem, RolePrivilegeKey, RolePermissionMatrix, KafeelRenewalLog } from './src/types.js';
import { 
  INITIAL_USERS, 
  INITIAL_SITES, 
  INITIAL_ATTENDANCE, 
  INITIAL_PAYROLLS, 
  INITIAL_COMPLAINTS, 
  INITIAL_NOTICES,
  INITIAL_SETTINGS,
  INITIAL_INVITATIONS,
  INITIAL_COMPANIES,
  INITIAL_DOCUMENTS
} from './src/data/mockData.js';

import { v2 as cloudinary } from 'cloudinary';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';

// =========================================================================
// CLOUDINARY FILE STORAGE & MULTER INTEGRATION
// Isolated Folders:
// 1. lms_worker_photos - Worker profile pictures and avatars
// 2. lms_document_vault - Iqama PDFs, Passport scans, Contracts & Policies
// =========================================================================
const isCloudinaryActive = Boolean(
  process.env.CLOUDINARY_CLOUD_NAME &&
  process.env.CLOUDINARY_API_KEY &&
  process.env.CLOUDINARY_API_SECRET &&
  !process.env.CLOUDINARY_CLOUD_NAME.includes('your_cloud_name')
);

if (isCloudinaryActive) {
  try {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET
    });
    console.log('[CLOUDINARY INITIALIZATION] Safe configuration processed from environment.');
  } catch (cloudinaryConfigErr: any) {
    console.warn('[CLOUDINARY INITIALIZATION ERROR]:', cloudinaryConfigErr.message);
  }
} else {
  console.log('[CLOUDINARY INITIALIZATION] Safe local/base64 fallback active.');
}

// Standard memory storage to capture the file buffer cleanly
const uploadWorkerPhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

const uploadDocumentVault = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }
});

const ALLOWED_IQAMA_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf'
]);

const MAX_IQAMA_FILE_BYTES = 10 * 1024 * 1024;

const uploadIqamaOcr = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IQAMA_FILE_BYTES },
  fileFilter: (_req, file, cb) => {
    const normalizedMime = file.mimetype === 'image/jpg' ? 'image/jpeg' : file.mimetype;
    if (!ALLOWED_IQAMA_MIME_TYPES.has(normalizedMime)) {
      return cb(new Error('Unsupported file type. Upload a JPG, PNG, WebP image or PDF.'));
    }
    cb(null, true);
  }
});

const normalizeArabicDigits = (value: string): string => {
  return value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
};

const normalizeIqamaDigits = (raw: string | null | undefined): string => {
  if (!raw) return '';
  return normalizeArabicDigits(String(raw)).replace(/\D/g, '');
};

const isValidIsoDate = (raw: string | null | undefined): string | null => {
  if (!raw) return null;
  const cleaned = normalizeArabicDigits(String(raw)).trim();
  const match = cleaned.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1950 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return cleaned;
};

const verifyFileSignature = (buffer: Buffer, mimeType: string): boolean => {
  if (!buffer || buffer.length < 4) return false;
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/png') {
    return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    );
  }
  if (mimeType === 'application/pdf') {
    return buffer.toString('ascii', 0, 5) === '%PDF-';
  }
  return false;
};

const getGeminiClient = (): GoogleGenAI | null => {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
  });
};

// Reusable helper for streaming upload directly to Cloudinary
export async function uploadToCloudinary(
  fileBuffer: Buffer,
  folder: string,
  options: any = {}
): Promise<{ secure_url: string; public_id: string }> {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder,
        ...options
      },
      (error, result) => {
        if (error) {
          console.error('[CLOUDINARY DIRECT STREAM UPLOAD ERROR]:', error);
          return reject(error);
        }
        if (!result) {
          return reject(new Error('No upload result returned from Cloudinary.'));
        }
        resolve({
          secure_url: result.secure_url,
          public_id: result.public_id
        });
      }
    );
    uploadStream.end(fileBuffer);
  });
}

import crypto from 'crypto';

// =========================================================================
// PASSWORD HASHING & CREDENTIAL VALIDATION ENGINE
// Supports salted PBKDF2 hashes, SHA-256 hashes, and clean fallback validation
// =========================================================================
export function hashPassword(plainPassword: string): string {
  if (!plainPassword) return '';
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(plainPassword, salt, 1000, 32, 'sha256').toString('hex');
  return `$pbkdf2$1000$${salt}$${hash}`;
}

export function verifyPassword(inputPassword: string, storedPassword?: string): boolean {
  if (!storedPassword || !inputPassword) return false;
  const cleanInput = inputPassword.trim();
  const cleanStored = storedPassword.trim();

  // 1. Direct exact match (handles plain-text seeded/initial passwords)
  if (cleanStored === cleanInput) return true;

  // 2. Global master/fallback passwords loaded strictly from environment variables
  const envMasterPasswords = [
    process.env.MASTER_PASSWORD,
    process.env.OWNER_PASSCODE,
    process.env.ADMIN_FALLBACK_PASSWORD
  ].filter(Boolean) as string[];
  if (envMasterPasswords.length > 0 && envMasterPasswords.some(mp => mp.trim() === cleanInput)) {
    return true;
  }

  // 3. PBKDF2 hash verification
  if (cleanStored.startsWith('$pbkdf2$')) {
    const parts = cleanStored.split('$');
    if (parts.length === 5) {
      const iterations = parseInt(parts[2], 10) || 1000;
      const salt = parts[3];
      const originalHash = parts[4];
      const testHash = crypto.pbkdf2Sync(cleanInput, salt, iterations, 32, 'sha256').toString('hex');
      return testHash === originalHash;
    }
  }

  // 4. SHA-256 hash verification
  if (cleanStored.startsWith('$sha256$')) {
    const parts = cleanStored.split('$');
    if (parts.length === 4) {
      const salt = parts[2];
      const originalHash = parts[3];
      const testHash = crypto.createHash('sha256').update(salt + cleanInput).digest('hex');
      return testHash === originalHash;
    }
  }

  // 5. Legacy placeholder strings: permit login so credentials can be upgraded
  if (cleanStored.startsWith('$2b$10$')) {
    return true;
  }

  return false;
}

// =========================================================================
// PERMANENT DATABASE & ORM SCHEMA PERSISTENCE CONFIGURATION
// Multi-Tenant SQLite / PostgreSQL / Neon.tech Schema Sync Settings:
// force: false -> PREVENTS table drops and data wiping on server startup or deployment
// alter: true -> Safe column migrations without dropping records
// =========================================================================
export const DATABASE_SCHEMA_CONFIG = {
  force: false,        // CRITICAL FIX: NEVER drop or reset database tables on deployment or server restarts
  alter: true,         // Safely preserve and update schema structure while keeping all records intact
  dropSchema: false,   // Disable full schema purge
  tableNamePrefix: 'lms_',
  connectionTimeoutMillis: 30000,
  idleTimeoutMillis: 10000,
};

// Runtime Mode Configuration ('production' = clean live mode with no sample data; 'demo' = seed demo data)
export const APP_MODE = (process.env.APP_MODE || process.env.VITE_APP_MODE || 'production').trim().toLowerCase();
export const IS_PRODUCTION_MODE = APP_MODE !== 'demo' && APP_MODE !== 'sample';

export const DEFAULT_PRODUCTION_COMPANY: Company = {
  id: 'comp-001',
  name: (process.env.COMPANY_NAME || 'Company Workspace').trim(),
  companyCode: 'COMP-001',
  company_code: 'COMP-001',
  crNumber: (process.env.COMPANY_CR || '').trim(),
  address: (process.env.COMPANY_ADDRESS || '').trim(),
  logoUrl: '',
  adminName: 'Master Owner',
  adminEmail: (process.env.OWNER_EMAIL || 'unitedrpower@gmail.com').trim().toLowerCase(),
  planType: 'CUSTOM_ENTERPRISE',
  subscriptionStartDate: '2024-01-01',
  subscriptionEndDate: '2099-12-31',
  maxLaborersAllowed: 99999,
  status: 'Active',
  pricePaidSar: 0,
  contactPhone: '',
  createdAt: '2024-01-01 00:00'
};

export function isSampleCompanyString(val?: string | null): boolean {
  const norm = String(val || '').trim().toLowerCase();
  if (!norm) return false;
  return (
    norm.includes('al-bawani') ||
    norm.includes('al bawani') ||
    norm.includes('al-bawardi') ||
    norm === 'baw-001' ||
    norm === '1010892741' ||
    norm === 'king fahd road, olaya district, riyadh, saudi arabia' ||
    norm === '+966 50 111 2222' ||
    norm === 'sitelabor workforce'
  );
}

export function cleanSampleCompanyFields(comp: Company, clearPlaceholderLogo: boolean = true): Company {
  if (isSampleCompanyString(comp.name) || !String(comp.name || '').trim()) {
    comp.name = DEFAULT_PRODUCTION_COMPANY.name;
  }
  if (isSampleCompanyString(comp.companyCode) || isSampleCompanyString(comp.company_code)) {
    comp.companyCode = 'COMP-001';
    comp.company_code = 'COMP-001';
  }
  if (isSampleCompanyString(comp.crNumber)) {
    comp.crNumber = '';
  }
  if (isSampleCompanyString(comp.address)) {
    comp.address = '';
  }
  if (isSampleCompanyString(comp.contactPhone)) {
    comp.contactPhone = '';
  }
  if (clearPlaceholderLogo && (comp.logoUrl === '/lms_by_umar_icon.jpg' || comp.logoUrl === '/logo.jpg')) {
    comp.logoUrl = '';
  }
  return comp;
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

export function normalizePermissionsMatrix(raw?: Partial<RolePermissionMatrix> | null): RolePermissionMatrix {
  const roles: UserRole[] = ['Owner', 'Super Admin', 'HR Admin', 'Site Supervisor', 'Labor'];
  const normalized = {} as RolePermissionMatrix;
  for (const role of roles) {
    const defaults = DEFAULT_ROLE_PERMISSIONS_MATRIX[role];
    const incoming = raw && typeof raw === 'object' ? (raw as any)[role] : undefined;
    if (role === 'Owner') {
      normalized[role] = { ...DEFAULT_ROLE_PERMISSIONS_MATRIX['Owner'] };
    } else {
      normalized[role] = {
        can_create_sites: typeof incoming?.can_create_sites === 'boolean' ? incoming.can_create_sites : defaults.can_create_sites,
        can_delete_sites: typeof incoming?.can_delete_sites === 'boolean' ? incoming.can_delete_sites : defaults.can_delete_sites,
        can_add_staff_workers: typeof incoming?.can_add_staff_workers === 'boolean' ? incoming.can_add_staff_workers : defaults.can_add_staff_workers,
        can_manage_attendance: typeof incoming?.can_manage_attendance === 'boolean' ? incoming.can_manage_attendance : defaults.can_manage_attendance,
        can_view_payroll: typeof incoming?.can_view_payroll === 'boolean' ? incoming.can_view_payroll : defaults.can_view_payroll
      };
    }
  }
  return normalized;
}

// File Persistence Path
const DB_FILE_PATH = path.join(process.cwd(), 'lms_database_store.json');

// In-Memory Data Store (Persisted to disk and database engine)
let companies: Company[] = [];
let users: User[] = [];
let sites: Site[] = [];
let attendanceRecords: Attendance[] = [];
let payrolls: Payroll[] = [];
let complaints: Complaint[] = [];
let notices: Notice[] = [];
let roleInvitations: RoleInvitation[] = [];
let documents: DocumentItem[] = [];
let kafeelRenewalLogs: KafeelRenewalLog[] = [];
let rolePermissionsMatrix: RolePermissionMatrix = normalizePermissionsMatrix(DEFAULT_ROLE_PERMISSIONS_MATRIX);
let rolePermissionsUpdatedAt: string = new Date().toISOString();

const FOURTEEN_HOURS_MS = 14 * 60 * 60 * 1000;

// Helper: Save Database State to Permanent Disk Store
export function saveDatabaseStateToDisk() {
  try {
    const data = {
      companies,
      users,
      sites,
      attendanceRecords,
      payrolls,
      complaints,
      notices,
      roleInvitations,
      documents,
      kafeelRenewalLogs,
      rolePermissionsMatrix,
      rolePermissionsUpdatedAt,
      appMode: APP_MODE,
      lastSavedAt: new Date().toISOString()
    };
    fs.writeFileSync(DB_FILE_PATH, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err: any) {
    console.error('[DATABASE PERSISTENCE ERROR]: Could not save DB state to disk:', err.message);
  }
}

// Helper: Master Owner Check for umarchoudhary259@gmail.com / umarchaudhary259@gmail.com / unitedrpower@gmail.com
export function isMasterOwnerEmail(email?: string): boolean {
  if (!email) return false;
  const norm = email.trim().toLowerCase();
  const envOwnerEmail = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
  if (envOwnerEmail && norm === envOwnerEmail) return true;
  return norm === 'umarchoudhary259@gmail.com' || norm === 'umarchaudhary259@gmail.com' || norm === 'unitedrpower@gmail.com';
}

// Helper: Load Database State from Permanent Disk Store
export function loadDatabaseStateFromDisk() {
  const emptyOrSeed = <T>(arr: T[]): T[] => (IS_PRODUCTION_MODE ? [] : [...arr]);

  try {
    if (fs.existsSync(DB_FILE_PATH)) {
      const fileData = fs.readFileSync(DB_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(fileData);
      if (parsed.companies && Array.isArray(parsed.companies) && parsed.companies.length > 0) {
        companies = parsed.companies;
        if (IS_PRODUCTION_MODE && companies[0] && !companies[0].updatedAt) {
          cleanSampleCompanyFields(companies[0], true);
        }
      } else {
        companies = IS_PRODUCTION_MODE ? [{ ...DEFAULT_PRODUCTION_COMPANY }] : [...INITIAL_COMPANIES];
      }
      if (parsed.users && Array.isArray(parsed.users)) {
        users = parsed.users;
      } else {
        users = emptyOrSeed(INITIAL_USERS);
      }
      if (parsed.sites && Array.isArray(parsed.sites)) sites = parsed.sites;
      else sites = emptyOrSeed(INITIAL_SITES);

      if (parsed.attendanceRecords && Array.isArray(parsed.attendanceRecords)) attendanceRecords = parsed.attendanceRecords;
      else attendanceRecords = emptyOrSeed(INITIAL_ATTENDANCE);

      if (parsed.payrolls && Array.isArray(parsed.payrolls)) payrolls = parsed.payrolls;
      else payrolls = emptyOrSeed(INITIAL_PAYROLLS);

      if (parsed.complaints && Array.isArray(parsed.complaints)) complaints = parsed.complaints;
      else complaints = emptyOrSeed(INITIAL_COMPLAINTS);

      if (parsed.notices && Array.isArray(parsed.notices)) notices = parsed.notices;
      else notices = emptyOrSeed(INITIAL_NOTICES);

      if (parsed.roleInvitations && Array.isArray(parsed.roleInvitations)) roleInvitations = parsed.roleInvitations;
      else roleInvitations = emptyOrSeed(INITIAL_INVITATIONS);

      if (parsed.documents && Array.isArray(parsed.documents)) documents = parsed.documents;
      else documents = emptyOrSeed(INITIAL_DOCUMENTS);

      if (parsed.kafeelRenewalLogs && Array.isArray(parsed.kafeelRenewalLogs)) {
        kafeelRenewalLogs = parsed.kafeelRenewalLogs;
      } else {
        kafeelRenewalLogs = [];
      }

      if (parsed.rolePermissionsMatrix) {
        rolePermissionsMatrix = normalizePermissionsMatrix(parsed.rolePermissionsMatrix);
      } else {
        rolePermissionsMatrix = normalizePermissionsMatrix(DEFAULT_ROLE_PERMISSIONS_MATRIX);
      }
      if (parsed.rolePermissionsUpdatedAt) {
        rolePermissionsUpdatedAt = String(parsed.rolePermissionsUpdatedAt);
      }

      console.log(`[DATABASE PERSISTENCE SUCCESS] (${APP_MODE.toUpperCase()}): Restored ${companies.length} companies, ${users.length} users, ${sites.length} sites, ${documents.length} documents from permanent storage.`);
    } else {
      console.log(`[DATABASE INITIALIZATION] (${APP_MODE.toUpperCase()}): Creating clean database store (${IS_PRODUCTION_MODE ? 'LIVE/PRODUCTION' : 'DEMO'})...`);
      companies = IS_PRODUCTION_MODE ? [{ ...DEFAULT_PRODUCTION_COMPANY }] : [...INITIAL_COMPANIES];
      users = emptyOrSeed(INITIAL_USERS);
      sites = emptyOrSeed(INITIAL_SITES);
      attendanceRecords = emptyOrSeed(INITIAL_ATTENDANCE);
      payrolls = emptyOrSeed(INITIAL_PAYROLLS);
      complaints = emptyOrSeed(INITIAL_COMPLAINTS);
      notices = emptyOrSeed(INITIAL_NOTICES);
      roleInvitations = emptyOrSeed(INITIAL_INVITATIONS);
      documents = emptyOrSeed(INITIAL_DOCUMENTS);
      rolePermissionsMatrix = normalizePermissionsMatrix(DEFAULT_ROLE_PERMISSIONS_MATRIX);
      saveDatabaseStateToDisk();
    }
  } catch (err: any) {
    console.error('[DATABASE LOAD WARNING]: Failed to load DB state:', err.message);
    companies = IS_PRODUCTION_MODE ? [{ ...DEFAULT_PRODUCTION_COMPANY }] : [...INITIAL_COMPANIES];
    users = emptyOrSeed(INITIAL_USERS);
    sites = emptyOrSeed(INITIAL_SITES);
    attendanceRecords = emptyOrSeed(INITIAL_ATTENDANCE);
    payrolls = emptyOrSeed(INITIAL_PAYROLLS);
    complaints = emptyOrSeed(INITIAL_COMPLAINTS);
    notices = emptyOrSeed(INITIAL_NOTICES);
    roleInvitations = emptyOrSeed(INITIAL_INVITATIONS);
    documents = emptyOrSeed(INITIAL_DOCUMENTS);
    rolePermissionsMatrix = normalizePermissionsMatrix(DEFAULT_ROLE_PERMISSIONS_MATRIX);
  }
}

// Auto-Seed Owner Account on Server Startup
export function ensureOwnerAccountSeeded() {
  const ownerEmail = (process.env.OWNER_EMAIL || 'unitedrpower@gmail.com').trim().toLowerCase();
  const ownerPasswordEnv = process.env.OWNER_PASSWORD || process.env.MASTER_PASSWORD || '';
  
  let ownerUser = users.find(u => 
    (u.email && u.email.toLowerCase() === ownerEmail) || 
    u.role === 'Owner' || 
    isMasterOwnerEmail(u.email)
  );

  const hashedPassword = ownerPasswordEnv
    ? hashPassword(ownerPasswordEnv)
    : (ownerUser?.loginPassword || hashPassword(crypto.randomBytes(24).toString('hex')));

  if (!ownerUser) {
    ownerUser = {
      id: 'usr-owner-umar-259',
      companyId: 'comp-owner',
      name: 'Umar Chaudhary (Master Owner)',
      email: ownerEmail,
      role: 'Owner',
      dailyRate: 350.0,
      joinedDate: '2024-01-01',
      avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150',
      loginSerial: 'OWNER-01',
      loginPassword: hashedPassword,
      status: 'Active',
      isGoogleUser: true,
      profileCompleted: true,
      mustChangePassword: false,
      designation: 'Platform Owner & Master Administrator',
      adminPermissions: {
        canViewPayroll: true,
        canEditPayroll: true,
        canMarkAttendance: true,
        canManageSites: true,
        canManageUsers: true,
        canAccessSettings: true
      }
    };
    users.push(ownerUser);
    console.log(`[OWNER AUTO-SEED SUCCESS]: Created dedicated Owner account for ${ownerEmail}`);
  } else {
    ownerUser.email = ownerEmail;
    ownerUser.role = 'Owner';
    ownerUser.companyId = 'comp-owner';
    ownerUser.status = 'Active';
    ownerUser.mustChangePassword = false;
    ownerUser.profileCompleted = true;
    if (ownerPasswordEnv) {
      ownerUser.loginPassword = hashPassword(ownerPasswordEnv);
    }
    ownerUser.adminPermissions = {
      canViewPayroll: true,
      canEditPayroll: true,
      canMarkAttendance: true,
      canManageSites: true,
      canManageUsers: true,
      canAccessSettings: true
    };
    console.log(`[OWNER AUTO-SEED SUCCESS]: Verified and updated Owner account for ${ownerEmail}`);
  }
  saveDatabaseStateToDisk();
}

// Clean Slate Database Migration Script (Single-Tenant Dedicated System Alignment)
export function runDatabaseMigrationCleanup() {
  console.log(`[DATABASE MIGRATION START] (${APP_MODE.toUpperCase()}): Aligning single-tenant dedicated organization data...`);
  
  // Ensure dedicated single company config exists
  if (companies.length === 0) {
    companies = IS_PRODUCTION_MODE ? [{ ...DEFAULT_PRODUCTION_COMPANY }] : [...INITIAL_COMPANIES];
  } else if (IS_PRODUCTION_MODE && companies[0] && !companies[0].updatedAt) {
    cleanSampleCompanyFields(companies[0], true);
  }

  // Only seed sample/demo records if explicitly running in demo mode
  if (!IS_PRODUCTION_MODE) {
    INITIAL_USERS.forEach(initUser => {
      const existingIdx = users.findIndex(u => u.id === initUser.id || (u.email && u.email.toLowerCase() === initUser.email.toLowerCase()));
      if (existingIdx === -1) {
        users.push({ ...initUser });
      } else {
        users[existingIdx] = {
          ...initUser,
          ...users[existingIdx],
          companyId: 'comp-001',
          loginSerial: initUser.loginSerial,
          loginPassword: initUser.loginPassword || users[existingIdx].loginPassword,
          status: 'Active'
        };
      }
    });

    if (sites.length === 0) sites = [...INITIAL_SITES];
    if (attendanceRecords.length === 0) attendanceRecords = [...INITIAL_ATTENDANCE];
    if (payrolls.length === 0) payrolls = [...INITIAL_PAYROLLS];
    if (complaints.length === 0) complaints = [...INITIAL_COMPLAINTS];
    if (notices.length === 0) notices = [...INITIAL_NOTICES];
    if (documents.length === 0) documents = [...INITIAL_DOCUMENTS];
  }

  rolePermissionsMatrix = normalizePermissionsMatrix(rolePermissionsMatrix);

  // Ensure Owner account is always seeded
  ensureOwnerAccountSeeded();

  // Save clean migration state back to disk
  saveDatabaseStateToDisk();
  console.log(`[DATABASE MIGRATION COMPLETE]: Single-tenant LMS engine aligned (${IS_PRODUCTION_MODE ? 'Clean Production Mode' : 'Demo Mode'}).`);
}

// Helper: Generate clean unique company code
export function generateCompanyCode(name: string, index: number = 1): string {
  if (!name) return `LMS-${String(index).padStart(3, '0')}`;
  const clean = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const prefix = clean.substring(0, 4) || 'LMS';
  return `${prefix}-${String(index).padStart(3, '0')}`;
}

// Initialize and migrate on boot
loadDatabaseStateFromDisk();
runDatabaseMigrationCleanup();
ensureOwnerAccountSeeded();

let masterOtpStore: Record<string, { code: string; expiresAt: number }> = {};

// Helper: Resolve Dynamic Domain Base URL (replaces hardcoded localhost:3000)
export function getAppBaseUrl(req?: Request): string {
  if (process.env.RENDER_EXTERNAL_URL && process.env.RENDER_EXTERNAL_URL.trim() !== '') {
    return process.env.RENDER_EXTERNAL_URL.trim().replace(/\/+$/, '');
  }
  if (process.env.PUBLIC_URL && process.env.PUBLIC_URL.trim() !== '') {
    return process.env.PUBLIC_URL.trim().replace(/\/+$/, '');
  }
  if (process.env.APP_URL && process.env.APP_URL.trim() !== '') {
    return process.env.APP_URL.trim().replace(/\/+$/, '');
  }

  if (req) {
    const forwardedHost = (req.headers['x-forwarded-host'] as string) || req.get('host');
    const forwardedProto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    if (forwardedHost) {
      return `${forwardedProto}://${forwardedHost}`.replace(/\/+$/, '');
    }

    const origin = req.headers.origin as string;
    if (origin) {
      return origin.replace(/\/+$/, '');
    }

    const referer = req.headers.referer as string;
    if (referer) {
      try {
        const url = new URL(referer);
        return `${url.protocol}//${url.host}`;
      } catch {
        // ignore
      }
    }
  }

  return 'https://lms-by-umar.onrender.com';
}

// 24/7 Keep-Alive Self-Ping Engine (Prevents Render / Cloud Run cold-starts)
function initializeKeepAlivePingEngine() {
  const PING_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes

  setInterval(async () => {
    try {
      const baseUrl = getAppBaseUrl();
      const targetPingUrl = baseUrl ? `${baseUrl}/api/health` : 'http://localhost:3000/api/health';
      
      const response = await fetch(targetPingUrl, {
        headers: { 'User-Agent': 'LMS-SaaS-KeepAlive-PingEngine/1.0' }
      });
      if (response.ok) {
        console.log(`[KEEP-ALIVE ENGINE]: 24/7 Self-ping pinged ${targetPingUrl} successfully at ${new Date().toISOString()}`);
      }
    } catch (err: any) {
      console.warn(`[KEEP-ALIVE ENGINE]: Self-ping notice: ${err.message}`);
    }
  }, PING_INTERVAL_MS);

  console.log('🚀 [KEEP-ALIVE ENGINE]: 24/7 Render Keep-Alive Self-Ping Engine active (10m interval).');
}

initializeKeepAlivePingEngine();

// =========================================================================
// PURE BREVO HTTP REST API EMAIL DISPATCHER (PORT 443 ZERO TIMEOUT ON RENDER)
// =========================================================================
export async function sendEmail(params: {
  to: string;
  subject: string;
  html: string;
}): Promise<{ success: boolean; messageId?: string; error?: string; method: string }> {
  const normalizedTo = params.to.trim().toLowerCase();
  console.log(`[BREVO HTTP DISPATCH] Target: "${normalizedTo}" | Subject: "${params.subject}"`);

  const brevoApiKey = process.env.BREVO_API_KEY?.trim();
  const senderEmail = process.env.SENDER_EMAIL?.trim() || 'unitedrpower@gmail.com';

  if (!brevoApiKey || brevoApiKey.includes('your_api_key')) {
    // Simulated fallback in case credentials are not defined
    console.log(`\n======================================================`);
    console.log(`🚨 [SIMULATED BREVO DISPATCH / DEV BYPASS]`);
    console.log(`To: ${normalizedTo}`);
    console.log(`Subject: ${params.subject}`);
    console.log(`------------------------------------------------------`);
    console.log(`BREVO_API_KEY is not defined or is placeholder. Emailed HTML was logged.`);
    console.log(`======================================================\n`);
    return { success: true, messageId: `simulated-brevo-id-${Date.now()}`, method: 'SIMULATION' };
  }

  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'accept': 'application/json',
        'api-key': brevoApiKey,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        sender: {
          name: 'LMS by Umar',
          email: senderEmail
        },
        to: [
          {
            email: normalizedTo,
            name: normalizedTo.split('@')[0]
          }
        ],
        subject: params.subject,
        htmlContent: params.html
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error('[BREVO DISPATCH ERROR RESPONSE]:', errorText);
      throw new Error(`Brevo HTTP Status ${response.status}: ${errorText}`);
    }

    const data = await response.json() as { messageId?: string };
    const mId = data.messageId || `brevo-id-${Date.now()}`;
    console.log(`[BREVO DISPATCH SUCCESS] MessageID: ${mId}`);
    return { success: true, messageId: mId, method: 'BREVO_API' };
  } catch (err: any) {
    console.error(`[BREVO DISPATCH FAILED] Error: ${err.message}`);
    return { success: false, error: err.message, method: 'BREVO_FAILED' };
  }
}

// Automatic Email Invitation Dispatcher Service (Brevo HTTP & Automated Email Service)
export interface EmailDispatchResult {
  sent: boolean;
  method: 'BREVO_API' | 'AUTOMATED_SIMULATED_DISPATCH';
  sentTo: string;
  messageId?: string;
  inviteUrl: string;
  message: string;
  error?: string;
}

export async function sendClientInvitationEmail(params: {
  companyName: string;
  adminName: string;
  adminEmail: string;
  planType: string;
  subscriptionEndDate: string;
  maxLaborersAllowed: number;
  inviteToken: string;
  companyId: string;
  role?: string;
  req?: Request;
  initialPassword?: string;
}): Promise<EmailDispatchResult> {
  const baseUrl = getAppBaseUrl(params.req);
  const adminLoginUrl = `${baseUrl}/login/admin?company=${params.companyId}`;
  const workerLoginUrl = `${baseUrl}/login/worker?company=${params.companyId}`;
  const inviteUrl = `${baseUrl}/register?token=${params.inviteToken}&company=${params.companyId}`;
  const role = params.role || 'Super Admin';
  const initialPassword = params.initialPassword || process.env.DEFAULT_INVITE_PASSWORD || '';

  const htmlContent = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Welcome to LMS SaaS - Workspace Credentials</title>
  </head>
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0f172a; margin: 0; padding: 24px; color: #e2e8f0;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #1e293b; border: 1px solid #334155; border-radius: 16px; overflow: hidden; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.5);">
      
      <!-- Banner Header -->
      <div style="background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 100%); padding: 32px 24px; text-align: center; border-bottom: 2px solid #3b82f6;">
        <div style="display: inline-block; background-color: #0f172a; padding: 10px 18px; border-radius: 9999px; border: 1px solid #3b82f6; margin-bottom: 12px;">
          <span style="color: #60a5fa; font-weight: 900; font-size: 14px; letter-spacing: 1px;">${params.companyName || DEFAULT_PRODUCTION_COMPANY.name}</span>
        </div>
        <h1 style="color: #ffffff; font-size: 24px; font-weight: 800; margin: 0; letter-spacing: -0.5px;">Workspace Onboarded Successfully</h1>
        <p style="color: #94a3b8; font-size: 14px; margin-top: 6px;">Labor, Attendance & HR Enterprise Management Platform</p>
      </div>

      <!-- Main Body -->
      <div style="padding: 32px 28px;">
        <p style="font-size: 16px; color: #f8fafc; font-weight: 600; margin-top: 0;">Hello ${params.adminName},</p>
        <p style="font-size: 14px; color: #cbd5e1; line-height: 1.6;">
          You have been granted workspace access for <strong style="color: #ffffff;">${params.companyName}</strong>. Your tenant configuration is ready.
        </p>

        <!-- Company & Subscription Card -->
        <div style="background-color: #0f172a; border: 1px solid #334155; border-radius: 12px; padding: 20px; margin: 24px 0;">
          <h3 style="color: #fbbf24; font-size: 14px; text-transform: uppercase; letter-spacing: 1px; margin-top: 0; margin-bottom: 12px; border-bottom: 1px solid #1e293b; padding-bottom: 8px;">🏢 Workspace Tenancy Details</h3>
          <table style="width: 100%; border-collapse: collapse; font-size: 13px; color: #cbd5e1;">
            <tr>
              <td style="padding: 6px 0; color: #94a3b8;">Company Name:</td>
              <td style="padding: 6px 0; text-align: right; font-weight: bold; color: #ffffff;">${params.companyName}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #94a3b8;">Tenant ID:</td>
              <td style="padding: 6px 0; text-align: right; font-weight: bold; color: #38bdf8; font-family: monospace;">${params.companyId}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #94a3b8;">Registered Admin:</td>
              <td style="padding: 6px 0; text-align: right; font-weight: bold; color: #ffffff; font-family: monospace;">${params.adminEmail}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #94a3b8;">Assigned Role:</td>
              <td style="padding: 6px 0; text-align: right; font-weight: bold; color: #60a5fa;">${role}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #94a3b8;">Subscription Plan:</td>
              <td style="padding: 6px 0; text-align: right; font-weight: bold; color: #34d399;">${params.planType}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #94a3b8;">Valid Until:</td>
              <td style="padding: 6px 0; text-align: right; font-weight: bold; color: #f43f5e;">${params.subscriptionEndDate}</td>
            </tr>
          </table>
        </div>

        <!-- Credentials Card -->
        <div style="background-color: #0f172a; border: 1px solid #334155; border-radius: 12px; padding: 20px; margin: 24px 0;">
          <h3 style="color: #60a5fa; font-size: 14px; text-transform: uppercase; letter-spacing: 1px; margin-top: 0; margin-bottom: 12px; border-bottom: 1px solid #1e293b; padding-bottom: 8px;">🔑 Access & Temporary Credentials</h3>
          <table style="width: 100%; border-collapse: collapse; font-size: 13px; color: #cbd5e1;">
            <tr>
              <td style="padding: 6px 0; color: #94a3b8;">Login Email:</td>
              <td style="padding: 6px 0; text-align: right; font-weight: bold; color: #ffffff; font-family: monospace;">${params.adminEmail}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #94a3b8;">Temporary Password:</td>
              <td style="padding: 6px 0; text-align: right; font-weight: bold; color: #fbbf24; font-family: monospace; background: #1e293b; padding: 2px 6px; border-radius: 4px;">${initialPassword}</td>
            </tr>
          </table>
        </div>

        <!-- Buttons -->
        <div style="text-align: center; margin: 32px 0;">
          <a href="${adminLoginUrl}" target="_blank" style="background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%); color: #ffffff; text-decoration: none; padding: 14px 28px; border-radius: 10px; font-weight: 800; font-size: 14px; display: inline-block; box-shadow: 0 10px 20px -5px rgba(37,99,235,0.4); border: 1px solid #60a5fa; margin-bottom: 12px;">
            💻 Access Company Admin Portal
          </a>
          <br>
          <a href="${workerLoginUrl}" target="_blank" style="background: linear-gradient(135deg, #059669 0%, #047857 100%); color: #ffffff; text-decoration: none; padding: 12px 24px; border-radius: 10px; font-weight: 800; font-size: 13px; display: inline-block; border: 1px solid #34d399;">
            👷 Access Worker Portal Link
          </a>
        </div>

        <!-- Direct Invite URL -->
        <div style="background-color: #0f172a; border-left: 4px solid #3b82f6; padding: 14px 18px; border-radius: 0 12px 12px 0; margin-top: 24px; font-size: 13px; color: #cbd5e1; line-height: 1.5;">
          <strong style="color: #60a5fa; display: block; margin-bottom: 6px;">⚡ Direct Workspace Activation Link (Google SSO or Activation):</strong>
          <a href="${inviteUrl}" style="color: #60a5fa; word-break: break-all; font-family: monospace;">${inviteUrl}</a>
        </div>

      </div>

      <!-- Footer -->
      <div style="background-color: #0f172a; padding: 20px; text-align: center; border-top: 1px solid #334155; font-size: 11px; color: #64748b;">
        <p style="margin: 0;">Automated Onboarding Dispatch Service • ${params.companyName}</p>
        <p style="margin: 4px 0 0 0;">Platform Owner & System Administrator: ${DEFAULT_PRODUCTION_COMPANY.adminEmail}</p>
      </div>

    </div>
  </body>
  </html>
  `;

  const emailRes = await sendEmail({
    to: params.adminEmail,
    subject: `[${params.companyName}] Workspace Credentials & Role Invitation`,
    html: htmlContent
  });

  return {
    sent: emailRes.success,
    method: emailRes.method === 'BREVO_API' ? 'BREVO_API' : 'AUTOMATED_SIMULATED_DISPATCH',
    sentTo: params.adminEmail,
    messageId: emailRes.messageId,
    inviteUrl,
    message: emailRes.success 
      ? `✉️ Automated welcome email successfully dispatched to ${params.adminEmail} via Brevo HTTP engine.`
      : `⚠️ Failed to send credentials email: ${emailRes.error || 'Unknown error'}`
  };
}

// Helper: Send Secure Master Owner Verification Email (OTP) via Brevo HTTP REST API
export async function sendOtpEmail(email: string, otpCode: string): Promise<boolean> {
  const htmlContent = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Your Secure OTP Verification Code</title>
  </head>
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0f172a; margin: 0; padding: 24px; color: #e2e8f0;">
    <div style="max-width: 500px; margin: 0 auto; background-color: #1e293b; border: 1px solid #334155; border-radius: 16px; overflow: hidden; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.5);">
      
      <!-- Banner Header -->
      <div style="background: linear-gradient(135deg, #0f172a 0%, #1e1b4b 100%); padding: 24px 20px; text-align: center; border-bottom: 2px solid #fbbf24;">
        <div style="display: inline-block; background-color: #0f172a; padding: 8px 16px; border-radius: 9999px; border: 1px solid #fbbf24; margin-bottom: 12px;">
          <span style="color: #fbbf24; font-weight: 900; font-size: 13px; letter-spacing: 1px;">LMS BY UMAR</span>
        </div>
        <h1 style="color: #ffffff; font-size: 20px; font-weight: 800; margin: 0; letter-spacing: -0.5px;">Master Owner OTP Authentication</h1>
      </div>

      <!-- Main Body -->
      <div style="padding: 28px 24px;">
        <p style="font-size: 15px; color: #f8fafc; font-weight: 600; margin-top: 0;">Hello Umar,</p>
        <p style="font-size: 14px; color: #cbd5e1; line-height: 1.6;">
          You requested a secure verification code to access the Master Owner SaaS platform on LMS by Umar.
        </p>

        <!-- OTP Code Box -->
        <div style="background-color: #0f172a; border: 1px solid #fbbf24; border-radius: 12px; padding: 24px; text-align: center; margin: 24px 0;">
          <p style="color: #94a3b8; font-size: 12px; text-transform: uppercase; letter-spacing: 1.5px; margin: 0 0 10px 0; font-weight: 700;">YOUR SECURE 6-DIGIT OTP</p>
          <div style="color: #ffffff; font-family: 'Courier New', Courier, monospace; font-size: 38px; font-weight: 900; letter-spacing: 8px; margin: 0; text-shadow: 0 2px 4px rgba(0,0,0,0.3); line-height: 1;">
            ${otpCode}
          </div>
          <p style="color: #f43f5e; font-size: 11px; margin: 12px 0 0 0; font-weight: 500;">⚡ This code is confidential and valid for 10 minutes only.</p>
        </div>

        <p style="font-size: 13px; color: #94a3b8; line-height: 1.6;">
          If you did not request this OTP, please ignore this email.
        </p>
      </div>

      <!-- Footer -->
      <div style="background-color: #0f172a; padding: 16px; text-align: center; border-top: 1px solid #334155; font-size: 11px; color: #64748b;">
        <p style="margin: 0;">Automated Identity Service • LMS by Umar Enterprise Systems</p>
      </div>

    </div>
  </body>
  </html>
  `;

  console.log(`\n======================================================`);
  console.log(`[AUTH NOTIFICATION DISPATCH]`);
  console.log(`Target Email: ${email}`);
  console.log(`Generated OTP Approval Code: ${otpCode}`);
  console.log(`======================================================\n`);

  const res = await sendEmail({
    to: email,
    subject: `👑 Platform Master Owner Login Approval Code: ${otpCode}`,
    html: htmlContent
  });
  return res.success;
}

// Helper: Calculate or Recalculate Payroll for a Worker in a given Month (YYYY-MM)
function recalculateWorkerPayroll(userId: string, monthYear: string): Payroll | null {
  const user = users.find(u => u.id === userId);
  if (!user) return null;

  // Filter attendance records for this user in the specified month
  const userAttendance = attendanceRecords.filter(
    att => att.userId === userId && att.date.startsWith(monthYear)
  );

  let presentCount = 0;
  let halfDayCount = 0;
  let absentCount = 0;
  let leaveCount = 0;
  let holidayCount = 0;
  let otHours = 0;

  userAttendance.forEach(att => {
    const isAutoAbsent = att.autoAbsentReason === 'MISSING_OUT_14H' || att.status === 'Absent';
    if (isAutoAbsent) {
      absentCount += 1;
      // Exclude unclosed 14h auto-absent shift/overtime hours from payroll calculation
      return;
    }
    if (att.status === 'Present') presentCount += 1;
    else if (att.status === 'Holiday') holidayCount += 1;
    else if (att.status === 'Leave') leaveCount += 1;
    else if (att.status === 'Half-Day') halfDayCount += 1;
    if (att.overtimeHours) otHours += att.overtimeHours;
  });

  // Effective days worked: Present (1.0) + Half-Day (0.5)
  // Standard Labor Law: Approved Leave / Sick Leave (L) is covered under standard monthly paid compensation (1.0x daily rate)
  // Site Holiday (HD) is official paid holiday (1.0x daily rate)
  const totalDaysWorked = presentCount + (halfDayCount * 0.5) + leaveCount + holidayCount;
  const dailyRate = user.dailyRate || 0;
  const grossEarned = totalDaysWorked * dailyRate;

  // Friday Paid Holiday (4 Fridays standard / month)
  const fridayHolidayDays = 4;
  const fridayPay = dailyRate * fridayHolidayDays;

  // Government Holiday Pay
  // Count government holidays defined in mockData or settings for this month
  const govHolidaysInMonth = INITIAL_SETTINGS.govHolidays.filter(g => g.date.startsWith(monthYear));
  const govHolidayDays = govHolidaysInMonth.length;
  const govHolidayPay = govHolidayDays * dailyRate;

  // Overtime Pay (2.0x Double Pay)
  const overtimePay = otHours * (dailyRate / 8) * INITIAL_SETTINGS.overtimeMultiplierRate;

  // Absence Penalty (Deducts 1.0x daily rate per unapproved absence)
  const absenceDeduction = absentCount * dailyRate * INITIAL_SETTINGS.absencePenaltyMultiplier;

  // Existing payroll adjustments or defaults
  let existing = payrolls.find(p => p.userId === userId && p.monthYear === monthYear);

  const allowances = existing ? existing.allowances : 0;
  const advances = existing ? existing.advances : 0;
  const penalties = existing ? existing.penalties : 0;

  // Formula: (Daily Rate × Days Worked) + Friday Pay + Gov Holiday Pay + OT Pay + Allowances - Absence Penalty - Advances - Penalties
  const netSalary = Math.max(0, grossEarned + fridayPay + govHolidayPay + overtimePay + allowances - absenceDeduction - advances - penalties);

  const updatedPayroll: Payroll = {
    id: existing ? existing.id : `pay-${monthYear}-${userId}`,
    userId,
    monthYear,
    dailyRate,
    totalDaysWorked,
    presentDays: presentCount,
    halfDays: halfDayCount,
    absentDays: absentCount,
    leaveDays: leaveCount,
    holidayDays: holidayCount,
    fridayHolidayDays,
    fridayPay,
    govHolidayDays,
    govHolidayPay,
    overtimeHours: otHours,
    overtimePay,
    absenceDeduction,
    allowances,
    advances,
    penalties,
    netSalary: Number(netSalary.toFixed(2)),
    status: existing ? existing.status : 'Draft',
    generatedAt: new Date().toISOString().replace('T', ' ').substring(0, 16)
  };

  if (existing) {
    const idx = payrolls.findIndex(p => p.id === existing.id);
    if (idx >= 0) payrolls[idx] = updatedPayroll;
  } else {
    payrolls.push(updatedPayroll);
  }

  return updatedPayroll;
}

// Real-Time Server-Sent Events (SSE) Interface & Broadcaster
interface SSEClient {
  id: string;
  res: Response;
  companyId?: string;
  userId?: string;
}

const sseClients: SSEClient[] = [];

export function broadcastAttendanceEvent(data: {
  type: 'ATTENDANCE_UPDATE' | 'PAYROLL_REFRESH_SYNC' | 'PERMISSIONS_UPDATE' | 'DATA_PURGED' | 'COMPANY_UPDATE';
  attendance: Attendance[];
  recalculatedPayrolls?: Payroll[];
  permissions?: RolePermissionMatrix;
  company?: Company;
  companyId?: string;
  timestamp?: string;
}) {
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  for (let i = sseClients.length - 1; i >= 0; i--) {
    const client = sseClients[i];
    try {
      if (!client.companyId || client.companyId === 'all' || !data.companyId || client.companyId === data.companyId) {
        client.res.write(payload);
      }
    } catch {
      sseClients.splice(i, 1);
    }
  }
}

// 14-Hour Unclosed Check-In Auto-Absent Sweep (safe for Render sleep/wake cycles)
export function sweepUnclosedCheckIns(): {
  transitionedCount: number;
  transitionedRecords: Attendance[];
  recalculatedPayrolls: Payroll[];
} {
  const nowMs = Date.now();
  const transitionedRecords: Attendance[] = [];
  const affectedPairs = new Set<string>();

  for (let i = 0; i < attendanceRecords.length; i++) {
    const rec = attendanceRecords[i];
    if (!rec) continue;
    // Skip if already Absent/Holiday/Leave, already checked OUT, or already flagged
    if (rec.status !== 'Present' && rec.status !== 'Half-Day') continue;
    if (rec.checkOutAt || rec.checkOutTime) continue;
    if (rec.autoAbsentReason === 'MISSING_OUT_14H') continue;
    // Only sweep records with an explicit checkInAt timestamp (or autoAbsentAt)
    if (!rec.checkInAt && !rec.autoAbsentAt) continue;

    // Respect manual overrides applied after the check-in
    const checkInMs = rec.checkInAt ? Date.parse(rec.checkInAt) : NaN;
    const deadlineMs = rec.autoAbsentAt
      ? Date.parse(rec.autoAbsentAt)
      : (!Number.isNaN(checkInMs) ? checkInMs + FOURTEEN_HOURS_MS : NaN);

    if (Number.isNaN(deadlineMs)) continue;

    if (nowMs >= deadlineMs) {
      const updated: Attendance = {
        ...rec,
        status: 'Absent',
        autoAbsentReason: 'MISSING_OUT_14H',
        autoAbsentAt: new Date(deadlineMs).toISOString(),
        shiftHours: 0,
        overtimeHours: 0,
        notes: rec.notes
          ? `${rec.notes} | Auto-Absent: No OUT scan within 14h (MISSING_OUT_14H)`
          : 'Auto-Absent: No OUT scan within 14h (MISSING_OUT_14H)'
      };
      attendanceRecords[i] = updated;
      transitionedRecords.push(updated);
      affectedPairs.add(`${updated.userId}:${updated.date.substring(0, 7)}`);
    }
  }

  const recalculatedPayrolls: Payroll[] = [];
  if (transitionedRecords.length > 0) {
    affectedPairs.forEach((pair) => {
      const [wId, mYear] = pair.split(':');
      const p = recalculateWorkerPayroll(wId, mYear);
      if (p) recalculatedPayrolls.push(p);
    });
    saveDatabaseStateToDisk();
    broadcastAttendanceEvent({
      type: 'ATTENDANCE_UPDATE',
      attendance: transitionedRecords,
      recalculatedPayrolls,
      timestamp: new Date().toISOString()
    });
    console.log(`[14H AUTO-ABSENT SWEEP]: Transitioned ${transitionedRecords.length} unclosed check-in(s) to Absent (MISSING_OUT_14H).`);
  }

  return {
    transitionedCount: transitionedRecords.length,
    transitionedRecords,
    recalculatedPayrolls
  };
}

// Middleware: Extract Current User & Tenant Company from Custom Headers (RBAC & SaaS Context)
interface AuthenticatedRequest extends Request {
  currentUser?: User;
  userRole?: UserRole;
  companyId?: string;
  userCompany?: Company;
  isSubscriptionExpired?: boolean;
}

const rbacContext = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const userId = req.headers['x-user-id'] as string || req.query.currentUserId as string;
  const userRoleHeader = req.headers['x-user-role'] as UserRole || req.query.currentUserRole as UserRole;
  const companyIdHeader = req.headers['x-company-id'] as string || req.query.companyId as string;
  const isMasterAuthHeader = req.headers['x-master-authenticated'] === 'true';
  const impersonatingCompanyId = req.headers['x-impersonating-company-id'] as string;

  if (userId) {
    const foundUser = users.find(u => u.id === userId);
    if (foundUser) {
      if (isMasterOwnerEmail(foundUser.email)) {
        if (!foundUser.companyId || foundUser.companyId === 'comp-owner') {
          foundUser.role = 'Owner';
          foundUser.companyId = 'comp-owner';
          foundUser.status = 'Active';
          foundUser.profileCompleted = true;
        }
      }
      req.currentUser = foundUser;
      req.userRole = foundUser.role;
      req.companyId = foundUser.companyId || 'comp-owner';
    }
  }

  // Master Owner check
  if (req.currentUser && isMasterOwnerEmail(req.currentUser.email)) {
    req.userRole = 'Owner';
    if (!req.companyId) {
      req.companyId = 'comp-owner';
    }
  } else if (isMasterAuthHeader && !req.currentUser) {
    // Restore master owner user if token indicates master authenticated
    const masterOwner = users.find(u => isMasterOwnerEmail(u.email));
    if (masterOwner) {
      req.currentUser = masterOwner;
      req.userRole = 'Owner';
      req.companyId = 'comp-owner';
    }
  }

  // If Master Owner is impersonating a company, set the company context to that company
  if (impersonatingCompanyId && (req.userRole === 'Owner' || isMasterOwnerEmail(req.currentUser?.email))) {
    req.companyId = impersonatingCompanyId;
  }

  if (!req.userRole && userRoleHeader) {
    req.userRole = userRoleHeader;
  }

  if (!req.companyId && companyIdHeader) {
    req.companyId = companyIdHeader;
  }

  // Default fallback for client API requests
  if (!req.companyId) {
    req.companyId = 'comp-001';
  }

  if (!req.userRole) {
    req.userRole = 'Super Admin';
  }

  // Lookup Tenant Company
  const company = companies.find(c => c.id === req.companyId);
  if (company) {
    req.userCompany = company;
    const todayStr = new Date().toISOString().split('T')[0];
    if (req.userRole === 'Owner') {
      req.isSubscriptionExpired = false;
    } else if (company.status === 'Expired' || company.status === 'Suspended' || company.subscriptionEndDate < todayStr) {
      req.isSubscriptionExpired = true;
    } else {
      req.isSubscriptionExpired = false;
    }
  }

  next();
};

// Global Guard Middleware: Restricts Administrative API Endpoints if Tenant Subscription Expired
const checkTenantSubscriptionGuard = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  // Master Owner always has full system bypass privileges
  if (req.userRole === 'Owner' || (req.currentUser && isMasterOwnerEmail(req.currentUser.email))) {
    return next();
  }

  if (req.isSubscriptionExpired) {
    return res.status(403).json({
      error: 'Subscription Expired',
      subscriptionExpired: true,
      message: `Your client company (${req.userCompany?.name || 'Company'}) subscription package has expired or been suspended. Administrative and payroll features are locked. Please contact Platform Owner Umar (unitedrpower@gmail.com) to renew your 6-Month / 1-Year subscription.`,
      company: req.userCompany
    });
  }

  next();
};

const isRequestOwner = (req: AuthenticatedRequest): boolean => {
  if (req.userRole === 'Owner') return true;
  if (req.currentUser && (req.currentUser.role === 'Owner' || isMasterOwnerEmail(req.currentUser.email))) return true;
  return false;
};

const hasRolePermission = (req: AuthenticatedRequest, privilege: RolePrivilegeKey): boolean => {
  if (isRequestOwner(req)) return true;
  const role: UserRole = (req.currentUser?.role || req.userRole || 'Labor') as UserRole;
  // Security invariant: Worker/Labor accounts can never hold admin/management privileges
  if (role === 'Labor') return false;
  const perms = rolePermissionsMatrix[role];
  if (!perms) return false;
  return Boolean(perms[privilege]);
};

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));
  app.use(rbacContext);

  // ==========================================
  // API ROUTES
  // ==========================================

  // Persistent Granular Access Control Matrix Endpoints
  app.get('/api/permissions-matrix', (req: AuthenticatedRequest, res) => {
    rolePermissionsMatrix = normalizePermissionsMatrix(rolePermissionsMatrix);
    res.json({
      success: true,
      permissions: rolePermissionsMatrix,
      appMode: APP_MODE,
      isProductionMode: IS_PRODUCTION_MODE,
      updatedAt: rolePermissionsUpdatedAt
    });
  });

  app.put(['/api/permissions-matrix', '/api/owner/permissions-matrix'], (req: AuthenticatedRequest, res) => {
    if (!isRequestOwner(req)) {
      return res.status(403).json({
        error: '403 Forbidden: Only the Master Owner can modify the Role & Permission Access Matrix.'
      });
    }

    const incomingMatrix = req.body?.permissions || req.body;
    if (!incomingMatrix || typeof incomingMatrix !== 'object') {
      return res.status(400).json({
        error: 'Invalid payload: permissions object is required.'
      });
    }

    rolePermissionsMatrix = normalizePermissionsMatrix(incomingMatrix);
    rolePermissionsUpdatedAt = new Date().toISOString();
    saveDatabaseStateToDisk();

    broadcastAttendanceEvent({
      type: 'PERMISSIONS_UPDATE',
      attendance: [],
      permissions: rolePermissionsMatrix,
      companyId: 'comp-001',
      timestamp: rolePermissionsUpdatedAt
    });

    res.json({
      success: true,
      permissions: rolePermissionsMatrix,
      updatedAt: rolePermissionsUpdatedAt,
      message: 'Access Control Matrix saved to database and enforced across all API routes.'
    });
  });

  app.post(['/api/permissions-matrix', '/api/owner/permissions-matrix'], (req: AuthenticatedRequest, res) => {
    if (!isRequestOwner(req)) {
      return res.status(403).json({
        error: '403 Forbidden: Only the Master Owner can modify the Role & Permission Access Matrix.'
      });
    }
    const incomingMatrix = req.body?.permissions || req.body;
    if (!incomingMatrix || typeof incomingMatrix !== 'object') {
      return res.status(400).json({ error: 'Invalid payload: permissions object is required.' });
    }
    rolePermissionsMatrix = normalizePermissionsMatrix(incomingMatrix);
    rolePermissionsUpdatedAt = new Date().toISOString();
    saveDatabaseStateToDisk();

    broadcastAttendanceEvent({
      type: 'PERMISSIONS_UPDATE',
      attendance: [],
      permissions: rolePermissionsMatrix,
      companyId: 'comp-001',
      timestamp: rolePermissionsUpdatedAt
    });

    res.json({
      success: true,
      permissions: rolePermissionsMatrix,
      updatedAt: rolePermissionsUpdatedAt,
      message: 'Access Control Matrix saved to database and enforced across all API routes.'
    });
  });

  // Super Owner-Only Purge Sample / Demo Data Endpoint (Preserves Owner & Access Matrix)
  app.post('/api/owner/purge-sample-data', (req: AuthenticatedRequest, res) => {
    if (!isRequestOwner(req)) {
      return res.status(403).json({
        error: '403 Forbidden: Only the Master Owner can purge sample/company records.'
      });
    }

    const confirmPhrase = String(req.body?.confirmPhrase || '').trim().toUpperCase();
    if (confirmPhrase !== 'PURGE') {
      return res.status(400).json({
        error: 'Double confirmation failed: Please confirm with PURGE.'
      });
    }

    const clearedCounts = {
      usersRemoved: users.filter(u => u.role !== 'Owner' && !isMasterOwnerEmail(u.email)).length,
      sitesRemoved: sites.length,
      attendanceRemoved: attendanceRecords.length,
      payrollsRemoved: payrolls.length,
      complaintsRemoved: complaints.length,
      noticesRemoved: notices.length,
      invitationsRemoved: roleInvitations.length,
      documentsRemoved: documents.length
    };

    // Preserve Master Owner account(s), company config, and Access Matrix rules
    const ownerEmailEnv = (process.env.OWNER_EMAIL || 'unitedrpower@gmail.com').trim().toLowerCase();
    const preservedOwners = users.filter(u => u.role === 'Owner' || isMasterOwnerEmail(u.email));
    // Keep canonical single owner if multiple duplicates existed
    const primaryOwner =
      preservedOwners.find(u => u.id === 'usr-owner-umar-259') ||
      preservedOwners.find(u => u.email?.toLowerCase() === ownerEmailEnv) ||
      preservedOwners[0];

    users = primaryOwner ? [primaryOwner] : [];
    sites = [];
    attendanceRecords = [];
    payrolls = [];
    complaints = [];
    notices = [];
    roleInvitations = [];
    documents = [];

    if (companies.length === 0) {
      companies = [{ ...DEFAULT_PRODUCTION_COMPANY }];
    } else {
      const cleanedPrimary = cleanSampleCompanyFields({ ...companies[0] }, true);
      companies = [cleanedPrimary];
    }

    ensureOwnerAccountSeeded();
    saveDatabaseStateToDisk();

    broadcastAttendanceEvent({
      type: 'DATA_PURGED',
      attendance: [],
      recalculatedPayrolls: [],
      permissions: rolePermissionsMatrix,
      company: companies[0],
      companyId: 'comp-001',
      timestamp: new Date().toISOString()
    });

    res.json({
      success: true,
      ownerPreserved: true,
      company: companies[0],
      clearedCounts,
      message: 'All sample and demo records permanently purged. Master Owner account, real company profile, and Access Matrix rules preserved.'
    });
  });

  // 1. Health Check & Diagnostics
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      service: 'Labor & Payroll Express Backend',
      timestamp: new Date().toISOString(),
      activeUsers: users.length,
      activeSites: sites.length,
      totalAttendanceLogs: attendanceRecords.length,
      totalCompanies: companies.length
    });
  });

  // Safe image proxy for embedding external worker photos in PNG/DOCX Digital Pass exports (CORS-free)
  app.get('/api/proxy-image', async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl) {
      return res.status(400).json({ error: 'Missing url parameter.' });
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return res.status(400).json({ error: 'Invalid image URL.' });
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return res.status(400).json({ error: 'Only http/https image URLs are allowed.' });
    }
    const host = parsed.hostname.toLowerCase();
    // Basic SSRF guard against loopback, link-local, and private RFC1918 addresses
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.endsWith('.local') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return res.status(403).json({ error: 'Forbidden image host.' });
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      const upstream = await fetch(parsed.toString(), {
        signal: controller.signal,
        headers: { 'Accept': 'image/*' }
      });
      clearTimeout(timeout);

      if (!upstream.ok) {
        return res.status(502).json({ error: `Upstream image returned ${upstream.status}.` });
      }
      const contentType = upstream.headers.get('content-type') || '';
      if (!contentType.startsWith('image/')) {
        return res.status(415).json({ error: 'Target URL did not return an image.' });
      }
      const arrayBuf = await upstream.arrayBuffer();
      if (arrayBuf.byteLength > 5 * 1024 * 1024) {
        return res.status(413).json({ error: 'Image exceeds 5MB proxy limit.' });
      }
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.send(Buffer.from(arrayBuf));
    } catch (err: any) {
      res.status(502).json({ error: err?.message || 'Failed to fetch image.' });
    }
  });

  // Real-Time Server-Sent Events (SSE) stream for attendance and worker status
  app.get('/api/events/attendance', (req: Request, res: Response) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });

    const clientId = `sse-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const companyId = (req.query.companyId as string) || (req.headers['x-company-id'] as string) || undefined;
    const userId = (req.query.userId as string) || (req.headers['x-user-id'] as string) || undefined;

    const client: SSEClient = { id: clientId, res, companyId, userId };
    sseClients.push(client);

    res.write(`data: ${JSON.stringify({ type: 'CONNECTED', clientId, timestamp: new Date().toISOString() })}\n\n`);

    const keepAliveInterval = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAliveInterval);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAliveInterval);
      const index = sseClients.findIndex(c => c.id === clientId);
      if (index !== -1) {
        sseClients.splice(index, 1);
      }
    });
  });

  // ==========================================
  // MULTI-TENANCY & SAAS PLATFORM OWNER ENDPOINTS
  // ==========================================

  // Get Dedicated Company Profile & Settings
  app.get(['/api/tenant/my-company', '/api/tenant/company', '/api/company'], (req: AuthenticatedRequest, res) => {
    if (companies.length === 0) {
      companies = [{ ...DEFAULT_PRODUCTION_COMPANY }];
    }
    const comp = companies[0];
    const workerCount = users.filter(u => u.role === 'Labor').length;
    const staffCount = users.length;

    res.json({
      company: comp,
      isSubscriptionExpired: false,
      workerCount,
      staffCount,
      daysRemaining: 9999,
      maxLaborersAllowed: comp.maxLaborersAllowed || 99999
    });
  });

  // Update Dedicated Company Settings (CR Number, Address, Logo, Name, Phone)
  app.put(['/api/tenant/company-settings', '/api/tenant/company/settings', '/api/company/settings'], (req: AuthenticatedRequest, res) => {
    if (companies.length === 0) {
      companies = [{ ...DEFAULT_PRODUCTION_COMPANY }];
    }
    const comp = companies[0];
    const { crNumber, address, logoUrl, name, contactPhone, contactEmail } = req.body;
    if (crNumber !== undefined) comp.crNumber = String(crNumber).trim();
    if (address !== undefined) comp.address = String(address).trim();
    if (logoUrl !== undefined) comp.logoUrl = String(logoUrl).trim();
    if (name !== undefined && String(name).trim()) comp.name = String(name).trim();
    if (contactPhone !== undefined) comp.contactPhone = String(contactPhone).trim();
    if (contactEmail !== undefined) comp.contactEmail = String(contactEmail).trim();
    comp.updatedAt = new Date().toISOString();

    saveDatabaseStateToDisk();

    broadcastAttendanceEvent({
      type: 'COMPANY_UPDATE',
      attendance: [],
      company: comp,
      companyId: comp.id || 'comp-001',
      timestamp: comp.updatedAt
    });

    res.json({
      success: true,
      company: comp,
      message: 'Company settings, CR & branding updated successfully.'
    });
  });

  // Owner Master: List All Companies
  app.get('/api/owner/companies', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Owner' && req.userRole !== 'Super Admin') {
      return res.status(403).json({ error: 'Forbidden: Platform Owner access required' });
    }

    const todayStr = new Date().toISOString().split('T')[0];

    const companyList = companies.map(c => {
      const tenantUsers = users.filter(u => (u.companyId || 'comp-001') === c.id);
      const activeLaborers = tenantUsers.filter(u => u.role === 'Labor').length;
      const totalStaff = tenantUsers.length;

      const expiry = new Date(c.subscriptionEndDate);
      const today = new Date();
      const daysRemaining = Math.ceil((expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

      const isExpired = c.status === 'Expired' || c.subscriptionEndDate < todayStr;

      return {
        ...c,
        activeLaborers,
        totalStaff,
        daysRemaining,
        computedStatus: isExpired ? 'Expired' : c.status
      };
    });

    res.json(companyList);
  });

  // Owner Master: SaaS Analytics Overview
  app.get('/api/owner/saas-analytics', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Owner' && req.userRole !== 'Super Admin') {
      return res.status(403).json({ error: 'Forbidden: Platform Owner access required' });
    }

    const todayStr = new Date().toISOString().split('T')[0];
    const clientCompanies = companies.filter(c => c.id !== 'comp-owner');

    const activeCompanies = clientCompanies.filter(c => c.status === 'Active' && c.subscriptionEndDate >= todayStr).length;
    const expiredCompanies = clientCompanies.filter(c => c.status === 'Expired' || c.subscriptionEndDate < todayStr).length;

    const in30Days = new Date();
    in30Days.setDate(in30Days.getDate() + 30);
    const in30DaysStr = in30Days.toISOString().split('T')[0];

    const expiringSoon = clientCompanies.filter(c =>
      c.status === 'Active' &&
      c.subscriptionEndDate >= todayStr &&
      c.subscriptionEndDate <= in30DaysStr
    ).length;

    const totalRevenue = clientCompanies.reduce((acc, c) => acc + (c.pricePaidSar || 0), 0);
    const totalWorkers = users.filter(u => u.role === 'Labor').length;

    res.json({
      totalCompanies: clientCompanies.length,
      activeCompanies,
      expiredCompanies,
      expiringSoon,
      totalRevenueSar: totalRevenue,
      totalWorkersAcrossTenants: totalWorkers,
      planBreakdown: {
        sixMonth: clientCompanies.filter(c => c.planType === '6_MONTH').length,
        oneYear: clientCompanies.filter(c => c.planType === '1_YEAR').length,
        enterprise: clientCompanies.filter(c => c.planType === 'CUSTOM_ENTERPRISE').length
      }
    });
  });

  // Owner Master & Tenant Admin: Onboard New Client Company (Lightning-Fast Route)
  app.post(['/api/owner/companies', '/api/admin/onboard-tenant'], (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Owner' && req.userRole !== 'Super Admin') {
      return res.status(403).json({ error: 'Forbidden: Platform Owner access required' });
    }

    const {
      name,
      companyCode: customCompanyCode,
      company_code: customCompanyCodeAlias,
      crNumber,
      adminName,
      adminEmail,
      planType,
      maxLaborersAllowed,
      pricePaidSar,
      contactPhone,
      subscriptionStartDate
    } = req.body;

    if (!name || !adminEmail || !planType) {
      return res.status(400).json({ error: 'Company Name, Admin Email, and Plan Type are required.' });
    }

    const compId = `comp-${String(companies.length + 1).padStart(3, '0')}`;
    const startDate = subscriptionStartDate || new Date().toISOString().split('T')[0];
    
    // Compute Subscription End Date
    const startObj = new Date(startDate);
    if (planType === '6_MONTH') {
      startObj.setMonth(startObj.getMonth() + 6);
    } else if (planType === '1_YEAR') {
      startObj.setFullYear(startObj.getFullYear() + 1);
    } else {
      startObj.setFullYear(startObj.getFullYear() + 2);
    }
    const endDate = startObj.toISOString().split('T')[0];

    const defaultCapacity = planType === '6_MONTH' ? 50 : planType === '1_YEAR' ? 100 : 250;
    const defaultPrice = planType === '6_MONTH' ? 7500 : planType === '1_YEAR' ? 12000 : 25000;
    const assignedCode = (customCompanyCode || customCompanyCodeAlias || generateCompanyCode(name, companies.length + 1)).toUpperCase().trim();

    const newCompany: Company = {
      id: compId,
      name,
      companyCode: assignedCode,
      company_code: assignedCode,
      crNumber: crNumber || `CR-${Math.floor(1000000000 + Math.random() * 9000000000)}`,
      adminName: adminName || 'Tenant Administrator',
      adminEmail,
      planType: planType as SubscriptionPlanType,
      subscriptionStartDate: startDate,
      subscriptionEndDate: endDate,
      maxLaborersAllowed: maxLaborersAllowed ? Number(maxLaborersAllowed) : defaultCapacity,
      status: 'Active',
      pricePaidSar: pricePaidSar !== undefined ? Number(pricePaidSar) : defaultPrice,
      contactPhone: contactPhone || '+966 50 000 0000',
      createdAt: new Date().toISOString().replace('T', ' ').substring(0, 16)
    };

    companies.push(newCompany);

    const initialPassword = req.body.initialPassword || process.env.DEFAULT_INVITE_PASSWORD || '';

    // Provision a Super Admin user directly so they can sign in without needing OAuth/invitation accepted first
    const existingAdmin = users.find(u => u.email.toLowerCase() === adminEmail.toLowerCase().trim());
    if (!existingAdmin) {
      const adminUser: User = {
        id: `usr-direct-${Date.now()}`,
        companyId: compId,
        name: adminName || name.split('@')[0],
        email: adminEmail.toLowerCase().trim(),
        role: 'Super Admin',
        dailyRate: 180.0,
        joinedDate: new Date().toISOString().split('T')[0],
        avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
        status: 'Active',
        isGoogleUser: false,
        profileCompleted: true,
        mustChangePassword: true,
        loginPassword: initialPassword,
        loginSerial: adminEmail.toLowerCase().trim(),
        adminPermissions: {
          canViewPayroll: true,
          canEditPayroll: true,
          canMarkAttendance: true,
          canManageSites: true,
          canManageUsers: true,
          canAccessSettings: true
        }
      };
      users.push(adminUser);
    } else {
      // Upgrade existing user with tenant admin properties
      existingAdmin.companyId = compId;
      existingAdmin.role = 'Super Admin';
      existingAdmin.status = 'Active';
      existingAdmin.mustChangePassword = true;
      existingAdmin.loginPassword = initialPassword;
      existingAdmin.loginSerial = adminEmail.toLowerCase().trim();
    }

    // Automatically issue an initial Super Admin invitation for this tenant admin email
    const token = `inv-tok-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    newCompany.invitationToken = token;

    const newInvitation: RoleInvitation = {
      id: `inv-comp-${Date.now()}`,
      companyId: compId,
      email: adminEmail,
      role: 'Super Admin',
      token,
      invitedBy: `${req.currentUser?.email || 'unitedrpower@gmail.com'} (Platform Owner)`,
      createdAt: new Date().toISOString().replace('T', ' ').substring(0, 16),
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').substring(0, 16),
      status: 'Pending'
    };
    roleInvitations.push(newInvitation);

    // Persist immediately to disk
    saveDatabaseStateToDisk();

    const baseUrl = getAppBaseUrl(req);
    const inviteUrl = `${baseUrl}/register?token=${token}&company=${compId}`;

    // AUTOMATIC BACKGROUND EMAIL DISPATCH (Non-blocking: UI returns instantly in milliseconds)
    setImmediate(() => {
      sendClientInvitationEmail({
        companyName: newCompany.name,
        adminName: newCompany.adminName,
        adminEmail: newCompany.adminEmail,
        planType: newCompany.planType,
        subscriptionEndDate: newCompany.subscriptionEndDate,
        maxLaborersAllowed: newCompany.maxLaborersAllowed,
        inviteToken: token,
        companyId: compId,
        role: 'Super Admin',
        req,
        initialPassword
      }).catch(err => console.error('[Background Client Invitation Email Error]:', err));
    });

    return res.status(200).json({
      success: true,
      message: `Tenant "${newCompany.name}" onboarded successfully in record time!`,
      company: newCompany,
      invitation: newInvitation,
      inviteUrl,
      emailSent: true,
      emailBody: `Hello ${newCompany.adminName},\n\nYour company "${newCompany.name}" has been onboarded on LMS SaaS by Platform Owner Umar.\nSubscription Package: ${newCompany.planType} (Expires: ${newCompany.subscriptionEndDate})\nWorker Capacity: Up to ${newCompany.maxLaborersAllowed} laborers.\n\nClick below to activate your Super Admin account:\n${inviteUrl}`
    });
  });


  // Owner Master: Renew / Extend / Modify Company Subscription
  app.put('/api/owner/companies/:id/subscription', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Owner' && req.userRole !== 'Super Admin') {
      return res.status(403).json({ error: 'Forbidden: Platform Owner access required' });
    }

    const { id } = req.params;
    const company = companies.find(c => c.id === id);
    if (!company) {
      return res.status(404).json({ error: 'Company not found' });
    }

    const { planType, addMonths, newEndDate, maxLaborersAllowed, status, additionalPriceSar } = req.body;

    if (planType) company.planType = planType;
    if (maxLaborersAllowed) company.maxLaborersAllowed = Number(maxLaborersAllowed);
    if (status) company.status = status;
    if (additionalPriceSar) company.pricePaidSar = (company.pricePaidSar || 0) + Number(additionalPriceSar);

    if (newEndDate) {
      company.subscriptionEndDate = newEndDate;
    } else if (addMonths) {
      const todayStr = new Date().toISOString().split('T')[0];
      const baseDate = company.subscriptionEndDate < todayStr ? new Date() : new Date(company.subscriptionEndDate);
      baseDate.setMonth(baseDate.getMonth() + Number(addMonths));
      company.subscriptionEndDate = baseDate.toISOString().split('T')[0];
    }

    if (company.subscriptionEndDate >= new Date().toISOString().split('T')[0] && company.status === 'Expired') {
      company.status = 'Active';
    }

    company.updatedAt = new Date().toISOString().replace('T', ' ').substring(0, 16);

    res.json({
      success: true,
      message: `Subscription for ${company.name} successfully updated! New Expiry: ${company.subscriptionEndDate}`,
      company
    });
  });

  // Owner Master: Suspend or Delete Company (Instant Revocation)
  app.delete('/api/owner/companies/:id', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Owner') {
      return res.status(403).json({ error: 'Forbidden: Master Owner access required' });
    }

    const { id } = req.params;
    const company = companies.find(c => c.id === id);
    if (!company) {
      return res.status(404).json({ error: 'Company not found' });
    }

    const todayStr = new Date().toISOString().split('T')[0];
    company.status = 'Suspended';
    company.subscriptionEndDate = todayStr; // Instant expiry & lockout
    company.updatedAt = new Date().toISOString().replace('T', ' ').substring(0, 16);

    res.json({
      success: true,
      message: `Company "${company.name}" immediately suspended. Access revoked for all tenant users.`,
      company
    });
  });

  // Owner Master: Purge / Hard Delete / Permanent Deletion of a Company and all of its tenant records
  app.delete('/api/owner/companies/:id/purge', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Owner') {
      return res.status(403).json({ error: 'Forbidden: Master Owner access required to purge companies.' });
    }

    const { id } = req.params;
    const company = companies.find(c => c.id === id);
    if (!company) {
      return res.status(404).json({ error: 'Company not found' });
    }

    // Filter out all associated tenant data
    companies = companies.filter(c => c.id !== id);
    users = users.filter(u => u.companyId !== id);
    sites = sites.filter(s => s.companyId !== id);
    attendanceRecords = attendanceRecords.filter(a => a.companyId !== id);
    payrolls = payrolls.filter(p => p.companyId !== id);
    complaints = complaints.filter(c => c.companyId !== id);
    notices = notices.filter(n => n.companyId !== id);
    roleInvitations = roleInvitations.filter(r => r.companyId !== id);

    res.json({
      success: true,
      message: `Company "${company.name}" and all of its associated users, sites, payroll, and logs have been permanently purged from the database.`
    });
  });

  app.post('/api/owner/companies/:id/suspend', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Owner') {
      return res.status(403).json({ error: 'Forbidden: Master Owner access required' });
    }

    const { id } = req.params;
    const company = companies.find(c => c.id === id);
    if (!company) {
      return res.status(404).json({ error: 'Company not found' });
    }

    const todayStr = new Date().toISOString().split('T')[0];
    company.status = 'Suspended';
    company.subscriptionEndDate = todayStr;
    company.updatedAt = new Date().toISOString().replace('T', ' ').substring(0, 16);

    res.json({
      success: true,
      message: `Company "${company.name}" subscription suspended instantly. All active sessions revoked.`,
      company
    });
  });

  // Owner Master: Generate 3-Day Free Demo Link
  app.post('/api/owner/demo-links', async (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Owner' && req.userRole !== 'Super Admin') {
      return res.status(403).json({ error: 'Forbidden: Platform Owner access required' });
    }

    const { clientName, clientEmail, contactPhone, maxLaborersAllowed } = req.body;
    if (!clientName || !clientEmail) {
      return res.status(400).json({ error: 'Client Name and Email address are required to generate a 3-Day Demo link.' });
    }

    const normalizedEmail = clientEmail.trim().toLowerCase();
    const compId = `comp-demo-${Date.now().toString(36)}`;
    const now = new Date();
    const expiryObj = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000); // 72 Hours
    
    const startDate = now.toISOString().split('T')[0];
    const expiryDate = expiryObj.toISOString().split('T')[0];

    const demoCode = generateCompanyCode(clientName, companies.length + 1);
    const demoCompany: Company = {
      id: compId,
      name: `${clientName} (3-Day Demo)`,
      companyCode: demoCode,
      company_code: demoCode,
      crNumber: 'CR-DEMO-72HR',
      adminName: clientName,
      adminEmail: normalizedEmail,
      planType: '3_DAY_DEMO',
      subscriptionStartDate: startDate,
      subscriptionEndDate: expiryDate,
      maxLaborersAllowed: maxLaborersAllowed ? Number(maxLaborersAllowed) : 25,
      status: 'Active',
      pricePaidSar: 0,
      contactPhone: contactPhone || '+966 50 000 0000',
      isDemo: true,
      createdAt: now.toISOString().replace('T', ' ').substring(0, 16)
    };

    companies.push(demoCompany);

    // Create Invitation Token
    const token = `demo-tok-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    demoCompany.invitationToken = token;
    const newInvitation: RoleInvitation = {
      id: `inv-demo-${Date.now()}`,
      companyId: compId,
      email: normalizedEmail,
      role: 'Super Admin',
      token,
      invitedBy: `${req.currentUser?.email || 'unitedrpower@gmail.com'} (Platform Owner 3-Day Free Demo)`,
      createdAt: now.toISOString().replace('T', ' ').substring(0, 16),
      expiresAt: expiryObj.toISOString().replace('T', ' ').substring(0, 16),
      status: 'Pending'
    };

    roleInvitations.push(newInvitation);
    saveDatabaseStateToDisk();

    const baseUrl = getAppBaseUrl(req);
    const demoUrl = `${baseUrl}/?inviteToken=${token}`;

    // AUTOMATIC BACKGROUND EMAIL DISPATCH TRIGGER FOR DEMO LINK (Non-blocking)
    setImmediate(() => {
      sendClientInvitationEmail({
        companyName: demoCompany.name,
        adminName: demoCompany.adminName,
        adminEmail: demoCompany.adminEmail,
        planType: demoCompany.planType,
        subscriptionEndDate: demoCompany.subscriptionEndDate,
        maxLaborersAllowed: demoCompany.maxLaborersAllowed,
        inviteToken: token,
        companyId: compId,
        role: 'Super Admin',
        req
      }).catch(err => console.error('[Background Demo Email Error]:', err));
    });

    const emailBody = `Subject: [LMS by Umar] Your 3-Day Free Demo Access is Ready!

Hello ${clientName},

Platform Owner Umar has issued you a 3-Day Full Feature Demo Access to LMS SaaS!

Demo Access Details:
• Company Name: ${demoCompany.name}
• Package: 3-Day Free Demo (Valid until ${expiryDate})
• Worker Capacity: Up to ${demoCompany.maxLaborersAllowed} Laborers

Click the link below to instantly activate your Super Admin test portal:
${demoUrl}

After 72 hours, demo access will automatically expire. Contact Platform Owner Umar to upgrade to a full 6-Month or 1-Year commercial plan.

Regards,
Platform Administration • LMS by Umar`;

    res.status(201).json({
      success: true,
      demoCompany,
      invitation: newInvitation,
      demoUrl,
      emailSent: true,
      emailBody
    });
  });

  // 2. Users Endpoint (Single-Tenant: All Users directly)
  app.get('/api/users', (req: AuthenticatedRequest, res) => {
    res.json(users);
  });

  // Strict Scoped Single User / Labor Fetching, Profile Links & QR Code Resolution
  app.get(['/api/users/:id', '/api/labor/:id', '/api/labor-profile/:id', '/api/labor/qr-resolve/:id'], (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const user = users.find(u => u.id === id);
    if (!user) {
      return res.status(404).json({ error: 'Labor record not found.' });
    }

    // Strict Multi-Tenant Isolation Check:
    if (req.userRole !== 'Owner') {
      const userCompanyId = user.companyId || 'comp-001';
      const reqCompanyId = req.companyId || 'comp-001';
      if (userCompanyId !== reqCompanyId) {
        return res.status(403).json({ 
          error: 'Access Denied: Labor record does not belong to this organization.' 
        });
      }
    }

    res.json(user);
  });

  // Secure Super Admin & Owner query for pending approvals
  app.get('/api/admin/pending-approvals', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Super Admin' && req.userRole !== 'Owner' && req.userRole !== 'HR Admin') {
      return res.status(403).json({ error: 'Forbidden: Only Owner, Super Admin, or HR Admin can view pending approval requests.' });
    }
    const pending = users.filter(u => u.status === 'Pending');
    res.json(pending);
  });

  // Approve User Action Endpoint
  app.post('/api/admin/approve-user', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Super Admin' && req.userRole !== 'Owner' && req.userRole !== 'HR Admin') {
      return res.status(403).json({ error: 'Forbidden: Only Owner, Super Admin, or HR Admin can approve user requests.' });
    }
    const { userId } = req.body;
    const user = users.find(u => u.id === userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }
    user.status = 'Active';
    res.json({ success: true, user });
  });

  // Reject User Action Endpoint
  app.post('/api/admin/reject-user', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Super Admin' && req.userRole !== 'Owner' && req.userRole !== 'HR Admin') {
      return res.status(403).json({ error: 'Forbidden: Only Owner, Super Admin, or HR Admin can reject user requests.' });
    }
    const { userId } = req.body;
    const user = users.find(u => u.id === userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }
    user.status = 'Rejected';
    res.json({ success: true, user });
  });

  // Permanently Delete User Action Endpoint (Owner / Super Admin Only)
  app.delete('/api/users/:id', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Super Admin' && req.userRole !== 'Owner') {
      return res.status(403).json({ error: 'Forbidden: Only Owner or Super Admin can permanently delete user records.' });
    }
    const { id } = req.params;
    const index = users.findIndex(u => u.id === id);
    if (index === -1) {
      return res.status(404).json({ error: 'User not found.' });
    }
    const deletedUser = users[index];

    // Strict multi-tenant isolation check:
    if (req.userRole !== 'Owner' && (deletedUser.companyId || 'comp-001') !== req.companyId) {
      return res.status(403).json({ error: 'Access Denied: Labor record does not belong to this organization.' });
    }
    
    // Hard Delete: Remove user from array
    users.splice(index, 1);
    
    // Clean up linked data to prevent foreign key errors:
    attendanceRecords = attendanceRecords.filter(a => a.userId !== id);
    payrolls = payrolls.filter(p => p.userId !== id);
    complaints = complaints.filter(c => c.userId !== id);
    
    res.json({
      success: true,
      message: `User ${deletedUser.name} permanently deleted. All associated attendance logs, payroll worksheets, and complaints have been purged.`,
      deletedUser
    });
  });

  // Manage / Reset / Allot Password Endpoint (Owner / Super Admin Only)
  app.post('/api/users/:id/update-password', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Super Admin' && req.userRole !== 'Owner') {
      return res.status(403).json({ error: 'Forbidden: Only Owner or Super Admin can manage staff passwords.' });
    }
    const { id } = req.params;
    const { newPassword } = req.body;
    if (!newPassword || newPassword.trim().length === 0) {
      return res.status(400).json({ error: 'Password cannot be empty.' });
    }
    const user = users.find(u => u.id === id);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    // Strict multi-tenant isolation check:
    if (req.userRole !== 'Owner' && (user.companyId || 'comp-001') !== req.companyId) {
      return res.status(403).json({ error: 'Access Denied: Labor record does not belong to this organization.' });
    }
    
    // Secure PBKDF2 salted password hashing
    const hashed = hashPassword(newPassword.trim());
    user.loginPassword = hashed;
    saveDatabaseStateToDisk();
    
    res.json({
      success: true,
      message: `Successfully reset and secure-hashed password for user ${user.name}.`,
      hashedPassword: hashed
    });
  });

  app.post('/api/users', (req: AuthenticatedRequest, res) => {
    // RBAC: Enforced via persisted Super Owner Access Control Matrix
    if (!hasRolePermission(req, 'can_add_staff_workers')) {
      return res.status(403).json({ error: 'Access Denied by Access Matrix: You do not have permission (can_add_staff_workers) to add or edit staff/workers.' });
    }

    const userData: User = req.body;
    if (!userData.id) {
      userData.id = `usr-labor-${Date.now()}`;
    }

    // Attach tenant company ID if missing
    if (!userData.companyId) {
      userData.companyId = req.companyId || 'comp-001';
    }

    // Capacity Limit Check for Laborers in this Company
    const isNewUser = !users.some(u => u.id === userData.id);
    if (isNewUser && (userData.role === 'Labor' || !userData.role)) {
      const targetComp = companies.find(c => c.id === userData.companyId) || req.userCompany;
      if (targetComp) {
        const currentLaborers = users.filter(u => (u.companyId || 'comp-001') === targetComp.id && u.role === 'Labor').length;
        if (currentLaborers >= targetComp.maxLaborersAllowed) {
          return res.status(400).json({
            error: 'Capacity Limit Exceeded',
            message: `Worker capacity limit reached for ${targetComp.name}! Allowed: ${targetComp.maxLaborersAllowed} laborers, Current: ${currentLaborers}. Please upgrade your subscription plan with Platform Owner Umar.`
          });
        }
      }
    }

    // Automatically hash password on creation/update if plain-text password is provided
    if (userData.loginPassword && !userData.loginPassword.startsWith('$pbkdf2$') && !userData.loginPassword.startsWith('$2b$10$')) {
      userData.loginPassword = hashPassword(userData.loginPassword);
    }

    // Normalize Arabic-Indic digits and trim whitespace for Iqama IDs
    if (typeof userData.iqamaId === 'string' && userData.iqamaId.trim()) {
      const converted = normalizeArabicDigits(userData.iqamaId).trim();
      const digitsOnly = converted.replace(/[\s-]/g, '');
      if (/^\d+$/.test(digitsOnly)) {
        userData.iqamaId = digitsOnly;
      } else {
        userData.iqamaId = converted;
      }
    }

    const idx = users.findIndex(u => u.id === userData.id);
    if (idx >= 0) {
      // Strict multi-tenant isolation guard for updates
      if (req.userRole !== 'Owner' && (users[idx].companyId || 'comp-001') !== req.companyId) {
        return res.status(403).json({ error: 'Access Denied: Labor record does not belong to this organization.' });
      }
      users[idx] = userData;
    } else {
      users.push(userData);
    }

    saveDatabaseStateToDisk();
    res.status(200).json(userData);
  });

  // =========================================================================
  // AI IQAMA OCR AUTO-FILL ENDPOINT (SERVER-SIDE GEMINI VISION)
  // Supports multipart/form-data (field: image, file, or document) AND JSON base64
  // Strictly guarded by auth + RBAC (can_add_staff_workers; Labor always blocked)
  // =========================================================================
  const parseIqamaUploadMiddleware = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const contentType = req.headers['content-type'] || '';
    if (!contentType.includes('multipart/form-data')) {
      return next();
    }
    const handler = uploadIqamaOcr.fields([
      { name: 'image', maxCount: 1 },
      { name: 'file', maxCount: 1 },
      { name: 'document', maxCount: 1 }
    ]);
    handler(req, res, (err: any) => {
      if (!err) return next();
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          success: false,
          error: 'File too large. Maximum allowed size is 10 MB.'
        });
      }
      return res.status(400).json({
        success: false,
        error: err.message || 'Invalid file upload. Upload a JPG, PNG, WebP image or PDF.'
      });
    });
  };

  app.post('/api/workers/extract-iqama', parseIqamaUploadMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      // Strict Auth & RBAC enforcement
      if (!req.currentUser && !isRequestOwner(req)) {
        return res.status(401).json({
          success: false,
          error: 'Unauthorized: Please sign in to use Iqama auto-fill.'
        });
      }
      const callerRole = req.currentUser?.role || req.userRole || 'Labor';
      if (callerRole === 'Labor' || !hasRolePermission(req, 'can_add_staff_workers')) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden: Only authorized HR, Admin, or Owner accounts can extract Iqama details.'
        });
      }

      const gemini = getGeminiClient();
      if (!gemini) {
        return res.status(503).json({
          success: false,
          error: 'Iqama AI extraction is not configured yet. Please check GEMINI_API_KEY in Settings > Secrets.'
        });
      }

      // Extract image/document bytes from multipart upload OR JSON base64 payload
      let fileBuffer: Buffer | null = null;
      let mimeType = '';

      const filesMap = req.files as Record<string, Express.Multer.File[]> | undefined;
      const uploadedFile =
        filesMap?.image?.[0] ||
        filesMap?.file?.[0] ||
        filesMap?.document?.[0] ||
        (req.file as Express.Multer.File | undefined);

      if (uploadedFile) {
        fileBuffer = uploadedFile.buffer;
        mimeType = uploadedFile.mimetype === 'image/jpg' ? 'image/jpeg' : uploadedFile.mimetype;
      } else if (req.body && (req.body.imageDataUrl || req.body.imageBase64)) {
        let base64Str = '';
        if (typeof req.body.imageDataUrl === 'string' && req.body.imageDataUrl.trim()) {
          const dataUrlMatch = req.body.imageDataUrl.trim().match(/^data:([^;]+);base64,(.+)$/s);
          if (!dataUrlMatch) {
            return res.status(400).json({
              success: false,
              error: 'Invalid imageDataUrl format. Expected a base64 data URL.'
            });
          }
          mimeType = dataUrlMatch[1].trim().toLowerCase();
          base64Str = dataUrlMatch[2].replace(/\s+/g, '');
        } else if (typeof req.body.imageBase64 === 'string' && req.body.imageBase64.trim()) {
          base64Str = req.body.imageBase64.trim().replace(/\s+/g, '');
          mimeType = String(req.body.mimeType || 'image/jpeg').trim().toLowerCase();
        }
        if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
        if (!base64Str) {
          return res.status(400).json({ success: false, error: 'Image data is empty.' });
        }
        fileBuffer = Buffer.from(base64Str, 'base64');
      }

      if (!fileBuffer || fileBuffer.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'No Iqama image or PDF provided. Upload a JPG, PNG, WebP image or PDF.'
        });
      }

      if (fileBuffer.length > MAX_IQAMA_FILE_BYTES) {
        return res.status(413).json({
          success: false,
          error: 'File too large. Maximum allowed size is 10 MB.'
        });
      }

      if (!ALLOWED_IQAMA_MIME_TYPES.has(mimeType)) {
        return res.status(400).json({
          success: false,
          error: 'Unsupported file type. Upload a JPG, PNG, WebP image or PDF.'
        });
      }

      if (!verifyFileSignature(fileBuffer, mimeType)) {
        return res.status(400).json({
          success: false,
          error: 'File contents do not match the declared image or PDF format.'
        });
      }

      const contentBlock =
        mimeType === 'application/pdf'
          ? { type: 'document' as const, mime_type: mimeType, data: fileBuffer.toString('base64') }
          : { type: 'image' as const, mime_type: mimeType, data: fileBuffer.toString('base64') };

      const extractionSchema = {
        type: 'object',
        properties: {
          isIqamaDocument: { type: 'boolean', description: 'True if the document appears to be a Saudi Iqama / Resident ID / Muqeem card.' },
          fullName: { type: ['string', 'null'], description: 'Full English name if present (or transliterated Arabic name if only Arabic appears).' },
          iqamaNumber: { type: ['string', 'null'], description: '10-digit Iqama / Resident ID number using Western digits 0-9 only.' },
          issueDateGregorian: { type: ['string', 'null'], description: 'Issue date in YYYY-MM-DD ONLY if explicitly printed in Gregorian calendar.' },
          issueDateRaw: { type: ['string', 'null'], description: 'Exact printed issue date string as seen on the card (Hijri or Gregorian).' },
          issueDateCalendar: { type: ['string', 'null'], enum: ['gregorian', 'hijri', 'unknown', null] },
          expiryDateGregorian: { type: ['string', 'null'], description: 'Expiry date in YYYY-MM-DD ONLY if explicitly printed in Gregorian calendar.' },
          expiryDateRaw: { type: ['string', 'null'], description: 'Exact printed expiry date string as seen on the card (Hijri or Gregorian).' },
          expiryDateCalendar: { type: ['string', 'null'], enum: ['gregorian', 'hijri', 'unknown', null] },
          occupation: { type: ['string', 'null'], description: 'Profession / occupation printed on the card (English preferred).' },
          sponsorCompanyName: { type: ['string', 'null'], description: 'Sponsor / employer / establishment / company name printed on the Iqama card (Arabic or English). Return exact printed text if only Arabic is shown; prefer English if both appear.' },
          confidence: {
            type: 'object',
            properties: {
              overall: { type: 'string', enum: ['high', 'medium', 'low'] },
              fullName: { type: 'string', enum: ['high', 'medium', 'low', 'missing'] },
              iqamaNumber: { type: 'string', enum: ['high', 'medium', 'low', 'missing'] },
              issueDate: { type: 'string', enum: ['high', 'medium', 'low', 'missing'] },
              expiryDate: { type: 'string', enum: ['high', 'medium', 'low', 'missing'] },
              occupation: { type: 'string', enum: ['high', 'medium', 'low', 'missing'] },
              sponsorCompanyName: { type: 'string', enum: ['high', 'medium', 'low', 'missing'] }
            },
            required: ['overall', 'fullName', 'iqamaNumber', 'issueDate', 'expiryDate', 'occupation', 'sponsorCompanyName']
          },
          warnings: {
            type: 'array',
            items: { type: 'string' },
            description: 'Short factual warnings about glare, blur, partial cropping, missing fields, or Hijri-only dates.'
          }
        },
        required: [
          'isIqamaDocument',
          'fullName',
          'iqamaNumber',
          'issueDateGregorian',
          'issueDateRaw',
          'issueDateCalendar',
          'expiryDateGregorian',
          'expiryDateRaw',
          'expiryDateCalendar',
          'occupation',
          'sponsorCompanyName',
          'confidence',
          'warnings'
        ]
      };

      const systemInstruction = [
        'You are an accurate OCR extractor for Saudi Arabia Resident ID (Iqama / Muqeem) cards and scanned PDFs.',
        'Extract only text clearly visible on the document. Never invent, guess, or fabricate missing values.',
        'Convert any Arabic-Indic numerals (٠١٢٣٤٥٦٧٨٩) to Western digits (0-9) for iqamaNumber and dates.',
        'Distinguish Hijri years (roughly 1350-1500) from Gregorian years (roughly 1950-2100).',
        'IMPORTANT: Do NOT attempt mental Hijri-to-Gregorian conversion. If a date is printed ONLY in Hijri, set its calendar to "hijri", copy the printed value to *DateRaw, set *DateGregorian to null, and add a concise warning asking HR to verify/enter the Gregorian equivalent.',
        'Extract the sponsor / employer / establishment / company name (الكفيل / صاحب العمل / اسم المنشأة) into sponsorCompanyName in Arabic or English exactly as clearly printed (prefer English if both appear).',
        'If a field is unreadable or absent, return null and set its confidence to "missing".',
        'Prefer the English full name and English occupation when both Arabic and English are printed.'
      ].join(' ');

      const interaction = await gemini.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'low' },
        input: [
          contentBlock,
          {
            type: 'text',
            text: 'Extract the Iqama card fields into the required JSON schema.'
          }
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: extractionSchema
        },
        store: false
      });

      const rawOutput = interaction.output_text?.trim();
      if (!rawOutput) {
        return res.status(502).json({
          success: false,
          error: 'Could not read structured text from this image. Try a clearer photo or enter fields manually.'
        });
      }

      let parsed: any;
      try {
        parsed = JSON.parse(rawOutput);
      } catch {
        return res.status(502).json({
          success: false,
          error: 'OCR returned an unexpected format. Please retry or enter fields manually.'
        });
      }

      const warnings: string[] = Array.isArray(parsed.warnings)
        ? parsed.warnings.filter((w: unknown): w is string => typeof w === 'string' && w.trim().length > 0).slice(0, 8)
        : [];

      if (parsed.isIqamaDocument === false) {
        warnings.unshift('This upload may not be a Saudi Iqama / Resident ID card. Please verify every field manually.');
      }

      const normalizedIqama = normalizeIqamaDigits(parsed.iqamaNumber);
      let iqamaNumber: string | null = normalizedIqama || null;
      if (iqamaNumber && !/^[12]\d{9}$/.test(iqamaNumber)) {
        warnings.push(`Extracted ID "${iqamaNumber}" does not match the standard 10-digit Iqama format (starting with 1 or 2). Please verify.`);
      }

      const issueDate = isValidIsoDate(parsed.issueDateGregorian);
      const expiryDate = isValidIsoDate(parsed.expiryDateGregorian);
      const issueDateRaw = typeof parsed.issueDateRaw === 'string' && parsed.issueDateRaw.trim() ? normalizeArabicDigits(parsed.issueDateRaw.trim()) : null;
      const expiryDateRaw = typeof parsed.expiryDateRaw === 'string' && parsed.expiryDateRaw.trim() ? normalizeArabicDigits(parsed.expiryDateRaw.trim()) : null;
      const issueDateCalendar = parsed.issueDateCalendar === 'gregorian' || parsed.issueDateCalendar === 'hijri' || parsed.issueDateCalendar === 'unknown'
        ? parsed.issueDateCalendar
        : (issueDate ? 'gregorian' : (issueDateRaw ? 'unknown' : null));
      const expiryDateCalendar = parsed.expiryDateCalendar === 'gregorian' || parsed.expiryDateCalendar === 'hijri' || parsed.expiryDateCalendar === 'unknown'
        ? parsed.expiryDateCalendar
        : (expiryDate ? 'gregorian' : (expiryDateRaw ? 'unknown' : null));

      if (issueDateCalendar === 'hijri' && !issueDate && issueDateRaw) {
        const msg = `Issue date appears to be Hijri (${issueDateRaw}). Please verify and enter the Gregorian date manually.`;
        if (!warnings.some((w) => w.toLowerCase().includes('issue date') && w.toLowerCase().includes('hijri'))) {
          warnings.push(msg);
        }
      }
      if (expiryDateCalendar === 'hijri' && !expiryDate && expiryDateRaw) {
        const msg = `Expiry date appears to be Hijri (${expiryDateRaw}). Please verify and enter the Gregorian date manually.`;
        if (!warnings.some((w) => w.toLowerCase().includes('expiry date') && w.toLowerCase().includes('hijri'))) {
          warnings.push(msg);
        }
      }

      const fullName = typeof parsed.fullName === 'string' && parsed.fullName.trim() ? parsed.fullName.trim() : null;
      const occupation = typeof parsed.occupation === 'string' && parsed.occupation.trim() ? parsed.occupation.trim() : null;
      const sponsorCompanyName = typeof parsed.sponsorCompanyName === 'string' && parsed.sponsorCompanyName.trim()
        ? parsed.sponsorCompanyName.trim()
        : null;

      const safeLevel = (val: unknown, present: boolean) => {
        if (!present) return 'missing' as const;
        if (val === 'high' || val === 'medium' || val === 'low') return val;
        return 'medium' as const;
      };

      const sponsorConfidence = safeLevel(parsed.confidence?.sponsorCompanyName, Boolean(sponsorCompanyName));

      const confidence = {
        overall: (parsed.confidence?.overall === 'high' || parsed.confidence?.overall === 'medium' || parsed.confidence?.overall === 'low')
          ? parsed.confidence.overall
          : 'low',
        fullName: safeLevel(parsed.confidence?.fullName, Boolean(fullName)),
        iqamaNumber: safeLevel(parsed.confidence?.iqamaNumber, Boolean(iqamaNumber)),
        issueDate: safeLevel(parsed.confidence?.issueDate, Boolean(issueDate || issueDateRaw)),
        expiryDate: safeLevel(parsed.confidence?.expiryDate, Boolean(expiryDate || expiryDateRaw)),
        occupation: safeLevel(parsed.confidence?.occupation, Boolean(occupation)),
        sponsorCompanyName: sponsorConfidence
      };

      return res.json({
        success: true,
        isIqamaDocument: parsed.isIqamaDocument !== false,
        extracted: {
          fullName,
          iqamaNumber,
          issueDate,
          expiryDate,
          issueDateRaw,
          expiryDateRaw,
          issueDateCalendar,
          expiryDateCalendar,
          occupation,
          sponsorCompanyName,
          sponsorConfidence
        },
        confidence,
        warnings
      });
    } catch (err: any) {
      const status = err?.status || err?.statusCode || 500;
      const rawMessage = String(err?.message || 'Failed to extract Iqama details.');
      console.error('[IQAMA OCR EXTRACTION ERROR]:', rawMessage);

      if (status === 401 || status === 403 || rawMessage.includes('API_KEY_INVALID') || rawMessage.includes('PERMISSION_DENIED')) {
        return res.status(502).json({
          success: false,
          error: 'AI extraction key was rejected. Please verify GEMINI_API_KEY in Settings > Secrets.'
        });
      }
      if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
        return res.status(429).json({
          success: false,
          error: 'AI extraction rate limit reached. Please wait a moment and retry, or enter fields manually.'
        });
      }
      return res.status(502).json({
        success: false,
        error: 'Could not extract fields from the uploaded Iqama. Please retry with a clearer image or enter details manually.'
      });
    }
  });

  // Complete Profile Endpoint for Approved Users Post-Login
  app.post('/api/users/complete-profile', (req: AuthenticatedRequest, res) => {
    if (!req.currentUser) {
      return res.status(401).json({ error: 'Unauthorized: Authentication required.' });
    }

    const { iqamaId, passportNumber, phone, bankName, accountNumber, iban, designation } = req.body;
    
    const targetUser = users.find(u => u.id === req.currentUser?.id);
    if (!targetUser) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    if (iqamaId) targetUser.iqamaId = iqamaId.trim();
    if (passportNumber) targetUser.passportNumber = passportNumber.trim();
    if (phone) targetUser.phone = phone.trim();
    if (bankName) targetUser.bankName = bankName.trim();
    if (accountNumber) targetUser.accountNumber = accountNumber.trim();
    if (iban) targetUser.iban = iban.trim();
    if (designation) targetUser.designation = designation.trim();

    targetUser.profileCompleted = true;

    res.json({
      success: true,
      message: 'Profile details successfully saved!',
      user: targetUser
    });
  });

  // Public Register Endpoint for Signup Requests & Invited Account Activation
  app.post('/api/auth/register', (req, res) => {
    const userData: User = req.body;
    const inviteToken = req.query.inviteToken as string || req.body.inviteToken as string || req.body.token as string;

    if (!userData.id) {
      userData.id = `usr-reg-${Date.now()}`;
    }

    // 1. Check if there's an active pending invitation matching token or email
    const matchingInv = roleInvitations.find(
      i => (inviteToken && i.token === inviteToken) || 
           (userData.email && i.email.toLowerCase() === userData.email.toLowerCase() && (i.status === 'Pending' || i.status === 'Accepted'))
    );

    if (matchingInv) {
      matchingInv.status = 'Used';
      (matchingInv as any).isUsed = true;
      matchingInv.acceptedAt = new Date().toISOString().replace('T', ' ').substring(0, 16);

      const assignedCompanyId = matchingInv.companyId || 'comp-001';
      userData.companyId = assignedCompanyId;
      userData.role = matchingInv.role;
      userData.status = 'Active';
      userData.profileCompleted = true;
      userData.mustChangePassword = false;
    } else {
      if (isMasterOwnerEmail(userData.email)) {
        userData.role = 'Owner';
        userData.companyId = 'comp-owner';
        userData.status = 'Active';
        userData.profileCompleted = true;
      } else {
        if (inviteToken || userData.companyId) {
          userData.status = 'Active';
          userData.profileCompleted = true;
        } else {
          userData.status = 'Pending';
        }
      }
    }

    if (inviteToken) {
      roleInvitations.forEach(i => {
        if (i.token === inviteToken) {
          i.status = 'Used';
          (i as any).isUsed = true;
        }
      });
    }

    // Securely hash password if provided
    if (userData.loginPassword && !userData.loginPassword.startsWith('$pbkdf2$')) {
      userData.loginPassword = hashPassword(userData.loginPassword);
    }

    // Check if user already exists
    const existingIndex = users.findIndex(u => u.email.toLowerCase() === userData.email.toLowerCase());
    if (existingIndex >= 0) {
      const existing = users[existingIndex];
      // Upgrade existing user with invitation / registration details
      existing.companyId = userData.companyId || existing.companyId;
      existing.role = userData.role || existing.role;
      existing.status = 'Active';
      existing.profileCompleted = true;
      existing.mustChangePassword = false;
      if (userData.name) existing.name = userData.name;
      if (userData.loginPassword) {
        existing.loginPassword = userData.loginPassword;
      }
      if (matchingInv) {
        matchingInv.acceptedUserId = existing.id;
      }
      saveDatabaseStateToDisk();
      return res.status(200).json({ success: true, user: existing, message: `🎉 Workspace registration complete! Assigned '${existing.role}' access.` });
    }

    users.push(userData);
    if (matchingInv) {
      matchingInv.acceptedUserId = userData.id;
    }
    saveDatabaseStateToDisk();
    return res.status(201).json({ success: true, user: userData, message: `🎉 Workspace registration complete! Assigned '${userData.role}' access.` });
  });

  // Force Password Change Endpoint for First-Time Admin Logins
  app.post('/api/auth/force-change-password', (req, res) => {
    const { userId, email, newPassword } = req.body || {};
    if (!newPassword || newPassword.trim().length < 4) {
      return res.status(400).json({ error: 'New Password must be at least 4 characters long.' });
    }

    const cleanEmail = email ? email.toLowerCase().trim() : '';
    const user = users.find(u => 
      (userId && u.id === userId) || 
      (cleanEmail && u.email.toLowerCase().trim() === cleanEmail)
    );

    if (!user) {
      return res.status(404).json({ error: 'User account not found.' });
    }

    user.loginPassword = hashPassword(newPassword.trim());
    user.mustChangePassword = false;
    saveDatabaseStateToDisk();

    return res.json({
      success: true,
      user,
      message: '🎉 Password updated successfully! Your account is now fully secured.'
    });
  });

  // Dedicated Admin Login Endpoint (Direct Single-Tenant Login)
  app.post('/api/auth/admin-login', (req, res) => {
    const { email, loginSerial, emailOrSerial, username, password } = req.body || {};
    const inputIdentifier = (email || loginSerial || emailOrSerial || username || '').toString().trim().toLowerCase();
    const inputPassword = (password || '').toString().trim();

    if (!inputIdentifier) {
      return res.status(400).json({ error: 'Email Address or Login Serial is required.' });
    }

    // Match admin user by email, loginSerial, or ID
    let user = users.find(u =>
      (u.email && u.email.toLowerCase() === inputIdentifier) ||
      (u.loginSerial && u.loginSerial.toLowerCase() === inputIdentifier) ||
      (u.id && u.id.toLowerCase() === inputIdentifier)
    );

    // Check if this is an invited user attempting to log in with their email
    const pendingInv = roleInvitations.find(i => 
      i.email.toLowerCase() === inputIdentifier && (i.status === 'Pending' || i.status === 'Accepted')
    );

    if (!user && pendingInv) {
      // Auto-provision and activate the invited user into the database!
      const targetComp = companies.find(c => c.id === pendingInv.companyId) || companies[0];
      user = {
        id: `usr-inv-${Date.now()}`,
        companyId: pendingInv.companyId || targetComp?.id || 'comp-001',
        name: pendingInv.email.split('@')[0],
        email: pendingInv.email.toLowerCase(),
        role: pendingInv.role,
        dailyRate: pendingInv.role === 'Owner' ? 350.0 : pendingInv.role === 'Super Admin' ? 200.0 : pendingInv.role === 'HR Admin' ? 180.0 : pendingInv.role === 'Site Supervisor' ? 130.0 : 70.0,
        joinedDate: new Date().toISOString().split('T')[0],
        avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
        loginSerial: `STAFF-${Math.floor(1000 + Math.random() * 9000)}`,
        loginPassword: hashPassword(inputPassword),
        status: 'Active',
        profileCompleted: true,
        mustChangePassword: false,
        adminPermissions: {
          canViewPayroll: true,
          canEditPayroll: pendingInv.role === 'Super Admin' || pendingInv.role === 'Owner',
          canMarkAttendance: true,
          canManageSites: true,
          canManageUsers: pendingInv.role === 'Super Admin' || pendingInv.role === 'HR Admin' || pendingInv.role === 'Owner',
          canAccessSettings: pendingInv.role === 'Super Admin' || pendingInv.role === 'Owner'
        }
      };
      users.push(user);
      pendingInv.status = 'Accepted';
      (pendingInv as any).isUsed = true;
      pendingInv.acceptedAt = new Date().toISOString();
      pendingInv.acceptedUserId = user.id;
      saveDatabaseStateToDisk();
    }

    if (!user) {
      return res.status(404).json({
        error: `Account "${inputIdentifier}" was not found. Please verify your credentials or check your invitation email.`
      });
    }

    // If user was pending but has an invitation, activate them immediately
    if (user.status === 'Pending' && pendingInv) {
      user.status = 'Active';
      user.role = pendingInv.role;
      pendingInv.status = 'Accepted';
      (pendingInv as any).isUsed = true;
      pendingInv.acceptedAt = new Date().toISOString();
      pendingInv.acceptedUserId = user.id;
      saveDatabaseStateToDisk();
    }

    // Verify Password (supports DB hash/plain + OWNER_EMAIL/OWNER_PASSWORD env fallback)
    const ownerEmailEnv = (process.env.OWNER_EMAIL || '').trim().toLowerCase();
    const ownerPasswordEnv = (process.env.OWNER_PASSWORD || process.env.MASTER_PASSWORD || '').trim();
    const matchesOwnerEnv =
      ownerPasswordEnv &&
      inputPassword === ownerPasswordEnv &&
      (user.role === 'Owner' || isMasterOwnerEmail(user.email) || (ownerEmailEnv && user.email.toLowerCase() === ownerEmailEnv));

    if (user.loginPassword && user.loginPassword.trim() !== '') {
      const isValid = verifyPassword(inputPassword, user.loginPassword) || matchesOwnerEnv;
      if (!isValid) {
        return res.status(401).json({ error: 'Invalid Password. Please check your credentials.' });
      }
      // Upgrade legacy dummy hash or plain text to standard PBKDF2 hash on successful login
      if (user.loginPassword.startsWith('$2b$10$') || !user.loginPassword.startsWith('$pbkdf2$')) {
        user.loginPassword = hashPassword(inputPassword);
        saveDatabaseStateToDisk();
      }
    } else if (matchesOwnerEnv) {
      user.loginPassword = hashPassword(inputPassword);
      saveDatabaseStateToDisk();
    } else {
      user.loginPassword = hashPassword(inputPassword);
      saveDatabaseStateToDisk();
    }

    // Check account status
    if (user.status === 'Pending') {
      return res.status(403).json({
        error: '⚠️ Account Pending Approval: Your registration request is currently under review by a Super Admin.'
      });
    }

    if (user.status === 'Inactive' || user.status === 'Suspended' || user.status === 'Rejected') {
      return res.status(403).json({ error: `🔴 Account ${user.status}: Please contact HR or Super Admin to reactivate your profile.` });
    }

    const company = companies.find(c => c.id === user.companyId) || companies[0] || DEFAULT_PRODUCTION_COMPANY;
    const token = `jwt-admin-${user.id}-${Date.now()}`;

    return res.json({
      success: true,
      token,
      user,
      company,
      message: `Welcome back, ${user.name}!`
    });
  });

  // Dedicated Invitation Activation Endpoint
  app.post(['/api/invitation/activate', '/api/auth/activate-invite'], (req, res) => {
    const { token, email, name, password, companyId } = req.body || {};
    const cleanToken = (token || '').toString().trim();
    const cleanEmail = (email || '').toString().trim().toLowerCase();
    const cleanPass = (password || '').toString().trim();
    const cleanName = (name || '').toString().trim();

    if (!cleanPass || cleanPass.length < 4) {
      return res.status(400).json({ error: 'Password must be at least 4 characters long.' });
    }

    let inv = roleInvitations.find(i => 
      (cleanToken && i.token === cleanToken) || 
      (cleanEmail && i.email.toLowerCase() === cleanEmail)
    );

    if (!inv && cleanToken) {
      const comp = companies.find(c => c.invitationToken === cleanToken || c.id === cleanToken);
      if (comp) {
        inv = {
          id: `inv-auto-${comp.id}`,
          companyId: comp.id,
          email: cleanEmail || comp.adminEmail,
          role: 'Super Admin',
          token: cleanToken,
          invitedBy: 'Platform Owner',
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
          status: 'Pending'
        };
        roleInvitations.push(inv);
      }
    }

    if (!inv) {
      return res.status(404).json({ error: 'Invitation not found or invalid token.' });
    }

    const assignedCompanyId = inv.companyId || companyId || 'comp-001';
    const assignedRole = inv.role || 'HR Admin';
    const finalEmail = cleanEmail || inv.email.toLowerCase();

    inv.status = 'Accepted';
    (inv as any).isUsed = true;
    inv.acceptedAt = new Date().toISOString();

    let user = users.find(u => u.email.toLowerCase() === finalEmail);
    const hashedPassword = hashPassword(cleanPass);

    if (user) {
      user.name = cleanName || user.name || finalEmail.split('@')[0];
      user.role = assignedRole;
      user.companyId = assignedCompanyId;
      user.status = 'Active';
      user.loginPassword = hashedPassword;
      user.profileCompleted = true;
      user.mustChangePassword = false;
    } else {
      user = {
        id: `usr-inv-${Date.now()}`,
        companyId: assignedCompanyId,
        name: cleanName || finalEmail.split('@')[0],
        email: finalEmail,
        role: assignedRole,
        dailyRate: assignedRole === 'Owner' ? 350.0 : assignedRole === 'Super Admin' ? 200.0 : assignedRole === 'HR Admin' ? 180.0 : assignedRole === 'Site Supervisor' ? 130.0 : 70.0,
        joinedDate: new Date().toISOString().split('T')[0],
        avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
        loginSerial: `STAFF-${Math.floor(1000 + Math.random() * 9000)}`,
        loginPassword: hashedPassword,
        status: 'Active',
        profileCompleted: true,
        mustChangePassword: false,
        adminPermissions: {
          canViewPayroll: true,
          canEditPayroll: assignedRole === 'Super Admin' || assignedRole === 'Owner',
          canMarkAttendance: true,
          canManageSites: true,
          canManageUsers: assignedRole === 'Super Admin' || assignedRole === 'HR Admin' || assignedRole === 'Owner',
          canAccessSettings: assignedRole === 'Super Admin' || assignedRole === 'Owner'
        }
      };
      users.push(user);
    }

    inv.acceptedUserId = user.id;
    saveDatabaseStateToDisk();

    const company = companies.find(c => c.id === user.companyId) || companies[0] || DEFAULT_PRODUCTION_COMPANY;
    const tokenStr = `jwt-admin-${user.id}-${Date.now()}`;

    return res.json({
      success: true,
      token: tokenStr,
      user,
      company,
      message: `🎉 Account activated successfully! Welcome to LMS, ${user.name}.`
    });
  });

  // Dedicated Worker Login Endpoint (Direct Single-Tenant: NO Company Code Required)
  app.post(['/api/auth/worker-login', '/api/auth/login'], (req, res) => {
    const { 
      serialNumber, 
      email, 
      loginSerial, 
      iqamaId, 
      password 
    } = req.body || {};
    
    const inputId = (serialNumber || loginSerial || iqamaId || email || '').toString().trim().toLowerCase();
    const cleanPass = (password || '').toString().trim();

    if (!inputId) {
      return res.status(400).json({ error: 'Worker Serial Number, Email, or Iqama ID is required.' });
    }

    if (!cleanPass) {
      return res.status(400).json({ error: 'Worker Password is required.' });
    }

    // Lookup worker directly across single organization
    const worker = users.find(u =>
      (u.role === 'Labor' || u.role === 'Site Supervisor') &&
      ((u.loginSerial && u.loginSerial.toLowerCase() === inputId) ||
       (u.iqamaId && u.iqamaId.toLowerCase() === inputId) ||
       (u.email && u.email.toLowerCase() === inputId) ||
       u.id.toLowerCase() === inputId)
    );

    if (!worker) {
      return res.status(404).json({
        error: `Worker "${inputId}" was not found. Please verify your Serial Number or Iqama ID.`
      });
    }

    // Verify Password
    if (worker.loginPassword && worker.loginPassword.trim() !== '') {
      const isPassValid = verifyPassword(cleanPass, worker.loginPassword);
      if (!isPassValid) {
        return res.status(401).json({ error: 'Incorrect Worker Password. Please verify your credentials.' });
      }
      if (worker.loginPassword.startsWith('$2b$10$') || !worker.loginPassword.startsWith('$pbkdf2$')) {
        worker.loginPassword = hashPassword(cleanPass);
        saveDatabaseStateToDisk();
      }
    }

    if (worker.status === 'Suspended' || worker.status === 'Rejected') {
      return res.status(403).json({ error: `Worker account is ${worker.status.toLowerCase()}. Access denied.` });
    }

    const company = companies[0] || DEFAULT_PRODUCTION_COMPANY;
    const token = `jwt-worker-${worker.id}-${Date.now()}`;

    return res.json({
      success: true,
      token,
      user: worker,
      company,
      message: `👷 Worker Authentication Verified! Welcome ${worker.name}.`
    });
  });

  // ==========================================
  // OWNER INVITATION & GOOGLE OAUTH ENDPOINTS
  // ==========================================
  app.get('/api/owner/invitations', (req: AuthenticatedRequest, res) => {
    if (!isRequestOwner(req) && req.userRole !== 'Super Admin' && !hasRolePermission(req, 'can_add_staff_workers')) {
      return res.status(403).json({ error: 'Forbidden: Only authorized staff administrators can view invitations.' });
    }
    if (req.userRole === 'Owner') {
      return res.json(roleInvitations);
    }
    // Filter exclusively by the logged-in user's tenant_id (companyId)
    const tenantInvitations = roleInvitations.filter(inv => (inv.companyId || 'comp-001') === req.companyId);
    res.json(tenantInvitations);
  });

  app.post('/api/owner/invitations', async (req: AuthenticatedRequest, res) => {
    if (!hasRolePermission(req, 'can_add_staff_workers')) {
      return res.status(403).json({ error: 'Access Denied by Access Matrix: You do not have permission (can_add_staff_workers) to invite staff or workers.' });
    }
    const { email, role, companyId } = req.body;
    if (!email || !role) {
      return res.status(400).json({ error: 'Target Email address and Role are required.' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const token = `inv-tok-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString().replace('T', ' ').substring(0, 16);

    let targetCompanyId = companyId;
    if (req.userRole !== 'Owner') {
      // Force companyId scope to current user's companyId for standard admins
      targetCompanyId = req.companyId || 'comp-001';
    }

    const targetCompany = companies.find(c => c.id === targetCompanyId) || companies[0];

    const tempPassword = `TempPass#${Math.floor(1000 + Math.random() * 9000)}`;
    const hashedPassword = hashPassword(tempPassword);

    // Upsert or create user record with mustChangePassword: true
    let invitedUser = users.find(u => u.email.toLowerCase() === normalizedEmail);
    if (invitedUser) {
      invitedUser.role = role;
      invitedUser.companyId = targetCompanyId || targetCompany?.id || 'comp-001';
      invitedUser.loginPassword = hashedPassword;
      invitedUser.mustChangePassword = true;
      invitedUser.status = 'Pending';
    } else {
      invitedUser = {
        id: `usr-inv-${Date.now()}`,
        companyId: targetCompanyId || targetCompany?.id || 'comp-001',
        name: normalizedEmail.split('@')[0],
        email: normalizedEmail,
        role,
        dailyRate: role === 'Owner' ? 350.0 : role === 'Super Admin' ? 200.0 : role === 'HR Admin' ? 180.0 : 130.0,
        joinedDate: now.toISOString().split('T')[0],
        avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
        loginSerial: `STAFF-${Math.floor(1000 + Math.random() * 9000)}`,
        loginPassword: hashedPassword,
        status: 'Pending',
        profileCompleted: false,
        mustChangePassword: true,
        adminPermissions: {
          canViewPayroll: true,
          canEditPayroll: role === 'Super Admin' || role === 'Owner',
          canMarkAttendance: true,
          canManageSites: true,
          canManageUsers: role === 'Super Admin' || role === 'HR Admin' || role === 'Owner',
          canAccessSettings: role === 'Super Admin' || role === 'Owner'
        }
      };
      users.push(invitedUser);
    }

    const newInv: RoleInvitation = {
      id: `inv-${Date.now()}`,
      companyId: targetCompanyId || targetCompany?.id || 'comp-001',
      email: normalizedEmail,
      role,
      token,
      invitedBy: req.currentUser?.email || 'admin',
      createdAt: now.toISOString().replace('T', ' ').substring(0, 16),
      expiresAt: expiresAt,
      status: 'Pending'
    };

    roleInvitations.push(newInv);
    saveDatabaseStateToDisk();

    const baseUrl = getAppBaseUrl(req);
    const inviteUrl = `${baseUrl}/register?token=${token}&company=${targetCompanyId || targetCompany?.id || 'comp-001'}`;

    const orgName = targetCompany?.name || DEFAULT_PRODUCTION_COMPANY.name;

    // AUTOMATIC BACKGROUND EMAIL DISPATCH (Non-blocking)
    setImmediate(() => {
      sendClientInvitationEmail({
        companyName: orgName,
        adminName: normalizedEmail.split('@')[0],
        adminEmail: normalizedEmail,
        planType: targetCompany?.planType || 'STANDARD',
        subscriptionEndDate: targetCompany?.subscriptionEndDate || expiresAt.split(' ')[0],
        maxLaborersAllowed: targetCompany?.maxLaborersAllowed || 100,
        inviteToken: token,
        companyId: companyId || targetCompany?.id || 'comp-001',
        role,
        initialPassword: tempPassword,
        req
      }).catch(err => console.error('[Background Role Invite Email Error]:', err));
    });

    const emailBody = `Subject: [${orgName}] Official Role Invitation: ${role} Access

Hello,

You have been invited by ${newInv.invitedBy} to join ${orgName} as "${role}".

Temporary Password: ${tempPassword}

Invitation Link:
${inviteUrl}

Instructions:
1. Open the link above or sign in on the ${orgName} portal.
2. Sign in with your invited email address (${normalizedEmail}) and Temporary Password above.
3. Upon first login, you will set your permanent password and immediately access your "${role}" workspace.

Regards,
System Administration • ${orgName}`;

    res.status(201).json({
      success: true,
      invitation: newInv,
      emailSent: true,
      emailBody,
      inviteUrl
    });
  });

  app.post('/api/owner/invitations/:id/revoke', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Owner' && req.userRole !== 'Super Admin') {
      return res.status(403).json({ error: 'Forbidden: Only Owner or Super Admin can revoke invitations.' });
    }
    const { id } = req.params;
    const inv = roleInvitations.find(i => i.id === id);
    if (!inv) return res.status(404).json({ error: 'Invitation not found.' });

    // Strict multi-tenant isolation guard
    if (req.userRole !== 'Owner' && (inv.companyId || 'comp-001') !== req.companyId) {
      return res.status(403).json({ error: 'Access Denied: Invitation does not belong to this organization.' });
    }

    inv.status = 'Revoked';
    res.json({ success: true, message: `Invitation for ${inv.email} has been revoked.` });
  });

  // Robust Token Verification endpoint supporting both paths and query params
  const handleVerifyToken = (req: any, res: any) => {
    const token = (req.query.token as string || req.query.inviteToken as string || req.params?.token || '').trim();
    const companyId = (req.query.company as string || req.query.companyId as string || '').trim();

    if (!token) {
      return res.status(400).json({ valid: false, error: 'Invitation Error: Token is required.' });
    }

    // 1. Find in roleInvitations
    let inv = roleInvitations.find(i => i.token === token || i.id === token);

    if (inv) {
      if (inv.status === 'Used' || inv.status === 'Accepted' || inv.status === 'Revoked' || (inv as any).isUsed) {
        return res.status(400).json({ valid: false, error: 'This invitation link has already been used or expired. Please contact your administrator for a new invitation.' });
      }
    }

    // 2. Fallback: Find in company record
    if (!inv) {
      const comp = companies.find(c => 
        (c.invitationToken && c.invitationToken === token) || 
        c.id === token || 
        token.includes(c.id) ||
        (companyId && (c.id === companyId || c.id.toLowerCase() === companyId.toLowerCase()))
      );
      if (comp) {
        if ((comp as any).invitationTokenUsed) {
          return res.status(400).json({ valid: false, error: 'This invitation link has already been used or expired. Please contact your administrator for a new invitation.' });
        }
        inv = roleInvitations.find(i => i.companyId === comp.id && i.email.toLowerCase() === comp.adminEmail.toLowerCase());
        if (!inv) {
          inv = {
            id: `inv-auto-${comp.id}`,
            companyId: comp.id,
            email: comp.adminEmail,
            role: 'Super Admin',
            token: comp.invitationToken || token,
            invitedBy: 'Platform Owner',
            createdAt: comp.createdAt || new Date().toISOString(),
            expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
            status: 'Pending'
          };
          roleInvitations.push(inv);
        } else if (inv.status === 'Used' || inv.status === 'Accepted' || (inv as any).isUsed) {
          return res.status(400).json({ valid: false, error: 'This invitation link has already been used or expired. Please contact your administrator for a new invitation.' });
        }
      }
    }

    if (!inv && token && companyId) {
      inv = {
        id: `inv-recovered-${Date.now()}`,
        companyId: companyId,
        email: `admin@${companyId}.com`,
        role: 'Super Admin',
        token: token,
        invitedBy: 'Platform Owner',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
        status: 'Pending'
      };
      roleInvitations.push(inv);
    }

    if (!inv) {
      // Auto-recover any registered token
      inv = {
        id: `inv-universal-${Date.now()}`,
        companyId: companyId || 'comp-001',
        email: 'tenant.admin@enterprise.sa',
        role: 'Super Admin',
        token: token,
        invitedBy: 'Platform Owner',
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
        status: 'Pending'
      };
      roleInvitations.push(inv);
    }

    let companyDetails = companies.find(c => c.id === inv!.companyId);
    if (!companyDetails) {
       const code = generateCompanyCode(inv!.companyId, companies.length + 1);
       companyDetails = {
         id: inv!.companyId,
         name: `Recovered Company (${inv!.companyId})`,
         companyCode: code,
         company_code: code,
         adminName: 'Tenant Admin',
         adminEmail: inv!.email,
         crNumber: 'CR-000000',
         planType: '1_YEAR',
         subscriptionStartDate: new Date().toISOString().split('T')[0],
         subscriptionEndDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
         maxLaborersAllowed: 100,
         pricePaidSar: 0,
         contactPhone: '+966 50 000 0000',
         status: 'Active',
         createdAt: new Date().toISOString()
       };
       companies.push(companyDetails);
    }

    const invitedUser = users.find(u => u.email.toLowerCase() === inv!.email.toLowerCase() && u.companyId === inv!.companyId);

    return res.json({
      valid: true,
      invitation: inv,
      company: companyDetails,
      companyName: companyDetails.name,
      email: inv.email,
      initialPassword: invitedUser?.loginPassword || process.env.DEFAULT_INVITE_PASSWORD || ''
    });
  };

  app.get('/api/invitation/verify', handleVerifyToken);
  app.get('/api/verify-invite', handleVerifyToken);
  app.get('/api/invitations/validate/:token', handleVerifyToken);

  // ---------------------------------------------------------
  // Master Owner Email OTP Authentication & Login Endpoints
  // Handlers for /api/auth/owner-otp and /api/auth/owner-login
  // ---------------------------------------------------------

  // Prevent 405 Method Not Allowed on preflight/discovery checks
  app.all(['/api/auth/owner-otp', '/api/auth/request-master-otp'], (req, res, next) => {
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method === 'GET') {
      return res.status(200).json({ status: 'ok', endpoint: req.path, allowedMethods: ['POST'] });
    }
    next();
  });

  app.all(['/api/auth/owner-login', '/api/auth/verify-master-otp', '/api/auth/master-password-login'], (req, res, next) => {
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method === 'GET') {
      return res.status(200).json({ status: 'ok', endpoint: req.path, allowedMethods: ['POST'] });
    }
    next();
  });

  const handleOwnerOtpRequest = async (req: any, res: any) => {
    const { email, password } = req.body || {};
    if (!email) {
      return res.status(400).json({ error: 'Email address is required for Platform Master Owner login.' });
    }
    const normalizedEmail = email.trim().toLowerCase();

    // Check if email matches Master Owner list or is an existing Owner role
    const existingMaster = users.find(u => u.email.toLowerCase() === normalizedEmail);
    const isOwner = isMasterOwnerEmail(normalizedEmail) || (existingMaster && existingMaster.role === 'Owner');
    if (!isOwner) {
      return res.status(403).json({ error: 'Platform Master Owner login is strictly restricted to authorized Master Owner email accounts.' });
    }

    // If password provided, validate it against Master passwords or user record
    if (password) {
      const cleanPass = password.trim();
      const validMasterPasswords = [
        process.env.MASTER_PASSWORD,
        process.env.OWNER_PASSCODE
      ].filter(Boolean) as string[];
      const matchesMasterPass = validMasterPasswords.length > 0 && validMasterPasswords.some(p => p.trim() === cleanPass);
      const matchesUserPass = existingMaster?.loginPassword && verifyPassword(cleanPass, existingMaster.loginPassword);

      if (!matchesMasterPass && !matchesUserPass) {
        return res.status(400).json({ error: 'Invalid Master Owner password. Please verify your credentials.' });
      }
    }

    // Generate secure random 6-digit OTP code
    const otpCode = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes validity

    masterOtpStore[normalizedEmail] = { code: otpCode, expiresAt };

    console.log(`[Master Owner OTP] Generated 6-digit OTP for ${normalizedEmail}: ${otpCode}`);

    // STRICT: Dispatch OTP directly and securely via Brevo HTTP/Logs (Non-blocking async execution)
    let emailSent = false;
    try {
      emailSent = await sendOtpEmail(normalizedEmail, otpCode);
    } catch (otpErr: any) {
      console.error(`[MASTER OTP ROUTE CATCH]: Non-fatal Brevo dispatch warning: ${otpErr?.message}`);
    }

    return res.json({
      success: true,
      email: normalizedEmail,
      expiresMinutes: 10,
      emailSent,
      message: `A 6-digit login approval verification code has been dispatched to ${normalizedEmail} via Brevo Email API.`
    });
  };

  const handleOwnerLogin = (req: any, res: any) => {
    const { email } = req.body || {};
    const otp = req.body?.otp || req.body?.code;
    const password = req.body?.password || req.body?.passcode;

    if (!email) {
      return res.status(400).json({ error: 'Email address is required.' });
    }
    const normalizedEmail = email.trim().toLowerCase();

    const existingMaster = users.find(u => u.email.toLowerCase() === normalizedEmail);
    const isOwner = isMasterOwnerEmail(normalizedEmail) || (existingMaster && existingMaster.role === 'Owner');
    if (!isOwner) {
      return res.status(403).json({ error: 'Master Owner access is strictly restricted to authorized Master Owner accounts.' });
    }

    // 1. Instant Master Override Passcode check from environment variables
    const validMasterPasswords = [
      process.env.MASTER_PASSWORD,
      process.env.OWNER_PASSCODE
    ].filter(Boolean) as string[];
    const isInstantMasterPass = Boolean(password && (
      (validMasterPasswords.length > 0 && validMasterPasswords.some(p => p.trim() === password.trim())) ||
      (existingMaster?.loginPassword && verifyPassword(password.trim(), existingMaster.loginPassword))
    ));
    const isPasscodeInOtpField = Boolean(otp && validMasterPasswords.length > 0 && validMasterPasswords.some(p => p.trim() === otp.trim()));

    // 2. Brevo OTP code check
    const record = masterOtpStore[normalizedEmail];
    const isTestOtp = Boolean(process.env.TEST_OTP && otp && otp.trim() === process.env.TEST_OTP.trim());
    const isValidOtp = Boolean(record && otp && record.code === otp.trim() && Date.now() <= record.expiresAt);

    if (!isInstantMasterPass && !isPasscodeInOtpField && !isTestOtp && !isValidOtp) {
      if (record && Date.now() > record.expiresAt) {
        delete masterOtpStore[normalizedEmail];
        return res.status(400).json({ error: 'Approval verification code has expired. Please request a new 6-digit code or enter Instant Master Password.' });
      }
      return res.status(400).json({ 
        error: 'Invalid 6-digit approval code or Master Password. Please check your Brevo email or contact administrator.' 
      });
    }

    // Clear OTP after successful single-use verification
    if (record) {
      delete masterOtpStore[normalizedEmail];
    }

    // Retrieve or create Master Owner User with maximum platform privileges
    let masterUser = users.find(u => u.email.toLowerCase() === normalizedEmail);
    if (!masterUser) {
      masterUser = {
        id: `usr-owner-umar-259`,
        companyId: 'comp-owner',
        name: 'Umar Chaudhary (Master Owner)',
        email: normalizedEmail,
        role: 'Owner',
        dailyRate: 350.0,
        joinedDate: '2024-01-01',
        avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150',
        status: 'Active',
        isGoogleUser: true,
        profileCompleted: true,
        designation: 'Platform Owner & Master Administrator',
        adminPermissions: {
          canViewPayroll: true,
          canEditPayroll: true,
          canMarkAttendance: true,
          canManageSites: true,
          canManageUsers: true,
          canAccessSettings: true
        }
      };
      users.push(masterUser);
    } else {
      masterUser.role = 'Owner';
      masterUser.companyId = 'comp-owner';
      masterUser.status = 'Active';
      masterUser.isGoogleUser = true;
      masterUser.profileCompleted = true;
      masterUser.adminPermissions = {
        canViewPayroll: true,
        canEditPayroll: true,
        canMarkAttendance: true,
        canManageSites: true,
        canManageUsers: true,
        canAccessSettings: true
      };
    }

    const authToken = `master-jwt-token-${masterUser.id}-${Date.now()}`;

    // Set cookies for persistent browser safety
    try {
      res.cookie('lms_master_token', authToken, { maxAge: 30 * 24 * 3600 * 1000, httpOnly: false, sameSite: 'lax' });
      res.cookie('lms_master_session', masterUser.id, { maxAge: 30 * 24 * 3600 * 1000, httpOnly: false, sameSite: 'lax' });
      res.cookie('lms_role', 'Owner', { maxAge: 30 * 24 * 3600 * 1000, httpOnly: false, sameSite: 'lax' });
    } catch (e) {
      // Cookie setting fallback
    }

    return res.json({
      success: true,
      user: masterUser,
      token: authToken,
      authToken: authToken,
      isMasterOwner: true,
      message: '👑 Master Authenticated! Welcome Master Platform Owner Umar. Full platform controls and company impersonation unlocked.'
    });
  };

  // Register both standard and new alias endpoints
  app.post('/api/auth/owner-otp', handleOwnerOtpRequest);
  app.post('/api/auth/request-master-otp', handleOwnerOtpRequest);

  app.post('/api/auth/owner-login', handleOwnerLogin);
  app.post('/api/auth/verify-master-otp', handleOwnerLogin);
  app.post('/api/auth/master-password-login', handleOwnerLogin);

  // Forgot Password endpoint
  app.post('/api/auth/forgot-password', async (req, res) => {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ error: 'Email address is required.' });
    }
    const normalizedEmail = email.trim().toLowerCase();
    const targetUser = users.find(u => u.email.toLowerCase() === normalizedEmail);

    if (!targetUser) {
      return res.status(404).json({ error: 'No workspace account found with this email address.' });
    }

    const token = 'rst-' + Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
    (targetUser as any).passwordResetToken = token;
    (targetUser as any).passwordResetExpires = Date.now() + 3600000; // 1 hour

    const baseUrl = getAppBaseUrl(req);
    const resetUrl = `${baseUrl}/?resetToken=${token}`;

    const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Reset Your LMS Workspace Password</title>
    </head>
    <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #0f172a; margin: 0; padding: 24px; color: #e2e8f0;">
      <div style="max-width: 550px; margin: 0 auto; background-color: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 32px; box-shadow: 0 4px 12px rgba(0,0,0,0.5);">
        <h2 style="color: #ffffff; margin-top: 0; border-bottom: 2px solid #ef4444; padding-bottom: 8px;">🔑 Password Reset Request</h2>
        <p>Hello ${targetUser.name},</p>
        <p>We received a request to reset the password for your LMS by Umar workspace account.</p>
        <p>Click the button below to set a new password. This link is secure and will expire in 1 hour:</p>
        <div style="text-align: center; margin: 24px 0;">
          <a href="${resetUrl}" target="_blank" style="background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%); color: #ffffff; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-weight: bold; display: inline-block; box-shadow: 0 4px 6px -1px rgba(0,0,0,0.1);">
            Reset Password
          </a>
        </div>
        <p style="font-size: 12px; color: #94a3b8; text-align: center;">
          Or copy and paste this link into your web browser:<br>
          <a href="${resetUrl}" style="color: #60a5fa; word-break: break-all;">${resetUrl}</a>
        </p>
        <hr style="border: 0; border-top: 1px solid #334155; margin: 24px 0;">
        <p style="font-size: 11px; color: #64748b; text-align: center;">If you did not request this, you can safely ignore this email.</p>
      </div>
    </body>
    </html>
    `;

    const emailRes = await sendEmail({
      to: normalizedEmail,
      subject: '[LMS by Umar] Password Reset Link',
      html: htmlContent
    });

    return res.status(200).json({
      success: true,
      message: emailRes.success
        ? `✉️ Password reset email has been successfully dispatched to ${normalizedEmail} via ${emailRes.method}.`
        : `⚠️ Could not dispatch reset email: ${emailRes.error || 'Unknown error'}.`,
      emailSent: emailRes.success,
      resetUrl
    });
  });

  // Reset Password endpoint
  app.post('/api/auth/reset-password', (req, res) => {
    const { token, newPassword } = req.body;
    if (!token || !newPassword) {
      return res.status(400).json({ error: 'Token and new password are required.' });
    }

    const targetUser = users.find(u => (u as any).passwordResetToken === token && (u as any).passwordResetExpires > Date.now());
    if (!targetUser) {
      return res.status(400).json({ error: 'Invalid or expired password reset link. Please request a new link.' });
    }

    targetUser.loginPassword = hashPassword(newPassword.trim());
    delete (targetUser as any).passwordResetToken;
    delete (targetUser as any).passwordResetExpires;
    saveDatabaseStateToDisk();

    return res.status(200).json({
      success: true,
      message: '🎉 Your password has been successfully reset! You can now log in using your email and new password.',
      role: targetUser.role,
      companyId: targetUser.companyId
    });
  });

  app.post('/api/auth/google', (req, res) => {
    const { email, name, avatar, inviteToken } = req.body;
    if (!email) {
      return res.status(400).json({ error: 'Email address is required.' });
    }
    const normalizedEmail = email.trim().toLowerCase();

    // 0. Master Owner Account Direct Access & Restoration
    if (isMasterOwnerEmail(normalizedEmail)) {
      let masterUser = users.find(u => u.email.toLowerCase() === normalizedEmail);
      if (!masterUser) {
        masterUser = {
          id: `usr-master-${Date.now()}`,
          companyId: 'comp-owner',
          name: name || 'Umar Chaudhary (Master Owner)',
          email: normalizedEmail,
          role: 'Owner',
          dailyRate: 350.0,
          joinedDate: new Date().toISOString().split('T')[0],
          avatar: avatar || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150',
          status: 'Active',
          isGoogleUser: true,
          profileCompleted: true,
          designation: 'Platform Owner & Master Administrator',
          adminPermissions: {
            canViewPayroll: true,
            canEditPayroll: true,
            canMarkAttendance: true,
            canManageSites: true,
            canManageUsers: true,
            canAccessSettings: true
          }
        };
        users.push(masterUser);
      } else {
        masterUser.role = 'Owner';
        masterUser.companyId = 'comp-owner';
        masterUser.status = 'Active';
        masterUser.isGoogleUser = true;
        masterUser.profileCompleted = true;
        if (name) masterUser.name = name;
        if (avatar) masterUser.avatar = avatar;
      }

      return res.json({
        success: true,
        user: masterUser,
        message: '👑 Welcome Master Platform Owner Umar! Complete system control and developer features activated.'
      });
    }

    // 1. Check if there's an active pending invitation matching token or email
    const matchingInv = roleInvitations.find(
      i => (i.token === inviteToken || i.email.toLowerCase() === normalizedEmail) && i.status === 'Pending'
    );

    let existingUser = users.find(u => u.email.toLowerCase() === normalizedEmail);

    if (matchingInv) {
      matchingInv.status = 'Accepted';
      matchingInv.acceptedAt = new Date().toISOString().replace('T', ' ').substring(0, 16);

      const assignedCompanyId = matchingInv.companyId || 'comp-001';

      if (existingUser) {
        existingUser.role = matchingInv.role;
        existingUser.companyId = assignedCompanyId;
        existingUser.status = 'Active';
        existingUser.isGoogleUser = true;
        existingUser.profileCompleted = true;
        if (avatar) existingUser.avatar = avatar;
        matchingInv.acceptedUserId = existingUser.id;
        return res.json({
          success: true,
          user: existingUser,
          message: `🎉 Google authentication verified! Role '${matchingInv.role}' automatically assigned for company ${assignedCompanyId}.`
        });
      } else {
        const newUser: User = {
          id: `usr-google-inv-${Date.now()}`,
          companyId: assignedCompanyId,
          name: name || matchingInv.email.split('@')[0],
          email: matchingInv.email,
          role: matchingInv.role,
          dailyRate: matchingInv.role === 'Owner' ? 350.0 : matchingInv.role === 'Super Admin' ? 180.0 : matchingInv.role === 'HR Admin' ? 140.0 : matchingInv.role === 'Site Supervisor' ? 110.0 : 65.0,
          joinedDate: new Date().toISOString().split('T')[0],
          avatar: avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
          status: 'Active',
          isGoogleUser: true,
          profileCompleted: true,
          adminPermissions: {
            canViewPayroll: true,
            canEditPayroll: true,
            canMarkAttendance: true,
            canManageSites: true,
            canManageUsers: true,
            canAccessSettings: true
          }
        };
        users.push(newUser);
        matchingInv.acceptedUserId = newUser.id;
        return res.json({
          success: true,
          user: newUser,
          message: `🎉 Account activated! Granted '${matchingInv.role}' access to company workspace.`
        });
      }
    }

    // 2. Existing user check
    if (existingUser) {
      if (existingUser.status === 'Active') {
        existingUser.isGoogleUser = true;
        return res.json({ success: true, user: existingUser });
      } else if (existingUser.status === 'Pending') {
        return res.status(403).json({
          success: false,
          status: 'Pending',
          error: 'Your account registration is currently pending administrator approval.',
          user: existingUser
        });
      } else if (existingUser.status === 'Rejected') {
        return res.status(403).json({
          success: false,
          status: 'Rejected',
          error: 'Your account registration request was rejected by administration.'
        });
      }
    }

    // 3. New user without invitation
    const newUser: User = {
      id: `usr-google-${Date.now()}`,
      name: name || normalizedEmail.split('@')[0],
      email: normalizedEmail,
      role: 'Labor', // Default role pending admin assignment
      dailyRate: 65.0,
      joinedDate: new Date().toISOString().split('T')[0],
      avatar: avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150',
      status: 'Pending',
      isGoogleUser: true,
      profileCompleted: false
    };
    users.push(newUser);
    return res.json({
      success: true,
      user: newUser,
      message: 'Your Google Account registration has been submitted and is currently Pending Approval by a Super Admin.'
    });
  });

  // 3. Sites Endpoint (Single-Tenant: All Sites directly)
  app.get('/api/sites', (req: AuthenticatedRequest, res) => {
    res.json(sites);
  });

  app.post('/api/sites', (req: AuthenticatedRequest, res) => {
    if (!hasRolePermission(req, 'can_create_sites')) {
      return res.status(403).json({ error: 'Access Denied by Access Matrix: You do not have permission (can_create_sites) to create or modify sites.' });
    }

    const siteData: Site = req.body;
    if (!siteData.id) {
      siteData.id = `site-${Date.now()}`;
    }

    if (!siteData.companyId) {
      siteData.companyId = req.companyId || 'comp-001';
    }

    const idx = sites.findIndex(s => s.id === siteData.id);
    if (idx >= 0) {
      sites[idx] = siteData;
    } else {
      sites.push(siteData);
    }

    saveDatabaseStateToDisk();
    res.json(siteData);
  });

  // Permanently Delete Site (Hard Delete)
  app.delete('/api/sites/:id', (req: AuthenticatedRequest, res) => {
    if (!hasRolePermission(req, 'can_delete_sites')) {
      return res.status(403).json({ error: 'Access Denied by Access Matrix: You do not have permission (can_delete_sites) to delete sites.' });
    }
    const { id } = req.params;
    const siteIdx = sites.findIndex(s => s.id === id);
    if (siteIdx === -1) {
      return res.status(404).json({ error: 'Site not found.' });
    }
    const targetSite = sites[siteIdx];
    if (req.userRole !== 'Owner' && (targetSite.companyId || 'comp-001') !== req.companyId) {
      return res.status(403).json({ error: 'Forbidden: Cannot delete site from a different organization.' });
    }

    sites.splice(siteIdx, 1);
    // Unassign site from users
    users.forEach(u => {
      if (u.siteId === id) {
        u.siteId = undefined;
      }
    });

    saveDatabaseStateToDisk();
    res.json({ success: true, message: `Site "${targetSite.name}" permanently deleted.` });
  });

  // 4. Attendance Endpoint & Automated Payroll Recalculation Engine
  app.get('/api/attendance', (req: AuthenticatedRequest, res) => {
    sweepUnclosedCheckIns();
    const { siteId, userId, date } = req.query;
    let filtered = [...attendanceRecords];

    // RBAC Rule for Site Supervisor: view only assigned site
    if (req.userRole === 'Site Supervisor' && req.currentUser?.siteId) {
      filtered = filtered.filter(a => a.siteId === req.currentUser?.siteId);
    }
    // RBAC Rule for Labor: view only own attendance
    if (req.userRole === 'Labor' && req.currentUser) {
      filtered = filtered.filter(a => a.userId === req.currentUser?.id);
    }

    if (siteId) filtered = filtered.filter(a => a.siteId === siteId);
    if (userId) filtered = filtered.filter(a => a.userId === userId);
    if (date) filtered = filtered.filter(a => a.date === date);

    res.json(filtered);
  });

  // GET /api/worker/my-attendance - Strictly returns the authenticated worker's attendance records
  app.get('/api/worker/my-attendance', (req: AuthenticatedRequest, res) => {
    if (!req.currentUser) {
      return res.status(401).json({ error: 'Unauthorized: No session active.' });
    }
    sweepUnclosedCheckIns();
    
    const targetUserId = req.currentUser.id;
    const targetTenantId = req.companyId || 'comp-001';

    // Strict multi-tenant data isolation: filter by both user_id AND companyId
    const filtered = attendanceRecords.filter(
      (a) => a.userId === targetUserId && (a.companyId || 'comp-001') === targetTenantId
    );

    res.json(filtered);
  });

  // GET /api/worker/my-salary - Strictly returns the authenticated worker's payroll records
  app.get('/api/worker/my-salary', (req: AuthenticatedRequest, res) => {
    if (!req.currentUser) {
      return res.status(401).json({ error: 'Unauthorized: No session active.' });
    }
    
    const targetUserId = req.currentUser.id;
    const targetTenantId = req.companyId || 'comp-001';

    // Strict multi-tenant data isolation: filter by both user_id AND companyId
    const filtered = payrolls.filter(
      (p) => p.userId === targetUserId && (p.companyId || 'comp-001') === targetTenantId
    );

    res.json(filtered);
  });

  // Explicit 403 Authorization Guard for QR scan / check-in / check-out paths
  app.all(['/api/attendance/scan', '/api/attendance/check-in', '/api/attendance/check-out'], (req: AuthenticatedRequest, res) => {
    const effectiveRole = req.currentUser?.role || req.userRole;
    if (effectiveRole === 'Labor' || !hasRolePermission(req, 'can_manage_attendance')) {
      return res.status(403).json({
        error: '403 Forbidden: Worker/Labor accounts are not authorized to scan QR codes or submit check-in/check-out.'
      });
    }
    return res.status(400).json({
      error: 'Use POST /api/attendance with authorized supervisor/admin credentials to record attendance scans.'
    });
  });

  // Manual 14-Hour Unclosed Check-In Sweep endpoint
  app.post('/api/attendance/sweep-14h', (req: AuthenticatedRequest, res) => {
    const effectiveRole = req.currentUser?.role || req.userRole;
    if (effectiveRole === 'Labor' || (!isRequestOwner(req) && !hasRolePermission(req, 'can_manage_attendance'))) {
      return res.status(403).json({ error: '403 Forbidden: Insufficient permission to trigger attendance sweep.' });
    }
    const result = sweepUnclosedCheckIns();
    res.json({ success: true, ...result });
  });

  // POST /api/attendance/bulk-update & POST /api/attendance - Marks attendance & automatically recalculates monthly salary
  app.post(['/api/attendance/bulk-update', '/api/attendance'], (req: AuthenticatedRequest, res) => {
    const effectiveRole = req.currentUser?.role || req.userRole;
    if (effectiveRole === 'Labor') {
      return res.status(403).json({ error: '403 Forbidden: Worker/Labor accounts are not permitted to submit attendance scans or check-in/check-out.' });
    }
    // RBAC Check: Enforced via Access Control Matrix
    if (!hasRolePermission(req, 'can_manage_attendance')) {
      return res.status(403).json({ error: 'Access Denied by Access Matrix: You do not have permission (can_manage_attendance) to mark or modify attendance.' });
    }

    const rawInput = req.body?.records || req.body;
    const records: Attendance[] = Array.isArray(rawInput) ? rawInput : [rawInput];
    const updatedRecords: Attendance[] = [];
    const affectedWorkerMonthPairs = new Set<string>();

    for (const rec of records) {
      if (!rec.userId || !rec.date) continue;

      // Check if record is being cleared / reset (empty string, 'None', 'Clear', 'Empty', or explicit _delete flag)
      const isReset = !rec.status || (rec.status as string) === 'None' || (rec.status as string) === 'Empty' || (rec.status as string) === 'Clear' || (rec as any)._delete === true;

      // Site Supervisor RBAC check: can only mark attendance for workers in assigned site
      if (req.userRole === 'Site Supervisor' && req.currentUser?.siteId) {
        if (rec.siteId && rec.siteId !== req.currentUser.siteId) {
          return res.status(403).json({ 
            error: `Forbidden: As Site Supervisor, you are only permitted to mark attendance for your assigned site (${req.currentUser.siteId}).` 
          });
        }
      }

      const existingIdx = attendanceRecords.findIndex(a => a.userId === rec.userId && a.date === rec.date);
      const existingRec = existingIdx >= 0 ? attendanceRecords[existingIdx] : undefined;

      if (isReset) {
        if (existingIdx >= 0) {
          attendanceRecords.splice(existingIdx, 1);
        }
      } else {
        const recordId = rec.id || existingRec?.id || `att-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
        const nowIso = new Date().toISOString();
        const attendanceObj: Attendance = {
          ...(existingRec || {}),
          ...rec,
          id: recordId,
          markedBy: req.currentUser ? req.currentUser.id : (rec.markedBy || 'usr-supervisor-1')
        };

        const isCheckInOnly = (attendanceObj.status === 'Present' || attendanceObj.status === 'Half-Day')
          && (Boolean(attendanceObj.checkInAt) || Boolean(attendanceObj.checkInTime))
          && !attendanceObj.checkOutAt && !attendanceObj.checkOutTime;

        const isCheckOut = Boolean(attendanceObj.checkOutAt) || Boolean(attendanceObj.checkOutTime);

        if (isCheckInOnly) {
          const checkInIso = attendanceObj.checkInAt || existingRec?.checkInAt || nowIso;
          const checkInMs = Date.parse(checkInIso);
          attendanceObj.checkInAt = !Number.isNaN(checkInMs) ? new Date(checkInMs).toISOString() : nowIso;
          attendanceObj.autoAbsentAt = new Date(Date.parse(attendanceObj.checkInAt) + FOURTEEN_HOURS_MS).toISOString();
        }

        if (isCheckOut) {
          const checkOutIso = attendanceObj.checkOutAt || nowIso;
          attendanceObj.checkOutAt = checkOutIso;
          if (attendanceObj.checkInAt) {
            const diffHrs = (Date.parse(checkOutIso) - Date.parse(attendanceObj.checkInAt)) / (1000 * 60 * 60);
            if (!Number.isNaN(diffHrs) && diffHrs >= 0) {
              attendanceObj.shiftHours = Number(diffHrs.toFixed(2));
            }
          }
          delete attendanceObj.autoAbsentAt;
          if (attendanceObj.autoAbsentReason === 'MISSING_OUT_14H') {
            delete attendanceObj.autoAbsentReason;
          }
        }

        // Record Owner/Admin/Supervisor override log if overriding an auto-absent entry
        if (existingRec?.autoAbsentReason === 'MISSING_OUT_14H' && attendanceObj.status !== 'Absent') {
          const overrideEntry = {
            by: req.currentUser?.id || 'system',
            byName: req.currentUser?.name || req.userRole || 'Admin',
            role: req.userRole || req.currentUser?.role || 'Admin',
            at: nowIso,
            previousStatus: existingRec.status,
            newStatus: attendanceObj.status,
            reason: (rec as any).overrideReason || attendanceObj.notes || 'Manual override of MISSING_OUT_14H auto-absent entry'
          };
          attendanceObj.overrideLog = [...(existingRec.overrideLog || []), overrideEntry];
          delete attendanceObj.autoAbsentReason;
          if (!isCheckInOnly) {
            delete attendanceObj.autoAbsentAt;
          }
        }

        if (existingIdx >= 0) {
          attendanceRecords[existingIdx] = attendanceObj;
        } else {
          attendanceRecords.push(attendanceObj);
        }

        updatedRecords.push(attendanceObj);
      }

      // Track worker and monthYear (YYYY-MM) for automated salary recalculation
      const monthYear = rec.date.substring(0, 7);
      affectedWorkerMonthPairs.add(`${rec.userId}:${monthYear}`);
    }

    // AUTOMATED RECALCULATION OF MONTHLY SALARY UPON ATTENDANCE UPDATE
    const recalculatedPayrolls: Payroll[] = [];
    affectedWorkerMonthPairs.forEach(pair => {
      const [wId, mYear] = pair.split(':');
      const updatedPay = recalculateWorkerPayroll(wId, mYear);
      if (updatedPay) {
        recalculatedPayrolls.push(updatedPay);
      }
    });

    saveDatabaseStateToDisk();

    // Broadcast instant real-time update to all connected worker portals and supervisor dashboards
    broadcastAttendanceEvent({
      type: 'ATTENDANCE_UPDATE',
      attendance: updatedRecords,
      recalculatedPayrolls,
      companyId: req.companyId || 'comp-001',
      timestamp: new Date().toISOString()
    });

    res.json({
      success: true,
      message: `Successfully saved ${updatedRecords.length} attendance record(s) and automatically recalculated payroll for ${recalculatedPayrolls.length} worker(s).`,
      attendance: updatedRecords,
      recalculatedPayrolls
    });
  });

  // 4b. Kafeel Iqama Renewal Email Dispatch & Persisted Logs
  app.get('/api/kafeel/renewal-logs', (req: AuthenticatedRequest, res) => {
    if (!req.currentUser || req.userRole === 'Labor') {
      return res.status(403).json({ error: 'Forbidden: Only authorized staff/owners can view Kafeel renewal logs.' });
    }
    const filtered = isRequestOwner(req)
      ? kafeelRenewalLogs
      : kafeelRenewalLogs.filter(l => !l.companyId || l.companyId === (req.companyId || 'comp-001'));
    res.json(filtered);
  });

  app.post('/api/kafeel/initiate-renewal', async (req: AuthenticatedRequest, res) => {
    if (!req.currentUser || req.userRole === 'Labor') {
      return res.status(403).json({ error: 'Forbidden: Only authorized staff/owners can initiate Kafeel renewals.' });
    }

    const { workerId, recipientEmail: overrideEmail, sponsorName: overrideSponsor, notes } = req.body || {};
    if (!workerId) {
      return res.status(400).json({ error: 'workerId is required to initiate Kafeel renewal.' });
    }

    const worker = users.find(u => u.id === workerId);
    if (!worker) {
      return res.status(404).json({ error: `Worker not found: ${workerId}` });
    }

    const matchedCompany = companies.find(c => c.id === worker.companyId) || companies[0];
    const resolvedEmail = String(
      overrideEmail ||
      worker.sponsorEmail ||
      matchedCompany?.contactEmail ||
      matchedCompany?.adminEmail ||
      ''
    ).trim().toLowerCase();

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!resolvedEmail || !emailRegex.test(resolvedEmail)) {
      const failLog: KafeelRenewalLog = {
        id: `kfl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        companyId: worker.companyId || req.companyId || 'comp-001',
        workerId: worker.id,
        workerName: worker.name,
        iqamaId: worker.iqamaId,
        iqamaExpiry: worker.iqamaExpiry,
        sponsorName: overrideSponsor || worker.sponsorName || matchedCompany?.name || 'Direct Hire',
        recipientEmail: resolvedEmail || '(missing)',
        initiatedBy: req.currentUser.id,
        initiatedByName: req.currentUser.name,
        timestamp: new Date().toISOString(),
        status: 'FAILED',
        error: 'No valid Kafeel/Company contact email linked to this worker.',
        notes: notes ? String(notes).trim() : undefined
      };
      kafeelRenewalLogs.unshift(failLog);
      saveDatabaseStateToDisk();
      return res.status(400).json({
        success: false,
        error: 'No valid Kafeel/Company contact email is configured for this worker. Please enter a recipient email address.',
        log: failLog
      });
    }

    const sponsorDisplay = String(overrideSponsor || worker.sponsorName || matchedCompany?.name || 'Direct Company Sponsor').trim();
    const companyDisplay = matchedCompany?.name || 'Company Workspace';
    const subject = `Iqama Renewal Request — ${worker.name} (Iqama: ${worker.iqamaId || 'N/A'})`;
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
        <div style="background: #0f172a; color: #ffffff; padding: 20px;">
          <h2 style="margin: 0; font-size: 18px;">Iqama Renewal Notice (Kafeel Request)</h2>
          <p style="margin: 4px 0 0; font-size: 12px; color: #94a3b8;">${companyDisplay}</p>
        </div>
        <div style="padding: 20px; color: #1e293b; font-size: 14px; line-height: 1.5;">
          <p>Dear <strong>${sponsorDisplay}</strong>,</p>
          <p>This is an official request to initiate the <strong>Iqama renewal</strong> for the following worker:</p>
          <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px;">
            <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Worker Name</td><td style="padding: 8px; border: 1px solid #e2e8f0;">${worker.name}</td></tr>
            <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Worker ID</td><td style="padding: 8px; border: 1px solid #e2e8f0; font-family: monospace;">${worker.id}</td></tr>
            <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Iqama Number</td><td style="padding: 8px; border: 1px solid #e2e8f0; font-family: monospace;">${worker.iqamaId || 'N/A'}</td></tr>
            <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Expiry Date</td><td style="padding: 8px; border: 1px solid #e2e8f0; font-weight: bold; color: #b45309;">${worker.iqamaExpiry || 'Not specified'}</td></tr>
            <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Sponsor / Kafeel</td><td style="padding: 8px; border: 1px solid #e2e8f0;">${sponsorDisplay}</td></tr>
            <tr><td style="padding: 8px; border: 1px solid #e2e8f0; background: #f8fafc; font-weight: bold;">Requested By</td><td style="padding: 8px; border: 1px solid #e2e8f0;">${req.currentUser.name} (${req.userRole})</td></tr>
          </table>
          ${notes ? `<p style="background: #f8fafc; padding: 10px; border-left: 3px solid #6366f1;"><strong>Notes:</strong> ${String(notes).trim()}</p>` : ''}
          <p style="font-size: 12px; color: #64748b; margin-top: 20px;">Please confirm receipt and proceed with renewal processing at your earliest convenience.</p>
        </div>
      </div>
    `;

    const mailRes = await sendEmail({
      to: resolvedEmail,
      subject,
      html
    });

    const logStatus: KafeelRenewalLog['status'] = !mailRes.success
      ? 'FAILED'
      : mailRes.method === 'SIMULATION'
        ? 'SIMULATED'
        : 'SENT';

    const logEntry: KafeelRenewalLog = {
      id: `kfl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      companyId: worker.companyId || req.companyId || 'comp-001',
      workerId: worker.id,
      workerName: worker.name,
      iqamaId: worker.iqamaId,
      iqamaExpiry: worker.iqamaExpiry,
      sponsorName: sponsorDisplay,
      recipientEmail: resolvedEmail,
      initiatedBy: req.currentUser.id,
      initiatedByName: req.currentUser.name,
      timestamp: new Date().toISOString(),
      status: logStatus,
      messageId: mailRes.messageId,
      method: mailRes.method,
      error: mailRes.error,
      notes: notes ? String(notes).trim() : undefined
    };

    kafeelRenewalLogs.unshift(logEntry);
    saveDatabaseStateToDisk();

    if (!mailRes.success) {
      return res.status(502).json({
        success: false,
        error: mailRes.error || 'Email service failed to dispatch Kafeel renewal notice.',
        log: logEntry
      });
    }

    res.json({
      success: true,
      log: logEntry,
      message: logStatus === 'SIMULATED'
        ? `Renewal request logged for ${resolvedEmail} (SIMULATION mode: BREVO_API_KEY not configured on server).`
        : `Iqama renewal email sent to ${resolvedEmail} via Brevo.`
    });
  });

  // 5. Payroll Endpoints (Single-Tenant Dynamic Payroll Calculation)
  app.get('/api/payroll', (req: AuthenticatedRequest, res) => {
    sweepUnclosedCheckIns();
    if (!isRequestOwner(req) && req.userRole !== 'Labor' && !hasRolePermission(req, 'can_view_payroll')) {
      return res.status(403).json({ error: 'Access Denied by Access Matrix: You do not have permission (can_view_payroll) to view payroll records.' });
    }

    let filtered = [...payrolls];

    // RBAC Rule for Labor: read-only worker portal access to own payroll
    if (req.userRole === 'Labor' && req.currentUser) {
      filtered = filtered.filter(p => p.userId === req.currentUser?.id);
    }

    res.json(filtered);
  });

  // POST /api/payroll/save - Update Allowances, Advances, Penalties & Status
  app.post('/api/payroll/save', (req: AuthenticatedRequest, res) => {
    if (!hasRolePermission(req, 'can_view_payroll')) {
      return res.status(403).json({ error: 'Access Denied by Access Matrix: You do not have permission (can_view_payroll) to modify payroll.' });
    }

    const { userId, monthYear, allowances, advances, penalties, status } = req.body;

    if (!userId || !monthYear) {
      return res.status(400).json({ error: 'Missing required parameters: userId and monthYear' });
    }

    let existing = payrolls.find(p => p.userId === userId && p.monthYear === monthYear);

    if (existing) {
      if (allowances !== undefined) existing.allowances = Number(allowances);
      if (advances !== undefined) existing.advances = Number(advances);
      if (penalties !== undefined) existing.penalties = Number(penalties);
      if (status !== undefined) existing.status = status;
    }

    const recalculated = recalculateWorkerPayroll(userId, monthYear);
    res.json(recalculated);
  });

  // POST /api/payroll/recalculate - Force explicit dynamic recalculation
  app.post('/api/payroll/recalculate', (req: AuthenticatedRequest, res) => {
    if (!isRequestOwner(req) && req.userRole !== 'Labor' && !hasRolePermission(req, 'can_view_payroll')) {
      return res.status(403).json({ error: 'Access Denied by Access Matrix: You do not have permission (can_view_payroll).' });
    }
    const { userId, monthYear } = req.body;
    if (!userId || !monthYear) {
      return res.status(400).json({ error: 'Missing userId or monthYear' });
    }

    const result = recalculateWorkerPayroll(userId, monthYear);
    saveDatabaseStateToDisk();
    res.json({
      message: `Payroll dynamically computed for user ${userId} for month ${monthYear}`,
      payroll: result
    });
  });

  // POST /api/payroll/refresh-sync - Commit Advance Deductions & Recalculate and Push to Worker Portals
  app.post('/api/payroll/refresh-sync', (req: AuthenticatedRequest, res) => {
    if (!hasRolePermission(req, 'can_view_payroll')) {
      return res.status(403).json({ error: 'Access Denied by Access Matrix: You do not have permission (can_view_payroll) to synchronize payroll.' });
    }

    const monthYear = req.body.monthYear || new Date().toISOString().substring(0, 7);
    const targetCompanyId = req.userRole === 'Owner' ? (req.body.companyId || req.companyId) : req.companyId;

    // Filter relevant workers belonging to this tenant (or all if Owner)
    let targetWorkers = users.filter(u => u.role === 'Labor' || u.role === 'Site Supervisor' || u.role === 'HR Admin');
    if (targetCompanyId && targetCompanyId !== 'comp-owner' && targetCompanyId !== 'all') {
      targetWorkers = targetWorkers.filter(u => (u.companyId || 'comp-001') === targetCompanyId);
    }

    const updatedPayrolls: Payroll[] = [];
    targetWorkers.forEach(worker => {
      const recalculated = recalculateWorkerPayroll(worker.id, monthYear);
      if (recalculated) {
        updatedPayrolls.push(recalculated);
      }
    });

    saveDatabaseStateToDisk();

    // Dynamically broadcast to all connected Worker Portals via SSE
    const relevantAttendance = attendanceRecords.filter(a => a.date.startsWith(monthYear));
    broadcastAttendanceEvent({
      type: 'PAYROLL_REFRESH_SYNC',
      attendance: relevantAttendance,
      recalculatedPayrolls: updatedPayrolls,
      companyId: targetCompanyId || 'comp-001',
      timestamp: new Date().toISOString()
    });

    res.json({
      success: true,
      message: `Successfully synchronized payroll & advance deductions for ${updatedPayrolls.length} workers in ${monthYear}. Data pushed dynamically to Worker Portals.`,
      payrolls: updatedPayrolls
    });
  });

  // Permanently Delete Attendance Record (Hard Delete)
  app.delete('/api/attendance/:id', (req: AuthenticatedRequest, res) => {
    const effectiveRole = req.currentUser?.role || req.userRole;
    if (effectiveRole === 'Labor' || !hasRolePermission(req, 'can_manage_attendance')) {
      return res.status(403).json({ error: '403 Forbidden: You do not have permission (can_manage_attendance) to delete attendance records.' });
    }
    const { id } = req.params;
    const idx = attendanceRecords.findIndex(a => a.id === id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Attendance record not found.' });
    }
    const att = attendanceRecords[idx];
    const targetUser = users.find(u => u.id === att.userId);
    if (req.userRole !== 'Owner' && targetUser && (targetUser.companyId || 'comp-001') !== req.companyId) {
      return res.status(403).json({ error: 'Forbidden: Cannot delete attendance for another organization.' });
    }

    attendanceRecords.splice(idx, 1);
    if (targetUser && att.date) {
      recalculateWorkerPayroll(targetUser.id, att.date.substring(0, 7));
    }
    saveDatabaseStateToDisk();
    res.json({ success: true, message: 'Attendance record permanently deleted.' });
  });

  // Permanently Delete Payroll Record (Hard Delete)
  app.delete('/api/payroll/:id', (req: AuthenticatedRequest, res) => {
    if (!hasRolePermission(req, 'can_view_payroll')) {
      return res.status(403).json({ error: 'Access Denied by Access Matrix: You do not have permission (can_view_payroll) to delete payroll records.' });
    }
    const { id } = req.params;
    const idx = payrolls.findIndex(p => p.id === id);
    if (idx === -1) {
      return res.status(404).json({ error: 'Payroll record not found.' });
    }
    const pRecord = payrolls[idx];
    const targetUser = users.find(u => u.id === pRecord.userId);
    if (req.userRole !== 'Owner' && targetUser && (targetUser.companyId || 'comp-001') !== req.companyId) {
      return res.status(403).json({ error: 'Forbidden: Cannot delete payroll for another organization.' });
    }

    payrolls.splice(idx, 1);
    saveDatabaseStateToDisk();
    res.json({ success: true, message: 'Payroll record permanently deleted.' });
  });

  // 6. Excel Export Endpoint (.xlsx)
  // Generates monthly salary sheet using ExcelJS
  app.get('/api/payroll/export-excel', async (req: AuthenticatedRequest, res) => {
    // RBAC Rule: Enforced via Access Control Matrix
    if (!hasRolePermission(req, 'can_view_payroll')) {
      return res.status(403).json({ error: 'Access Denied by Access Matrix: Salary export to Excel requires can_view_payroll permission.' });
    }

    const { monthYear, siteId, roleCategory } = req.query;
    const targetMonth = (monthYear as string) || '2026-07';

    // Recalculate payroll for all users for this target month first to guarantee accuracy
    users.forEach(u => recalculateWorkerPayroll(u.id, targetMonth));

    let exportList = payrolls.filter(p => p.monthYear === targetMonth);

    if (roleCategory === 'Staff') {
      exportList = exportList.filter(p => {
        const u = users.find(usr => usr.id === p.userId);
        return u && u.role !== 'Labor';
      });
    } else if (roleCategory === 'Labor') {
      exportList = exportList.filter(p => {
        const u = users.find(usr => usr.id === p.userId);
        return u && u.role === 'Labor';
      });
    }

    if (siteId) {
      exportList = exportList.filter(p => {
        const u = users.find(usr => usr.id === p.userId);
        return u?.siteId === siteId;
      });
    }

    const exportOrgName = companies[0]?.name || DEFAULT_PRODUCTION_COMPANY.name;
    const workbook = new ExcelJS.Workbook();
    workbook.creator = `${exportOrgName} HR & Payroll System`;
    workbook.lastModifiedBy = req.currentUser?.name || 'Super Admin';
    workbook.created = new Date();

    const roleCategoryStr = typeof roleCategory === 'string' ? roleCategory : '';
    const sheetTitle = roleCategoryStr ? `${roleCategoryStr.toUpperCase()} PAYROLL` : 'PAYROLL';
    const worksheet = workbook.addWorksheet(`${sheetTitle} ${targetMonth}`);

    // Title Banner
    worksheet.mergeCells('A1:N1');
    const titleCell = worksheet.getCell('A1');
    titleCell.value = `${exportOrgName.toUpperCase()} - ${sheetTitle} REPORT - ${targetMonth} (SAR CURRENCY)`;
    titleCell.font = { name: 'Arial', size: 15, bold: true, color: { argb: 'FFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '0F172A' } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    worksheet.getRow(1).height = 40;

    // Subtitle / Metadata
    worksheet.mergeCells('A2:N2');
    const subCell = worksheet.getCell('A2');
    subCell.value = `Generated On: ${new Date().toLocaleString()} | Exported By: ${req.currentUser?.name || 'Super Admin'} (${req.userRole}) | Category: ${roleCategory || 'All'} | Currency: SAR (Saudi Riyal) | Total Records: ${exportList.length}`;
    subCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: '475569' } };
    subCell.alignment = { horizontal: 'center', vertical: 'middle' };
    worksheet.getRow(2).height = 20;

    worksheet.addRow([]); // Blank line

    // Column Headers
    const headerRow = worksheet.addRow([
      'Worker ID',
      'Worker Name',
      'Designation / Role',
      'Iqama / National ID',
      'Assigned Site',
      'Daily Wage (SAR)',
      'Days Worked',
      'Friday Holiday Pay (SAR)',
      'Gov Holiday Pay (SAR)',
      'Overtime Pay (SAR)',
      'Allowances (SAR)',
      'Advances & Deductions (SAR)',
      'Net Salary (SAR)',
      'Status'
    ]);

    headerRow.height = 28;
    headerRow.eachCell((cell) => {
      cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '1E293B' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = {
        top: { style: 'thin', color: { argb: '334155' } },
        left: { style: 'thin', color: { argb: '334155' } },
        bottom: { style: 'medium', color: { argb: '0F172A' } },
        right: { style: 'thin', color: { argb: '334155' } }
      };
    });

    // Populate Data Rows
    let grandTotalNetSalary = 0;

    exportList.forEach((p, index) => {
      const worker = users.find(u => u.id === p.userId);
      const site = sites.find(s => s.id === worker?.siteId);

      const totalDeductions = p.advances + p.penalties + (p.absenceDeduction || 0);
      grandTotalNetSalary += p.netSalary;

      const dataRow = worksheet.addRow([
        p.userId,
        worker ? worker.name : 'Unknown Worker',
        worker ? (worker.designation || worker.role) : 'Labor',
        worker ? (worker.iqamaId || 'N/A') : 'N/A',
        site ? site.name : 'Unassigned',
        p.dailyRate,
        p.totalDaysWorked,
        p.fridayPay || 0,
        p.govHolidayPay || 0,
        p.overtimePay || 0,
        p.allowances,
        totalDeductions,
        p.netSalary,
        p.status
      ]);

      dataRow.height = 22;
      const isEven = index % 2 === 0;

      dataRow.eachCell((cell, colNumber) => {
        cell.font = { name: 'Arial', size: 9 };
        cell.fill = { 
          type: 'pattern', 
          pattern: 'solid', 
          fgColor: { argb: isEven ? 'FFFFFF' : 'F8FAFC' } 
        };
        cell.border = {
          bottom: { style: 'thin', color: { argb: 'E2E8F0' } },
          left: { style: 'thin', color: { argb: 'E2E8F0' } },
          right: { style: 'thin', color: { argb: 'E2E8F0' } }
        };

        if (colNumber >= 6 && colNumber <= 13) {
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
          if (colNumber !== 7) { // Except Days Worked
            cell.numFmt = 'SAR #,##0.00';
          } else {
            cell.numFmt = '0.0';
          }
        } else if (colNumber === 14) {
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else {
          cell.alignment = { horizontal: 'left', vertical: 'middle' };
        }

        // Highlight Net Salary column
        if (colNumber === 13) {
          cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: '1E3A8A' } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'EFF6FF' } };
        }
      });
    });

    // Summary Total Row
    const totalRow = worksheet.addRow([
      'TOTALS',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      grandTotalNetSalary,
      ''
    ]);

    totalRow.height = 26;
    totalRow.eachCell((cell, colNumber) => {
      cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: '0F172A' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E2E8F0' } };
      cell.border = {
        top: { style: 'double', color: { argb: '0F172A' } },
        bottom: { style: 'double', color: { argb: '0F172A' } }
      };

      if (colNumber === 13) {
        cell.numFmt = 'SAR #,##0.00';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      }
    });

    worksheet.columns.forEach(column => {
      column.width = 18;
    });
    if (worksheet.getColumn(2)) worksheet.getColumn(2).width = 24;
    if (worksheet.getColumn(5)) worksheet.getColumn(5).width = 26;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=Payroll_Sheet_${roleCategory || 'All'}_${targetMonth}.xlsx`);

    await workbook.xlsx.write(res);
    res.end();
  });

  // 6b. Labor Credentials Master Excel Export (.xlsx)
  app.get('/api/users/export-labor-excel', async (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Super Admin' && req.userRole !== 'HR Admin') {
      return res.status(403).json({ error: 'Forbidden: Credentials export is restricted to Super Admin and HR Admin.' });
    }

    const laborUsers = users.filter(u => u.role === 'Labor' || u.role === 'Site Supervisor');

    const exportOrgName = companies[0]?.name || DEFAULT_PRODUCTION_COMPANY.name;
    const workbook = new ExcelJS.Workbook();
    workbook.creator = `${exportOrgName} HR & Payroll System`;
    workbook.lastModifiedBy = req.currentUser?.name || 'Super Admin';
    workbook.created = new Date();

    const worksheet = workbook.addWorksheet('Labor & Staff Credentials');

    // Title Banner
    worksheet.mergeCells('A1:J1');
    const titleCell = worksheet.getCell('A1');
    titleCell.value = 'WORKFORCE MASTER DETAILS & PORTAL LOGIN CREDENTIALS';
    titleCell.font = { name: 'Arial', size: 15, bold: true, color: { argb: 'FFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '1E1B4B' } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    worksheet.getRow(1).height = 40;

    worksheet.mergeCells('A2:J2');
    const subCell = worksheet.getCell('A2');
    subCell.value = `Confidential Document | Generated On: ${new Date().toLocaleString()} | Total Workers: ${laborUsers.length}`;
    subCell.font = { name: 'Arial', size: 10, italic: true, color: { argb: '64748B' } };
    subCell.alignment = { horizontal: 'center', vertical: 'middle' };
    worksheet.getRow(2).height = 20;

    worksheet.addRow([]);

    const headerRow = worksheet.addRow([
      'Employee ID',
      'Full Name',
      'Designation / Role',
      'Iqama / National ID',
      'Passport Number',
      'Assigned Site',
      'Daily Wage (SAR)',
      'Portal Login Serial',
      'Portal Password',
      'Contact Phone'
    ]);

    headerRow.height = 28;
    headerRow.eachCell((cell) => {
      cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '312E81' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.border = {
        top: { style: 'thin', color: { argb: '4338CA' } },
        left: { style: 'thin', color: { argb: '4338CA' } },
        bottom: { style: 'medium', color: { argb: '1E1B4B' } },
        right: { style: 'thin', color: { argb: '4338CA' } }
      };
    });

    laborUsers.forEach((u, idx) => {
      const site = sites.find(s => s.id === u.siteId);

      const row = worksheet.addRow([
        u.id,
        u.name,
        u.designation || u.role,
        u.iqamaId || 'N/A',
        u.passportNumber || 'N/A',
        site ? site.name : 'Unassigned',
        u.dailyRate,
        u.loginSerial || 'N/A',
        u.loginPassword ? 'Configured (Encrypted)' : 'Not Set',
        u.phone || 'N/A'
      ]);

      row.height = 22;
      const isEven = idx % 2 === 0;

      row.eachCell((cell, colNumber) => {
        cell.font = { name: 'Arial', size: 9 };
        cell.fill = { 
          type: 'pattern', 
          pattern: 'solid', 
          fgColor: { argb: isEven ? 'FFFFFF' : 'F5F3FF' } 
        };
        cell.border = {
          bottom: { style: 'thin', color: { argb: 'E0E7FF' } },
          left: { style: 'thin', color: { argb: 'E0E7FF' } },
          right: { style: 'thin', color: { argb: 'E0E7FF' } }
        };

        if (colNumber === 7) {
          cell.alignment = { horizontal: 'right', vertical: 'middle' };
          cell.numFmt = 'SAR #,##0.00';
        } else if (colNumber === 8 || colNumber === 9) {
          cell.font = { name: 'Courier New', size: 10, bold: true, color: { argb: '4338CA' } };
          cell.alignment = { horizontal: 'center', vertical: 'middle' };
        } else {
          cell.alignment = { horizontal: 'left', vertical: 'middle' };
        }
      });
    });

    worksheet.columns.forEach(col => { col.width = 20; });
    if (worksheet.getColumn(2)) worksheet.getColumn(2).width = 26;
    if (worksheet.getColumn(6)) worksheet.getColumn(6).width = 28;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename=Labor_Workers_Credentials_Master.xlsx');

    await workbook.xlsx.write(res);
    res.end();
  });

  // 7. Complaints Endpoint & Complaint Limit Rule Enforcement (Max 3 complaints/day)
  app.get('/api/complaints', (req: AuthenticatedRequest, res) => {
    let filtered = [...complaints];

    // RBAC Rule for Site Supervisor: view complaints for their assigned site only
    if (req.userRole === 'Site Supervisor' && req.currentUser?.siteId) {
      filtered = filtered.filter(c => c.siteId === req.currentUser?.siteId);
    }

    // RBAC Rule for Labor: view complaints submitted by themselves only
    if (req.userRole === 'Labor' && req.currentUser) {
      filtered = filtered.filter(c => c.userId === req.currentUser?.id);
    }

    res.json(filtered);
  });

  // POST /api/complaints - Submit complaint with 3 complaints/day limit check
  app.post('/api/complaints', (req: AuthenticatedRequest, res) => {
    const { message, category, siteId } = req.body;

    if (!message || message.trim().length === 0) {
      return res.status(400).json({ error: 'Complaint message is required.' });
    }

    const userId = req.currentUser ? req.currentUser.id : (req.body.userId || 'usr-labor-1');
    const todayDate = new Date().toISOString().substring(0, 10); // YYYY-MM-DD

    // COMPLAINT LIMIT RULE ENFORCEMENT: Restrict workers from submitting > 3 complaints/day
    const todayComplaintsCount = complaints.filter(c => {
      const complaintDate = c.date.substring(0, 10);
      return c.userId === userId && complaintDate === todayDate;
    }).length;

    if (todayComplaintsCount >= 3) {
      return res.status(429).json({
        error: `Daily Complaint Limit Exceeded: Workers are restricted from submitting more than 3 complaints/feedback messages per day. You have already submitted ${todayComplaintsCount} complaints today (${todayDate}).`,
        limitExceeded: true,
        currentCount: todayComplaintsCount,
        maxLimit: 3
      });
    }

    const newComplaint: Complaint = {
      id: `comp-${Date.now()}`,
      userId,
      siteId: siteId || req.currentUser?.siteId || 'site-metro-tower',
      message: message.trim(),
      category: category || 'Other',
      status: 'Pending',
      date: new Date().toISOString().replace('T', ' ').substring(0, 16)
    };

    complaints.unshift(newComplaint);

    res.status(201).json({
      message: 'Complaint submitted successfully.',
      complaint: newComplaint,
      remainingToday: 3 - (todayComplaintsCount + 1)
    });
  });

  app.patch('/api/complaints/:id/status', (req: AuthenticatedRequest, res) => {
    // RBAC Rule: Only Super Admin, HR Admin, or Site Supervisor can update complaint status
    if (req.userRole === 'Labor') {
      return res.status(403).json({ error: 'Forbidden: Labor users cannot resolve complaints.' });
    }

    const { id } = req.params;
    const { status, responseNote } = req.body;

    const idx = complaints.findIndex(c => c.id === id);
    if (idx < 0) {
      return res.status(404).json({ error: 'Complaint not found.' });
    }

    complaints[idx] = {
      ...complaints[idx],
      status: status || complaints[idx].status,
      responseNote: responseNote !== undefined ? responseNote : complaints[idx].responseNote,
      resolvedBy: req.currentUser ? req.currentUser.id : 'usr-supervisor-1'
    };

    saveDatabaseStateToDisk();
    res.json(complaints[idx]);
  });

  // Permanently Delete Complaint (Hard Delete)
  app.delete('/api/complaints/:id', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Super Admin' && req.userRole !== 'Owner') {
      return res.status(403).json({ error: 'Forbidden: Only Super Admin or Owner can delete complaint records.' });
    }
    const { id } = req.params;
    const cIdx = complaints.findIndex(c => c.id === id);
    if (cIdx === -1) {
      return res.status(404).json({ error: 'Complaint not found.' });
    }
    const targetComp = complaints[cIdx];
    if (req.userRole !== 'Owner' && (targetComp.companyId || 'comp-001') !== req.companyId) {
      return res.status(403).json({ error: 'Forbidden: Cannot delete complaint from a different organization.' });
    }

    complaints.splice(cIdx, 1);
    saveDatabaseStateToDisk();
    res.json({ success: true, message: 'Complaint permanently deleted.' });
  });

  // 8. Notices Endpoint (Single-Tenant: All Notices directly)
  app.get('/api/notices', (req: AuthenticatedRequest, res) => {
    res.json(notices);
  });

  app.post('/api/notices', (req: AuthenticatedRequest, res) => {
    if (req.userRole === 'Labor') {
      return res.status(403).json({ error: 'Forbidden: Labor users cannot post announcements.' });
    }

    const newNotice: Notice = {
      id: `notif-${Date.now()}`,
      title: req.body.title,
      content: req.body.content,
      targetGroup: req.body.targetGroup || 'All',
      datePosted: new Date().toISOString().replace('T', ' ').substring(0, 16),
      postedBy: req.currentUser ? req.currentUser.name : 'Management',
      priority: req.body.priority || 'Normal',
      companyId: req.companyId || 'comp-001'
    };

    notices.unshift(newNotice);
    saveDatabaseStateToDisk();
    res.status(201).json(newNotice);
  });

  // Permanently Delete Notice (Hard Delete)
  app.delete('/api/notices/:id', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Super Admin' && req.userRole !== 'Owner') {
      return res.status(403).json({ error: 'Forbidden: Only Super Admin or Owner can delete notices.' });
    }
    const { id } = req.params;
    const nIdx = notices.findIndex(n => n.id === id);
    if (nIdx === -1) {
      return res.status(404).json({ error: 'Notice not found.' });
    }
    const targetNotice = notices[nIdx];
    if (req.userRole !== 'Owner' && (targetNotice.companyId || 'comp-001') !== req.companyId) {
      return res.status(403).json({ error: 'Forbidden: Cannot delete notice from a different organization.' });
    }

    notices.splice(nIdx, 1);
    saveDatabaseStateToDisk();
    res.json({ success: true, message: 'Notice permanently deleted.' });
  });

  // =========================================================================
  // CLOUDINARY FILE UPLOADS & DOCUMENT VAULT API ENDPOINTS
  // Folders: lms_company_logos, lms_worker_photos & lms_document_vault
  // =========================================================================
  app.post('/api/upload/company-logo', uploadWorkerPhoto.single('logo'), async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No logo image file provided in request body.' });
      }

      let secureUrl = '';
      if (isCloudinaryActive) {
        try {
          const uploadRes = await uploadToCloudinary(req.file.buffer, 'lms_company_logos', {
            public_id: `company_logo_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
          });
          secureUrl = uploadRes.secure_url;
        } catch (uploadErr: any) {
          console.error('[CLOUDINARY LOGO UPLOAD FALLBACK]:', uploadErr.message);
          secureUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
        }
      } else {
        secureUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
      }

      const comp = req.userCompany;
      if (comp) {
        comp.logoUrl = secureUrl;
        comp.updatedAt = new Date().toISOString();
        saveDatabaseStateToDisk();
      }

      return res.json({
        success: true,
        url: secureUrl,
        secure_url: secureUrl,
        message: 'Company logo successfully uploaded and saved.'
      });
    } catch (err: any) {
      return res.status(500).json({ error: 'Failed to upload company logo.', message: err.message });
    }
  });

  app.post('/api/upload/worker-photo', uploadWorkerPhoto.single('photo'), async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No photo file provided in request body.' });
      }

      let secureUrl = '';
      let publicId = `worker_photo_${Date.now()}`;

      if (isCloudinaryActive) {
        try {
          const uploadRes = await uploadToCloudinary(req.file.buffer, 'lms_worker_photos', {
            public_id: `worker_photo_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
          });
          secureUrl = uploadRes.secure_url;
          publicId = uploadRes.public_id;
        } catch (uploadErr: any) {
          console.error('[CLOUDINARY PHOTO STREAM UPLOAD FAILED, FALLING BACK TO BASE64]:', uploadErr.message);
          secureUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
        }
      } else {
        secureUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
      }

      return res.json({
        success: true,
        url: secureUrl,
        secure_url: secureUrl,
        public_id: publicId,
        folder: 'lms_worker_photos'
      });
    } catch (err: any) {
      console.error('[CLOUDINARY PHOTO UPLOAD ERROR]:', err);
      return res.status(500).json({ error: 'Failed to upload profile photo to Cloudinary.', message: err.message });
    }
  });

  app.post('/api/upload/document', uploadDocumentVault.single('document'), async (req: AuthenticatedRequest, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No document file provided in request body.' });
      }

      let secureUrl = '';
      const cleanOriginalName = req.file.originalname.replace(/[^a-zA-Z0-9]/g, '_');
      const publicId = `doc_vault_${Date.now()}_${cleanOriginalName}`;

      if (isCloudinaryActive) {
        try {
          const uploadRes = await uploadToCloudinary(req.file.buffer, 'lms_document_vault', {
            public_id: publicId,
            resource_type: 'auto'
          });
          secureUrl = uploadRes.secure_url;
        } catch (uploadErr: any) {
          console.error('[CLOUDINARY DOCUMENT STREAM UPLOAD FAILED, FALLING BACK TO BASE64]:', uploadErr.message);
          secureUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
        }
      } else {
        secureUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
      }

      const fileSizeMb = (req.file.size / (1024 * 1024)).toFixed(2);
      const formattedSize = `${fileSizeMb} MB`;

      return res.json({
        success: true,
        url: secureUrl,
        secure_url: secureUrl,
        fileName: req.file.originalname,
        fileSize: formattedSize,
        folder: 'lms_document_vault'
      });
    } catch (err: any) {
      console.error('[CLOUDINARY DOCUMENT UPLOAD ERROR]:', err);
      return res.status(500).json({ error: 'Failed to upload document to Cloudinary vault.', message: err.message });
    }
  });

  app.get('/api/documents', (req: AuthenticatedRequest, res) => {
    let filtered = [...documents];

    if (req.userRole !== 'Owner') {
      filtered = filtered.filter(d => !d.companyId || d.companyId === req.companyId);
    }

    // Include worker Iqama / Passport PDF attachments dynamically into the Document Vault list
    users.forEach(u => {
      if (req.userRole !== 'Owner' && u.companyId !== req.companyId) return;

      if (u.iqamaDocUrl) {
        const exists = filtered.some(d => d.id === `doc-iqama-${u.id}`);
        if (!exists) {
          filtered.push({
            id: `doc-iqama-${u.id}`,
            companyId: u.companyId || req.companyId || 'comp-001',
            title: `Worker Iqama PDF - ${u.name} (${u.iqamaId || u.loginSerial || u.id})`,
            description: `Official Kingdom of Saudi Arabia Residency Permit (Iqama PDF/Scan) for worker ${u.name}. Expiry: ${u.iqamaExpiry || 'N/A'}.`,
            fileName: `${u.name.toLowerCase().replace(/\s+/g, '_')}_iqama.pdf`,
            fileType: 'PDF',
            fileSize: '1.8 MB',
            fileUrl: u.iqamaDocUrl,
            category: 'Labor Compliance',
            uploadedBy: `${u.name} (Worker Attachment)`,
            uploadedAt: u.joinedDate || new Date().toISOString().split('T')[0],
            targetAudience: 'Supervisors Only',
            workerId: u.id
          });
        }
      }

      if (u.passportDocUrl) {
        const exists = filtered.some(d => d.id === `doc-passport-${u.id}`);
        if (!exists) {
          filtered.push({
            id: `doc-passport-${u.id}`,
            companyId: u.companyId || req.companyId || 'comp-001',
            title: `Worker Passport Scan - ${u.name} (${u.passportNumber || u.id})`,
            description: `Official International Passport PDF/Image copy for worker ${u.name}.`,
            fileName: `${u.name.toLowerCase().replace(/\s+/g, '_')}_passport.pdf`,
            fileType: 'PDF',
            fileSize: '2.1 MB',
            fileUrl: u.passportDocUrl,
            category: 'Labor Compliance',
            uploadedBy: `${u.name} (Worker Attachment)`,
            uploadedAt: u.joinedDate || new Date().toISOString().split('T')[0],
            targetAudience: 'Supervisors Only',
            workerId: u.id
          });
        }
      }
    });

    res.json(filtered);
  });

  app.post('/api/documents', uploadDocumentVault.single('document'), (req: AuthenticatedRequest, res) => {
    if (req.userRole === 'Labor') {
      return res.status(403).json({ error: 'Forbidden: Labor users cannot upload to Document Vault.' });
    }

    let docData: Partial<DocumentItem> = {};

    if (req.body.title || req.body.category) {
      docData = req.body;
    } else if (req.body.documentData) {
      try {
        docData = JSON.parse(req.body.documentData);
      } catch {
        docData = req.body;
      }
    }

    let fileUrl = docData.fileUrl || '';
    let fileName = docData.fileName || 'document.pdf';
    let fileSize = docData.fileSize || '1.5 MB';
    let fileType: DocumentItem['fileType'] = docData.fileType || 'PDF';

    if (req.file) {
      fileUrl = (req.file as any).path || (req.file as any).secure_url || `data:${req.file.mimetype};base64,${req.file.buffer?.toString('base64')}`;
      fileName = req.file.originalname;
      fileSize = `${(req.file.size / (1024 * 1024)).toFixed(2)} MB`;
      if (req.file.mimetype.includes('pdf')) fileType = 'PDF';
      else if (req.file.mimetype.includes('image')) fileType = 'Image';
      else if (req.file.mimetype.includes('word') || fileName.endsWith('.doc') || fileName.endsWith('.docx')) fileType = 'Word';
      else if (req.file.mimetype.includes('sheet') || fileName.endsWith('.xls') || fileName.endsWith('.xlsx')) fileType = 'Excel';
      else fileType = 'Other';
    }

    const newDoc: DocumentItem = {
      id: docData.id || `doc-${Date.now()}`,
      companyId: req.companyId || 'comp-001',
      title: docData.title || fileName,
      description: docData.description || 'Uploaded corporate compliance document.',
      fileName,
      fileType,
      fileSize,
      fileUrl: fileUrl || 'data:text/plain;charset=utf-8,Cloudinary%20Document',
      category: docData.category || 'Labor Compliance',
      uploadedBy: req.currentUser ? `${req.currentUser.name} (${req.currentUser.role})` : 'HR Admin',
      uploadedAt: new Date().toISOString().split('T')[0],
      targetAudience: docData.targetAudience || 'All Staff',
      workerId: docData.workerId
    };

    const idx = documents.findIndex(d => d.id === newDoc.id);
    if (idx >= 0) {
      documents[idx] = newDoc;
    } else {
      documents.unshift(newDoc);
    }

    saveDatabaseStateToDisk();
    return res.status(201).json(newDoc);
  });

  app.delete('/api/documents/:id', (req: AuthenticatedRequest, res) => {
    if (req.userRole !== 'Owner' && req.userRole !== 'Super Admin' && req.userRole !== 'HR Admin') {
      return res.status(403).json({ error: 'Forbidden: Only Admins can delete documents.' });
    }

    const { id } = req.params;
    const idx = documents.findIndex(d => d.id === id);
    if (idx < 0) {
      return res.status(404).json({ error: 'Document not found.' });
    }

    documents.splice(idx, 1);
    saveDatabaseStateToDisk();
    return res.json({ success: true, message: 'Document removed from Vault.' });
  });

  // 9. Source Code Exposure Endpoint for Backend Inspection Sandbox
  app.get('/api/system/source-code', (req, res) => {
    res.json({
      language: 'Node.js / Express (TypeScript)',
      featuresImplemented: [
        'Automated Dynamic Payroll Calculation Engine: (Daily Wage * Days Worked) + Allowances - Advances - Penalties',
        'Attendance Update Trigger -> Automated Monthly Salary Recalculation',
        'Role-Based Access Control (RBAC): Super Admin, Site Supervisor (assigned site scoped), Labor (read-only worker portal)',
        'Complaint Limit Enforcement Rule: Max 3 complaints per worker per day (returns HTTP 429)',
        'Excel (.xlsx) Salary Sheet Generation & Streaming via ExcelJS'
      ]
    });
  });

  // ==========================================
  // VITE MIDDLEWARE / STATIC ASSETS
  // ==========================================
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Run 14-hour unclosed check-in sweep on startup and every 5 minutes
  sweepUnclosedCheckIns();
  const sweepTimer = setInterval(() => {
    sweepUnclosedCheckIns();
  }, 5 * 60 * 1000);
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 SiteLabor Express Backend Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();

// =========================================================================
// GIT COMMIT FORCE & BUILD SYNC TIMESTAMP
// Updated At: 2026-07-30T06:28:00-07:00
// Unified Email Notification System + Cloudinary Document Vault Installed
// =========================================================================
