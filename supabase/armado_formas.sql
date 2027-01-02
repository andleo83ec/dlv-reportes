-- =====================================================================
-- DLV Plataforma — Control de armado: croquis de doblado por marca (lo usa el PDF para taller de Cortes de hierro)
-- Ejecutar después de armado.sql (se puede ejecutar más de una vez sin problema)
-- =====================================================================
alter table public.armado_items add column if not exists croquis jsonb;      -- formato en public/formas.js

-- Guarda los croquis en bloque. Corre con los permisos de quien llama: solo el administrador puede cambiar la base de armado.
create or replace function public.armado_guardar_croquis(p_obra uuid, p_filas jsonb)
returns integer language plpgsql security invoker set search_path = public as $$
declare n integer;
begin
  if not public.es_admin() then raise exception 'Solo el administrador puede cambiar la base de armado.' using errcode = '42501'; end if;
  update public.armado_items i set croquis = f.croquis
  from jsonb_to_recordset(p_filas) as f(id uuid, croquis jsonb)
  where i.id = f.id and i.obra_id = p_obra;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.armado_guardar_croquis(uuid, jsonb) from public, anon;
grant execute on function public.armado_guardar_croquis(uuid, jsonb) to authenticated;
