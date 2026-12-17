create table if not exists identities (
 id uuid primary key default gen_random_uuid(), subject text unique, email text not null,
 notifications boolean not null default true, public_key text, expires timestamptz
);
-- Only the owning session can read the encrypted OpenPGP secret key.
create table if not exists transfer_vaults (
 principal uuid primary key references identities on delete cascade,
 wallet text not null, nonce uuid not null, salt text not null, encrypted text not null
);
create table if not exists sessions (
 digest text primary key, principal uuid references identities on delete cascade, expires timestamptz not null
);
create table if not exists logins (
 digest text primary key, state text not null, verifier text not null, nonce text not null, expires timestamptz not null
);
create table if not exists spaces (
 id uuid primary key, name text not null, owner uuid not null references identities
);
create table if not exists campaigns (
 id uuid primary key, space uuid not null references spaces, title text not null,
 version int not null default 1, unique(space,id)
);
create table if not exists members (
 space uuid references spaces, principal uuid references identities on delete cascade,
 role text not null,
 project uuid, foreign key(space,project) references campaigns(space,id), primary key(space,principal)
);
create table if not exists invites (
 digest text primary key, space uuid references spaces, email text not null, role text not null,
 project uuid, foreign key(space,project) references campaigns(space,id), expires timestamptz not null
);
create table if not exists parcels (
 id uuid primary key, project uuid not null references campaigns, sender uuid not null references identities,
 recipient uuid not null references identities, kind text not null, bytes integer not null, expires timestamptz not null,
 revoked boolean not null default false, removed boolean not null default false
);
create table if not exists events (
 id bigint generated always as identity primary key, space uuid not null references spaces,
 actor uuid not null references identities, action text not null, at timestamptz not null default now()
);
create index if not exists parcel_recipient on parcels(recipient,project);
create index if not exists space_events on events(space,at);

-- Trust revisions are independent of project title versions. Lock the campaign
-- before comparing a parent, consuming a challenge or publishing a snapshot.
alter table campaigns add column if not exists trust_revision integer not null default 0;
create table if not exists trust_challenges (
 id uuid primary key, project uuid not null references campaigns, actor uuid not null references identities,
 statement jsonb not null, session_digest text not null, expires timestamptz not null
);
create table if not exists trust_bindings (
 id uuid primary key, project uuid not null references campaigns, actor uuid not null references identities,
 role text not null, part text not null, public_key text not null, payout text,
 proven timestamptz not null default now(), revision integer not null, unique(project,revision)
);
create table if not exists trust_policies (
 id uuid primary key, project uuid not null references campaigns, revision integer not null,
 issuer text not null, actor uuid not null references identities, bindings uuid[] not null,
 first_ledger integer not null, last_ledger integer not null, unique(project,revision)
);
create table if not exists trust_snapshots (
 policy uuid references trust_policies, revision integer not null, packet jsonb not null,
 primary key(policy,revision)
);
create table if not exists trust_revocations (
 id uuid primary key, binding uuid unique not null references trust_bindings,
 actor uuid not null references identities, issuer text not null, effective timestamptz not null, reason text not null
);
create table if not exists trust_events (
 project uuid references campaigns, actor uuid references identities, action text, operation uuid,
 at timestamptz not null default now(), revision integer not null, request_digest text not null,
 result jsonb not null, primary key(project,actor,action,operation)
);
create table if not exists enrollment_proofs (
 binding uuid primary key references trust_bindings, statement jsonb not null,
 key_proof text not null, payout_proof text, sep53 boolean not null
);
do $$ begin
 if not exists(select 1 from pg_constraint where conrelid='members'::regclass and conname='members_role_v3') then
   if exists(select 1 from pg_attribute where attrelid='trust_policies'::regclass and attname='reviewer') then
     alter table trust_policies rename column reviewer to actor;
   end if;
   if exists(select 1 from pg_attribute where attrelid='trust_revocations'::regclass and attname='reviewer') then
     alter table trust_revocations rename column reviewer to actor;
   end if;
   alter table members drop constraint if exists members_role_check;
   alter table members drop constraint if exists members_role_v2;
   alter table members add constraint members_role_v3 check(role in ('owner','admin','producer','editor','musician','client'));
   alter table invites add constraint invites_role_check check(role in ('admin','producer','editor','musician','client'));
 end if;
