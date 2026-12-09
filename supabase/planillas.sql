-- =====================================================================
-- DLV Plataforma — Estado de pago (planillas al mandante)
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- 1. Presupuesto contractual de cada obra (rubros) + obras adicionales
create table if not exists public.rubros (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references public.obras(id) on delete cascade,
  codigo       text,
  descripcion  text not null,
  unidad       text,
  cantidad     numeric not null default 0,
  precio       numeric not null default 0,
  capitulo     text,
  adicional    boolean not null default false,
  orden        int not null default 0,
  creado       timestamptz not null default now()
);
create index if not exists rubros_obra on public.rubros (obra_id, orden);

-- 2. Planillas (estados de pago). "cantidades" guarda la cantidad del período por rubro: { "<rubro_id>": 12.5 }
create table if not exists public.planillas (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references public.obras(id) on delete cascade,
  numero       int not null,
  fecha        date not null,
  desde        date,
  hasta        date,
  estado       text not null default 'borrador' check (estado in ('borrador','presentada','aprobada','pagada')),
  cantidades   jsonb not null default '{}'::jsonb,
  config       jsonb not null default '{}'::jsonb,
  totales      jsonb,
  creado_por   uuid references public.perfiles(id) default auth.uid(),
  creado       timestamptz not null default now(),
  actualizado  timestamptz not null default now(),
  unique (obra_id, numero)
);
create index if not exists planillas_obra on public.planillas (obra_id, numero);

alter table public.rubros    enable row level security;
alter table public.planillas enable row level security;

-- El equipo de la obra ve el presupuesto y las planillas; el presupuesto solo lo cambia el admin
drop policy if exists rubros_ver on public.rubros;
create policy rubros_ver on public.rubros for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists rubros_admin on public.rubros;
create policy rubros_admin on public.rubros for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

-- Las planillas las prepara el equipo de la obra; solo el admin las borra
drop policy if exists planillas_ver on public.planillas;
create policy planillas_ver on public.planillas for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists planillas_crear on public.planillas;
create policy planillas_crear on public.planillas for insert to authenticated
  with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists planillas_editar on public.planillas;
create policy planillas_editar on public.planillas for update to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists planillas_borrar on public.planillas;
create policy planillas_borrar on public.planillas for delete to authenticated
  using (public.es_admin());

-- Vínculos de cantidad: cada rubro puede tomar su cantidad base y su avance del control de armado,
-- de un rubro de subcontrato o de una medición propia (planos).
create table if not exists public.rubro_vinculos (
  id uuid primary key default gen_random_uuid(),
  obra_id uuid not null references public.obras(id) on delete cascade,
  rubro_id uuid not null references public.rubros(id) on delete cascade,
  fuente text not null check (fuente in ('armado','subcontrato','medicion')),
  filtro jsonb not null default '{}'::jsonb,
  etiqueta text,
  cantidad numeric,
  ejecutado numeric,
  modo text not null default 'proporcional' check (modo in ('proporcional','directa')),
  creado_por uuid default auth.uid(),
  creado timestamptz not null default now()
);
create index if not exists rubro_vinculos_obra on public.rubro_vinculos(obra_id);
create index if not exists rubro_vinculos_rubro on public.rubro_vinculos(rubro_id);
alter table public.rubro_vinculos enable row level security;
drop policy if exists rubro_vinculos_ver on public.rubro_vinculos;
create policy rubro_vinculos_ver on public.rubro_vinculos for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists rubro_vinculos_admin on public.rubro_vinculos;
create policy rubro_vinculos_admin on public.rubro_vinculos for all to authenticated
  using (public.es_admin()) with check (public.es_admin());
-- La vista rubro_vinculos_calc (base y ejecutado por vínculo) depende de armado.sql y subcontratos.sql:
-- está en la migración «rubro_vinculos» del proyecto.

-- Dos presupuestos por obra: inicial (contractual, bloqueado al crear el real) y real (de control).
-- El disparador rubros_bloqueo y la función presupuesto_real_crear están en la migración «presupuesto_real».
alter table public.rubros add column if not exists tipo text not null default 'contractual' check (tipo in ('contractual','real'));
alter table public.rubros add column if not exists origen_id uuid references public.rubros(id) on delete set null;
alter table public.rubros add column if not exists ejecutado numeric;
create index if not exists rubros_obra_tipo on public.rubros(obra_id, tipo);
create index if not exists rubros_origen on public.rubros(origen_id);
