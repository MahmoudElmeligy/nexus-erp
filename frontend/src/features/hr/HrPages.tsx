import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';
import { Attendance, Branch, Department, Employee, Leave, Paged, Payroll } from '../../services/types';
import { Badge, Btn, DataTable, ErrText, Field, Modal, PageHead, Pager, fmt, fmtDate, inputCls, toNum, toStr, useCan } from '../../components/ui';
import { useT } from '../../i18n';

// ---------------- Employees ----------------

function EmployeeForm({ initial, branches, departments, onClose }: { initial: Employee | null; branches: Branch[]; departments: Department[]; onClose(): void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [f, setF] = useState({
    fullName: initial?.fullName ?? '', email: initial?.email ?? '', jobTitle: initial?.jobTitle ?? '',
    salary: initial?.salary?.toString() ?? '', hiredAt: initial?.hiredAt?.slice(0, 10) ?? '',
    branchId: initial?.branchId ?? '', departmentId: initial?.departmentId ?? '' });
  const save = useMutation({
    mutationFn: () => {
      const body = { fullName: f.fullName, email: toStr(f.email), jobTitle: toStr(f.jobTitle), salary: toNum(f.salary), hiredAt: f.hiredAt || undefined, branchId: f.branchId || undefined, departmentId: f.departmentId || undefined };
      return initial ? api(`/employees/${initial.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : api('/employees', { method: 'POST', body: JSON.stringify(body) });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['employees'] }); onClose(); } });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return <Modal title={initial ? 'Edit employee' : 'New employee'} onClose={onClose}>
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="grid gap-3 sm:grid-cols-2">
      <Field label="Full name"><input className={inputCls} value={f.fullName} onChange={set('fullName')} required minLength={2} /></Field>
      <Field label="Email"><input className={inputCls} type="email" value={f.email} onChange={set('email')} /></Field>
      <Field label="Job title"><input className={inputCls} value={f.jobTitle} onChange={set('jobTitle')} /></Field>
      <Field label="Monthly salary"><input className={inputCls} type="number" step="0.01" min="0" value={f.salary} onChange={set('salary')} /></Field>
      <Field label="Hired at"><input className={inputCls} type="date" value={f.hiredAt} onChange={set('hiredAt')} /></Field>
      <Field label="Branch"><select className={inputCls} value={f.branchId} onChange={set('branchId')}><option value="">{t('None')}</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
      <Field label="Department"><select className={inputCls} value={f.departmentId} onChange={set('departmentId')}><option value="">{t('None')}</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
      <div className="sm:col-span-2"><Btn type="submit" disabled={save.isPending}>{initial ? 'Save changes' : 'Create employee'}</Btn><ErrText error={save.error} /></div>
    </form></Modal>;
}

export function EmployeesPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const canManage = useCan('employees:manage');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Employee | null | 'new'>(null);
  const employees = useQuery({ queryKey: ['employees', page, search], queryFn: () => api<Paged<Employee>>(`/employees?page=${page}&pageSize=20&search=${encodeURIComponent(search)}`) });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<Branch[]>('/branches'), enabled: useCan('branches:read') });
  const departments = useQuery({ queryKey: ['departments'], queryFn: () => api<Department[]>('/departments'), enabled: useCan('departments:read') });
  const remove = useMutation({ mutationFn: (id: string) => api(`/employees/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['employees'] }) });
  return <div>
    <PageHead title="Employees">{canManage && <Btn onClick={() => setEditing('new')}>New employee</Btn>}</PageHead>
    <input className={`${inputCls} mb-3 max-w-xs`} placeholder={t('Search by name or email')} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
    <DataTable rows={employees.data?.items} cols={[
      { head: 'Name', cell: (e) => e.fullName },
      { head: 'Job title', cell: (e) => e.jobTitle ?? '-' },
      { head: 'Salary', cell: (e) => (e.salary != null ? fmt(e.salary) : '-') },
      { head: 'Hired', cell: (e) => fmtDate(e.hiredAt) },
      ...(canManage ? [{ head: '', cell: (e: Employee) => <span className="flex gap-2"><Btn variant="ghost" onClick={() => setEditing(e)}>Edit</Btn><Btn variant="danger" onClick={() => remove.mutate(e.id)}>Delete</Btn></span> }] : []),
    ]} />
    <Pager page={page} pageSize={20} total={employees.data?.total ?? 0} onPage={setPage} />
    {editing && <EmployeeForm initial={editing === 'new' ? null : editing} branches={branches.data ?? []} departments={departments.data ?? []} onClose={() => setEditing(null)} />}
  </div>;
}

// ---------------- Attendance ----------------

export function AttendancePage() {
  const { t } = useT();
  const qc = useQueryClient();
  const [employeeId, setEmployeeId] = useState('');
  const [filterId, setFilterId] = useState('');
  const attendance = useQuery({ queryKey: ['attendance', filterId], queryFn: () => api<Attendance[]>(`/attendance${filterId ? `?employeeId=${filterId}` : ''}`) });
  const employees = useQuery({ queryKey: ['employees-all'], queryFn: () => api<Paged<Employee>>('/employees?pageSize=100') });
  const check = useMutation({
    mutationFn: (kind: 'check-in' | 'check-out') => api(`/attendance/${kind}`, { method: 'POST', body: JSON.stringify({ employeeId }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['attendance'] }) });
  const name = (id: string) => employees.data?.items.find((e) => e.id === id)?.fullName ?? id.slice(0, 8);
  return <div>
    <PageHead title="Attendance" />
    <div className="mb-4 flex max-w-xl items-end gap-2">
      <Field label="Employee"><select className={inputCls} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}><option value="">{t('Choose...')}</option>{employees.data?.items.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}</select></Field>
      <Btn disabled={!employeeId || check.isPending} onClick={() => check.mutate('check-in')}>Check in</Btn>
      <Btn variant="ghost" disabled={!employeeId || check.isPending} onClick={() => check.mutate('check-out')}>Check out</Btn></div>
    <ErrText error={check.error} />
    <select className={`${inputCls} mb-3 max-w-xs`} value={filterId} onChange={(e) => setFilterId(e.target.value)}><option value="">{t('All employees')}</option>{employees.data?.items.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}</select>
    <DataTable rows={attendance.data} cols={[
      { head: 'Employee', cell: (a) => name(a.employeeId) },
      { head: 'Day', cell: (a) => fmtDate(a.day) },
      { head: 'Check in', cell: (a) => new Date(a.checkIn).toLocaleTimeString() },
      { head: 'Check out', cell: (a) => (a.checkOut ? new Date(a.checkOut).toLocaleTimeString() : '-') },
    ]} />
  </div>;
}

// ---------------- Leaves ----------------

export function LeavesPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const canRequest = useCan('leaves:request');
  const canApprove = useCan('leaves:approve');
  const [creating, setCreating] = useState(false);
  const [f, setF] = useState({ employeeId: '', type: 'ANNUAL', startDate: '', endDate: '' });
  const leaves = useQuery({ queryKey: ['leaves'], queryFn: () => api<Leave[]>('/leaves') });
  const employees = useQuery({ queryKey: ['employees-all'], queryFn: () => api<Paged<Employee>>('/employees?pageSize=100') });
  const request = useMutation({
    mutationFn: () => api('/leaves', { method: 'POST', body: JSON.stringify(f) }),
    onSuccess: () => { setCreating(false); qc.invalidateQueries({ queryKey: ['leaves'] }); } });
  const decide = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'approve' | 'reject' }) => api(`/leaves/${id}/${action}`, { method: 'POST', body: '{}' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['leaves'] }) });
  const name = (id: string) => employees.data?.items.find((e) => e.id === id)?.fullName ?? id.slice(0, 8);
  return <div>
    <PageHead title="Leaves">{canRequest && <Btn onClick={() => setCreating(true)}>Request leave</Btn>}</PageHead>
    <DataTable rows={leaves.data} cols={[
      { head: 'Employee', cell: (l) => name(l.employeeId) },
      { head: 'Type', cell: (l) => l.type },
      { head: 'From', cell: (l) => fmtDate(l.startDate) },
      { head: 'To', cell: (l) => fmtDate(l.endDate) },
      { head: 'Days', cell: (l) => l.days },
      { head: 'Status', cell: (l) => <Badge status={l.status} /> },
      ...(canApprove ? [{ head: '', cell: (l: Leave) => l.status === 'PENDING' && <span className="flex gap-2"><Btn onClick={() => decide.mutate({ id: l.id, action: 'approve' })}>Approve</Btn><Btn variant="danger" onClick={() => decide.mutate({ id: l.id, action: 'reject' })}>Reject</Btn></span> }] : []),
    ]} />
    {creating && <Modal title="Request leave" onClose={() => setCreating(false)}>
      <form onSubmit={(e) => { e.preventDefault(); request.mutate(); }} className="space-y-3">
        <Field label="Employee"><select className={inputCls} value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })} required><option value="">{t('Choose...')}</option>{employees.data?.items.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}</select></Field>
        <Field label="Type"><select className={inputCls} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="ANNUAL">Annual</option><option value="SICK">Sick</option><option value="UNPAID">Unpaid</option></select></Field>
        <Field label="Start date"><input className={inputCls} type="date" value={f.startDate} onChange={(e) => setF({ ...f, startDate: e.target.value })} required /></Field>
        <Field label="End date"><input className={inputCls} type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} required /></Field>
        <Btn type="submit" disabled={request.isPending}>Submit request</Btn><ErrText error={request.error} />
      </form></Modal>}
  </div>;
}