end $$;
create table if not exists campaign_confirmations (
 project uuid primary key references campaigns, actor uuid not null references identities,
 brief text not null, confirmed timestamptz not null default now()
);
create index if not exists trust_expiry on trust_challenges(expires);
create index if not exists trust_audit on trust_events(at);

alter table logins add column if not exists resume_join boolean not null default false;
alter table identities add column if not exists display_name text;
alter table identities add column if not exists setup text not null default 'start';
-- Preserve existing grants while permitting distinct project roles in one space.
create unique index if not exists member_scope on members(space,principal,project) nulls not distinct;
alter table members drop constraint if exists members_pkey;

-- A producer's private revision chain is independent of titles and trust epochs.
create table if not exists project_revisions (
 space uuid not null, project uuid not null, actor uuid not null references identities,
 revision integer not null check(revision>0), operation uuid not null, object_id uuid unique not null,
 digest text not null, created timestamptz not null default now(),
 foreign key(space,project) references campaigns(space,id),
 primary key(space,project,actor,revision), unique(project,actor,operation)
);
alter table members add column if not exists part text;
alter table invites add column if not exists part text;
alter table invites add column if not exists purpose text not null default 'legacy';
alter table invites add column if not exists issuer uuid references identities;
alter table invites add column if not exists job uuid unique;
alter table invites add column if not exists id uuid not null default gen_random_uuid();
create unique index if not exists invite_id on invites(id);
create index if not exists invite_recipient on invites(email,expires);
alter table parcels add column if not exists part text;
alter table parcels add column if not exists digest text;
alter table parcels add column if not exists opened timestamptz;
alter table parcels add column if not exists created timestamptz not null default now();
create index if not exists invite_scope on invites(space,project,email);
create table if not exists inbox_events (
 id uuid primary key, space uuid not null, project uuid not null, recipient uuid not null references identities,
 kind text not null, part text, expires timestamptz not null, opened timestamptz,
 foreign key(space,project) references campaigns(space,id)
);
alter table inbox_events add column if not exists parcel uuid references parcels(id) on delete cascade;
create index if not exists inbox_scope on inbox_events(space,project,recipient,expires);
create table if not exists notification_jobs (
 id uuid primary key, expires timestamptz not null, attempts int not null default 0,
 due timestamptz not null default now(), sent timestamptz
);
create index if not exists pending_mail on notification_jobs(due) where sent is null;

-- S3 PUT cannot roll back with PostgreSQL. Reserve a unique object key before
-- the write and clear the reservation in the transaction that publishes it.
create table if not exists pending_uploads (
 id uuid primary key, created timestamptz not null default now()
);
create index if not exists upload_expiry on pending_uploads(created);
alter table parcels add column if not exists object_id uuid unique;

-- One immutable encrypted artifact per delivery. The parcel owns the recipient,
-- project, storage reference, expiry and revocation state.
alter table parcels add column if not exists edition text;
alter table parcels add column if not exists hours integer;
alter table parcels add column if not exists parent_edition text;
create index if not exists delivery_history on parcels(sender,created desc) where edition is not null;
create table if not exists delivery_access (
 parcel uuid not null references parcels on delete cascade, actor uuid not null,
 at timestamptz not null default clock_timestamp(), outcome text not null check(outcome in ('retrieved','denied'))
);
create index if not exists delivery_reads on delivery_access(parcel,at);
create table if not exists revision_requests (
 parcel uuid not null references parcels on delete cascade,
 request text not null check(request in ('shorter','evidence','campaign','mix')),
 at timestamptz not null default clock_timestamp(), primary key(parcel,request)
);
