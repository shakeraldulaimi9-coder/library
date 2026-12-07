-- مكتبة المصادر: جداول Supabase وصلاحياتها

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  email text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
create policy "read own profile" on public.profiles for select to authenticated using (auth.uid() = id);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email);
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select is_admin from public.profiles where id = (select auth.uid())), false)
$$;

create table if not exists public.books (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  author text,
  category text,
  year int,
  notes text,
  file_path text not null,
  file_name text,
  kind text not null check (kind in ('pdf','docx','doc')),
  size bigint,
  created_at timestamptz not null default now()
);
alter table public.books enable row level security;
create policy "signed-in users read books" on public.books for select to authenticated using (true);
create policy "admin adds books" on public.books for insert to authenticated with check ((select public.is_admin()));
create policy "admin edits books" on public.books for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admin deletes books" on public.books for delete to authenticated using ((select public.is_admin()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('books', 'books', false, 52428800, array[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/msword'])
on conflict (id) do nothing;

create policy "signed-in users read files" on storage.objects for select to authenticated using (bucket_id = 'books');
create policy "admin uploads files" on storage.objects for insert to authenticated with check (bucket_id = 'books' and (select public.is_admin()));
create policy "admin updates files" on storage.objects for update to authenticated using (bucket_id = 'books' and (select public.is_admin()));
create policy "admin deletes files" on storage.objects for delete to authenticated using (bucket_id = 'books' and (select public.is_admin()));
