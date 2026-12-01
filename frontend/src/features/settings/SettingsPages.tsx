import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';
import { AuditLog, Branch, Department, Invite, OrgInfo, Role, UserRow } from '../../services/types';
import { Btn, DataTable, ErrText, Field, Modal, PageHead, inputCls, toStr, useCan } from '../../components/ui';
import { useT } from '../../i18n';

// ---------------- Organization ----------------

export function OrganizationPage() {
  const qc = useQueryClient();
  const canManage = useCan('organization:manage');
  const org = useQuery({ queryKey: ['organization'], queryFn: () => api<OrgInfo>('/organization') });
  const [name, setName] = useState<string | null>(null);
  const rename = useMutation({ mutationFn: () => api('/organization', { method: 'PATCH', body: JSON.stringify({ name }) }), onSuccess: () => { setName(null); qc.invalidateQueries(); } });
  const setPlan = useMutation({ mutationFn: (plan: string) => api('/organization/plan', { method: 'PUT', body: JSON.stringify({ plan }) }), onSuccess: () => qc.invalidateQueries({ queryKey: ['organization'] }) });
  if (!org.data) return <p>Loading...</p>;
  const o = org.data;
  return <div className="max-w-xl">
    <PageHead title="Organization" />
    <div className="space-y-4 rounded bg-white p-4 shadow dark:bg-slate-800">
      <form onSubmit={(e) => { e.preventDefault(); rename.mutate(); }} className="flex items-end gap-2">
        <Field label="Name"><input className={inputCls} value={name ?? o.name} onChange={(e) => setName(e.target.value)} disabled={!canManage} required minLength={2} /></Field>
        {canManage && <Btn type="submit" disabled={name === null || rename.isPending}>Rename</Btn>}</form>
      <ErrText error={rename.error} />
      <p className="text-sm">Plan: <b>{o.plan}</b> - members {o.usage.members} of {o.limits.members}, branches {o.usage.branches} of {o.limits.branches}</p>
      {canManage && <Field label="Change plan (no billing yet, the switch is immediate)">
        <select className={inputCls} value={o.plan} onChange={(e) => setPlan.mutate(e.target.value)}>
          {['free', 'pro', 'enterprise'].map((p) => <option key={p}>{p}</option>)}</select></Field>}
      <ErrText error={setPlan.error} />
    </div>
  </div>;
}

// ---------------- Branches ----------------

export function BranchesPage() {
  const qc = useQueryClient();
  const canManage = useCan('branches:manage');
  const [f, setF] = useState({ name: '', city: '', address: '' });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<Branch[]>('/branches') });
  const create = useMutation({ mutationFn: () => api('/branches', { method: 'POST', body: JSON.stringify({ name: f.name, city: toStr(f.city), address: toStr(f.address) }) }),
    onSuccess: () => { setF({ name: '', city: '', address: '' }); qc.invalidateQueries({ queryKey: ['branches'] }); } });
  const remove = useMutation({ mutationFn: (id: string) => api(`/branches/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['branches'] }) });
  return <div>
    <PageHead title="Branches" />
    {canManage && <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="mb-4 flex max-w-3xl items-end gap-2">
      <Field label="Name"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></Field>
      <Field label="City"><input className={inputCls} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
      <Field label="Address"><input className={inputCls} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      <Btn type="submit" disabled={create.isPending}>Add</Btn></form>}
    <ErrText error={create.error} /><ErrText error={remove.error} />
    <DataTable rows={branches.data} cols={[
      { head: 'Name', cell: (b) => b.name },
      { head: 'City', cell: (b) => b.city ?? '-' },
      { head: 'Address', cell: (b) => b.address ?? '-' },
      ...(canManage ? [{ head: '', cell: (b: Branch) => <Btn variant="danger" onClick={() => remove.mutate(b.id)}>Delete</Btn> }] : []),
    ]} />
  </div>;
}

// ---------------- Departments ----------------

export function DepartmentsPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const canManage = useCan('departments:manage');
  const [f, setF] = useState({ name: '', branchId: '' });
  const departments = useQuery({ queryKey: ['departments'], queryFn: () => api<Department[]>('/departments') });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<Branch[]>('/branches') });
  const create = useMutation({ mutationFn: () => api('/departments', { method: 'POST', body: JSON.stringify({ name: f.name, branchId: f.branchId || undefined }) }),
    onSuccess: () => { setF({ name: '', branchId: '' }); qc.invalidateQueries({ queryKey: ['departments'] }); } });
  const remove = useMutation({ mutationFn: (id: string) => api(`/departments/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['departments'] }) });
  const branchName = (id: string | null) => branches.data?.find((b) => b.id === id)?.name ?? '-';
  return <div>
    <PageHead title="Departments" />
    {canManage && <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="mb-4 flex max-w-2xl items-end gap-2">
      <Field label="Name"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></Field>
      <Field label="Branch"><select className={inputCls} value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}><option value="">{t('None')}</option>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
      <Btn type="submit" disabled={create.isPending}>Add</Btn></form>}
    <ErrText error={create.error} /><ErrText error={remove.error} />
    <DataTable rows={departments.data} cols={[
      { head: 'Name', cell: (d) => d.name },
      { head: 'Branch', cell: (d) => branchName(d.branchId) },
      ...(canManage ? [{ head: '', cell: (d: Department) => <Btn variant="danger" onClick={() => remove.mutate(d.id)}>Delete</Btn> }] : []),
    ]} />
  </div>;
}

