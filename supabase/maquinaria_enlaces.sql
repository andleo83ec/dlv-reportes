-- =====================================================================
-- Maquinaria — enlaces para registrar sin usuario (bodeguero, residente, controlador de volquetes)
-- Igual que la marcación: el permiso es el enlace. Quien tiene el enlace registra viajes y horas
-- de UN subcontrato de UNA obra desde /maq. Las horas que entran por enlace quedan "por confirmar".
-- Pegar en Supabase > SQL Editor (después de maquinaria.sql y maquinaria_confirmar.sql).
-- =====================================================================
create table if not exists public.maq_enlaces (
  id              uuid primary key default gen_random_uuid(),
  token           text not null unique default replace(gen_random_uuid()::text, '-', ''),
  subcontrato_id  uuid not null references public.subcontratos(id) on delete cascade,
  obra_id         uuid not null references public.obras(id) on delete cascade,
  nombre          text not null,                  -- "Pedro Guamán"
  rol             text not null default 'bodeguero', -- bodeguero | residente | controlador | otro
  activo          boolean not null default true,
  creado_por      uuid references public.perfiles(id) default auth.uid(),
  creado          timestamptz not null default now(),
  usado           timestamptz
);
create index if not exists maq_enlaces_sub on public.maq_enlaces (subcontrato_id);

alter table public.maq_horas  add column if not exists enlace_id uuid references public.maq_enlaces(id) on delete set null;
alter table public.maq_horas  add column if not exists registrado_por text;
alter table public.maq_viajes add column if not exists enlace_id uuid references public.maq_enlaces(id) on delete set null;
alter table public.maq_viajes add column if not exists registrado_por text;

alter table public.maq_enlaces enable row level security;
drop policy if exists maq_enlaces_ver on public.maq_enlaces;
drop policy if exists maq_enlaces_crear on public.maq_enlaces;
drop policy if exists maq_enlaces_editar on public.maq_enlaces;
drop policy if exists maq_enlaces_borrar on public.maq_enlaces;
-- El residente (miembro de la obra) también puede crear y mandar enlaces
create policy maq_enlaces_ver    on public.maq_enlaces for select to authenticated using (public.es_admin() or public.es_miembro(obra_id));
create policy maq_enlaces_crear  on public.maq_enlaces for insert to authenticated with check (public.es_admin() or public.es_miembro(obra_id));
create policy maq_enlaces_editar on public.maq_enlaces for update to authenticated using (public.es_admin() or public.es_miembro(obra_id));
create policy maq_enlaces_borrar on public.maq_enlaces for delete to authenticated using (public.es_admin() or creado_por = auth.uid());
revoke all on public.maq_enlaces from anon;
