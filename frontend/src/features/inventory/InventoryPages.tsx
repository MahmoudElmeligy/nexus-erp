import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';
import { Category, Movement, Paged, Product, StockRow, Warehouse, Branch } from '../../services/types';
import { Badge, Btn, DataTable, ErrText, Field, Modal, PageHead, Pager, fmt, inputCls, toNum, toStr, useCan } from '../../components/ui';
import { useT } from '../../i18n';

// ---------------- Products ----------------

function ProductForm({ initial, categories, onClose }: { initial: Product | null; categories: Category[]; onClose(): void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [f, setF] = useState({
    sku: initial?.sku ?? '', name: initial?.name ?? '', categoryId: initial?.categoryId ?? '',
    unit: initial?.unit ?? '', costPrice: initial?.costPrice?.toString() ?? '', salePrice: initial?.salePrice?.toString() ?? '',
    reorderLevel: initial?.reorderLevel?.toString() ?? '' });
  const save = useMutation({
    mutationFn: (body: unknown) => initial ? api(`/products/${initial.id}`, { method: 'PATCH', body: JSON.stringify(body) }) : api('/products', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['products'] }); onClose(); } });
  function submit(e: FormEvent) {
    e.preventDefault();
    // sku only goes to the create call; the API does not accept it on update.
    const body: Record<string, unknown> = { name: f.name, categoryId: f.categoryId || undefined, unit: toStr(f.unit), costPrice: toNum(f.costPrice), salePrice: toNum(f.salePrice), reorderLevel: toNum(f.reorderLevel) };
    if (!initial) body.sku = f.sku;
    save.mutate(body);
  }
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return <Modal title={initial ? `Edit ${initial.sku}` : 'New product'} onClose={onClose}>
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      {!initial && <Field label="SKU"><input className={inputCls} value={f.sku} onChange={set('sku')} required /></Field>}
      <Field label="Name"><input className={inputCls} value={f.name} onChange={set('name')} required /></Field>
      <Field label="Category"><select className={inputCls} value={f.categoryId} onChange={set('categoryId')}><option value="">{t('None')}</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Unit (e.g. pcs, kg)"><input className={inputCls} value={f.unit} onChange={set('unit')} /></Field>
      <Field label="Cost price"><input className={inputCls} type="number" step="0.01" min="0" value={f.costPrice} onChange={set('costPrice')} /></Field>
      <Field label="Sale price"><input className={inputCls} type="number" step="0.01" min="0" value={f.salePrice} onChange={set('salePrice')} /></Field>
      <Field label="Reorder level"><input className={inputCls} type="number" step="0.001" min="0" value={f.reorderLevel} onChange={set('reorderLevel')} /></Field>
      <div className="sm:col-span-2"><Btn type="submit" disabled={save.isPending}>{initial ? 'Save changes' : 'Create product'}</Btn><ErrText error={save.error} /></div>
    </form></Modal>;
}

export function ProductsPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const canManage = useCan('products:manage');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<Product | null | 'new'>(null);
  const products = useQuery({ queryKey: ['products', page, search], queryFn: () => api<Paged<Product>>(`/products?page=${page}&pageSize=20&search=${encodeURIComponent(search)}`) });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/categories') });
  const remove = useMutation({ mutationFn: (id: string) => api(`/products/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }) });
  return <div>
    <PageHead title="Products">{canManage && <Btn onClick={() => setEditing('new')}>New product</Btn>}</PageHead>
    <input className={`${inputCls} mb-3 max-w-xs`} placeholder={t('Search by name or SKU')} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
    <DataTable rows={products.data?.items} cols={[
      { head: 'SKU', cell: (p) => p.sku },
      { head: 'Name', cell: (p) => p.name },
      { head: 'Cost', cell: (p) => fmt(p.costPrice) },
      { head: 'Sale', cell: (p) => fmt(p.salePrice) },
      { head: 'Reorder at', cell: (p) => fmt(p.reorderLevel) },
      ...(canManage ? [{ head: '', cell: (p: Product) => <span className="flex gap-2"><Btn variant="ghost" onClick={() => setEditing(p)}>Edit</Btn><Btn variant="danger" onClick={() => remove.mutate(p.id)}>Delete</Btn></span> }] : []),
    ]} />
    <Pager page={page} pageSize={20} total={products.data?.total ?? 0} onPage={setPage} />
    {editing && <ProductForm initial={editing === 'new' ? null : editing} categories={categories.data ?? []} onClose={() => setEditing(null)} />}
  </div>;
}

// ---------------- Categories ----------------

export function CategoriesPage() {
  const qc = useQueryClient();
  const canManage = useCan('products:manage');
  const [name, setName] = useState('');
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => api<Category[]>('/categories') });
  const create = useMutation({ mutationFn: () => api('/categories', { method: 'POST', body: JSON.stringify({ name }) }), onSuccess: () => { setName(''); qc.invalidateQueries({ queryKey: ['categories'] }); } });
  const remove = useMutation({ mutationFn: (id: string) => api(`/categories/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['categories'] }) });
  return <div>
    <PageHead title="Categories" />
    {canManage && <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="mb-4 flex max-w-md gap-2">
      <input className={inputCls} placeholder="New category name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
      <Btn type="submit" disabled={create.isPending}>Add</Btn></form>}
    <ErrText error={create.error} />
    <DataTable rows={categories.data} cols={[
      { head: 'Name', cell: (c) => c.name },
      ...(canManage ? [{ head: '', cell: (c: Category) => <Btn variant="danger" onClick={() => remove.mutate(c.id)}>Delete</Btn> }] : []),
    ]} />
  </div>;
}

