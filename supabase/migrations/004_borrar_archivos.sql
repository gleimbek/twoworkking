-- TwoWorkking: cualquiera de los dos participantes puede borrar archivos del proyecto
-- (antes solo quien los subió). Ejecuta este archivo UNA vez en Supabase > SQL Editor.
-- schema.sql ya lo incluye para instalaciones nuevas.

drop policy if exists "authors delete files" on public.project_files;
drop policy if exists "members delete files" on public.project_files;
create policy "members delete files" on public.project_files for delete to authenticated
using (public.is_project_member(project_id));

drop policy if exists "project members can delete files" on storage.objects;
create policy "project members can delete files" on storage.objects for delete to authenticated
using (bucket_id = 'project-files' and public.is_project_member(((storage.foldername(name))[1])::uuid));
