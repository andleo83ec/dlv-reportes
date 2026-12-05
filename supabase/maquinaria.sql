-- =====================================================================
-- DLV Plataforma — Maquinaria y volquetes (subcontratos de movimiento de tierras)
-- Registro diario en obra: horas de máquina (foto de la hoja de trabajo firmada) y viajes de volquete
-- (foto de la placa). Al cierre del período arma la planilla del subcontrato con esas cantidades.
-- Pegar TODO en Supabase > SQL Editor > Run (después de subcontratos.sql). Se puede ejecutar más de una vez.
-- =====================================================================

-- Máquinas del subcontrato, cada una ligada al rubro (por hora) del contrato con el que se paga
create table if not exists public.maq_equipos (
  id              uuid primary key default gen_random_uuid(),
  subcontrato_id  uuid not null references public.subcontratos(id) on delete cascade,
  obra_id         uuid not null references public.obras(id) on delete cascade,
  nombre          text not null,                 -- "Retroexcavadora Komatsu WB140"
  alias           text,                          -- como aparece en las hojas: "Retro 140"
  item_id         text,                          -- id del rubro en subcontratos.items (unidad hora)
  activo          boolean not null default true,
  orden           int not null default 0,
  creado          timestamptz not null default now()
);
create index if not exists maq_equipos_sub on public.maq_equipos (subcontrato_id);

-- Volquetes que entran a la obra
create table if not exists public.maq_volquetes (
  id              uuid primary key default gen_random_uuid(),
  subcontrato_id  uuid not null references public.subcontratos(id) on delete cascade,
  obra_id         uuid not null references public.obras(id) on delete cascade,
  placa           text not null,                 -- normalizada: AAU-235
  capacidad       numeric not null default 14,   -- m³ medidos en volquete
  activo          boolean not null default true,
  creado          timestamptz not null default now(),
  unique (subcontrato_id, placa)
);

-- Horas de máquina por día (una fila por máquina y día)
create table if not exists public.maq_horas (
  id              uuid primary key default gen_random_uuid(),
  subcontrato_id  uuid not null references public.subcontratos(id) on delete cascade,
  obra_id         uuid not null references public.obras(id) on delete cascade,
  equipo_id       uuid not null references public.maq_equipos(id) on delete cascade,
  fecha           date not null,
  horas           numeric not null check (horas > 0 and horas <= 24),
  foto_key        text,                          -- foto de la hoja de trabajo firmada (R2)
  leido_ia        boolean not null default false,
  nota            text,
  creado_por      uuid references public.perfiles(id) default auth.uid(),
  creado          timestamptz not null default now()
);
create index if not exists maq_horas_sub on public.maq_horas (subcontrato_id, fecha);

-- Viajes de volquete: desalojo o material que entra (cada viaje suma la capacidad del volquete al rubro)
create table if not exists public.maq_viajes (
  id              uuid primary key default gen_random_uuid(),
  subcontrato_id  uuid not null references public.subcontratos(id) on delete cascade,
  obra_id         uuid not null references public.obras(id) on delete cascade,
  volquete_id     uuid references public.maq_volquetes(id) on delete set null,
  placa           text not null,
  item_id         text not null,                 -- rubro (m³) del contrato: desalojo, subbase, mejoramiento…
  fecha           date not null,
  hora            timestamptz not null default now(),
  m3              numeric not null check (m3 > 0),
  foto_key        text,                          -- foto de la placa o de la hoja de ruta (R2)
  lat             double precision,
  lng             double precision,
  leido_ia        boolean not null default false,
  nota            text,
  creado_por      uuid references public.perfiles(id) default auth.uid(),
  creado          timestamptz not null default now()
);
create index if not exists maq_viajes_sub on public.maq_viajes (subcontrato_id, fecha);

-- Período de cobro: qué planilla del subcontrato se armó con los registros de qué fechas
alter table public.subcontrato_planillas add column if not exists origen text;         -- 'maquinaria' si se armó desde aquí
alter table public.subcontrato_planillas add column if not exists comparacion jsonb;   -- planilla del contratista leída y diferencias

-- Permisos: ven y registran los miembros de la obra; configuran y borran registros ajenos los administradores
do $$
declare t text;
begin
  foreach t in array array['maq_equipos', 'maq_volquetes', 'maq_horas', 'maq_viajes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %1$s_ver on public.%1$s', t);
    execute format('create policy %1$s_ver on public.%1$s for select to authenticated using (public.es_admin() or public.es_miembro(obra_id))', t);
    execute format('drop policy if exists %1$s_crear on public.%1$s', t);
    execute format('drop policy if exists %1$s_editar on public.%1$s', t);
    execute format('drop policy if exists %1$s_borrar on public.%1$s', t);
  end loop;
  -- configuración: solo administradores
  foreach t in array array['maq_equipos', 'maq_volquetes'] loop
    execute format('create policy %1$s_crear on public.%1$s for insert to authenticated with check (public.es_admin())', t);
    execute format('create policy %1$s_editar on public.%1$s for update to authenticated using (public.es_admin())', t);
    execute format('create policy %1$s_borrar on public.%1$s for delete to authenticated using (public.es_admin())', t);
  end loop;
  -- registros: los miembros de la obra; cada uno corrige o borra lo suyo el mismo día, el administrador siempre
  foreach t in array array['maq_horas', 'maq_viajes'] loop
    execute format('create policy %1$s_crear on public.%1$s for insert to authenticated with check (public.es_admin() or public.es_miembro(obra_id))', t);
    execute format('create policy %1$s_editar on public.%1$s for update to authenticated using (public.es_admin() or (creado_por = auth.uid() and creado > now() - interval ''24 hours''))', t);
    execute format('create policy %1$s_borrar on public.%1$s for delete to authenticated using (public.es_admin() or (creado_por = auth.uid() and creado > now() - interval ''24 hours''))', t);
  end loop;
end $$;
revoke all on public.maq_equipos, public.maq_volquetes, public.maq_horas, public.maq_viajes from anon;

-- Menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    insert into public.programas (nombre, descripcion, url, categoria, icono, estado, orden)
    select 'Maquinaria y volquetes', 'Horas de máquina con foto de la hoja firmada, viajes de volquete con foto de la placa y planilla del subcontratista armada sola.',
           '/maquinaria', 'Obra', 'reporte', 'beta', 37
     where not exists (select 1 from public.programas where nombre = 'Maquinaria y volquetes');
  end if;
end $$;