// ---------------- Warehouses ----------------

export function WarehousesPage() {
  const { t } = useT();
  const qc = useQueryClient();
  const canManage = useCan('warehouses:manage');
  const [name, setName] = useState('');
  const [branchId, setBranchId] = useState('');
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api<Warehouse[]>('/warehouses') });
  const branches = useQuery({ queryKey: ['branches'], queryFn: () => api<Branch[]>('/branches'), enabled: useCan('branches:read') });
  const create = useMutation({ mutationFn: () => api('/warehouses', { method: 'POST', body: JSON.stringify({ name, branchId: branchId || undefined }) }),
    onSuccess: () => { setName(''); setBranchId(''); qc.invalidateQueries({ queryKey: ['warehouses'] }); } });
  const remove = useMutation({ mutationFn: (id: string) => api(`/warehouses/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['warehouses'] }) });
  const branchName = (id: string | null) => branches.data?.find((b) => b.id === id)?.name ?? '-';
  return <div>
    <PageHead title="Warehouses" />
    {canManage && <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="mb-4 flex max-w-xl gap-2">
      <input className={inputCls} placeholder="New warehouse name" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
      <select className={inputCls} value={branchId} onChange={(e) => setBranchId(e.target.value)}><option value="">{t('No branch')}</option>{branches.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
      <Btn type="submit" disabled={create.isPending}>Add</Btn></form>}
    <ErrText error={create.error} />
    <DataTable rows={warehouses.data} cols={[
      { head: 'Name', cell: (w) => w.name },
      { head: 'Branch', cell: (w) => branchName(w.branchId) },
      ...(canManage ? [{ head: '', cell: (w: Warehouse) => <Btn variant="danger" onClick={() => remove.mutate(w.id)}>Delete</Btn> }] : []),
    ]} />
  </div>;
}

// ---------------- Stock ----------------

type MoveKind = 'in' | 'out' | 'adjust' | 'transfer';

function StockMoveForm({ kind, products, warehouses, onClose }: { kind: MoveKind; products: Product[]; warehouses: Warehouse[]; onClose(): void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const [f, setF] = useState({ productId: '', warehouseId: '', toWarehouseId: '', quantity: '', reason: '' });
  const save = useMutation({
    mutationFn: () => {
      const base = { productId: f.productId, reason: toStr(f.reason) };
      const body = kind === 'transfer'
        ? { ...base, fromWarehouseId: f.warehouseId, toWarehouseId: f.toWarehouseId, quantity: Number(f.quantity) }
        : kind === 'adjust'
          ? { ...base, warehouseId: f.warehouseId, delta: Number(f.quantity), reason: f.reason }
          : { ...base, warehouseId: f.warehouseId, quantity: Number(f.quantity) };
      return api(`/stock/${kind}`, { method: 'POST', body: JSON.stringify(body) });
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['stock'] }); qc.invalidateQueries({ queryKey: ['movements'] }); onClose(); } });
  const titles: Record<MoveKind, string> = { in: 'Stock in', out: 'Stock out', adjust: 'Adjust stock', transfer: 'Transfer between warehouses' };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return <Modal title={titles[kind]} onClose={onClose}>
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="space-y-3">
      <Field label="Product"><select className={inputCls} value={f.productId} onChange={set('productId')} required><option value="">{t('Choose...')}</option>{products.map((p) => <option key={p.id} value={p.id}>{p.sku} - {p.name}</option>)}</select></Field>
      <Field label={kind === 'transfer' ? 'From warehouse' : 'Warehouse'}><select className={inputCls} value={f.warehouseId} onChange={set('warehouseId')} required><option value="">{t('Choose...')}</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
      {kind === 'transfer' && <Field label="To warehouse"><select className={inputCls} value={f.toWarehouseId} onChange={set('toWarehouseId')} required><option value="">{t('Choose...')}</option>{warehouses.filter((w) => w.id !== f.warehouseId).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>}
      <Field label={kind === 'adjust' ? 'Change (can be negative)' : 'Quantity'}><input className={inputCls} type="number" step="0.001" {...(kind === 'adjust' ? {} : { min: '0.001' })} value={f.quantity} onChange={set('quantity')} required /></Field>
      <Field label={kind === 'adjust' ? 'Reason (required)' : 'Reason (optional)'}><input className={inputCls} value={f.reason} onChange={set('reason')} {...(kind === 'adjust' ? { required: true, minLength: 3 } : {})} /></Field>
      <Btn type="submit" disabled={save.isPending}>Save</Btn><ErrText error={save.error} />
    </form></Modal>;
}

export function StockPage() {
  const canAdjust = useCan('stock:adjust');
  const [tab, setTab] = useState<'balances' | 'movements'>('balances');
  const [page, setPage] = useState(1);
  const [move, setMove] = useState<MoveKind | null>(null);
  const balances = useQuery({ queryKey: ['stock'], queryFn: () => api<StockRow[]>('/stock') });
  const movements = useQuery({ queryKey: ['movements', page], queryFn: () => api<Paged<Movement>>(`/stock/movements?page=${page}&pageSize=20`), enabled: tab === 'movements' });
  const products = useQuery({ queryKey: ['products-all'], queryFn: () => api<Paged<Product>>('/products?pageSize=100') });
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: () => api<Warehouse[]>('/warehouses') });
  const nameOf = (list: { id: string; name: string }[] | undefined, id: string) => list?.find((x) => x.id === id)?.name ?? id.slice(0, 8);
  const skuOf = (id: string) => products.data?.items.find((p) => p.id === id)?.sku ?? id.slice(0, 8);
  return <div>
    <PageHead title="Stock">
      {canAdjust && <>{(['in', 'out', 'adjust', 'transfer'] as MoveKind[]).map((k) => <Btn key={k} variant="ghost" onClick={() => setMove(k)}>{k === 'in' ? 'Stock in' : k === 'out' ? 'Stock out' : k === 'adjust' ? 'Adjust' : 'Transfer'}</Btn>)}</>}
    </PageHead>
    <div className="mb-3 flex gap-2 text-sm">
      <Btn variant={tab === 'balances' ? 'primary' : 'ghost'} onClick={() => setTab('balances')}>Balances</Btn>
      <Btn variant={tab === 'movements' ? 'primary' : 'ghost'} onClick={() => setTab('movements')}>Movements</Btn></div>
    {tab === 'balances'
      ? <DataTable rows={balances.data} cols={[
          { head: 'SKU', cell: (r) => r.sku },
          { head: 'Product', cell: (r) => r.product },
          { head: 'Warehouse', cell: (r) => r.warehouse },
          { head: 'Quantity', cell: (r) => <span className="flex items-center gap-2">{fmt(r.quantity)}{r.lowStock && <Badge status="LOW" />}</span> },
        ]} />
      : <><DataTable rows={movements.data?.items} cols={[
          { head: 'When', cell: (m) => new Date(m.createdAt).toLocaleString() },
          { head: 'Type', cell: (m) => <Badge status={m.type} /> },
          { head: 'Product', cell: (m) => skuOf(m.productId) },
          { head: 'Warehouse', cell: (m) => nameOf(warehouses.data, m.warehouseId) },
          { head: 'Quantity', cell: (m) => fmt(m.quantity) },
          { head: 'Reason', cell: (m) => m.reason ?? '-' },
        ]} />
        <Pager page={page} pageSize={20} total={movements.data?.total ?? 0} onPage={setPage} /></>}
    {move && <StockMoveForm kind={move} products={products.data?.items ?? []} warehouses={warehouses.data ?? []} onClose={() => setMove(null)} />}
  </div>;
}