// ---------------- Users & roles ----------------

function RoleEditor({ role, allPermissions, onClose }: { role: Role | 'new'; allPermissions: string[]; onClose(): void }) {
  const qc = useQueryClient();
  const isNew = role === 'new';
  const [name, setName] = useState(isNew ? '' : role.name);
  const [perms, setPerms] = useState<string[]>(isNew ? [] : role.permissions);
  const save = useMutation({
    mutationFn: async () => {
      if (isNew) return api('/roles', { method: 'POST', body: JSON.stringify({ name, permissions: perms }) });
      return api(`/roles/${(role as Role).id}/permissions`, { method: 'PUT', body: JSON.stringify({ permissions: perms }) });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['roles'] }); onClose(); } });
  const toggle = (code: string) => setPerms(perms.includes(code) ? perms.filter((p) => p !== code) : [...perms, code]);
  return <Modal title={isNew ? 'New role' : `Permissions for ${(role as Role).name}`} onClose={onClose} wide>
    <div className="space-y-3">
      {isNew && <Field label="Role name"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} /></Field>}
      <div className="grid max-h-80 grid-cols-2 gap-1 overflow-y-auto text-sm sm:grid-cols-3">
        {allPermissions.map((p) => <label key={p} className="flex items-center gap-2"><input type="checkbox" checked={perms.includes(p)} onChange={() => toggle(p)} />{p}</label>)}</div>
      <Btn disabled={save.isPending || (isNew && name.trim().length < 2)} onClick={() => save.mutate()}>{isNew ? 'Create role' : 'Save permissions'}</Btn>
      <ErrText error={save.error} />
    </div></Modal>;
}

