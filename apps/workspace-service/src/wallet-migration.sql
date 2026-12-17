-- Run before schema.sql in the same transaction. A failed cutover must restore
-- the old tables, including their indexes, grants and foreign keys.
do $$
begin
  if to_regclass('public.identities') is null then return; end if;
  if exists (select from pg_attribute where attrelid='public.identities'::regclass
             and attname='wallet' and not attisdropped) then return; end if;

  -- Work only against the known predecessor. Do not merge an existing archive.
  lock table public.identities, public.sessions, public.invites,
    public.logins, public.notification_jobs in access exclusive mode;
  create schema stemproof_archive;
  revoke all on schema stemproof_archive from public;
  alter table public.sessions set schema stemproof_archive;
  alter table public.invites set schema stemproof_archive;
  alter table public.logins set schema stemproof_archive;
  alter table public.notification_jobs set schema stemproof_archive;

  -- Retain UUIDs for historical project, transfer and trust references. No
  -- payout, encryption key or past signature establishes a login wallet.
  alter table public.identities rename column subject to archived_subject;
  alter table public.identities rename column email to archived_email;
  alter table public.identities rename column notifications to archived_notifications;
  alter table public.identities alter column archived_email drop not null,
    alter column archived_notifications drop not null,
    alter column archived_notifications drop default,
    add column wallet text unique;
  -- NOT VALID exempts existing rows only. All future writes require a wallet.
  alter table public.identities add constraint wallet_required check (wallet is not null) not valid;
  if exists (select from pg_roles where rolname='stemproof_signer') then
    revoke select(archived_subject) on public.identities from stemproof_signer;
  end if;
end $$;
