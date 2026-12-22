import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  Check,
  Copy,
  Download,
  Filter,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Users as UsersIcon,
  UserPlus,
  KeyRound,
  Power,
  Trash2,
} from 'lucide-react';
import { localDb } from '../lib/localDb';
import { notify } from '../lib/notifications';
import ConfirmModal from '../components/ConfirmModal';

interface UserItem {
  id: string;
  name: string;
  email: string;
  role: string;
  createdAt: string | null;
  isActive: boolean;
  revoked: boolean;
}

const roleLabels: Record<string, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  finance_manager: 'Finance Manager',
  accountant: 'Accountant',
  payroll_manager: 'Payroll Manager',
  billing_staff: 'Billing Staff',
  viewer: 'Viewer',
};

const roleColors: Record<string, string> = {
  'Super Admin': 'bg-purple-50 text-purple-700 border-purple-200',
  Admin: 'bg-blue-50 text-blue-700 border-blue-200',
  Accountant: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  'Billing Staff': 'bg-amber-50 text-amber-700 border-amber-200',
  Viewer: 'bg-slate-50 text-slate-700 border-slate-200',
};

const Users = () => {
  const [users, setUsers] = useState<UserItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState('All');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ full_name: '', email: '', password: '', role: 'viewer', is_active: true });
  const [notice, setNotice] = useState<string | null>(null);
  const [userToDelete, setUserToDelete] = useState<UserItem | null>(null);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const data = await localDb.admin.listUsers();

      setUsers((data ?? []).map((profile: any) => ({
        id: profile.id,
        name: profile.full_name,
        email: profile.email,
        role: roleLabels[profile.role] ?? profile.role,
        createdAt: profile.created_at,
        isActive: profile.is_active,
        revoked: profile.access_revoked,
      })));
    } catch (fetchError) {
      console.error('Failed to load user directory:', fetchError);
      const message = fetchError instanceof Error
        ? fetchError.message
        : 'The user directory could not be loaded. Please try again.';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const filteredUsers = useMemo(() => {
    const query = searchTerm.toLowerCase().trim();
    return users.filter((user) => {
      const matchesSearch = !query ||
        user.name.toLowerCase().includes(query) ||
        user.email.toLowerCase().includes(query) ||
        user.id.toLowerCase().includes(query) ||
        user.role.toLowerCase().includes(query);
      return matchesSearch && (roleFilter === 'All' || user.role === roleFilter);
    });
  }, [users, searchTerm, roleFilter]);

  const stats = useMemo(() => {
    const admins = users.filter((user) => user.role === 'Super Admin' || user.role === 'Admin').length;
    const financeStaff = users.filter((user) => user.role === 'Accountant' || user.role === 'Billing Staff').length;
    return {
      total: users.length,
      admins,
      financeStaff,
      other: users.length - admins - financeStaff,
    };
  }, [users]);

  const createUser = async (event: React.FormEvent) => {
    event.preventDefault(); setError(null); setNotice(null);
    try { await localDb.admin.createUser(form); setForm({ full_name: '', email: '', password: '', role: 'viewer', is_active: true }); setShowAdd(false); setNotice('User created successfully.'); notify.success('The new user is now available in the directory.'); await fetchUsers(); }
    catch (e) { const message = e instanceof Error ? e.message : 'The user could not be created. Please review the details and try again.'; setError(message); notify.error(message, 'User was not created'); }
  };
  const updateUser = async (user: UserItem, change: Record<string, unknown>) => {
    try { await localDb.admin.updateUser(user.id, change); setNotice('User access updated.'); notify.success(`${user.name}'s access has been updated.`); await fetchUsers(); }
    catch (e) { const message = e instanceof Error ? e.message : 'The user access could not be updated. Please try again.'; setError(message); notify.error(message, 'User access was not updated'); }
  };
  const deleteUser = async () => {
    if (!userToDelete) return;
    try { await localDb.admin.deleteUser(userToDelete.id); setNotice(`${userToDelete.name} was removed from the directory.`); notify.success(`${userToDelete.name} was removed from the directory.`); await fetchUsers(); }
    catch (e) { const message = e instanceof Error ? e.message : 'The user could not be removed. Please try again.'; setError(message); notify.error(message, 'User was not removed'); throw e; }
  };

  const handleCopyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch (copyError) {
      console.error('Failed to copy profile ID:', copyError);
    }
  };

  const handleExportCSV = () => {
    if (filteredUsers.length === 0) return;

    const escapeCsv = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const rows = [
      ['User ID', 'Name', 'Role', 'Profile Created'],
      ...filteredUsers.map((user) => [
        user.id,
        user.name,
        user.role,
        user.createdAt ? new Date(user.createdAt).toISOString() : '',
      ]),
    ];
    const csv = rows.map((row) => row.map(escapeCsv).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `aslenix_profiles_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const metrics = [
    { label: 'User Directory', value: stats.total, tag: 'DIRECTORY', color: 'blue', icon: <UsersIcon size={20} /> },
    { label: 'Administrators', value: stats.admins, tag: 'ADMIN ACCESS', color: 'purple', icon: <ShieldCheck size={20} /> },
    { label: 'Finance Staff', value: stats.financeStaff, tag: 'FINANCE ROLES', color: 'emerald', icon: <Briefcase size={20} /> },
    { label: 'Other Roles', value: stats.other, tag: 'OTHER ACCESS', color: 'orange', icon: <Shield size={20} /> },
  ];

  const metricStyles: Record<string, { tone: string; iconBg: string; text: string; tag: string }> = {
    blue: { tone: 'card-tone-blue', iconBg: 'bg-blue-100/90 text-blue-700 border-blue-200/80', text: 'text-blue-700', tag: 'text-blue-700 bg-blue-50/90 border-blue-200/80' },
    purple: { tone: 'card-tone-lavender', iconBg: 'bg-indigo-100/90 text-indigo-700 border-indigo-200/80', text: 'text-indigo-700', tag: 'text-indigo-700 bg-indigo-50/90 border-indigo-200/80' },
    emerald: { tone: 'card-tone-mint', iconBg: 'bg-emerald-100/90 text-emerald-700 border-emerald-200/80', text: 'text-emerald-700', tag: 'text-emerald-700 bg-emerald-50/90 border-emerald-200/80' },
    orange: { tone: 'card-tone-amber', iconBg: 'bg-amber-100/90 text-amber-700 border-amber-200/80', text: 'text-amber-700', tag: 'text-amber-700 bg-amber-50/90 border-amber-200/80' },
  };

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-primary tracking-tight">User Management</h1>
          <p className="text-slate-500 text-sm mt-1">Manage authorized users stored in the ASLENIX Finance database.</p>
        </div>
        <div className="flex items-center gap-3 w-full sm:w-auto">
          <button type="button" onClick={() => setShowAdd(!showAdd)} className="flex items-center justify-center gap-2 px-4 py-2.5 btn-gradient rounded-xl font-bold text-sm cursor-pointer flex-1 sm:flex-none"><UserPlus size={16} /> Add User</button>
          <button
            type="button"
            onClick={() => void fetchUsers()}
            disabled={loading}
            className="flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl font-medium text-sm hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50 cursor-pointer flex-1 sm:flex-none"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleExportCSV}
            disabled={filteredUsers.length === 0}
            className="flex items-center justify-center gap-2 px-4 py-2.5 bg-white border border-slate-200 text-slate-700 rounded-xl font-medium text-sm hover:bg-slate-50 transition-colors shadow-sm disabled:opacity-50 cursor-pointer flex-1 sm:flex-none"
          >
            <Download size={16} className="text-slate-500" />
            Export
          </button>
        </div>
      </div>

      {showAdd && <form onSubmit={createUser} className="bg-white rounded-2xl border border-indigo-100 shadow-sm p-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
        <label className="text-xs font-bold text-slate-600">Full name<input required value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value })} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></label>
        <label className="text-xs font-bold text-slate-600">Email<input required type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></label>
        <label className="text-xs font-bold text-slate-600">Temporary password<input required minLength={10} type="password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" /></label>
        <label className="text-xs font-bold text-slate-600">Role<select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm">{Object.entries(roleLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <button className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-indigo-700">Create user</button>
      </form>}
      {notice && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-medium text-emerald-700">{notice}</div>}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {metrics.map((metric) => {
          const s = metricStyles[metric.color] || metricStyles.blue;
          return (
            <div key={metric.tag} className={`glass ${s.tone} p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col justify-between hover:shadow-md transition-all`}>
              <div className="flex items-center justify-between mb-3">
                <div className={`w-10 h-10 ${s.iconBg} rounded-xl flex items-center justify-center border shrink-0`}>
                  {metric.icon}
                </div>
                <span className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${s.tag}`}>{metric.tag}</span>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wider">{metric.label}</p>
                <h3 className="text-2xl font-black text-slate-900 font-mono mt-1">{metric.value}</h3>
              </div>
            </div>
          );
        })}
      </div>

      <div className="bg-white rounded-2xl shadow-sm border border-slate-100 overflow-hidden">
        <div className="p-4 md:p-5 border-b border-slate-100 flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-4 bg-slate-50/50">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={17} />
            <input
              type="text"
              placeholder="Search profiles by name, role, or ID..."
              className="w-full pl-10 pr-9 py-2 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-accent/20 focus:border-accent transition-all shadow-sm"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs text-slate-700 shadow-sm">
              <Filter size={13} className="text-slate-400" />
              <span className="font-semibold text-slate-500">Role:</span>
              <select
                value={roleFilter}
                onChange={(event) => setRoleFilter(event.target.value)}
                className="bg-transparent font-medium text-slate-800 outline-none cursor-pointer text-xs"
              >
                <option value="All">All Roles</option>
                {Object.values(roleLabels).map((role) => <option key={role} value={role}>{role}</option>)}
              </select>
            </div>
            <div className="text-xs text-slate-400 font-medium pl-1">
              Showing <span className="font-semibold text-slate-700">{filteredUsers.length}</span> of {users.length}
            </div>
          </div>
        </div>

        {error && (
          <div role="alert" className="m-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
            <AlertCircle size={17} className="mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold">Could not load user directory</p>
              <p>{error}</p>
              <p className="mt-1 text-xs">Verify that you are signed in as a Super Admin and the application API is running.</p>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-slate-50/80 text-slate-500 font-semibold text-xs uppercase tracking-wider border-b border-slate-100">
              <tr>
                <th className="px-6 py-3.5">Profile</th>
                <th className="px-6 py-3.5">Assigned Role</th>
                <th className="px-6 py-3.5">Status</th>
                <th className="px-6 py-3.5">Profile Created</th>
                <th className="px-6 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-6 py-14 text-center text-slate-500">
                    <span className="inline-flex items-center gap-2"><RefreshCw size={16} className="animate-spin" /> Loading user directory...</span>
                  </td>
                </tr>
              ) : !error && filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-14 text-center text-slate-500">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center text-slate-400">
                        <UsersIcon size={24} />
                      </div>
                      <p className="font-semibold text-slate-700 mt-1">
                        {users.length === 0 ? 'No users found' : 'No users match your search'}
                      </p>
                      <p className="text-xs text-slate-400 max-w-sm">
                        {users.length === 0 ? 'Users will appear here after they are created in the database.' : 'Try a different search or role filter.'}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => (
                  <tr key={user.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3.5">
                        <div className="w-10 h-10 rounded-full bg-gradient-to-br from-slate-100 to-slate-200 border border-slate-200 flex items-center justify-center text-slate-700 font-bold text-sm shadow-sm shrink-0">
                          {user.name.split(' ').map((part) => part[0]).join('').substring(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <p className="font-semibold text-slate-900">{user.name}</p>
                          <p className="text-xs text-slate-500">{user.email}</p>
                          <button
                            type="button"
                            onClick={() => void handleCopyId(user.id)}
                            className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-400 hover:text-accent bg-slate-100 hover:bg-accent/10 px-1.5 py-0.5 rounded transition-colors"
                            title="Copy profile ID"
                          >
                            {copiedId === user.id ? <Check size={10} className="text-emerald-500" /> : <Copy size={10} />}
                            {user.id}
                          </button>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${roleColors[user.role] || roleColors.Viewer}`}>
                        <Shield size={12} />
                        {user.role}
                      </span>
                    </td>
                    <td className="px-6 py-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${user.isActive && !user.revoked ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{user.isActive && !user.revoked ? 'Active' : 'Revoked'}</span></td>
                    <td className="px-6 py-4 text-slate-500 text-xs">{user.createdAt ? new Date(user.createdAt).toLocaleString() : '—'}</td>
                    <td className="px-6 py-4 text-right"><div className="inline-flex gap-2"><button type="button" onClick={() => { const password = window.prompt(`Set a new temporary password for ${user.name} (minimum 10 characters)`); if (password) void updateUser(user, { password }); }} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50" title="Reset password"><KeyRound size={14} /></button><button type="button" onClick={() => void updateUser(user, { is_active: !user.isActive, access_revoked: user.isActive })} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50" title={user.isActive ? 'Revoke access' : 'Reactivate access'}><Power size={14} /></button><button type="button" onClick={() => setUserToDelete(user)} className="rounded-lg border border-rose-200 p-2 text-rose-600 hover:bg-rose-50" title="Delete user"><Trash2 size={14} /></button></div></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <ConfirmModal isOpen={Boolean(userToDelete)} onClose={() => setUserToDelete(null)} onConfirm={deleteUser} title="Remove user account" message={`Remove ${userToDelete?.name || 'this user'} from the user directory? This is only allowed when it will not remove the last active Super Admin.`} confirmText="Delete user" isDanger />
    </div>
  );
};

export default Users;
