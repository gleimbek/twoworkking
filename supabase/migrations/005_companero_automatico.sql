-- TwoWorkking: agregar automáticamente a la persona con la que ya trabajas.
-- Ejecuta este archivo UNA vez en Supabase > SQL Editor (puedes repetirlo sin problema).
-- schema.sql ya lo incluye para instalaciones nuevas.
--
-- Seguridad: solo se puede agregar a alguien con quien YA compartes al menos un proyecto
-- (porque esa persona aceptó antes una invitación tuya o tú una suya). A una persona nueva
-- se le sigue invitando con el enlace la primera vez.

-- Personas con las que compartes proyectos, la más reciente primero.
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
