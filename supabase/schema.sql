-- مكتبة الرحيق المختوم: جداول Supabase وصلاحياتها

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

-- ===== نصوص الكتب لخادم MCP =====
alter table public.books add column if not exists indexed boolean not null default false;
alter table public.books add column if not exists pages int;
alter table public.books add column if not exists chunk_count int not null default 0;

create table if not exists public.book_chunks (
  id bigint generated always as identity primary key,
  book_id uuid not null references public.books(id) on delete cascade,
  chunk_no int not null,
  page int,
  content text not null,
  norm text not null,
  tsv tsvector generated always as (to_tsvector('simple', norm)) stored,
  unique (book_id, chunk_no)
);
create index if not exists book_chunks_tsv on public.book_chunks using gin (tsv);
create index if not exists book_chunks_book on public.book_chunks (book_id, chunk_no);
alter table public.book_chunks enable row level security;
create policy "signed-in users read chunks" on public.book_chunks for select to authenticated using (true);
create policy "admin adds chunks" on public.book_chunks for insert to authenticated with check ((select public.is_admin()));
create policy "admin deletes chunks" on public.book_chunks for delete to authenticated using ((select public.is_admin()));

create or replace function public.search_chunks(q text, b uuid default null, n int default 8)
returns table (book_id uuid, title text, author text, chunk_no int, page int, content text, rank real)
language sql stable set search_path = '' as $$
  select c.book_id, bk.title, bk.author, c.chunk_no, c.page, c.content,
         ts_rank(c.tsv, websearch_to_tsquery('simple', q)) as rank
  from public.book_chunks c join public.books bk on bk.id = c.book_id
  where (b is null or c.book_id = b)
    and (c.tsv @@ websearch_to_tsquery('simple', q) or c.norm like '%' || q || '%')
  order by rank desc, c.book_id, c.chunk_no
  limit greatest(1, least(n, 25));
$$;
revoke execute on function public.search_chunks(text, uuid, int) from public, anon;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
alter table public.books add column if not exists parts int not null default 1 check (parts between 1 and 100);
alter table public.books add column if not exists storage text not null default 'supabase' check (storage in ('supabase','r2'));
grant execute on function public.search_chunks(text, uuid, int) to authenticated;

-- ===== ربط Gemini =====
-- إعدادات الخادم (مفتاح Gemini…): لا يصل إليها أحد من الموقع، وتقرؤها دالة gemini بمفتاح الخدمة.
create table if not exists public.app_settings (key text primary key, value text not null, updated_at timestamptz not null default now());
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
alter table public.book_chunks add column if not exists source text not null default 'auto';
create policy "admin updates chunks" on public.book_chunks for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
