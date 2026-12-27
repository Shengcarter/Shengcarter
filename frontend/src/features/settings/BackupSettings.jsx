import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, DatabaseBackup, Download, HardDriveDownload, Info, Save, ShieldCheck, Trash2, Upload } from 'lucide-react';
import { Badge, Button, Card, CardHeader, ConfirmDialog, DataTable, EmptyState, ErrorState, Input, PasswordInput, Select, SkeletonRows, StatusBadge, Switch } from '../../components/ui';
import { downloadFile, http, request } from '../../api/client';
import { queryClient } from '../../api/queryClient';
import { useAuthStore } from '../../store/authStore';
import { announceSignOut, goToSignIn } from '../auth/sessionSync';
import { formatDateTime, formatNumber } from '../../utils/format';

const SCHEDULES = [
  { value: '0 23 * * *', label: 'Every day at 23:00' },
  { value: '0 2 * * *', label: 'Every day at 02:00' },
  { value: '0 13,23 * * *', label: 'Twice a day (13:00 and 23:00)' },
  { value: '0 */6 * * *', label: 'Every 6 hours' },
  { value: '0 23 * * 0', label: 'Every Sunday at 23:00' },
  { value: 'custom', label: 'Custom (cron expression)' },
];

function size(bytes) {
  if (!bytes) return '—';
  if (bytes < 1024 * 1024) return `${formatNumber(bytes / 1024, { maximumFractionDigits: 0 })} KB`;
  return `${formatNumber(bytes / 1024 / 1024, { maximumFractionDigits: 1 })} MB`;
}

