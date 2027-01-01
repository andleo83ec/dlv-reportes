-- =====================================================================
-- DLV Plataforma — Lookahead de obra (Last Planner): actividades, restricciones, plan semanal y PPC
-- Se ejecuta después de schema.sql, portal.sql y cde.sql (se puede ejecutar más de una vez)
-- =====================================================================
create table if not exists public.look_actividades (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  nombre      text not null check (length(trim(nombre)) > 0),
  responsable text,
  inicio      date not null,
  fin         date not null,
  hecha       boolean not null default false,
  creado_por  uuid references public.perfiles(id) default auth.uid(),
  creado      timestamptz not null default now(),
  check (fin >= inicio),
  unique (id, obra_id)
);
create index if not exists look_act_obra on public.look_actividades (obra_id, inicio);

create table if not exists public.look_restricciones (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null,
  actividad_id uuid not null,
  texto        text not null check (length(trim(texto)) > 0),
  tipo         text not null,
  responsable  text,
  limite       date,
  liberada     date,                                  -- vacío = pendiente
  creado_por   uuid references public.perfiles(id) default auth.uid(),
  creado       timestamptz not null default now(),
  foreign key (actividad_id, obra_id) references public.look_actividades (id, obra_id) on delete cascade
);
create index if not exists look_res_act on public.look_restricciones (actividad_id);
create index if not exists look_res_obra on public.look_restricciones (obra_id);

-- El nombre y el responsable se copian para que el historial no cambie si luego se edita o borra la actividad
create table if not exists public.look_compromisos (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references public.obras(id) on delete cascade,
  actividad_id uuid,
  nombre       text not null,
  responsable  text,
  semana       date not null check (extract(isodow from semana) = 1),
  estado       text not null default 'pend' check (estado in ('pend', 'ok', 'no')),
  causa        text,
  creado_por   uuid references public.perfiles(id) default auth.uid(),
  creado       timestamptz not null default now(),
  unique (actividad_id, semana),
  check (estado <> 'no' or coalesce(causa, '') <> ''),
  foreign key (actividad_id, obra_id) references public.look_actividades (id, obra_id) on delete set null (actividad_id)
);
create index if not exists look_com_obra on public.look_compromisos (obra_id, semana);

-- Regla del sistema: no se compromete una actividad con restricciones sin liberar.
-- La fila de la actividad se bloquea para que nadie agregue una restricción justo en ese momento.
create or replace function public.look_comprometer() returns trigger
language plpgsql set search_path = public as $$
declare a public.look_actividades;
begin
  select * into a from look_actividades where id = new.actividad_id and obra_id = new.obra_id for share;
  if a.id is null then raise exception 'La actividad ya no existe.'; end if;
  if a.hecha then raise exception 'La actividad ya está terminada.'; end if;
  if a.inicio > new.semana + 6 or a.fin < new.semana then raise exception 'La actividad no está programada en esa semana.'; end if;
  if exists (select 1 from look_restricciones where actividad_id = a.id and liberada is null) then
    raise exception 'No se puede comprometer: tiene restricciones sin liberar.';
  end if;
  new.nombre := a.nombre; new.responsable := a.responsable; new.estado := 'pend'; new.causa := null;
  return new;
end $$;
drop trigger if exists look_comprometer on public.look_compromisos;
create trigger look_comprometer before insert on public.look_compromisos for each row execute function public.look_comprometer();

alter table public.look_actividades   enable row level security;
alter table public.look_restricciones enable row level security;
alter table public.look_compromisos   enable row level security;

do $$ declare t text; begin
  foreach t in array array['look_actividades', 'look_restricciones', 'look_compromisos'] loop
    execute format('drop policy if exists %I on public.%I', t || '_ver', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.es_admin() or public.es_miembro(obra_id))', t || '_ver', t);
    execute format('drop policy if exists %I on public.%I', t || '_crear', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.es_admin() or public.es_miembro(obra_id))', t || '_crear', t);
    execute format('drop policy if exists %I on public.%I', t || '_editar', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.es_admin() or public.es_miembro(obra_id)) with check (public.es_admin() or public.es_miembro(obra_id))', t || '_editar', t);
    execute format('drop policy if exists %I on public.%I', t || '_borrar', t);
    -- un compromiso ya cerrado cuenta para el PPC: solo lo borra el administrador
    execute format('create policy %I on public.%I for delete to authenticated using (public.es_admin() or (public.es_miembro(obra_id) %s))', t || '_borrar', t,
      case when t = 'look_compromisos' then 'and estado = ''pend''' else '' end);
    if to_regprocedure('public.es_externo()') is not null then
      execute format('drop policy if exists solo_equipo on public.%I', t);
      execute format('create policy solo_equipo on public.%I as restrictive for all to public using (not (select public.es_externo())) with check (not (select public.es_externo()))', t);
    end if;
  end loop;
  -- En un compromiso solo se cambia el resultado y su causa
  revoke update on public.look_compromisos from anon, authenticated;
  grant update (estado, causa) on public.look_compromisos to authenticated;
  if to_regclass('public.programas') is not null then
    insert into public.programas (nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
    select 'Lookahead', 'Próximas semanas de obra: actividades, restricciones por liberar, plan semanal y PPC con causas.', '/lookahead', 'Obra', 'reporte', 'beta', false, 12
    where not exists (select 1 from public.programas where url = '/lookahead');
  end if;
end $$;
