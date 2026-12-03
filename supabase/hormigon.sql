-- =====================================================================
-- DLV Plataforma — Control de hormigón (metrado por elemento, fundidas, guías y probetas)
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- Base teórica: una fila por componente que se funde (sale del metrado del modelo Tekla).
-- Se carga desde el Excel "Control de hormigón" (hoja Control) con el botón Importar del programa.
create table if not exists public.hormigon_items (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  clave       text not null,                          -- ID de la base, ej. H-Z09-7D-CIM-Zapata
  grupo       text not null default 'Cimentación',    -- Cimentación, Muros, Columnas, Losas…
  elemento    text not null,                          -- elemento físico, ej. Z09-7D, CH07-7C, LOSA N+4.50
  eje         text,
  tipo        text,
  nivel       text not null,                          -- CIM, VSM, MURO, S2, N-3.24…
  orden       int not null default 0,                 -- orden de obra (de abajo hacia arriba)
  componente  text not null,                          -- Zapata, Replantillo, Columna, Losa nervada…
  dimensiones text,
  fc          int not null,                           -- kg/cm²
  volumen     numeric not null,                       -- m³ teóricos (netos de cruces)
  cofre       numeric,                                -- m² de encofrado (referencial)
  fundida     text,                                   -- agrupación del programa de fundidas
  actualizado timestamptz not null default now(),
  unique (obra_id, clave)
);
create index if not exists hormigon_items_obra on public.hormigon_items (obra_id, elemento, orden);

-- Registros de obra: cada fundida (o parte de ella) de un componente. El volumen colocado es la suma de los registros.
create table if not exists public.hormigon_registros (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references public.obras(id) on delete cascade,
  item_id      uuid not null references public.hormigon_items(id) on delete cascade,
  fecha        date not null default current_date,
  volumen      numeric not null check (volumen >= 0),  -- m³ colocados en este registro
  guias        text,                                   -- números de guía / mixers
  proveedor    text,                                   -- planta u hormigonera
  asentamiento numeric,                                -- cm (cono de Abrams)
  probetas     text,                                   -- códigos de las probetas tomadas
  fc7          numeric,                                -- kg/cm² a 7 días (se llena después)
  fc28         numeric,                                -- kg/cm² a 28 días (se llena después)
  responsable  text,
  observacion  text,
  fotos        jsonb not null default '[]'::jsonb,     -- [{ key, w, h }] en R2 (obras/<obra>/…)
  creado_por   uuid references public.perfiles(id) default auth.uid(),
  creado       timestamptz not null default now()
);
create index if not exists hormigon_registros_item on public.hormigon_registros (item_id, creado desc);
create index if not exists hormigon_registros_obra on public.hormigon_registros (obra_id, fecha desc);

alter table public.hormigon_items     enable row level security;
alter table public.hormigon_registros enable row level security;

-- La base la ven los miembros de la obra; solo el administrador la carga o la cambia
drop policy if exists hormigon_items_ver on public.hormigon_items;
create policy hormigon_items_ver on public.hormigon_items for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists hormigon_items_admin on public.hormigon_items;
create policy hormigon_items_admin on public.hormigon_items for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

-- Los registros los crean los miembros de la obra; los corrige (p. ej. resultados de probetas) o borra quien los creó o el administrador
drop policy if exists hormigon_reg_ver on public.hormigon_registros;
create policy hormigon_reg_ver on public.hormigon_registros for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists hormigon_reg_crear on public.hormigon_registros;
create policy hormigon_reg_crear on public.hormigon_registros for insert to authenticated
  with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists hormigon_reg_editar on public.hormigon_registros;
create policy hormigon_reg_editar on public.hormigon_registros for update to authenticated
  using (public.es_admin() or creado_por = auth.uid());
drop policy if exists hormigon_reg_borrar on public.hormigon_registros;
create policy hormigon_reg_borrar on public.hormigon_registros for delete to authenticated
  using (public.es_admin() or creado_por = auth.uid());

-- Agrega el programa al menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    insert into public.programas (nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
    select 'Control de hormigón', 'Metrado por elemento y fundida: volumen colocado vs. teórico, guías, asentamiento, probetas y resistencias, con fotos e informe.',
           '/hormigon', 'Obra', 'presupuesto', 'beta', false, 26
    where not exists (select 1 from public.programas where nombre = 'Control de hormigón');
  end if;
end $$;
