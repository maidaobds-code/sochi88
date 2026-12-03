create extension if not exists pgcrypto;

create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  password_hash text not null,
  role text not null default 'user' check (role in ('admin', 'user')),
  totp_enabled boolean not null default false,
  created_at timestamptz not null default now()
);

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
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists calculation_history_username_idx on public.calculation_history(username, updated_at desc);
alter table public.app_users enable row level security;
alter table public.calculation_history enable row level security;
