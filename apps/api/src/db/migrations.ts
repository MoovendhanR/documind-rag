// Migrations live in code (not .sql files) so the bundled build needs no file copying.
// Each runs once, in order, inside a transaction; the applied names are kept in schema_migrations.
export const MIGRATIONS: { name: string; sql: string }[] = [
  {
    name: '001_init',
    sql: /* sql */ `
create extension if not exists vector;

-- Restricted role the app switches to for tenant data, so Row-Level Security applies.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'documind_app') then
    create role documind_app nologin;
  end if;
  begin
    execute format('grant documind_app to %I', current_user);
  exception when others then
    raise notice 'could not grant documind_app to %: %', current_user, sqlerrm;
  end;
end $$;

create table tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  password_hash text,
  google_sub text unique,
  created_at timestamptz not null default now()
);

create table memberships (
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create index memberships_user_idx on memberships (user_id);

-- Only a hash of each refresh token is stored. Tokens in one login chain share a family_id,
-- so reuse of a rotated token can revoke the whole chain.
create table refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete cascade,
  token_hash text not null unique,
  family_id uuid not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index refresh_tokens_family_idx on refresh_tokens (family_id);

create table documents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  uploaded_by uuid references users(id) on delete set null,
  title text not null,
  filename text not null,
  mime_type text not null,
  size_bytes integer not null,
  status text not null default 'queued' check (status in ('queued', 'processing', 'ready', 'failed')),
  error text,
  chunk_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index documents_tenant_created_idx on documents (tenant_id, created_at desc);

-- Original upload bytes. Kept in Postgres for simplicity; object storage (S3) is the production upgrade.
create table document_files (
  document_id uuid primary key references documents(id) on delete cascade,
  tenant_id uuid not null,
  content bytea not null
);

create table chunks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  document_id uuid not null references documents(id) on delete cascade,
  ordinal integer not null,
  page integer,
  content text not null,
  tsv tsvector generated always as (to_tsvector('english', content)) stored,
  embedding vector(768) not null
);
create index chunks_embedding_hnsw_idx on chunks using hnsw (embedding vector_cosine_ops);
create index chunks_tsv_idx on chunks using gin (tsv);
create index chunks_document_idx on chunks (tenant_id, document_id, ordinal);

create table answers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  asked_by uuid references users(id) on delete set null,
  question text not null,
  answer text not null,
  citations jsonb not null default '[]',
  confidence real not null,
  status text not null check (status in ('auto_approved', 'pending_review', 'approved', 'rejected')),
  reviewed_by uuid references users(id) on delete set null,
  review_note text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index answers_tenant_status_idx on answers (tenant_id, status, created_at desc);

-- Append-only audit trail: no foreign keys (history must survive deletes) and a trigger blocks edits.
create table audit_logs (
  id bigint generated always as identity primary key,
  tenant_id uuid not null,
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id text,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_logs_tenant_created_idx on audit_logs (tenant_id, created_at desc);

create function audit_logs_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'audit_logs is append-only';
end $$;
create trigger audit_logs_no_change before update or delete on audit_logs
  for each row execute function audit_logs_append_only();

-- Tenant isolation: rows are visible only when app.tenant_id matches (set per transaction).
do $$
declare t text;
begin
  foreach t in array array['documents', 'document_files', 'chunks', 'answers', 'audit_logs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy tenant_isolation on %I using (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)
       with check (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  end loop;
end $$;

grant usage on schema public to documind_app;
grant select on tenants, users, memberships to documind_app;
grant select, insert, update, delete on documents, document_files, chunks, answers to documind_app;
grant select, insert on audit_logs to documind_app;
`,
  },
];
