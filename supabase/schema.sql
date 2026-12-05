create extension if not exists pgcrypto;

create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  password_hash text not null,
  role text not null default 'user' check (role in ('admin', 'user')),
  parent_user_id uuid references public.app_users(id) on delete set null,
  totp_secret text,
  totp_enabled boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.app_users add column if not exists totp_secret text;

create table if not exists public.calculation_history (
  id uuid primary key default gen_random_uuid(),
  username text not null,
  customer_name text not null,
  calculation_date date not null,
  currency text not null check (currency in ('VND', 'JPY')),
  input text not null,
  stake bigint not null default 0,
  paid bigint not null default 0,
  payout bigint not null default 0,
  profit bigint not null default 0,
  status text not null default 'pending' check (status in ('pending', 'settled')),
  region text not null default 'Miền Bắc',
  station text not null default 'Tất cả',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists calculation_history_username_idx on public.calculation_history(username, updated_at desc);
alter table public.calculation_history add column if not exists status text not null default 'pending';
alter table public.calculation_history add column if not exists region text not null default 'Miền Bắc';
alter table public.calculation_history add column if not exists station text not null default 'Tất cả';
alter table public.calculation_history add column if not exists formula_json text not null default '';
alter table public.app_users enable row level security;
alter table public.calculation_history enable row level security;
alter table public.app_settings enable row level security;

-- Chạy dòng này nếu bảng app_users đã được tạo từ phiên bản trước.
alter table public.app_users add column if not exists parent_user_id uuid references public.app_users(id) on delete set null;
create index if not exists app_users_parent_idx on public.app_users(parent_user_id);

revoke all on table public.app_users from anon, authenticated;
revoke all on table public.calculation_history from anon, authenticated;
revoke all on table public.app_settings from anon, authenticated;
grant all on table public.app_users to service_role;
grant all on table public.calculation_history to service_role;
grant all on table public.app_settings to service_role;
