-- TwoWorkking: checklist compartida de instrucciones de revisión.
-- Ejecuta este archivo UNA vez en Supabase > SQL Editor (puedes repetirlo sin problema).
-- schema.sql ya lo incluye para instalaciones nuevas.

-- Cada fila = un punto de las instrucciones marcado como hecho.
-- Se identifica por el texto del punto, así no se desordena si cambian de lugar las líneas.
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
