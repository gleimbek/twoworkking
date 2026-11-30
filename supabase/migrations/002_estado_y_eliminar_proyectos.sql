-- TwoWorkking: estado del proyecto (activo/terminado) y eliminación de proyectos.
-- Ejecuta este archivo UNA vez en Supabase > SQL Editor si ya habías ejecutado schema.sql antes.
-- (schema.sql ya incluye estos cambios para instalaciones nuevas.)

alter table public.projects
  add column if not exists status text not null default 'active',
  add column if not exists completed_at timestamptz;

do $$ begin
  alter table public.projects
    add constraint projects_status_check check (status in ('active', 'completed'));
exception when duplicate_object then null;
end $$;

-- Solo quien creó el proyecto puede eliminarlo. Al borrarlo, la base de datos elimina
-- en cascada miembros, comentarios, invitaciones y registros de archivos.
drop policy if exists "creator deletes projects" on public.projects;
create policy "creator deletes projects" on public.projects for delete to authenticated
using (created_by = auth.uid());

-- El creador del proyecto puede borrar del bucket todos los archivos del proyecto
-- (incluidos los que subió la otra persona) antes de eliminarlo.
drop policy if exists "project creator can delete project files" on storage.objects;
create policy "project creator can delete project files" on storage.objects for delete to authenticated
using (
  bucket_id = 'project-files'
  and exists (
    select 1 from public.projects p
    where p.id = ((storage.foldername(name))[1])::uuid
      and p.created_by = auth.uid()
  )
);
