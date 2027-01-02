-- =====================================================================
-- DLV Plataforma — Control de hormigón: borrar y corregir fundidas solo el administrador, con motivo y respaldo
-- Ejecutar después de hormigon.sql (se puede ejecutar más de una vez sin problema)
-- =====================================================================
create table if not exists public.hormigon_borrados (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references public.obras(id) on delete cascade,
  elemento     text,
  nivel        text,
  componente   text,
  registro     jsonb not null,
  motivo       text not null,
  borrado_por  uuid references public.perfiles(id) on delete set null,
  borrado_nom  text,
  borrado      timestamptz not null default now()
);
create index if not exists hormigon_borrados_obra on public.hormigon_borrados (obra_id, borrado desc);
alter table public.hormigon_borrados enable row level security;
revoke all on public.hormigon_borrados from anon, authenticated;
grant select on public.hormigon_borrados to authenticated;
drop policy if exists hormigon_borrados_ver on public.hormigon_borrados;
create policy hormigon_borrados_ver on public.hormigon_borrados for select to authenticated using (public.es_admin());

-- Sin política de DELETE nadie borra directo: el único camino es hormigon_borrar()
drop policy if exists hormigon_reg_borrar on public.hormigon_registros;
drop policy if exists hormigon_reg_editar on public.hormigon_registros;
create policy hormigon_reg_editar on public.hormigon_registros for update to authenticated
  using (public.es_admin()) with check (public.es_admin());

create or replace function public.hormigon_borrar(p_ids uuid[], p_motivo text)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede borrar registros de hormigón.' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Escribe el motivo del borrado (mínimo 5 letras).' using errcode = '22023';
  end if;
  with del as (
    delete from public.hormigon_registros where id = any(p_ids) returning *
  )
  insert into public.hormigon_borrados (obra_id, elemento, nivel, componente, registro, motivo, borrado_por, borrado_nom)
  select d.obra_id, i.elemento, i.nivel, i.componente, to_jsonb(d), btrim(p_motivo), auth.uid(),
         (select coalesce(nombre, email) from public.perfiles where id = auth.uid())
  from del d join public.hormigon_items i on i.id = d.item_id;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.hormigon_borrar(uuid[], text) from public, anon;
grant execute on function public.hormigon_borrar(uuid[], text) to authenticated;

-- Los resultados de probetas llegan a los 7 y 28 días: quien registró la fundida puede completarlos una vez;
-- cambiar un resultado ya guardado es solo del administrador.
create or replace function public.hormigon_ensayos(p_ids uuid[], p_fc7 numeric, p_fc28 numeric)
returns setof public.hormigon_registros language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then
    if public.es_externo() or exists (select 1 from public.hormigon_registros r where r.id = any(p_ids)
         and (r.creado_por is distinct from auth.uid() or not public.es_miembro(r.obra_id))) then
      raise exception 'Solo quien registró la fundida o el administrador puede poner los resultados.' using errcode = '42501';
    end if;
    if exists (select 1 from public.hormigon_registros r where r.id = any(p_ids)
         and ((r.fc7 is not null and r.fc7 is distinct from p_fc7) or (r.fc28 is not null and r.fc28 is distinct from p_fc28))) then
      raise exception 'Ese resultado ya está guardado; solo el administrador puede cambiarlo.' using errcode = '42501';
    end if;
  end if;
  return query update public.hormigon_registros set fc7 = p_fc7, fc28 = p_fc28 where id = any(p_ids) returning *;
end $$;
revoke all on function public.hormigon_ensayos(uuid[], numeric, numeric) from public, anon;
grant execute on function public.hormigon_ensayos(uuid[], numeric, numeric) to authenticated;
