-- =====================================================================
-- DLV Plataforma — Control de armado: borrado de registros solo por el administrador, con motivo y respaldo
-- Ejecutar después de armado.sql (se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- Respaldo de lo borrado: quién, cuándo, por qué y el registro completo
create table if not exists public.armado_borrados (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references public.obras(id) on delete cascade,
  elemento     text,
  nivel        text,
  marca        text,
  registro     jsonb not null,
  motivo       text not null,
  borrado_por  uuid references public.perfiles(id) on delete set null,
  borrado_nom  text,
  borrado      timestamptz not null default now()
);
create index if not exists armado_borrados_obra on public.armado_borrados (obra_id, borrado desc);
alter table public.armado_borrados enable row level security;
-- Solo lectura y solo administrador: nadie escribe ni borra aquí desde la aplicación
revoke all on public.armado_borrados from anon, authenticated;
grant select on public.armado_borrados to authenticated;
drop policy if exists armado_borrados_ver on public.armado_borrados;
create policy armado_borrados_ver on public.armado_borrados for select to authenticated using (public.es_admin());

-- Sin política de DELETE nadie borra directo: el único camino es armado_borrar()
drop policy if exists armado_reg_borrar on public.armado_registros;
-- Editar un registro ya guardado (p. ej. ponerlo en 0) equivale a borrarlo: también solo administrador
drop policy if exists armado_reg_editar on public.armado_registros;
create policy armado_reg_editar on public.armado_registros for update to authenticated
  using (public.es_admin()) with check (public.es_admin());

create or replace function public.armado_borrar(p_ids uuid[], p_motivo text)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede borrar registros de armado.' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Escribe el motivo del borrado (mínimo 5 letras).' using errcode = '22023';
  end if;
  with del as (
    delete from public.armado_registros where id = any(p_ids) returning *
  )
  insert into public.armado_borrados (obra_id, elemento, nivel, marca, registro, motivo, borrado_por, borrado_nom)
  select d.obra_id, i.elemento, i.nivel, i.marca, to_jsonb(d), btrim(p_motivo), auth.uid(),
         (select coalesce(nombre, email) from public.perfiles where id = auth.uid())
  from del d join public.armado_items i on i.id = d.item_id;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.armado_borrar(uuid[], text) from public, anon;
grant execute on function public.armado_borrar(uuid[], text) to authenticated;