function ScheduleForm({ settings, onSaved }) {
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);
  const known = SCHEDULES.some((s) => s.value === form.cron);
  const [mode, setMode] = useState(known ? form.cron : 'custom');
  useEffect(() => setForm(settings), [settings]);

  const save = async () => {
    setSaving(true);
    try {
      await http.put('/backups/settings', { auto_enabled: form.auto_enabled, cron: form.cron, retention_count: Number(form.retention_count) });
      toast.success('Backup schedule saved');
      onSaved();
    } catch (error) {
      toast.error(error.errors?.[0]?.message || error.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader title="Automatic backups" description="Runs on the server even when nobody is signed in." icon={DatabaseBackup} />
      <div className="space-y-4 px-5 pb-5">
        <Switch label="Back up automatically" description="Recommended: a nightly backup after closing time." checked={Boolean(form.auto_enabled)} onChange={(v) => setForm({ ...form, auto_enabled: v })} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Schedule"
            value={mode}
            disabled={!form.auto_enabled}
            onChange={(e) => {
              setMode(e.target.value);
              if (e.target.value !== 'custom') setForm({ ...form, cron: e.target.value });
            }}
            options={SCHEDULES}
          />
          <Input
            label="Keep the latest"
            type="number"
            min="1"
            max="365"
            hint="Older automatic backups are deleted. Manual backups are always kept."
            value={form.retention_count}
            onChange={(e) => setForm({ ...form, retention_count: e.target.value })}
          />
          {mode === 'custom' ? (
            <Input
              label="Cron expression"
              className="sm:col-span-2"
              hint="minute hour day month weekday, in the business time zone — e.g. 30 22 * * 1-6"
              value={form.cron}
              disabled={!form.auto_enabled}
              onChange={(e) => setForm({ ...form, cron: e.target.value })}
            />
          ) : null}
        </div>
        <div className="flex justify-end">
          <Button icon={Save} loading={saving} onClick={save}>Save schedule</Button>
        </div>
      </div>
    </Card>
  );
}

/**
 * Restore a backup downloaded from this system (Super Admin only): it replaces
 * all data, so it asks for the password and a typed confirmation. The server
 * makes a safety backup first and puts it back if anything goes wrong.
 */
function RestoreCard() {
  const isSuperAdmin = useAuthStore((s) => Boolean(s.user?.isSuperAdmin));
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [password, setPassword] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [typed, setTyped] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const MAX_MB = 200;

  const close = () => {
    if (busy) return;
    setFile(null);
    setPassword('');
    setPassphrase('');
    setTyped('');
    setErrors({});
  };

  const restore = async () => {
    setBusy(true);
    setErrors({});
    // An error left from an earlier attempt would look like this restore failing.
    toast.dismiss();
    setProgress(0);
    const form = new FormData();
    form.append('file', file);
    form.append('password', password);
    if (passphrase) form.append('passphrase', passphrase);
    try {
      const res = await request({
        method: 'post', url: '/backups/restore', data: form, headers: { 'Content-Type': 'multipart/form-data' },
        // Uploading and restoring a large backup can take minutes.
        timeout: 0,
        onUploadProgress: (e) => setProgress(e.total ? Math.round((e.loaded / e.total) * 100) : null),
      });
      // Every session has ended: the accounts are now the backup's. Signing out clears the old refresh cookie.
      await http.post('/auth/logout').catch(() => {});
      useAuthStore.getState().clearSession();
      queryClient.clear();
      announceSignOut();
      goToSignIn(res.data?.unreadableTwoStep ? 'restoredTwoStep' : 'restored');
    } catch (error) {
      const fields = Object.fromEntries((error.errors || []).map((e) => [e.field, e.message]));
      setErrors(fields);
      // The upload finished but the answer never came (connection or proxy time-out): the server may still be restoring.
      const lostAnswer = progress === 100 && (!error.status || [502, 504].includes(error.status));
      toast.error(
        lostAnswer
          ? 'The connection was lost while the backup was being restored. Wait a minute, then reload the page: if the restore finished, you will be asked to sign in again.'
          : fields.file || fields.password || fields.passphrase || error.message,
        { duration: 15_000 },
      );
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <Card className="p-5">
      <div className="flex gap-3">
        <Info className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 space-y-2 text-sm text-muted">
          <p className="font-medium text-fg">Restore a backup</p>
          <p>
            Bring back the data from a backup downloaded from this system, for example after installing a new version. It replaces all current data
            (sales, customers, staff, stock, settings and user accounts). A safety backup of the current data is made first and put back if anything goes wrong.
            An older backup is brought up to date automatically.
          </p>
          {isSuperAdmin ? (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <input
                ref={inputRef}
                type="file"
                accept=".gz,.enc,.sql"
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  e.target.value = '';
                  if (chosen && chosen.size > MAX_MB * 1024 * 1024) toast.error(`${chosen.name} is too large to restore here (the limit is ${MAX_MB} MB).`);
                  else if (chosen) setFile(chosen);
                }}
              />
              <Button variant="secondary" icon={Upload} onClick={() => inputRef.current?.click()}>Choose backup file…</Button>
              <span className="text-xs">.sql.gz, .sql.gz.enc or .sql, up to {MAX_MB} MB</span>
            </div>
          ) : (
            <p className="text-warning">Only a Super Admin can restore a backup.</p>
          )}
          <p>
            Photos, the logo and expense receipts are files, not part of the database backup: copy <span className="font-mono text-fg">backend/storage/uploads</span> across
            yourself (the Windows <span className="font-mono text-fg">backup.bat</span> copies them). On the server a backup can also be restored with{' '}
            <span className="font-mono text-fg">npm run restore -- &lt;file&gt;</span>.
          </p>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(file)}
        onClose={close}
        onConfirm={restore}
        danger
        loading={busy}
        confirmDisabled={typed.trim().toUpperCase() !== 'RESTORE' || !password}
        title="Replace all data with this backup?"
        message={`${file?.name || ''} (${size(file?.size)}) will replace ALL current data, including user accounts. Everyone will be signed out and must sign in with an account from the backup.`}
        confirmLabel="Restore backup"
      >
        <div className="space-y-3">
          <PasswordInput label="Your password" data-autofocus autoComplete="current-password" value={password} error={errors.password} disabled={busy} onChange={(e) => setPassword(e.target.value)} />
          <Input
            label="Backup encryption key"
            hint="Only for an encrypted backup (.enc) made with a different key from this system's."
            type="password"
            autoComplete="off"
            value={passphrase}
            error={errors.passphrase}
            disabled={busy}
            onChange={(e) => setPassphrase(e.target.value)}
          />
          <Input label="Type RESTORE to confirm" autoComplete="off" value={typed} disabled={busy} onChange={(e) => setTyped(e.target.value)} />
          {errors.file ? <p className="text-sm text-danger">{errors.file}</p> : null}
          {busy ? (
            <p role="status" className="text-sm text-warning">
              {progress !== null && progress < 100 ? `Uploading… ${progress}%` : 'Checking and restoring the backup. Do not close this page.'}
            </p>
          ) : null}
        </div>
      </ConfirmDialog>
    </Card>
  );
}

