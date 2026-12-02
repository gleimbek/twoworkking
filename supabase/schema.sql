-- TwoWorkking: esquema inicial para Supabase
-- Ejecuta TODO este archivo en Supabase > SQL Editor como administrador.

create extension if not exists pgcrypto;

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 140),
  instructions text,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  status text not null default 'active' check (status in ('active', 'completed')),
  completed_at timestamptz
);

create table if not exists public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 10000),
  created_at timestamptz not null default now()
);

create table if not exists public.project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  storage_path text not null unique,
  mime_type text,
  size bigint not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.project_invites (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  code text not null unique default encode(gen_random_bytes(18), 'hex'),
  created_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '7 days',
  max_uses integer not null default 1 check (max_uses between 1 and 20),
  uses integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists comments_project_created_idx on public.comments(project_id, created_at);
create index if not exists files_project_created_idx on public.project_files(project_id, created_at desc);
create index if not exists members_user_idx on public.project_members(user_id);

create or replace function public.is_project_member(p_project_id uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.project_members pm where pm.project_id = p_project_id and pm.user_id = auth.uid()); $$;

alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.comments enable row level security;
alter table public.project_files enable row level security;
alter table public.project_invites enable row level security;

drop policy if exists "members read projects" on public.projects;
create policy "members read projects" on public.projects for select to authenticated using (public.is_project_member(id) or created_by = auth.uid());
drop policy if exists "authenticated create projects" on public.projects;
create policy "authenticated create projects" on public.projects for insert to authenticated with check (created_by = auth.uid());
drop policy if exists "members update projects" on public.projects;
create policy "members update projects" on public.projects for update to authenticated using (public.is_project_member(id)) with check (public.is_project_member(id));
drop policy if exists "creator deletes projects" on public.projects;
create policy "creator deletes projects" on public.projects for delete to authenticated using (created_by = auth.uid());

drop policy if exists "members read memberships" on public.project_members;
create policy "members read memberships" on public.project_members for select to authenticated using (public.is_project_member(project_id) or user_id = auth.uid());
drop policy if exists "creator add first member" on public.project_members;
create policy "creator add first member" on public.project_members for insert to authenticated with check (user_id = auth.uid() and exists(select 1 from public.projects p where p.id = project_id and p.created_by = auth.uid()));

drop policy if exists "members read comments" on public.comments;
create policy "members read comments" on public.comments for select to authenticated using (public.is_project_member(project_id));
drop policy if exists "members add comments" on public.comments;
create policy "members add comments" on public.comments for insert to authenticated with check (public.is_project_member(project_id) and user_id = auth.uid());
drop policy if exists "authors edit own comments" on public.comments;
create policy "authors edit own comments" on public.comments for update to authenticated using (user_id = auth.uid() and public.is_project_member(project_id)) with check (user_id = auth.uid() and public.is_project_member(project_id));
drop policy if exists "authors delete own comments" on public.comments;
create policy "authors delete own comments" on public.comments for delete to authenticated using (user_id = auth.uid() and public.is_project_member(project_id));

drop policy if exists "members read files" on public.project_files;
create policy "members read files" on public.project_files for select to authenticated using (public.is_project_member(project_id));
drop policy if exists "members add files" on public.project_files;
create policy "members add files" on public.project_files for insert to authenticated with check (public.is_project_member(project_id) and user_id = auth.uid());
drop policy if exists "authors delete files" on public.project_files;
drop policy if exists "members delete files" on public.project_files;
create policy "members delete files" on public.project_files for delete to authenticated using (public.is_project_member(project_id));

-- Invitar: el creador de un proyecto genera un código de un solo uso (válido 7 días).
create or replace function public.create_project_invite(p_project_id uuid)
returns text language plpgsql security definer set search_path = public
as $$
declare v_code text;
begin
  if not public.is_project_member(p_project_id) then raise exception 'No tienes acceso a este proyecto'; end if;
  insert into public.project_invites(project_id, created_by) values (p_project_id, auth.uid()) returning code into v_code;
  return v_code;
end; $$;

create or replace function public.join_project_invite(p_code text)
returns public.projects language plpgsql security definer set search_path = public
as $$
declare v_inv public.project_invites; v_project public.projects; v_member_count integer;
begin
  if auth.uid() is null then raise exception 'Inicia sesión antes de aceptar una invitación'; end if;
  select * into v_inv from public.project_invites where code = p_code for update;
  if not found or v_inv.expires_at < now() or v_inv.uses >= v_inv.max_uses then raise exception 'La invitación no es válida, ha caducado o ya fue utilizada'; end if;
  select count(*) into v_member_count from public.project_members where project_id = v_inv.project_id;
  if v_member_count >= 2 and not exists(select 1 from public.project_members where project_id = v_inv.project_id and user_id = auth.uid()) then
    raise exception 'Este proyecto ya tiene sus dos participantes';
  end if;
  insert into public.project_members(project_id, user_id) values(v_inv.project_id, auth.uid()) on conflict do nothing;
  update public.project_invites set uses = uses + 1 where id = v_inv.id;
  select * into v_project from public.projects where id = v_inv.project_id;
  return v_project;
end; $$;

-- Storage privado: el primer segmento de cada ruta es el UUID del proyecto.
insert into storage.buckets (id, name, public, file_size_limit)
values ('project-files', 'project-files', false, 104857600)
on conflict (id) do update set public = false, file_size_limit = 104857600;

drop policy if exists "project members can upload files" on storage.objects;
create policy "project members can upload files" on storage.objects for insert to authenticated
with check (bucket_id = 'project-files' and public.is_project_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "project members can read files" on storage.objects;
create policy "project members can read files" on storage.objects for select to authenticated
using (bucket_id = 'project-files' and public.is_project_member(((storage.foldername(name))[1])::uuid));
drop policy if exists "file owner can delete files" on storage.objects;
create policy "file owner can delete files" on storage.objects for delete to authenticated
using (bucket_id = 'project-files' and owner_id = auth.uid()::text);
drop policy if exists "project creator can delete project files" on storage.objects;
create policy "project creator can delete project files" on storage.objects for delete to authenticated
using (bucket_id = 'project-files' and exists (
  select 1 from public.projects p
  where p.id = ((storage.foldername(name))[1])::uuid and p.created_by = auth.uid()
));

-- Habilita cambios en tiempo real para las tablas colaborativas.
do $$ begin
  alter publication supabase_realtime add table public.comments;
exception when duplicate_object then null;
when others then
  if sqlerrm not like '%already member%' then raise; end if;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.project_files;
exception when duplicate_object then null;
when others then
  if sqlerrm not like '%already member%' then raise; end if;
end $$;

-- Checklist compartida de instrucciones de revisión.
create table if not exists public.instruction_checks (
  project_id uuid not null references public.projects(id) on delete cascade,
  item text not null check (char_length(item) between 1 and 1000),
  checked_by uuid not null references auth.users(id) on delete cascade,
  checked_at timestamptz not null default now(),
  primary key (project_id, item)
);

alter table public.instruction_checks enable row level security;

drop policy if exists "members read checks" on public.instruction_checks;
create policy "members read checks" on public.instruction_checks for select to authenticated
using (public.is_project_member(project_id));
drop policy if exists "members add checks" on public.instruction_checks;
create policy "members add checks" on public.instruction_checks for insert to authenticated
with check (public.is_project_member(project_id) and checked_by = auth.uid());
drop policy if exists "members remove checks" on public.instruction_checks;
create policy "members remove checks" on public.instruction_checks for delete to authenticated
using (public.is_project_member(project_id));

-- Para que al desmarcar, el otro participante reciba project_id e item en tiempo real.
alter table public.instruction_checks replica identity full;

do $$ begin
  alter publication supabase_realtime add table public.instruction_checks;
exception when duplicate_object then null;
when others then
  if sqlerrm not like '%already member%' then raise; end if;
end $$;
-- Para que los cambios en instrucciones y estado del proyecto le aparezcan en vivo a la otra persona.
do $$ begin
  alter publication supabase_realtime add table public.projects;
exception when duplicate_object then null;
when others then
  if sqlerrm not like '%already member%' then raise; end if;
end $$;

-- Cualquiera de los dos participantes puede borrar archivos del proyecto.
drop policy if exists "project members can delete files" on storage.objects;
create policy "project members can delete files" on storage.objects for delete to authenticated
using (bucket_id = 'project-files' and public.is_project_member(((storage.foldername(name))[1])::uuid));

-- Agregar automáticamente a la persona con la que ya trabajas (ver migración 005).
create or replace function public.list_partners()
returns table (user_id uuid, email text, last_shared timestamptz)
language sql stable security definer set search_path = public, auth
as $$
  select u.id, u.email::text, max(p.created_at) as last_shared
  from public.project_members me
  join public.project_members other
    on other.project_id = me.project_id and other.user_id <> me.user_id
  join public.projects p on p.id = me.project_id
  join auth.users u on u.id = other.user_id
  where me.user_id = auth.uid()
  group by u.id, u.email
  order by last_shared desc;
$$;

revoke all on function public.list_partners() from public, anon;
grant execute on function public.list_partners() to authenticated;

-- Crea el proyecto y agrega a ambos participantes en un solo paso.
create or replace function public.create_project_with_partner(p_title text, p_instructions text, p_partner uuid)
returns public.projects
language plpgsql security definer set search_path = public
as $$
declare v_project public.projects;
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión para crear un proyecto';
  end if;
  if coalesce(trim(p_title), '') = '' then
    raise exception 'El proyecto necesita un nombre';
  end if;
  if p_partner is not null and p_partner <> auth.uid() and not exists (
    select 1
    from public.project_members a
    join public.project_members b on b.project_id = a.project_id
    where a.user_id = auth.uid() and b.user_id = p_partner
  ) then
    raise exception 'Solo puedes agregar a alguien con quien ya compartes un proyecto';
  end if;

  insert into public.projects (title, instructions, created_by)
  values (trim(p_title), nullif(trim(coalesce(p_instructions, '')), ''), auth.uid())
  returning * into v_project;

  insert into public.project_members (project_id, user_id) values (v_project.id, auth.uid());

  if p_partner is not null and p_partner <> auth.uid() then
    insert into public.project_members (project_id, user_id) values (v_project.id, p_partner);
  end if;

  return v_project;
end;
$$;

revoke all on function public.create_project_with_partner(text, text, uuid) from public, anon;
grant execute on function public.create_project_with_partner(text, text, uuid) to authenticated;

-- Para que el proyecto nuevo le aparezca al instante a la otra persona.
do $$ begin
  alter publication supabase_realtime add table public.project_members;
exception when duplicate_object then null;
when others then
  if sqlerrm not like '%already member%' then raise; end if;
end $$;
