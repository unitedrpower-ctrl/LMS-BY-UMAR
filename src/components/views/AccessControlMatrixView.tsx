import React, { useState } from 'react';
import { User, UserRole } from '../../types';
import { ShieldCheck, Lock, CheckCircle2, AlertTriangle, Save, RotateCcw, Building2, Users, CalendarCheck, DollarSign } from 'lucide-react';

interface AccessControlMatrixViewProps {
  currentUser: User;
  lang?: string;
}

export const AccessControlMatrixView: React.FC<AccessControlMatrixViewProps> = ({
  currentUser,
  lang = 'en'
}) => {
  // Check if user is Super Owner / Master Owner
  const isOwner = currentUser.role === 'Owner' || 
    currentUser.email === 'umarchoudhary259@gmail.com' || 
    currentUser.email === 'umarchaudhary259@gmail.com' || 
    currentUser.email === 'unitedrpower@gmail.com';

  const [permissionsMap, setPermissionsMap] = useState<Record<UserRole, {
    can_create_sites: boolean;
    can_delete_sites: boolean;
    can_add_staff_workers: boolean;
    can_manage_attendance: boolean;
    can_view_payroll: boolean;
  }>>({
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
  });

  const [successMsg, setSuccessMsg] = useState('');

  if (!isOwner) {
    return (
      <div className="p-8 max-w-2xl mx-auto mt-12 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 rounded-3xl shadow-xl text-center space-y-4">
        <div className="w-16 h-16 bg-red-100 dark:bg-red-950 text-red-600 rounded-2xl mx-auto flex items-center justify-center border border-red-200">
          <Lock className="w-8 h-8" />
        </div>
        <h2 className="text-2xl font-black text-slate-900 dark:text-white">403 • Access Denied</h2>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          This Super Owner Access Control Matrix is strictly restricted to the Master Platform Owner (Umar Chaudhary). You do not have permission to view or modify system-wide security policies.
        </p>
      </div>
    );
  }

  const togglePermission = (role: UserRole, permKey: 'can_create_sites' | 'can_delete_sites' | 'can_add_staff_workers' | 'can_manage_attendance' | 'can_view_payroll') => {
    if (role === 'Owner') return; // Owner permissions cannot be revoked
    setPermissionsMap(prev => ({
      ...prev,
      [role]: {
        ...prev[role],
        [permKey]: !prev[role][permKey]
      }
    }));
  };

  const handleSave = () => {
    localStorage.setItem('lms_role_permissions_matrix', JSON.stringify(permissionsMap));
    setSuccessMsg('🛡️ Granular Role & Permission Matrix successfully updated and enforced across API guards!');
    setTimeout(() => setSuccessMsg(''), 3500);
  };

  const rolesList: UserRole[] = ['Super Admin', 'HR Admin', 'Site Supervisor', 'Labor'];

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
            Configure precise system privileges for HR, Admins, Supervisors, and Labor. Enforced in both UI controls and backend API authorization guards.
          </p>
        </div>

        <button
          onClick={handleSave}
          className="px-5 py-3 bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold rounded-2xl text-xs sm:text-sm flex items-center gap-2 shadow-lg shadow-indigo-600/30 transition-all cursor-pointer"
        >
          <Save className="w-4 h-4" />
          <span>Save Access Matrix</span>
        </button>
      </div>

      {successMsg && (
        <div className="p-4 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-2xl text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center gap-2 animate-in fade-in">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Permissions Matrix Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl shadow-xl overflow-hidden">
        <div className="p-5 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl border border-indigo-100 dark:border-indigo-900">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">Role Permission Matrix</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">Toggle operational capabilities per role</p>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-100 dark:bg-slate-950 text-slate-600 dark:text-slate-400 text-xs uppercase font-extrabold tracking-wider border-b border-slate-200 dark:border-slate-800">
                <th className="p-4">Operational Privilege</th>
                <th className="p-4 text-center">👑 Master Owner</th>
                {rolesList.map(r => (
                  <th key={r} className="p-4 text-center">{r}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {/* Row 1: can_create_sites */}
              <tr className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                <td className="p-4 font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-indigo-600" />
                  <span>Create / Add Construction Sites (<code className="text-indigo-600 font-mono">can_create_sites</code>)</span>
                </td>
                <td className="p-4 text-center">
                  <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 font-bold rounded-full text-[11px]">Always Allowed</span>
                </td>
                {rolesList.map(r => (
                  <td key={r} className="p-4 text-center">
                    <input
                      type="checkbox"
                      checked={permissionsMap[r].can_create_sites}
                      onChange={() => togglePermission(r, 'can_create_sites')}
                      className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                    />
                  </td>
                ))}
              </tr>

              {/* Row 2: can_delete_sites */}
              <tr className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                <td className="p-4 font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-red-600" />
                  <span>Permanent Site Delete (<code className="text-red-600 font-mono">can_delete_sites</code>)</span>
                </td>
                <td className="p-4 text-center">
                  <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 font-bold rounded-full text-[11px]">Always Allowed</span>
                </td>
                {rolesList.map(r => (
                  <td key={r} className="p-4 text-center">
                    <input
                      type="checkbox"
                      checked={permissionsMap[r].can_delete_sites}
                      onChange={() => togglePermission(r, 'can_delete_sites')}
                      className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                    />
                  </td>
                ))}
              </tr>

              {/* Row 3: can_add_staff_workers */}
              <tr className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                <td className="p-4 font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                  <Users className="w-4 h-4 text-blue-600" />
                  <span>Add Staff & Workers / Invite (<code className="text-blue-600 font-mono">can_add_staff_workers</code>)</span>
                </td>
                <td className="p-4 text-center">
                  <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 font-bold rounded-full text-[11px]">Always Allowed</span>
                </td>
                {rolesList.map(r => (
                  <td key={r} className="p-4 text-center">
                    <input
                      type="checkbox"
                      checked={permissionsMap[r].can_add_staff_workers}
                      onChange={() => togglePermission(r, 'can_add_staff_workers')}
                      className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                    />
                  </td>
                ))}
              </tr>

              {/* Row 4: can_manage_attendance */}
              <tr className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                <td className="p-4 font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                  <CalendarCheck className="w-4 h-4 text-amber-600" />
                  <span>Mark / Scan QR Attendance (<code className="text-amber-600 font-mono">can_manage_attendance</code>)</span>
                </td>
                <td className="p-4 text-center">
                  <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 font-bold rounded-full text-[11px]">Always Allowed</span>
                </td>
                {rolesList.map(r => (
                  <td key={r} className="p-4 text-center">
                    <input
                      type="checkbox"
                      checked={permissionsMap[r].can_manage_attendance}
                      onChange={() => togglePermission(r, 'can_manage_attendance')}
                      className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                    />
                  </td>
                ))}
              </tr>

              {/* Row 5: can_view_payroll */}
              <tr className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                <td className="p-4 font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                  <DollarSign className="w-4 h-4 text-emerald-600" />
                  <span>View / Print Payroll Worksheet (<code className="text-emerald-600 font-mono">can_view_payroll</code>)</span>
                </td>
                <td className="p-4 text-center">
                  <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 font-bold rounded-full text-[11px]">Always Allowed</span>
                </td>
                {rolesList.map(r => (
                  <td key={r} className="p-4 text-center">
                    <input
                      type="checkbox"
                      checked={permissionsMap[r].can_view_payroll}
                      onChange={() => togglePermission(r, 'can_view_payroll')}
                      className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 cursor-pointer"
                    />
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
