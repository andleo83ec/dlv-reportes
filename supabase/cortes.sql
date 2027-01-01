-- =====================================================================
-- DLV Plataforma — Optimización de cortes de hierro: planes guardados y retazos de obra
-- Se ejecuta después de armado.sql y cde.sql (se puede ejecutar más de una vez)
-- =====================================================================
create table if not exists public.cortes_planes (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  nombre      text not null,
  varillas    int not null default 0,
  kg          numeric not null default 0,
  datos       jsonb not null,                    -- { op, alcance, res: [{ d, … }] }
  cortado     timestamptz,                       -- cuándo se confirmó el corte en taller (actualiza los retazos)
  creado_por  uuid references public.perfiles(id) default auth.uid(),
  creado      timestamptz not null default now()
);
create index if not exists cortes_planes_obra on public.cortes_planes (obra_id, creado desc);

create table if not exists public.cortes_retazos (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  diametro    int not null check (diametro between 4 and 50),
  longitud    numeric not null check (longitud > 0 and longitud <= 18),
  cantidad    int not null check (cantidad >= 0),
  nota        text,
  creado      timestamptz not null default now()
);
create index if not exists cortes_retazos_obra on public.cortes_retazos (obra_id, diametro, longitud);

alter table public.cortes_planes  enable row level security;
alter table public.cortes_retazos enable row level security;

drop policy if exists cortes_planes_ver on public.cortes_planes;
create policy cortes_planes_ver on public.cortes_planes for select to authenticated using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists cortes_planes_crear on public.cortes_planes;
create policy cortes_planes_crear on public.cortes_planes for insert to authenticated
  with check ((public.es_admin() or public.es_miembro(obra_id)) and creado_por = auth.uid() and cortado is null);
drop policy if exists cortes_planes_borrar on public.cortes_planes;
create policy cortes_planes_borrar on public.cortes_planes for delete to authenticated
  using (public.es_admin() or (creado_por = auth.uid() and public.es_miembro(obra_id) and cortado is null));
drop policy if exists cortes_retazos_todo on public.cortes_retazos;
create policy cortes_retazos_todo on public.cortes_retazos for all to authenticated
  using (public.es_admin() or public.es_miembro(obra_id)) with check (public.es_admin() or public.es_miembro(obra_id));

-- Confirmar el corte: descuenta los retazos usados y guarda los nuevos, todo o nada y una sola vez por plan.
create or replace function public.cortes_confirmar(p_plan uuid)
returns void language plpgsql security definer set search_path = public as $$
declare pl public.cortes_planes; r jsonb; p jsonb; n int;
begin
  select * into pl from cortes_planes where id = p_plan for update;
  if pl.id is null or es_externo() or not (es_admin() or es_miembro(pl.obra_id)) then raise exception 'No tienes acceso a este plan.'; end if;
  if pl.cortado is not null then raise exception 'Este plan ya se registró como cortado.'; end if;
  for r in select * from jsonb_array_elements(pl.datos->'res') loop
    for p in select * from jsonb_array_elements(r->'patrones') loop
      if p->>'retazo' is not null then
        update cortes_retazos set cantidad = cantidad - (p->>'n')::int
          where id = (p->>'retazo')::uuid and obra_id = pl.obra_id and cantidad >= (p->>'n')::int;
        get diagnostics n = row_count;
        if n = 0 then raise exception 'Ya no están disponibles los retazos Ø% de este plan. Vuelve a calcularlo.', r->>'d'; end if;
      end if;
      if (p->>'reutilizable')::boolean then
        update cortes_retazos set cantidad = cantidad + (p->>'n')::int
          where id = (select id from cortes_retazos where obra_id = pl.obra_id and diametro = (r->>'d')::int and longitud = (p->>'sobra')::numeric order by creado limit 1);
        get diagnostics n = row_count;
        if n = 0 then
          insert into cortes_retazos (obra_id, diametro, longitud, cantidad, nota)
          values (pl.obra_id, (r->>'d')::int, (p->>'sobra')::numeric, (p->>'n')::int, 'Plan: ' || pl.nombre);
        end if;
      end if;
    end loop;
  end loop;
  delete from cortes_retazos where obra_id = pl.obra_id and cantidad = 0;
  update cortes_planes set cortado = now() where id = p_plan;
end $$;
revoke all on function public.cortes_confirmar(uuid) from public, anon;
grant execute on function public.cortes_confirmar(uuid) to authenticated;

-- Los proyectistas externos del CDE no entran aquí
do $$ declare t text; begin
  if to_regprocedure('public.es_externo()') is not null then
    foreach t in array array['cortes_planes', 'cortes_retazos'] loop
      execute format('drop policy if exists solo_equipo on public.%I', t);
      execute format('create policy solo_equipo on public.%I as restrictive for all to public using (not (select public.es_externo())) with check (not (select public.es_externo()))', t);
    end loop;
  end if;
  if to_regclass('public.programas') is not null then
    insert into public.programas (nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
    select 'Cortes de hierro', 'Plan de corte de varillas con el menor desperdicio, desde la planilla de armado, usando primero los retazos de obra.', '/cortes', 'Obra', 'presupuesto', 'beta', false, 26
    where not exists (select 1 from public.programas where url = '/cortes');
  end if;
end $$;
