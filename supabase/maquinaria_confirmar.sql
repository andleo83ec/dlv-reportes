-- Maquinaria: las horas cargadas con botones quedan "por confirmar" hasta que un administrador las confirme.
-- Las horas leídas de la hoja firmada (con foto) se confirman solas. Solo las confirmadas entran a la planilla.
alter table public.maq_horas add column if not exists confirmado boolean not null default false;
alter table public.maq_horas add column if not exists confirmado_por uuid;
alter table public.maq_horas add column if not exists confirmado_en timestamptz;

create or replace function public.maq_horas_confirmar() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;            -- tareas internas / migraciones
  if tg_op = 'INSERT' then
    if new.foto_key is not null then new.confirmado := true;
    elsif not public.es_admin() then new.confirmado := false;
    end if;
  else
    if not public.es_admin() then
      new.confirmado := case when new.foto_key is not null then true
                             when new.horas is distinct from old.horas or new.fecha is distinct from old.fecha or new.equipo_id is distinct from old.equipo_id then false
                             else old.confirmado end;
      if not new.confirmado then new.confirmado_por := null; new.confirmado_en := null; else new.confirmado_por := old.confirmado_por; new.confirmado_en := old.confirmado_en; end if;
      return new;
    end if;
  end if;
  if new.confirmado and (tg_op = 'INSERT' or not old.confirmado) then new.confirmado_por := auth.uid(); new.confirmado_en := now(); end if;
  if not new.confirmado then new.confirmado_por := null; new.confirmado_en := null; end if;
  return new;
end $$;
drop trigger if exists maq_horas_confirmar on public.maq_horas;
create trigger maq_horas_confirmar before insert or update on public.maq_horas for each row execute function public.maq_horas_confirmar();

-- Lo ya cargado con foto o con respaldo anotado queda confirmado.
update public.maq_horas set confirmado = true, confirmado_en = coalesce(confirmado_en, now())
 where not confirmado and (foto_key is not null or nota ilike '%respaldo%');
