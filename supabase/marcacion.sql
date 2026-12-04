-- =====================================================================
-- DLV Plataforma — Marcación: entrada y salida de cada trabajador con selfie, GPS y comparación de rostro
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql y personal.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- 1. Zona permitida de cada obra (centro y radio) y enlace del quiosco (teléfono o tablet fijo en la obra)
alter table public.obras add column if not exists lat           double precision;
alter table public.obras add column if not exists lng           double precision;
alter table public.obras add column if not exists radio_m       int not null default 100;
alter table public.obras add column if not exists quiosco_token text;
create unique index if not exists obras_quiosco_token on public.obras (quiosco_token) where quiosco_token is not null;

-- 2. Enlace personal de cada trabajador (para marcar desde su celular) y fecha de su foto de registro
alter table public.trabajadores add column if not exists marca_token  text;
alter table public.trabajadores add column if not exists rostro_fecha timestamptz;
create unique index if not exists trabajadores_marca_token on public.trabajadores (marca_token) where marca_token is not null;

-- 3. Rostro registrado de cada trabajador: el vector numérico que se compara con cada selfie.
--    Es un dato biométrico: ningún usuario lo lee desde la app (no tiene políticas); solo el servidor con la clave de servicio.
create table if not exists public.trabajador_rostros (
  trabajador_id uuid primary key references public.trabajadores(id) on delete cascade,
  vector        jsonb not null,
  motor         text,                          -- modelo con el que se calculó (si cambia, hay que volver a registrar)
  foto_key      text,                          -- foto de registro en R2
  creado_por    uuid references public.perfiles(id),
  creado        timestamptz not null default now()
);
alter table public.trabajador_rostros enable row level security;

-- 4. Marcaciones. Las crea el servidor (hora del servidor, no la del teléfono).
create table if not exists public.marcaciones (
  id            uuid primary key default gen_random_uuid(),
  trabajador_id uuid not null references public.trabajadores(id) on delete cascade,
  obra_id       uuid not null references public.obras(id) on delete cascade,
  tipo          text not null check (tipo in ('entrada','salida')),
  momento       timestamptz not null default now(),
  fecha         date not null default ((now() at time zone 'America/Guayaquil')::date),   -- día en hora de Ecuador
  modo          text not null check (modo in ('quiosco','celular','manual')),
  lat           double precision,
  lng           double precision,
  precision_m   numeric,
  distancia_m   numeric,                       -- distancia al centro de la obra
  fuera_zona    boolean not null default false,
  foto_key      text,                          -- selfie en R2
  rostro_ok     boolean,                       -- null = no se comparó (sin servicio o sin foto de registro)
  rostro_score  numeric,
  personas      int,                           -- personas que YOLO vio en la selfie
  epp           jsonb,                         -- { "casco": true|false, "chaleco": true|false } si hay modelo de EPP
  estado        text not null default 'ok' check (estado in ('ok','revisar','anulada')),
  motivo        text,                          -- por qué quedó para revisar
  nota          text,
  revisado_por  uuid references public.perfiles(id),
  revisado      timestamptz,
  creado_por    uuid references public.perfiles(id) default auth.uid()
);
create index if not exists marcaciones_obra_fecha on public.marcaciones (obra_id, fecha);
create index if not exists marcaciones_trab on public.marcaciones (trabajador_id, momento desc);

alter table public.marcaciones enable row level security;

-- Ven las marcaciones el administrador y el residente de la obra
drop policy if exists marc_ver on public.marcaciones;
create policy marc_ver on public.marcaciones for select to authenticated using (public.es_admin() or public.es_miembro(obra_id));
-- A mano solo se agregan correcciones (modo 'manual'), por ejemplo una salida que alguien olvidó marcar
drop policy if exists marc_crear on public.marcaciones;
create policy marc_crear on public.marcaciones for insert to authenticated
  with check (modo = 'manual' and foto_key is null and (public.es_admin() or public.es_miembro(obra_id)));
-- Revisar: aprobar, anular o anotar. La hora, el tipo, la foto y la ubicación no se pueden cambiar.
drop policy if exists marc_editar on public.marcaciones;
create policy marc_editar on public.marcaciones for update to authenticated
  using (public.es_admin() or public.es_miembro(obra_id)) with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists marc_borrar on public.marcaciones;
create policy marc_borrar on public.marcaciones for delete to authenticated using (public.es_admin());

revoke update on public.marcaciones from authenticated;
grant update (estado, nota, revisado_por, revisado) on public.marcaciones to authenticated;
revoke insert on public.marcaciones from authenticated;
grant insert (trabajador_id, obra_id, tipo, momento, fecha, modo, nota, estado) on public.marcaciones to authenticated;
revoke all on public.marcaciones from anon;
revoke all on public.trabajador_rostros from anon, authenticated;

-- Agrega el programa al menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    insert into public.programas (nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
    select 'Marcación de asistencia', 'Entrada y salida de cada trabajador con selfie, GPS y comparación de rostro: quiosco en obra o enlace personal. Pasa las horas a la asistencia.',
           '/marcacion', 'Administración', 'personas', 'beta', false, 41
    where not exists (select 1 from public.programas where nombre = 'Marcación de asistencia');
  end if;
end $$;


-- Marcaciones hechas sin señal (app o web): llegan después, con la hora del teléfono, y quedan por revisar
alter table public.marcaciones add column if not exists diferida  boolean not null default false;
alter table public.marcaciones add column if not exists recibida  timestamptz;      -- cuándo llegó al servidor
alter table public.marcaciones add column if not exists gps_falso boolean not null default false;   -- la app Android avisó ubicación simulada