export function UsersRolesPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const canManageRoles = useCan('roles:manage');
  const canManageUsers = useCan('users:manage');
  const [editor, setEditor] = useState<Role | 'new' | null>(null);
  const [assign, setAssign] = useState({ userId: '', roleId: '' });
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<UserRow[]>('/users'), enabled: useCan('users:read') });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Role[]>('/roles') });
  const permissions = useQuery({ queryKey: ['permissions'], queryFn: () => api<{ code: string }[]>('/permissions') });
  const assignRole = useMutation({
    mutationFn: (op: 'add' | 'remove') => api(`/users/${assign.userId}/roles/${assign.roleId}`, { method: op === 'add' ? 'POST' : 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }) });
  return <div className="space-y-8">
    <section>
      <PageHead title="Users" />
      <DataTable rows={users.data} cols={[
        { head: 'Name', cell: (u) => u.fullName },
        { head: 'Email', cell: (u) => u.email },
      ]} />
      {canManageUsers && <div className="mt-3 flex max-w-2xl items-end gap-2">
        <Field label="User"><select className={inputCls} value={assign.userId} onChange={(e) => setAssign({ ...assign, userId: e.target.value })}><option value="">{t('Choose...')}</option>{users.data?.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}</select></Field>
        <Field label="Role"><select className={inputCls} value={assign.roleId} onChange={(e) => setAssign({ ...assign, roleId: e.target.value })}><option value="">{t('Choose...')}</option>{roles.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
        <Btn disabled={!assign.userId || !assign.roleId || assignRole.isPending} onClick={() => assignRole.mutate('add')}>Assign</Btn>
        <Btn variant="danger" disabled={!assign.userId || !assign.roleId || assignRole.isPending} onClick={() => assignRole.mutate('remove')}>Remove</Btn></div>}
      <ErrText error={assignRole.error} />
    </section>
    <section>
      <PageHead title="Roles">{canManageRoles && <Btn onClick={() => setEditor('new')}>New role</Btn>}</PageHead>
      <DataTable rows={roles.data} cols={[
        { head: 'Name', cell: (r) => r.name },
        { head: 'Kind', cell: (r) => (r.isSystem ? 'Built-in' : 'Custom') },
        { head: 'Permissions', cell: (r) => r.permissions.length },
        ...(canManageRoles ? [{ head: '', cell: (r: Role) => <Btn variant="ghost" onClick={() => setEditor(r)}>Edit permissions</Btn> }] : []),
      ]} />
      {editor && <RoleEditor role={editor} allPermissions={(permissions.data ?? []).map((p) => p.code)} onClose={() => setEditor(null)} />}
    </section>
  </div>;
}

// ---------------- Invites ----------------

export function InvitesPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const [f, setF] = useState({ email: '', roleId: '' });
  const invites = useQuery({ queryKey: ['invites'], queryFn: () => api<Invite[]>('/invites') });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<Role[]>('/roles') });
  const create = useMutation({ mutationFn: () => api('/invites', { method: 'POST', body: JSON.stringify(f) }),
    onSuccess: () => { setF({ email: '', roleId: '' }); qc.invalidateQueries({ queryKey: ['invites'] }); } });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/invites/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['invites'] }) });
  const roleName = (id: string) => roles.data?.find((r) => r.id === id)?.name ?? id.slice(0, 8);
  return <div>
    <PageHead title="Invites" />
    <p className="mb-3 text-sm text-slate-500">Invites are emailed to the person. Note: email sending is a dev stub right now, so the invite email is logged on the server, not delivered.</p>
    <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="mb-4 flex max-w-2xl items-end gap-2">
      <Field label="Email"><input className={inputCls} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></Field>
      <Field label="Role"><select className={inputCls} value={f.roleId} onChange={(e) => setF({ ...f, roleId: e.target.value })} required><option value="">{t('Choose...')}</option>{roles.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>
      <Btn type="submit" disabled={create.isPending}>Invite</Btn></form>
    <ErrText error={create.error} />
    <DataTable rows={invites.data} empty="No pending invites" cols={[
      { head: 'Email', cell: (i) => i.email },
      { head: 'Role', cell: (i) => roleName(i.roleId) },
      { head: 'Expires', cell: (i) => new Date(i.expiresAt).toLocaleDateString() },
      { head: '', cell: (i) => <Btn variant="danger" onClick={() => revoke.mutate(i.id)}>Revoke</Btn> },
    ]} />
  </div>;
}

// ---------------- Audit log ----------------

export function AuditPage() {
  const logs = useQuery({ queryKey: ['audit-logs'], queryFn: () => api<AuditLog[]>('/audit-logs') });
  return <div>
    <PageHead title="Audit log" />
    <p className="mb-3 text-sm text-slate-500">The last 100 actions in this organization.</p>
    <DataTable rows={logs.data} cols={[
      { head: 'When', cell: (l) => new Date(l.createdAt).toLocaleString() },
      { head: 'Action', cell: (l) => l.action },
      { head: 'Entity', cell: (l) => (l.entity ? `${l.entity} ${l.entityId?.slice(0, 8) ?? ''}` : '-') },
      { head: 'By user', cell: (l) => l.userId?.slice(0, 8) ?? '-' },
    ]} />
  </div>;
}