export function BackupSettings() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ['backups'], queryFn: () => http.get('/backups').then((r) => r.data) });
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);

  const refresh = () => qc.invalidateQueries({ queryKey: ['backups'] });

  const create = async () => {
    setCreating(true);
    try {
      const res = await http.post('/backups', {});
      toast.success(`${res.message}: ${res.data.filename}`);
      refresh();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setCreating(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await http.delete(`/backups/${deleting.id}`);
      toast.success('Backup deleted');
      setDeleting(null);
      refresh();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  if (query.isPending) return <SkeletonRows rows={6} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={query.refetch} />;
  const { backups, settings, protection = {} } = query.data;
  const last = backups.find((b) => b.status === 'completed');

  return (
    <div className="space-y-6">
      <Card className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-brand-500/12 text-accent ring-1 ring-brand-500/20"><HardDriveDownload className="size-5" aria-hidden /></span>
        <div className="flex-1">
          <p className="font-semibold">Database backup</p>
          <p className="text-sm text-muted">{last ? `Last successful backup ${formatDateTime(last.completedAt || last.createdAt)} (${size(last.sizeBytes)}).` : 'No backup has been made yet.'}</p>
        </div>
        <Button icon={DatabaseBackup} loading={creating} onClick={create}>Back up now</Button>
      </Card>

      <Card className="space-y-2 p-5 text-sm">
        <p className="font-medium">Protection of the backup files</p>
        {[
          [protection.encrypted, 'Encrypted', 'Files are encrypted: a stolen copy cannot be read without the key.', 'Not encrypted: set BACKUP_ENCRYPTION_KEY in .env (and keep the key somewhere safe off this server).'],
          [protection.copied, 'Second copy', 'Every backup is also copied to the second location set in BACKUP_COPY_DIR.', 'Only on this server: set BACKUP_COPY_DIR in .env to a USB drive, NAS or cloud-synced folder, or download copies regularly.'],
        ].map(([ok, label, good, bad]) => (
          <p key={label} className={ok ? 'flex items-start gap-2 text-success' : 'flex items-start gap-2 text-warning'}>
            {ok ? <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />}
            <span><span className="font-medium">{label}:</span> {ok ? good : bad}</span>
          </p>
        ))}
      </Card>

      <ScheduleForm settings={settings} onSaved={refresh} />

      <Card className="overflow-hidden">
        <CardHeader title="Backup files" description="Stored on the server in the protected backup folder. Download copies to a USB drive or cloud storage regularly." />
        <DataTable
          rows={backups}
          empty={<EmptyState icon={DatabaseBackup} title="No backups yet" description="Create the first one with “Back up now”." />}
          columns={[
            { key: 'filename', header: 'File', primary: true, render: (b) => <span className="font-mono text-xs break-all">{b.filename}</span> },
            { key: 'type', header: 'Type', render: (b) => <Badge tone={b.type === 'scheduled' ? 'info' : 'brand'}>{b.type === 'scheduled' ? 'Automatic' : 'Manual'}</Badge> },
            { key: 'status', header: 'Status', render: (b) => <span title={b.error || undefined}><StatusBadge status={b.status} /></span> },
            { key: 'size', header: 'Size', align: 'right', render: (b) => <span className="whitespace-nowrap">{size(b.sizeBytes)}</span> },
            {
              key: 'createdAt', header: 'Created', hideOnMobile: true,
              render: (b) => <span className="whitespace-nowrap">{formatDateTime(b.createdAt)}<span className="block text-xs text-muted">{b.createdByName || (b.type === 'scheduled' ? 'Scheduler' : b.filename.includes('-beforerestore.') ? 'Before a restore' : 'Command line')}</span></span>,
            },
            {
              key: 'actions',
              header: '',
              align: 'right',
              render: (b) => (
                <div className="flex justify-end gap-1">
                  {b.status === 'completed' && b.fileExists ? (
                    <Button size="xs" variant="secondary" icon={Download} onClick={() => downloadFile(`/backups/${b.id}/download`, {}, b.filename).catch((e) => toast.error(e.message))}>Download</Button>
                  ) : null}
                  {b.status !== 'running' ? (
                    <button type="button" className="rounded-lg p-1.5 text-muted hover:bg-red-500/10 hover:text-danger" onClick={() => setDeleting(b)} aria-label={`Delete ${b.filename}`}><Trash2 className="size-4" /></button>
                  ) : null}
                </div>
              ),
            },
          ]}
        />
      </Card>

      <RestoreCard />

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={remove}
        danger
        loading={busy}
        title="Delete this backup?"
        message={`${deleting?.filename} will be permanently removed from the server.`}
        confirmLabel="Delete backup"
      />
    </div>
  );
}
