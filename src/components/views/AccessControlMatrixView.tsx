import React, { useState, useEffect } from 'react';
import { User, UserRole, RolePrivilegeKey, RolePermissionMatrix } from '../../types';
import { DEFAULT_ROLE_PERMISSIONS_MATRIX } from '../../lib/storage';
import { savePermissionsMatrixApi, purgeSampleDataApi } from '../../lib/api';
import {
  ShieldCheck,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Save,
  Building2,
  Users,
  CalendarCheck,
  DollarSign,
  Trash2,
  RefreshCw,
  X
} from 'lucide-react';

interface AccessControlMatrixViewProps {
  currentUser: User;
  permissionsMatrix?: RolePermissionMatrix;
  onSavePermissionsMatrix?: (nextMatrix: RolePermissionMatrix) => Promise<RolePermissionMatrix>;
  onPurgeComplete?: () => Promise<void>;
  isProductionMode?: boolean;
  lang?: string;
}

export const AccessControlMatrixView: React.FC<AccessControlMatrixViewProps> = ({
  currentUser,
  permissionsMatrix,
  onSavePermissionsMatrix,
  onPurgeComplete
}) => {
  const isOwner =
    currentUser.role === 'Owner' ||
    ['umarchoudhary259@gmail.com', 'umarchaudhary259@gmail.com', 'unitedrpower@gmail.com'].includes(
      (currentUser.email || '').trim().toLowerCase()
    );

  const [localMatrix, setLocalMatrix] = useState<RolePermissionMatrix>(
    () => permissionsMatrix || DEFAULT_ROLE_PERMISSIONS_MATRIX
  );
  const [isSaving, setIsSaving] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Double-confirmation Purge Sample Data state
  const [purgeStep, setPurgeStep] = useState<0 | 1 | 2>(0);
  const [purgeConfirmText, setPurgeConfirmText] = useState('');
  const [isPurging, setIsPurging] = useState(false);
  const [purgeResultMsg, setPurgeResultMsg] = useState('');
  const [purgeErrorMsg, setPurgeErrorMsg] = useState('');

  // Sync local draft whenever persisted matrix refreshes from backend
  useEffect(() => {
    if (permissionsMatrix) {
      setLocalMatrix(permissionsMatrix);
    }
  }, [permissionsMatrix]);

  if (!isOwner) {
    return (
      <div className="p-8 max-w-2xl mx-auto mt-12 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 rounded-3xl shadow-xl text-center space-y-4">
        <div className="w-16 h-16 bg-red-100 dark:bg-red-950 text-red-600 rounded-2xl mx-auto flex items-center justify-center border border-red-200">
          <Lock className="w-8 h-8" />
        </div>
        <h2 className="text-2xl font-black text-slate-900 dark:text-white">403 • Unauthorized Access</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          This Super Owner Access Control Matrix is strictly restricted to the Master Owner. You do not have permission to view or modify system-wide security policies.
        </p>
      </div>
    );
  }

  const togglePermission = (role: UserRole, permKey: RolePrivilegeKey) => {
    if (role === 'Owner') return;
    setSuccessMsg('');
    setErrorMsg('');
    setLocalMatrix((prev) => ({
      ...prev,
      [role]: {
        ...prev[role],
        [permKey]: !prev[role]?.[permKey]
      }
    }));
  };

  const handleSave = async () => {
    setIsSaving(true);
    setSuccessMsg('');
    setErrorMsg('');
    try {
      let saved: RolePermissionMatrix;
      if (onSavePermissionsMatrix) {
        saved = await onSavePermissionsMatrix(localMatrix);
      } else {
        const res = await savePermissionsMatrixApi(localMatrix, currentUser);
        saved = res.permissions;
      }
      setLocalMatrix(saved);
      setSuccessMsg('Access Control Matrix saved to database and enforced across all API routes and active sessions.');
      setTimeout(() => setSuccessMsg(''), 4500);
    } catch (err: any) {
      // Do NOT revert localMatrix on failure; display clear error details
      setErrorMsg(
        `Failed to save Access Matrix to backend database: ${err?.message || 'Unknown server error'}. Your edited toggles remain on screen — please retry.`
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleExecutePurge = async () => {
    if (purgeConfirmText.trim().toUpperCase() !== 'PURGE') return;
    setIsPurging(true);
    setPurgeErrorMsg('');
    setPurgeResultMsg('');
    try {
      const res = await purgeSampleDataApi(currentUser);
      if (onPurgeComplete) {
        await onPurgeComplete();
      }
      setPurgeResultMsg(res.message || 'All sample/demo records permanently purged. Master Owner account and Access Matrix preserved.');
      setPurgeStep(0);
      setPurgeConfirmText('');
    } catch (err: any) {
      setPurgeErrorMsg(err?.message || 'Failed to purge sample data.');
    } finally {
      setIsPurging(false);
    }
  };

  const rolesList: { role: UserRole; label: string }[] = [
    { role: 'Super Admin', label: 'Admin (Super Admin)' },
    { role: 'HR Admin', label: 'HR (HR Admin)' },
    { role: 'Site Supervisor', label: 'Manager / Foreman' },
    { role: 'Labor', label: 'Worker (Labor)' }
  ];

  const privilegeRows: {
    key: RolePrivilegeKey;
    title: string;
    icon: React.ComponentType<{ className?: string }>;
    iconColor: string;
    codeColor: string;
  }[] = [
    {
      key: 'can_create_sites',
      title: 'Create / Add Construction Sites',
      icon: Building2,
      iconColor: 'text-indigo-600',
      codeColor: 'text-indigo-600'
    },
    {
      key: 'can_delete_sites',
      title: 'Permanent Site Delete',
      icon: Building2,
      iconColor: 'text-red-600',
      codeColor: 'text-red-600'
    },
    {
      key: 'can_add_staff_workers',
      title: 'Add Staff & Workers / Invite',
      icon: Users,
      iconColor: 'text-blue-600',
      codeColor: 'text-blue-600'
    },
    {
      key: 'can_manage_attendance',
      title: 'Mark / Scan QR Attendance',
      icon: CalendarCheck,
      iconColor: 'text-amber-600',
      codeColor: 'text-amber-600'
    },
    {
      key: 'can_view_payroll',
      title: 'View / Print Payroll Worksheet',
      icon: DollarSign,
      iconColor: 'text-emerald-600',
      codeColor: 'text-emerald-600'
    }
  ];

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 lg:p-8 space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 text-white rounded-3xl p-6 sm:p-8 shadow-xl border border-slate-800 relative overflow-hidden flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-amber-500/20 border border-amber-500/30 rounded-full text-amber-300 text-xs font-extrabold uppercase">
            <ShieldCheck className="w-4 h-4" />
            <span>Super Owner Exclusive Control</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight">Granular Role & Permission Access Matrix</h1>
          <p className="text-xs sm:text-sm text-slate-300 max-w-2xl">
            Configure and persist privileges for Admin, HR, Manager / Foreman, and Workers. Rules are stored in the server database and enforced across UI controls and backend API guards.
          </p>
        </div>

        <button
          id="btn-save-access-matrix"
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className="px-5 py-3 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-extrabold rounded-2xl text-xs sm:text-sm flex items-center gap-2 shadow-lg shadow-indigo-600/30 transition-all cursor-pointer"
        >
          {isSaving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          <span>{isSaving ? 'Saving to Database...' : 'Save Access Matrix'}</span>
        </button>
      </div>

      {successMsg && (
        <div className="p-4 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-2xl text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 bg-rose-50 dark:bg-rose-950/60 border border-rose-300 dark:border-rose-800 rounded-2xl text-rose-800 dark:text-rose-200 text-xs font-bold flex items-start gap-2">
          <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Permissions Matrix Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-xl overflow-hidden">
        <div className="p-5 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl border border-indigo-100 dark:border-indigo-900">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">Role Permission Matrix</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Toggle operational capabilities per role and click Save Access Matrix</p>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 text-xs uppercase font-extrabold tracking-wider border-b border-slate-200 dark:border-slate-800">
                <th className="p-4">Operational Privilege</th>
                <th className="p-4 text-center">Master Owner</th>
                {rolesList.map(({ role, label }) => (
                  <th key={role} className="p-4 text-center">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {privilegeRows.map(({ key, title, icon: Icon, iconColor, codeColor }) => (
                <tr key={key} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                  <td className="p-4 font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                    <Icon className={`w-4 h-4 ${iconColor}`} />
                    <span>
                      {title} (<code className={`${codeColor} font-mono`}>{key}</code>)
                    </span>
                  </td>
                  <td className="p-4 text-center">
                    <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 font-bold rounded-full text-[11px]">
                      Always Allowed
                    </span>
                  </td>
                  {rolesList.map(({ role }) => (
                    <td key={role} className="p-4 text-center">
                      <input
                        type="checkbox"
                        aria-label={`${role} ${key}`}
                        checked={Boolean(localMatrix[role]?.[key])}
                        onChange={() => togglePermission(role, key)}
                        className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Super Owner-Only Production Data Hygiene / Purge Sample Data */}
      <div className="bg-white dark:bg-slate-900 border-2 border-rose-200 dark:border-rose-900/70 rounded-3xl shadow-lg p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-rose-600 font-extrabold text-xs uppercase tracking-wider">
              <AlertTriangle className="w-4 h-4" />
              <span>Live Production Data Maintenance (Owner Only)</span>
            </div>
            <h3 className="text-lg font-black text-slate-900 dark:text-white">Reset / Purge Sample & Company Data</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 max-w-2xl">
              Remove all leftover demo/sample sites, workers, staff, attendance logs, payroll sheets, complaints, notices, and documents for a clean company workspace. Your <strong>Master Owner account</strong> and <strong>Access Matrix rules</strong> are preserved.
            </p>
          </div>

          <button
            id="btn-open-purge-sample-data"
            type="button"
            onClick={() => {
              setPurgeStep(1);
              setPurgeConfirmText('');
              setPurgeErrorMsg('');
            }}
            className="px-4 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-extrabold rounded-xl text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer shrink-0"
          >
            <Trash2 className="w-4 h-4" />
            <span>Reset / Purge Sample Data</span>
          </button>
        </div>

        {purgeResultMsg && (
          <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-bold text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{purgeResultMsg}</span>
          </div>
        )}
      </div>

      {/* Double Confirmation Purge Modal */}
      {purgeStep > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-800 rounded-3xl w-full max-w-md shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <h3 className="text-base font-black text-rose-600 flex items-center gap-2">
                <AlertTriangle className="w-5 h-5" />
                {purgeStep === 1 ? 'Step 1 of 2: Confirm Data Purge' : 'Step 2 of 2: Final Confirmation'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setPurgeStep(0);
                  setPurgeConfirmText('');
                }}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {purgeStep === 1 ? (
              <>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Are you sure you want to wipe all non-Owner users, construction sites, attendance records, payrolls, notices, complaints, and documents from the database and browser cache?
                </p>
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-emerald-800 font-semibold">
                  Preserved automatically: Master Owner login account, Company profile, and saved Access Control Matrix rules.
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setPurgeStep(0)}
                    className="px-4 py-2 bg-slate-100 text-slate-700 font-bold rounded-xl text-xs cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => setPurgeStep(2)}
                    className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white font-extrabold rounded-xl text-xs cursor-pointer"
                  >
                    Continue to Step 2
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-rose-700 dark:text-rose-300 font-semibold">
                  This action is permanent and cannot be undone. Type <code className="px-1.5 py-0.5 bg-rose-100 text-rose-900 rounded font-mono">PURGE</code> below to confirm.
                </p>
                <input
                  type="text"
                  value={purgeConfirmText}
                  onChange={(e) => setPurgeConfirmText(e.target.value)}
                  placeholder="Type PURGE to confirm"
                  className="w-full px-3 py-2 border border-rose-300 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white dark:bg-slate-950"
                />
                {purgeErrorMsg && (
                  <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-[11px] text-rose-700 font-bold">
                    {purgeErrorMsg}
                  </div>
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setPurgeStep(1)}
                    className="px-4 py-2 bg-slate-100 text-slate-700 font-bold rounded-xl text-xs cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    id="btn-confirm-final-purge"
                    type="button"
                    disabled={isPurging || purgeConfirmText.trim().toUpperCase() !== 'PURGE'}
                    onClick={handleExecutePurge}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-extrabold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{isPurging ? 'Purging...' : 'Permanently Purge All Sample Data'}</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
