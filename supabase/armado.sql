-- =====================================================================
-- DLV Plataforma — Control de armado (acero de refuerzo por elemento y marca)
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- Base teórica: una fila por elemento físico, nivel y marca (sale del modelo Tekla / planilla del estructural).
-- Se carga desde el Excel "Control de armado" (hoja Control) con el botón Importar del programa.
create table if not exists public.armado_items (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  clave       text not null,                          -- ID de la base, ej. CH07-7C-PB-Mc.217
  grupo       text not null default 'Columnas',       -- Columnas, Vigas, Losas, Muros, Cimentación…
  elemento    text not null,                          -- elemento físico, ej. CH07-7C
  eje         text,
  tipo        text,                                   -- tipo del estructural, ej. CH07
  nivel       text not null,                          -- CIM, S2, S1, PB, P1…
  orden       int not null default 0,                 -- orden del nivel (de abajo hacia arriba)
  tramo       text,
  seccion     text,
  marca       text not null,
  pieza       text,                                   -- Longitudinal, Estribo, Vincha…
  diametro    int not null,
  longitud    numeric not null,                       -- m
  piezas      numeric not null,                       -- piezas teóricas en ese elemento y nivel
  traslape    numeric,                                -- cm requeridos por el cuadro (si aplica)
  kg_m        numeric not null,
  forma       text,
  actualizado timestamptz not null default now(),
  unique (obra_id, clave)
);
create index if not exists armado_items_obra on public.armado_items (obra_id, elemento, orden);

-- Registros de obra: cada vez que se verifica una marca en un elemento (el último registro es el vigente).
create table if not exists public.armado_registros (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  item_id     uuid not null references public.armado_items(id) on delete cascade,
  fecha       date not null default current_date,
  piezas      int not null check (piezas >= 0),
  longitud    numeric,                                -- m medidos (opcional)
  traslape    numeric,                                -- cm medidos (opcional)
  responsable text,
  observacion text,
  fotos       jsonb not null default '[]'::jsonb,     -- [{ key, w, h }] en R2 (obras/<obra>/…)
  creado_por  uuid references public.perfiles(id) default auth.uid(),
  creado      timestamptz not null default now()
);
create index if not exists armado_registros_item on public.armado_registros (item_id, creado desc);
create index if not exists armado_registros_obra on public.armado_registros (obra_id, fecha desc);

alter table public.armado_items     enable row level security;
alter table public.armado_registros enable row level security;

-- La base la ven los miembros de la obra; solo el administrador la carga o la cambia
drop policy if exists armado_items_ver on public.armado_items;
create policy armado_items_ver on public.armado_items for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists armado_items_admin on public.armado_items;
create policy armado_items_admin on public.armado_items for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

-- Los registros los crean los miembros de la obra; los corrige o borra quien los creó o el administrador
drop policy if exists armado_reg_ver on public.armado_registros;
create policy armado_reg_ver on public.armado_registros for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists armado_reg_crear on public.armado_registros;
create policy armado_reg_crear on public.armado_registros for insert to authenticated
  with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists armado_reg_editar on public.armado_registros;
create policy armado_reg_editar on public.armado_registros for update to authenticated
  using (public.es_admin() or creado_por = auth.uid());
drop policy if exists armado_reg_borrar on public.armado_registros;
create policy armado_reg_borrar on public.armado_registros for delete to authenticated
  using (public.es_admin() or creado_por = auth.uid());

-- Agrega el programa al menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    insert into public.programas (nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
    select 'Control de armado', 'Acero de refuerzo por elemento y marca: registro en obra con fotos, comparación con el modelo e informe.',
           '/armado', 'Obra', 'presupuesto', 'beta', false, 25
    where not exists (select 1 from public.programas where nombre = 'Control de armado');
  end if;
end $$;
