create table if not exists identities (
 id uuid primary key default gen_random_uuid(), subject text unique, email text not null,
 notifications boolean not null default true, public_key text, expires timestamptz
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
 role text not null check(role in ('owner','admin','producer','editor','musician','reviewer')),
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
 issuer text not null, reviewer uuid not null references identities, bindings uuid[] not null,
 first_ledger integer not null, last_ledger integer not null, unique(project,revision)
);
create table if not exists trust_snapshots (
 policy uuid references trust_policies, revision integer not null, packet jsonb not null,
 primary key(policy,revision)
);
create table if not exists trust_revocations (
 id uuid primary key, binding uuid unique not null references trust_bindings,
 reviewer uuid not null references identities, issuer text not null, effective timestamptz not null, reason text not null
);
create table if not exists trust_events (
 project uuid references campaigns, actor uuid references identities, action text, operation uuid,
 at timestamptz not null default now(), revision integer not null, request_digest text not null,
 result jsonb not null, primary key(project,actor,action,operation)
);
create index if not exists trust_expiry on trust_challenges(expires);
create index if not exists trust_audit on trust_events(at);

alter table logins add column if not exists resume_join boolean not null default false;
alter table identities add column if not exists display_name text;
alter table identities add column if not exists setup text not null default 'start';
-- Preserve existing grants while permitting distinct project roles in one space.
create unique index if not exists member_scope on members(space,principal,project) nulls not distinct;
alter table members drop constraint if exists members_pkey;