// ---------------- Payroll ----------------

export function PayrollPage() {
  const qc = useQueryClient();
  const canManage = useCan('payroll:manage');
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const payroll = useQuery({ queryKey: ['payroll', period], queryFn: () => api<Payroll[]>(`/payroll?period=${period}`) });
  const employees = useQuery({ queryKey: ['employees-all'], queryFn: () => api<Paged<Employee>>('/employees?pageSize=100') });
  const run = useMutation({ mutationFn: () => api('/payroll/run', { method: 'POST', body: JSON.stringify({ period }) }), onSuccess: () => qc.invalidateQueries({ queryKey: ['payroll'] }) });
  const pay = useMutation({ mutationFn: (id: string) => api(`/payroll/${id}/pay`, { method: 'POST', body: '{}' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['payroll'] }) });
  const name = (id: string) => employees.data?.items.find((e) => e.id === id)?.fullName ?? id.slice(0, 8);
  return <div>
    <PageHead title="Payroll" />
    <div className="mb-4 flex max-w-md items-end gap-2">
      <Field label="Period (month)"><input className={inputCls} type="month" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
      {canManage && <Btn disabled={run.isPending} onClick={() => run.mutate()}>Run payroll</Btn>}</div>
    {run.data != null && <p className="mb-2 text-sm text-green-700 dark:text-green-400">Payroll run finished: {(run.data as { created: number }).created} payslips created.</p>}
    <ErrText error={run.error} />
    <DataTable rows={payroll.data} cols={[
      { head: 'Employee', cell: (p) => name(p.employeeId) },
      { head: 'Period', cell: (p) => p.period },
      { head: 'Base', cell: (p) => fmt(p.baseSalary) },
      { head: 'Deductions', cell: (p) => fmt(p.deductions) },
      { head: 'Net', cell: (p) => fmt(p.net) },
      { head: 'Status', cell: (p) => <Badge status={p.status} /> },
      ...(canManage ? [{ head: '', cell: (p: Payroll) => p.status === 'PENDING' && <Btn disabled={pay.isPending} onClick={() => pay.mutate(p.id)}>Mark paid</Btn> }] : []),
    ]} />
  </div>;
}
