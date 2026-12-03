-- =====================================================================
-- DLV Plataforma — Planos por elemento (láminas de despiece por página, vinculadas al control de armado y de hormigón)
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- Cada página de un juego de láminas (PDF) se guarda como imagen en R2 (obras/<obra>/…, vía /api/fotos)
-- con su título y su texto, que sirven para saber a qué elementos corresponde.
create table if not exists public.planos_paginas (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  juego       text not null,                 -- nombre del PDF (ej. ARCUS_Laminas_Acero_Total.pdf)
  pagina      int  not null,                 -- número de página dentro del PDF
  titulo      text,                          -- título de la lámina (ej. LÁMINA C-2 · ZAPATAS — despiece por tipo)
  texto       text,                          -- texto de la página, para vincular elementos por su código
  foto_key    text not null,                 -- imagen de la página en R2
  w           int,
  h           int,
  subido_por  uuid references public.perfiles(id) default auth.uid(),
  creado      timestamptz not null default now(),
  unique (obra_id, juego, pagina)
);
create index if not exists planos_paginas_obra on public.planos_paginas (obra_id, juego, pagina);

alter table public.planos_paginas enable row level security;

-- Las láminas las ven los miembros de la obra; solo el administrador las carga o las borra
drop policy if exists planos_ver on public.planos_paginas;
create policy planos_ver on public.planos_paginas for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists planos_admin on public.planos_paginas;
create policy planos_admin on public.planos_paginas for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

-- Agrega el programa al menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    insert into public.programas (nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
    select 'Planos por elemento', 'Láminas de despiece de cada elemento estructural con su avance de armado y de hormigón, vinculadas a los dos controles.',
           '/planos', 'Obra', 'presupuesto', 'beta', false, 27
    where not exists (select 1 from public.programas where nombre = 'Planos por elemento');
  end if;
end $$;
