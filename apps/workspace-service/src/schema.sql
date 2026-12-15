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
