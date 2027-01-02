-- =====================================================================
-- DLV Plataforma — INSTALACIÓN COMPLETA (todos los módulos en orden)
-- Pegar TODO en Supabase > SQL Editor > New query > Run. Se puede volver a ejecutar sin perder datos.
-- =====================================================================

-- >>>>>>>>>>>>>>>>>>>> schema.sql
-- =====================================================================
-- DLV Reportes — base de datos (Supabase)
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- =====================================================================

-- 1. Perfiles de usuario (uno por cada persona que entra a la app)
create table if not exists public.perfiles (
  id      uuid primary key references auth.users(id) on delete cascade,
  email   text,
  nombre  text,
  rol     text not null default 'residente' check (rol in ('admin','residente')),
  creado  timestamptz not null default now()
);

-- Crea el perfil automáticamente cuando agregas un usuario
create or replace function public.crear_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfiles (id, email, nombre)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'nombre', split_part(new.email,'@',1)))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists al_crear_usuario on auth.users;
create trigger al_crear_usuario after insert on auth.users
  for each row execute function public.crear_perfil();

-- 2. Obras
create table if not exists public.obras (
  id           uuid primary key default gen_random_uuid(),
  nombre       text not null,
  cliente      text,
  contrato     text,
  residente    text,
  fiscalizador text,
  ubicacion    text,
  inicio       date,
  plazo        int,
  gerente      text default 'Ing. Andrés León V.',
  activa       boolean not null default true,
  creado       timestamptz not null default now()
);

-- 3. Quién trabaja en qué obra
create table if not exists public.obra_miembros (
  obra_id  uuid references public.obras(id) on delete cascade,
  user_id  uuid references public.perfiles(id) on delete cascade,
  primary key (obra_id, user_id)
);

-- 4. Reportes diarios (el detalle del día va en "datos")
create table if not exists public.reportes (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  numero      int not null,
  fecha       date not null,
  turno       text default 'Día',
  datos       jsonb not null default '{}'::jsonb,
  creado_por  uuid references public.perfiles(id) default auth.uid(),
  creado      timestamptz not null default now(),
  actualizado timestamptz not null default now(),
  unique (obra_id, numero)
);
create index if not exists reportes_obra_fecha on public.reportes (obra_id, fecha desc);

-- =====================================================================
-- Seguridad (RLS): el admin ve todo; cada residente solo sus obras
-- =====================================================================
create or replace function public.es_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and rol = 'admin');
$$;

create or replace function public.es_miembro(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.obra_miembros where obra_id = o and user_id = auth.uid());
$$;

alter table public.perfiles      enable row level security;
alter table public.obras         enable row level security;
alter table public.obra_miembros enable row level security;
alter table public.reportes      enable row level security;

drop policy if exists perfiles_ver on public.perfiles;
create policy perfiles_ver on public.perfiles for select to authenticated
  using (id = auth.uid() or public.es_admin());
drop policy if exists perfiles_admin on public.perfiles;
create policy perfiles_admin on public.perfiles for update to authenticated
  using (public.es_admin());

drop policy if exists obras_ver on public.obras;
create policy obras_ver on public.obras for select to authenticated
  using (public.es_admin() or public.es_miembro(id));
drop policy if exists obras_admin on public.obras;
create policy obras_admin on public.obras for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

drop policy if exists miembros_ver on public.obra_miembros;
create policy miembros_ver on public.obra_miembros for select to authenticated
  using (public.es_admin() or user_id = auth.uid());
drop policy if exists miembros_admin on public.obra_miembros;
create policy miembros_admin on public.obra_miembros for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

drop policy if exists reportes_ver on public.reportes;
create policy reportes_ver on public.reportes for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists reportes_crear on public.reportes;
create policy reportes_crear on public.reportes for insert to authenticated
  with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists reportes_editar on public.reportes;
create policy reportes_editar on public.reportes for update to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists reportes_borrar on public.reportes;
create policy reportes_borrar on public.reportes for delete to authenticated
  using (public.es_admin() or creado_por = auth.uid());

-- =====================================================================
-- DESPUÉS de crear tu usuario en Authentication > Users, vuelve aquí y
-- ejecuta esta línea con tu correo para hacerte administrador:
--
--   update public.perfiles set rol = 'admin' where email = 'tu-correo@ejemplo.com';
-- =====================================================================

-- >>>>>>>>>>>>>>>>>>>> portal.sql
-- =====================================================================
-- DLV Plataforma — menú de programas del portal de inicio
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

create table if not exists public.programas (
  id             uuid primary key default gen_random_uuid(),
  nombre         text not null,
  descripcion    text,
  url            text,                         -- /ruta interna o https://… externa
  categoria      text not null default 'Obra',
  icono          text not null default 'app',
  estado         text not null default 'activo' check (estado in ('activo','beta','desarrollo')),
  solo_admin     boolean not null default false,
  nueva_pestana  boolean not null default false,
  orden          int not null default 100,
  creado         timestamptz not null default now(),
  actualizado    timestamptz not null default now()
);
create index if not exists programas_orden on public.programas (categoria, orden, nombre);

alter table public.programas enable row level security;

-- Todos los usuarios ven los programas (menos los marcados solo para admin); solo el admin los edita
drop policy if exists programas_ver on public.programas;
create policy programas_ver on public.programas for select to authenticated
  using (not solo_admin or public.es_admin());
drop policy if exists programas_admin on public.programas;
create policy programas_admin on public.programas for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

-- Programas del menú: se agregan los que falten (por nombre); los que ya existen no se tocan
insert into public.programas (nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
select v.* from (values
  ('Reporte diario de obra', 'Clima, personal, equipos, actividades, materiales y panel fotográfico. PDF de 2 hojas.', '/reportes', 'Obra', 'reporte', 'activo', false, 10),
  ('Visor 3D y avance', 'Modelo IFC de ArchiCAD: registra el avance por elemento con fotos y pásalo al reporte diario.', '/visor', 'Obra', 'cubo', 'beta', false, 20),
  ('RDI, actas y correspondencia', 'Requerimientos de información numerados con plazo de respuesta, actas de reunión con acuerdos y responsables.', '', 'Obra', 'carpeta', 'desarrollo', false, 30),
  ('Inicio y cierre de obra', 'Entrega de obra adjudicada, análisis previo, desmovilización, balance final, recepción y encuesta al cliente.', '', 'Obra', 'calendario', 'desarrollo', false, 40),
  ('Detector de EPP', 'Detección de casco y chaleco en las cámaras de obra.', '', 'Obra', 'casco', 'desarrollo', false, 50),
  ('Estado de pago (planillas)', 'Presupuesto por obra, planillas al mandante con anterior, presente y acumulado, anticipo, garantía e IVA. PDF.', '/planillas', 'Oficina técnica', 'presupuesto', 'beta', false, 10),
  ('Subcontratos y garantías', 'Cuadro de contratos, planillas de subcontratistas, pólizas con alertas de vencimiento y evaluación al cierre.', '', 'Oficina técnica', 'personas', 'desarrollo', false, 20),
  ('Estudio de propuestas', 'Cotizaciones, comparativos, cubicaciones y seguimiento de cada propuesta hasta su adjudicación.', '', 'Oficina técnica', 'calculadora', 'desarrollo', false, 30),
  ('Control de documentos', 'Listado maestro de procedimientos y formatos de DLV con su versión vigente.', '', 'Oficina técnica', 'carpeta', 'desarrollo', false, 40),
  ('Tablero gerencial', 'Plazo, avance, costos, accidentabilidad y satisfacción del cliente por obra; informe semanal automático.', '', 'Administración', 'grafico', 'desarrollo', false, 5),
  ('Control de costos por obra', 'Presupuesto vs. real por rubro y obra.', '', 'Administración', 'grafico', 'desarrollo', false, 10),
  ('Compras', 'Cotización, comparativo de proformas, orden de pedido, guías y factura.', '', 'Administración', 'carrito', 'desarrollo', false, 20),
  ('Facturas SRI', 'Recepción por correo, validación contra el SRI y conciliación mensual.', '', 'Administración', 'factura', 'desarrollo', false, 30),
  ('Personal', 'Vacaciones, solicitudes de documentos, calendario de pagos, contratación e inducción.', '', 'Administración', 'personas', 'desarrollo', false, 40),
  ('Web Edificio La Vuelta', 'Landing del proyecto y registro de eventos.', 'https://www.edificiolavuelta.com', 'Comercial', 'web', 'activo', true, 10),
  ('Cotizador La Vuelta', 'Cotización por tipología y piso con forma de pago.', 'https://www.edificiolavuelta.com/cotizador', 'Comercial', 'calculadora', 'activo', true, 20),
  ('Web Ryō 5', 'Página del proyecto Ryō 5.', 'https://www.ryo5.com', 'Comercial', 'web', 'activo', true, 30)
) as v(nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
where not exists (select 1 from public.programas p where p.nombre = v.nombre);

-- >>>>>>>>>>>>>>>>>>>> avance_bim.sql
-- =====================================================================
-- DLV Reportes — Avance BIM (visor 3D del modelo IFC)
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- 1. Modelos IFC de cada obra (el archivo vive en R2; aquí solo los datos)
create table if not exists public.modelos (
  id             uuid primary key default gen_random_uuid(),
  obra_id        uuid not null references public.obras(id) on delete cascade,
  nombre         text,
  archivo        text,
  storage_key    text not null unique,
  tamano         bigint,
  comprimido     boolean not null default false,
  elementos      int,
  proyecto_guid  text,
  subido_por     uuid references public.perfiles(id) default auth.uid(),
  creado         timestamptz not null default now()
);
create index if not exists modelos_obra on public.modelos (obra_id, creado desc);

-- 2. Estado actual de cada elemento del modelo (uno por GUID del IFC)
create table if not exists public.avance_elementos (
  obra_id      uuid not null references public.obras(id) on delete cascade,
  guid         text not null,
  estado       text not null check (estado in ('ni','ej','ok','ob')),
  pct          numeric not null default 0,
  fecha        date not null,
  nota         text,
  autor        text,
  registro_id  uuid,
  actualizado  timestamptz not null default now(),
  primary key (obra_id, guid)
);

-- 3. Bitácora: cada vez que alguien registra avance (con sus fotos)
create table if not exists public.avance_registros (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  fecha       date not null,
  estado      text not null check (estado in ('ni','ej','ok','ob')),
  pct         numeric not null default 0,
  nota        text,
  guids       text[] not null,
  total       int not null default 0,
  resumen     text,
  niveles     text,
  volumen     numeric,
  fotos       jsonb not null default '[]'::jsonb,
  autor       text,
  creado_por  uuid references public.perfiles(id) default auth.uid(),
  creado      timestamptz not null default now()
);
create index if not exists avreg_obra_fecha on public.avance_registros (obra_id, fecha desc, creado desc);
create index if not exists avreg_guids on public.avance_registros using gin (guids);

-- =====================================================================
-- Seguridad: igual que los reportes (admin ve todo; cada residente sus obras)
-- =====================================================================
alter table public.modelos          enable row level security;
alter table public.avance_elementos enable row level security;
alter table public.avance_registros enable row level security;

drop policy if exists modelos_ver on public.modelos;
create policy modelos_ver on public.modelos for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists modelos_crear on public.modelos;
create policy modelos_crear on public.modelos for insert to authenticated
  with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists modelos_borrar on public.modelos;
create policy modelos_borrar on public.modelos for delete to authenticated
  using (public.es_admin());

drop policy if exists avel_ver on public.avance_elementos;
create policy avel_ver on public.avance_elementos for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists avel_crear on public.avance_elementos;
create policy avel_crear on public.avance_elementos for insert to authenticated
  with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists avel_editar on public.avance_elementos;
create policy avel_editar on public.avance_elementos for update to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));

drop policy if exists avreg_ver on public.avance_registros;
create policy avreg_ver on public.avance_registros for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists avreg_crear on public.avance_registros;
create policy avreg_crear on public.avance_registros for insert to authenticated
  with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists avreg_borrar on public.avance_registros;
create policy avreg_borrar on public.avance_registros for delete to authenticated
  using (public.es_admin() or creado_por = auth.uid());

-- >>>>>>>>>>>>>>>>>>>> planillas.sql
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

-- >>>>>>>>>>>>>>>>>>>> subcontratos.sql
-- =====================================================================
-- DLV Plataforma — Subcontratos y garantías
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- 1. Subcontratos de cada obra. "items" = rubros del contrato: [{id, codigo, descripcion, unidad, cantidad, precio}]
create table if not exists public.subcontratos (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references public.obras(id) on delete cascade,
  numero       int not null,
  contratista  text not null,
  ruc          text,
  contacto     text,
  telefono     text,
  email        text,
  alcance      text,
  items        jsonb not null default '[]'::jsonb,
  monto        numeric not null default 0,
  condiciones  jsonb not null default '{}'::jsonb,   -- anticipo_pct, ret_pct, iva_pct, ret_renta_pct, ret_iva_pct
  checklist    jsonb not null default '{}'::jsonb,   -- revisión del contrato antes de firmar
  evaluacion   jsonb,                                -- notas 1-5 al cierre
  inicio       date,
  fin          date,
  estado       text not null default 'borrador' check (estado in ('borrador','vigente','terminado','anulado')),
  notas        text,
  creado_por   uuid references public.perfiles(id) default auth.uid(),
  creado       timestamptz not null default now(),
  actualizado  timestamptz not null default now(),
  unique (obra_id, numero)
);
create index if not exists subcontratos_obra on public.subcontratos (obra_id, numero);

-- 2. Planillas de cada subcontrato. "cantidades" = { "<item id>": cantidad del período }
create table if not exists public.subcontrato_planillas (
  id              uuid primary key default gen_random_uuid(),
  subcontrato_id  uuid not null references public.subcontratos(id) on delete cascade,
  obra_id         uuid not null references public.obras(id) on delete cascade,
  numero          int not null,
  fecha           date not null,
  desde           date,
  hasta           date,
  estado          text not null default 'borrador' check (estado in ('borrador','presentada','aprobada','pagada')),
  cantidades      jsonb not null default '{}'::jsonb,
  config          jsonb not null default '{}'::jsonb,   -- multas, descuentos, nota
  totales         jsonb,
  creado_por      uuid references public.perfiles(id) default auth.uid(),
  creado          timestamptz not null default now(),
  actualizado     timestamptz not null default now(),
  unique (subcontrato_id, numero)
);
create index if not exists subpl_sub on public.subcontrato_planillas (subcontrato_id, numero);

-- 3. Garantías y pólizas: las que recibimos de subcontratistas y las que DLV entrega al mandante
create table if not exists public.garantias (
  id              uuid primary key default gen_random_uuid(),
  obra_id         uuid not null references public.obras(id) on delete cascade,
  subcontrato_id  uuid references public.subcontratos(id) on delete set null,
  direccion       text not null default 'recibida' check (direccion in ('recibida','entregada')),
  tipo            text not null default 'fiel_cumplimiento',
  emisor          text,          -- aseguradora o banco
  numero          text,
  monto           numeric not null default 0,
  emision         date,
  vencimiento     date,
  estado          text not null default 'vigente' check (estado in ('vigente','devuelta','ejecutada')),
  notas           text,
  creado          timestamptz not null default now()
);
create index if not exists garantias_venc on public.garantias (obra_id, vencimiento);

alter table public.subcontratos          enable row level security;
alter table public.subcontrato_planillas enable row level security;
alter table public.garantias             enable row level security;

do $$
declare t text;
begin
  foreach t in array array['subcontratos','subcontrato_planillas','garantias'] loop
    execute format('drop policy if exists %1$s_ver on public.%1$s', t);
    execute format('create policy %1$s_ver on public.%1$s for select to authenticated using (public.es_admin() or public.es_miembro(obra_id))', t);
    execute format('drop policy if exists %1$s_crear on public.%1$s', t);
    execute format('create policy %1$s_crear on public.%1$s for insert to authenticated with check (public.es_admin() or public.es_miembro(obra_id))', t);
    execute format('drop policy if exists %1$s_editar on public.%1$s', t);
    execute format('create policy %1$s_editar on public.%1$s for update to authenticated using (public.es_admin() or public.es_miembro(obra_id))', t);
    execute format('drop policy if exists %1$s_borrar on public.%1$s', t);
    execute format('create policy %1$s_borrar on public.%1$s for delete to authenticated using (public.es_admin())', t);
  end loop;
end $$;

-- Activa el programa en el menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    update public.programas set url = '/subcontratos', estado = 'beta', actualizado = now()
     where nombre = 'Subcontratos y garantías' and coalesce(url, '') = '';
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> rdi.sql
-- =====================================================================
-- DLV Plataforma — RDI, actas y correspondencia
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- 1. Requerimientos de información (RDI) a fiscalización, diseñadores o mandante
create table if not exists public.rdis (
  id               uuid primary key default gen_random_uuid(),
  obra_id          uuid not null references public.obras(id) on delete cascade,
  numero           int not null,
  fecha            date not null,
  dirigido_a       text,            -- Fiscalización, Estructural, Arquitectura, Instalaciones, Mandante…
  disciplina       text,
  asunto           text not null,
  pregunta         text,
  referencia       text,            -- plano, lámina, especificación, eje
  propuesta        text,            -- solución que propone DLV
  urgencia         text not null default 'normal' check (urgencia in ('normal','urgente')),
  plazo            date,            -- fecha en que se necesita la respuesta
  estado           text not null default 'abierto' check (estado in ('abierto','respondido','cerrado')),
  respuesta        text,
  respondido_por   text,
  fecha_respuesta  date,
  impacto          text not null default 'ninguno' check (impacto in ('ninguno','costo','plazo','ambos')),
  fotos            jsonb not null default '[]'::jsonb,
  creado_por       uuid references public.perfiles(id) default auth.uid(),
  creado           timestamptz not null default now(),
  actualizado      timestamptz not null default now(),
  unique (obra_id, numero)
);

-- 2. Actas de reunión con asistentes y acuerdos (cada acuerdo con responsable, plazo y estado)
create table if not exists public.actas (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references public.obras(id) on delete cascade,
  numero       int not null,
  fecha        date not null,
  hora         text,
  lugar        text,
  tipo         text not null default 'obra',
  asistentes   jsonb not null default '[]'::jsonb,   -- [{nombre, cargo, empresa}]
  temas        text,
  acuerdos     jsonb not null default '[]'::jsonb,   -- [{id, texto, responsable, plazo, estado}]
  proxima      date,
  creado_por   uuid references public.perfiles(id) default auth.uid(),
  creado       timestamptz not null default now(),
  actualizado  timestamptz not null default now(),
  unique (obra_id, numero)
);

-- 3. Registro de correspondencia (oficios y comunicaciones enviadas y recibidas)
create table if not exists public.correspondencia (
  id                  uuid primary key default gen_random_uuid(),
  obra_id             uuid not null references public.obras(id) on delete cascade,
  numero              int not null,
  fecha               date not null,
  direccion           text not null default 'enviada' check (direccion in ('enviada','recibida')),
  de                  text,
  para                text,
  asunto              text not null,
  referencia          text,         -- N.° de oficio, correo, etc.
  resumen             text,
  requiere_respuesta  boolean not null default false,
  plazo               date,
  estado              text not null default 'pendiente' check (estado in ('pendiente','respondida','archivada')),
  ubicacion           text,         -- dónde está el original
  creado_por          uuid references public.perfiles(id) default auth.uid(),
  creado              timestamptz not null default now(),
  unique (obra_id, direccion, numero)
);

alter table public.rdis            enable row level security;
alter table public.actas           enable row level security;
alter table public.correspondencia enable row level security;

do $$
declare t text;
begin
  foreach t in array array['rdis','actas','correspondencia'] loop
    execute format('drop policy if exists %1$s_ver on public.%1$s', t);
    execute format('create policy %1$s_ver on public.%1$s for select to authenticated using (public.es_admin() or public.es_miembro(obra_id))', t);
    execute format('drop policy if exists %1$s_crear on public.%1$s', t);
    execute format('create policy %1$s_crear on public.%1$s for insert to authenticated with check (public.es_admin() or public.es_miembro(obra_id))', t);
    execute format('drop policy if exists %1$s_editar on public.%1$s', t);
    execute format('create policy %1$s_editar on public.%1$s for update to authenticated using (public.es_admin() or public.es_miembro(obra_id))', t);
    execute format('drop policy if exists %1$s_borrar on public.%1$s', t);
    execute format('create policy %1$s_borrar on public.%1$s for delete to authenticated using (public.es_admin())', t);
  end loop;
end $$;

-- Activa el programa en el menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    update public.programas set url = '/rdi', estado = 'beta', actualizado = now()
     where nombre = 'RDI, actas y correspondencia' and coalesce(url, '') = '';
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> tablero.sql
-- =====================================================================
-- DLV Plataforma — Tablero gerencial
-- No crea tablas: lee los datos de los demás programas. Solo lo activa en el menú.
-- Pegar en Supabase > SQL Editor > New query > Run
-- =====================================================================
do $$
begin
  if to_regclass('public.programas') is not null then
    update public.programas set url = '/tablero', estado = 'beta', actualizado = now()
     where nombre = 'Tablero gerencial' and coalesce(url, '') = '';
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> propuestas.sql
-- =====================================================================
-- DLV Plataforma — Estudio de propuestas
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; se puede ejecutar más de una vez sin problema)
-- Información comercial: solo la ven y editan los administradores.
-- =====================================================================

-- 1. Propuestas (proformas y licitaciones) con su presupuesto de costos
create table if not exists public.propuestas (
  id               uuid primary key default gen_random_uuid(),
  numero           int not null unique,
  codigo           text,                 -- Ej.: PROFORMA 015-2026
  nombre           text not null,        -- proyecto
  cliente          text,
  contacto         text,
  ubicacion        text,
  tipo             text not null default 'privada' check (tipo in ('privada','publica')),
  recepcion        date,
  entrega          date,                 -- fecha límite para presentar
  presentada       date,
  estado           text not null default 'estudio' check (estado in ('estudio','presentada','adjudicada','perdida','desistida')),
  responsable      text,
  plazo_dias       int,
  rubros           jsonb not null default '[]'::jsonb,   -- [{id, codigo, descripcion, unidad, cantidad, costo, capitulo}]
  indirectos_pct   numeric not null default 18,
  utilidad_pct     numeric not null default 10,
  iva_pct          numeric not null default 15,
  monto_oferta     numeric,              -- total sin IVA (se guarda al calcular)
  monto_costo      numeric,              -- costo directo
  ganador          text,                 -- si se perdió: quién ganó
  monto_ganador    numeric,
  motivo           text,
  notas            text,
  obra_id          uuid references public.obras(id) on delete set null,
  creado_por       uuid references public.perfiles(id) default auth.uid(),
  creado           timestamptz not null default now(),
  actualizado      timestamptz not null default now()
);

-- 2. Cotizaciones de proveedores y subcontratistas para cada propuesta (cuadro comparativo)
create table if not exists public.cotizaciones (
  id            uuid primary key default gen_random_uuid(),
  propuesta_id  uuid not null references public.propuestas(id) on delete cascade,
  grupo         text not null,          -- lo que se compara: "Hormigón premezclado", "Mampostería"
  tipo          text not null default 'material' check (tipo in ('material','subcontrato','equipo')),
  proveedor     text not null,
  contacto      text,
  total         numeric not null default 0,  -- sin IVA
  validez       date,
  plazo         text,
  pago          text,
  notas         text,
  seleccionada  boolean not null default false,
  creado        timestamptz not null default now()
);
create index if not exists cotizaciones_prop on public.cotizaciones (propuesta_id, grupo);

alter table public.propuestas   enable row level security;
alter table public.cotizaciones enable row level security;

drop policy if exists propuestas_admin on public.propuestas;
create policy propuestas_admin on public.propuestas for all to authenticated
  using (public.es_admin()) with check (public.es_admin());
drop policy if exists cotizaciones_admin on public.cotizaciones;
create policy cotizaciones_admin on public.cotizaciones for all to authenticated
  using (public.es_admin()) with check (public.es_admin());

-- Activa el programa en el menú del portal (solo visible para administradores)
do $$
begin
  if to_regclass('public.programas') is not null then
    update public.programas set url = '/propuestas', estado = 'beta', solo_admin = true, actualizado = now()
     where nombre = 'Estudio de propuestas' and coalesce(url, '') = '';
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> ciclo.sql
-- =====================================================================
-- DLV Plataforma — Inicio y cierre de obra
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- Una fila por obra con el estado de sus listas de inicio y cierre, la recepción y la encuesta al cliente.
-- "items" = { "<clave del punto>": { hecho, fecha, responsable, nota } }; "extra" = puntos propios de la obra.
create table if not exists public.ciclo_obra (
  obra_id       uuid primary key references public.obras(id) on delete cascade,
  items         jsonb not null default '{}'::jsonb,
  extra         jsonb not null default '[]'::jsonb,
  recepcion     jsonb not null default '{}'::jsonb,   -- provisional, definitiva, observaciones
  encuesta      jsonb,                                -- notas 1-5 del cliente, recomendaría, comentario
  lecciones     text,
  actualizado   timestamptz not null default now(),
  actualizado_por uuid references public.perfiles(id) default auth.uid()
);

alter table public.ciclo_obra enable row level security;
drop policy if exists ciclo_ver on public.ciclo_obra;
create policy ciclo_ver on public.ciclo_obra for select to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists ciclo_crear on public.ciclo_obra;
create policy ciclo_crear on public.ciclo_obra for insert to authenticated
  with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists ciclo_editar on public.ciclo_obra;
create policy ciclo_editar on public.ciclo_obra for update to authenticated
  using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists ciclo_borrar on public.ciclo_obra;
create policy ciclo_borrar on public.ciclo_obra for delete to authenticated
  using (public.es_admin());

-- Activa el programa en el menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    update public.programas set url = '/ciclo', estado = 'beta', actualizado = now()
     where nombre = 'Inicio y cierre de obra' and coalesce(url, '') = '';
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> costos.sql
-- =====================================================================
-- DLV Plataforma — Control de costos por obra
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql y planillas.sql; se puede ejecutar más de una vez)
-- =====================================================================

-- 1. Costo unitario presupuestado en cada rubro (lo llena el estudio de propuestas al adjudicar)
alter table if exists public.rubros add column if not exists costo numeric;

-- 2. Gastos reales de la obra (los subcontratos se toman de sus planillas, no se registran aquí)
create table if not exists public.gastos (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references public.obras(id) on delete cascade,
  fecha        date not null,
  categoria    text not null default 'materiales' check (categoria in ('materiales','mano_obra','equipos','indirectos','otros')),
  proveedor    text,
  documento    text,          -- N.° de factura, nota de venta, rol de pagos
  descripcion  text,
  capitulo     text,          -- capítulo o rubro del presupuesto al que se carga
  monto        numeric not null default 0,   -- sin IVA
  pagado       boolean not null default false,
  fecha_pago   date,
  origen       text not null default 'manual',
  creado_por   uuid references public.perfiles(id) default auth.uid(),
  creado       timestamptz not null default now()
);
create index if not exists gastos_obra on public.gastos (obra_id, fecha);

-- 3. Presupuesto meta de costo por categoría (solo administradores)
create table if not exists public.costos_meta (
  obra_id      uuid primary key references public.obras(id) on delete cascade,
  materiales   numeric not null default 0,
  mano_obra    numeric not null default 0,
  subcontratos numeric not null default 0,
  equipos      numeric not null default 0,
  indirectos   numeric not null default 0,
  otros        numeric not null default 0,
  actualizado  timestamptz not null default now()
);

alter table public.gastos      enable row level security;
alter table public.costos_meta enable row level security;

-- Los residentes registran y ven los gastos de sus obras (caja chica, compras en obra); solo el admin borra
drop policy if exists gastos_ver on public.gastos;
create policy gastos_ver on public.gastos for select to authenticated using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists gastos_crear on public.gastos;
create policy gastos_crear on public.gastos for insert to authenticated with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists gastos_editar on public.gastos;
create policy gastos_editar on public.gastos for update to authenticated using (public.es_admin() or (public.es_miembro(obra_id) and creado_por = auth.uid()));
drop policy if exists gastos_borrar on public.gastos;
create policy gastos_borrar on public.gastos for delete to authenticated using (public.es_admin());

-- La meta de costos y los márgenes son solo para administradores
drop policy if exists costos_meta_admin on public.costos_meta;
create policy costos_meta_admin on public.costos_meta for all to authenticated using (public.es_admin()) with check (public.es_admin());

-- Activa el programa en el menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    update public.programas set url = '/costos', estado = 'beta', actualizado = now()
     where nombre = 'Control de costos por obra' and coalesce(url, '') = '';
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> personal.sql
-- =====================================================================
-- DLV Plataforma — Personal: trabajadores, asistencia diaria y roles de pago
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- 1. Ficha de cada trabajador. "obra_id" = obra donde trabaja ahora.
create table if not exists public.trabajadores (
  id            uuid primary key default gen_random_uuid(),
  cedula        text,
  nombres       text not null,
  cargo         text,
  telefono      text,
  jornal        numeric not null default 0,       -- valor diario
  ingreso       date,
  salida        date,
  iess          boolean not null default false,   -- aviso de entrada al IESS hecho
  iess_fecha    date,
  obra_id       uuid references public.obras(id) on delete set null,
  activo        boolean not null default true,
  contacto      text,                             -- contacto de emergencia
  notas         text,
  creado_por    uuid references public.perfiles(id) default auth.uid(),
  creado        timestamptz not null default now()
);
create unique index if not exists trabajadores_cedula on public.trabajadores (cedula) where cedula is not null and cedula <> '';
create index if not exists trabajadores_obra on public.trabajadores (obra_id);

-- 2. Asistencia: una fila por obra y día. marcas = { "<trabajador_id>": { "e": "P" | "M" | "F", "hx": 2, "cargo": "Albañil" } }
create table if not exists public.asistencia (
  obra_id         uuid not null references public.obras(id) on delete cascade,
  fecha           date not null,
  marcas          jsonb not null default '{}'::jsonb,
  actualizado     timestamptz not null default now(),
  actualizado_por uuid references public.perfiles(id) default auth.uid(),
  primary key (obra_id, fecha)
);

-- 3. Roles de pago por obra (quincena, semana o mes). lineas = trabajadores con días, horas extra, descuentos y valores calculados.
create table if not exists public.roles_pago (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  numero      int not null,
  desde       date not null,
  hasta       date not null,
  estado      text not null default 'borrador' check (estado in ('borrador','aprobado','pagado')),
  lineas      jsonb not null default '[]'::jsonb,
  config      jsonb not null default '{}'::jsonb,
  totales     jsonb not null default '{}'::jsonb,
  nota        text,
  creado_por  uuid references public.perfiles(id) default auth.uid(),
  creado      timestamptz not null default now(),
  actualizado timestamptz not null default now(),
  unique (obra_id, numero)
);

alter table public.trabajadores enable row level security;
alter table public.asistencia   enable row level security;
alter table public.roles_pago   enable row level security;

-- Trabajadores: el residente ve y registra al personal de sus obras; solo el administrador borra o ve al personal sin obra
drop policy if exists trab_ver on public.trabajadores;
create policy trab_ver on public.trabajadores for select to authenticated using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists trab_crear on public.trabajadores;
create policy trab_crear on public.trabajadores for insert to authenticated with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists trab_editar on public.trabajadores;
create policy trab_editar on public.trabajadores for update to authenticated using (public.es_admin() or public.es_miembro(obra_id)) with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists trab_borrar on public.trabajadores;
create policy trab_borrar on public.trabajadores for delete to authenticated using (public.es_admin());

-- Asistencia: la toma el residente de la obra
drop policy if exists asis_ver on public.asistencia;
create policy asis_ver on public.asistencia for select to authenticated using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists asis_crear on public.asistencia;
create policy asis_crear on public.asistencia for insert to authenticated with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists asis_editar on public.asistencia;
create policy asis_editar on public.asistencia for update to authenticated using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists asis_borrar on public.asistencia;
create policy asis_borrar on public.asistencia for delete to authenticated using (public.es_admin());

-- Roles: el residente prepara el borrador; solo el administrador aprueba, marca como pagado o borra
drop policy if exists roles_ver on public.roles_pago;
create policy roles_ver on public.roles_pago for select to authenticated using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists roles_crear on public.roles_pago;
create policy roles_crear on public.roles_pago for insert to authenticated with check (public.es_admin() or (public.es_miembro(obra_id) and estado = 'borrador'));
drop policy if exists roles_editar on public.roles_pago;
create policy roles_editar on public.roles_pago for update to authenticated
  using (public.es_admin() or (public.es_miembro(obra_id) and estado = 'borrador'))
  with check (public.es_admin() or (public.es_miembro(obra_id) and estado = 'borrador'));
drop policy if exists roles_borrar on public.roles_pago;
create policy roles_borrar on public.roles_pago for delete to authenticated using (public.es_admin());

-- Activa el programa en el menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    update public.programas set url = '/personal', estado = 'beta', actualizado = now(),
           descripcion = 'Trabajadores por obra, asistencia diaria, avisos de entrada al IESS y roles de pago con aportes y provisiones.'
     where nombre = 'Personal' and coalesce(url, '') = '';
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> documentos.sql
-- =====================================================================
-- DLV Plataforma — Control de documentos (listado maestro, versiones y acuse de lectura)
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- 1. Listado maestro: un registro por documento con su versión vigente
create table if not exists public.documentos (
  id              uuid primary key default gen_random_uuid(),
  codigo          text not null unique,                 -- PR-OBR-02, FO-ADM-03…
  titulo          text not null,
  tipo            text not null default 'procedimiento' check (tipo in ('manual','politica','procedimiento','instructivo','formato','externo')),
  area            text,                                 -- Gerencia, Oficina técnica, Obra, Administración, SSO, Calidad
  responsable     text,
  descripcion     text,
  programa        text,                                 -- programa de la plataforma que lo genera (/reportes…)
  estado          text not null default 'elaboracion' check (estado in ('elaboracion','vigente','obsoleto')),
  version         text,
  vigente_desde   date,
  revision_meses  int not null default 12,
  archivo_key     text,
  archivo_nombre  text,
  archivo_tipo    text,
  archivo_tamano  bigint,
  orden           int not null default 0,
  actualizado     timestamptz not null default now(),
  creado          timestamptz not null default now()
);

-- 2. Historial de versiones (la última publicada es la vigente; las anteriores quedan como obsoletas)
create table if not exists public.documento_versiones (
  id              uuid primary key default gen_random_uuid(),
  documento_id    uuid not null references public.documentos(id) on delete cascade,
  version         text not null,
  fecha           date not null default current_date,
  cambios         text,
  elaborado       text,
  revisado        text,
  aprobado        text,
  archivo_key     text,
  archivo_nombre  text,
  archivo_tipo    text,
  archivo_tamano  bigint,
  creado_por      uuid references public.perfiles(id) default auth.uid(),
  creado          timestamptz not null default now()
);
create index if not exists documento_versiones_doc on public.documento_versiones (documento_id, creado);

-- 3. Acuse de lectura: quién leyó cada versión
create table if not exists public.documento_lecturas (
  documento_id  uuid not null references public.documentos(id) on delete cascade,
  version       text not null,
  usuario_id    uuid not null references public.perfiles(id) on delete cascade default auth.uid(),
  nombre        text,
  fecha         timestamptz not null default now(),
  primary key (documento_id, version, usuario_id)
);

alter table public.documentos          enable row level security;
alter table public.documento_versiones enable row level security;
alter table public.documento_lecturas  enable row level security;

-- Todo el equipo consulta los documentos; solo el administrador los crea, cambia o borra
drop policy if exists docs_ver on public.documentos;
create policy docs_ver on public.documentos for select to authenticated using (true);
drop policy if exists docs_admin on public.documentos;
create policy docs_admin on public.documentos for all to authenticated using (public.es_admin()) with check (public.es_admin());
drop policy if exists docver_ver on public.documento_versiones;
create policy docver_ver on public.documento_versiones for select to authenticated using (true);
drop policy if exists docver_admin on public.documento_versiones;
create policy docver_admin on public.documento_versiones for all to authenticated using (public.es_admin()) with check (public.es_admin());
-- Cada persona registra solo su propia lectura
drop policy if exists doclec_ver on public.documento_lecturas;
create policy doclec_ver on public.documento_lecturas for select to authenticated using (true);
drop policy if exists doclec_crear on public.documento_lecturas;
create policy doclec_crear on public.documento_lecturas for insert to authenticated with check (usuario_id = auth.uid());
drop policy if exists doclec_borrar on public.documento_lecturas;
create policy doclec_borrar on public.documento_lecturas for delete to authenticated using (public.es_admin());

-- La función que sube archivos pregunta si el usuario es administrador
grant execute on function public.es_admin() to authenticated;

-- Activa el programa en el menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    update public.programas set url = '/documentos', estado = 'beta', actualizado = now()
     where nombre = 'Control de documentos' and coalesce(url, '') = '';
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> compras.sql
-- =====================================================================
-- DLV Plataforma — Compras: pedido de obra o solicitud de cotización → comparativo → orden de pedido
--                  → recepción con guía de remisión → factura (se carga sola a Control de costos)
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql; mejor también después de costos.sql; se puede ejecutar más de una vez)
--
-- Usa las mismas tablas y numeración (SC, PD, OC, GE) del módulo dlv-compras. Si ya ejecutaste
-- 002_compras.sql / 003_pedidos_directos_whatsapp.sql, este archivo las completa y CORRIGE sus permisos:
-- aquellos daban a cualquier usuario con sesión acceso total a obras, compras y facturas.
-- =====================================================================

-- 0. Proveedores (misma tabla que usa el lector de facturas dlv-facturas)
create table if not exists public.proveedores (
  ruc               text primary key,
  razon_social      text not null,
  nombre_comercial  text,
  obra_sugerida_id  uuid,
  creado_en         timestamptz not null default now()
);
alter table public.proveedores add column if not exists email     text;
alter table public.proveedores add column if not exists telefono  text;
alter table public.proveedores add column if not exists contacto  text;
alter table public.proveedores add column if not exists categoria text;
alter table public.proveedores add column if not exists notas     text;

-- 1. Numeración automática SC-2026-0001 (cotización), PD-2026-0001 (pedido de obra), OC (orden), GE (recepción)
create table if not exists public.compras_contadores (prefijo text, anio int, ultimo int not null default 0, primary key (prefijo, anio));
create or replace function public.compras_siguiente(p text) returns text
language plpgsql security definer set search_path = public as $$
declare n int; a int := extract(year from now())::int;
begin
  insert into compras_contadores (prefijo, anio, ultimo) values (p, a, 1)
  on conflict (prefijo, anio) do update set ultimo = compras_contadores.ultimo + 1 returning ultimo into n;
  return p || '-' || a || '-' || lpad(n::text, 4, '0');
end $$;
create or replace function public.compras_numerar() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.numero is null or new.numero = '' then new.numero := compras_siguiente(tg_argv[0]); end if;
  return new;
end $$;
create or replace function public.compras_numerar_req() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.numero is null or new.numero = '' then new.numero := compras_siguiente(case when new.tipo = 'directo' then 'PD' else 'SC' end); end if;
  return new;
end $$;

-- 2. Proceso de compra (pedido de obra o solicitud de cotización) e ítems
create table if not exists public.compras_requerimientos (
  id             uuid primary key default gen_random_uuid(),
  numero         text unique,
  obra_id        uuid not null references public.obras(id),
  titulo         text not null,
  descripcion    text,
  fecha          date not null default current_date,
  fecha_limite   date,
  lugar_entrega  text,
  etapa          text not null default 'cotizacion',
  justificacion  text,
  adjudicado_en  timestamptz,
  creado_por     text,
  created_at     timestamptz not null default now()
);
alter table public.compras_requerimientos add column if not exists tipo text not null default 'cotizacion';
alter table public.compras_requerimientos add column if not exists origen text not null default 'app';
alter table public.compras_requerimientos add column if not exists solicitado_por text;
alter table public.compras_requerimientos add column if not exists solicitado_tel text;
alter table public.compras_requerimientos add column if not exists urgente boolean not null default false;
alter table public.compras_requerimientos add column if not exists motivo_rechazo text;
alter table public.compras_requerimientos add column if not exists notas_pedido text;
alter table public.compras_requerimientos add column if not exists proveedor_sugerido text;
alter table public.compras_requerimientos add column if not exists usuario_id uuid default auth.uid();
alter table public.compras_requerimientos drop constraint if exists compras_requerimientos_tipo_check;
alter table public.compras_requerimientos add constraint compras_requerimientos_tipo_check check (tipo in ('cotizacion','directo'));
alter table public.compras_requerimientos drop constraint if exists compras_requerimientos_etapa_check;
alter table public.compras_requerimientos add constraint compras_requerimientos_etapa_check
  check (etapa in ('pedido','cotizacion','comparativo','orden','entrega','factura','cerrado','rechazado'));
drop trigger if exists trg_num_req on public.compras_requerimientos;
create trigger trg_num_req before insert on public.compras_requerimientos for each row execute function public.compras_numerar_req();

create table if not exists public.compras_req_items (
  id               uuid primary key default gen_random_uuid(),
  requerimiento_id uuid not null references public.compras_requerimientos(id) on delete cascade,
  linea            int not null,
  descripcion      text not null,
  unidad           text not null default 'u',
  cantidad         numeric(14,3) not null check (cantidad > 0),
  especificacion   text,
  adjudicado_a     uuid
);

-- 3. Proveedores invitados y proformas recibidas (base del comparativo)
create table if not exists public.compras_invitados (
  id               uuid primary key default gen_random_uuid(),
  requerimiento_id uuid not null references public.compras_requerimientos(id) on delete cascade,
  proveedor_ruc    text not null references public.proveedores(ruc),
  unique (requerimiento_id, proveedor_ruc)
);
create table if not exists public.compras_proformas (
  id                  uuid primary key default gen_random_uuid(),
  requerimiento_id    uuid not null references public.compras_requerimientos(id) on delete cascade,
  proveedor_ruc       text not null references public.proveedores(ruc),
  numero_proforma     text,
  fecha               date not null default current_date,
  validez_dias        int,
  plazo_entrega_dias  int,
  forma_pago          text,
  transporte_incluido boolean not null default true,
  iva_pct             numeric(5,2) not null default 15,
  observaciones       text,
  created_at          timestamptz not null default now(),
  unique (requerimiento_id, proveedor_ruc)
);
create table if not exists public.compras_proforma_items (
  id              uuid primary key default gen_random_uuid(),
  proforma_id     uuid not null references public.compras_proformas(id) on delete cascade,
  req_item_id     uuid not null references public.compras_req_items(id) on delete cascade,
  precio_unitario numeric(14,4) not null check (precio_unitario >= 0),
  marca           text,
  cumple          boolean not null default true,
  nota            text,
  unique (proforma_id, req_item_id)
);

-- 4. Órdenes de pedido (una por proveedor)
create table if not exists public.compras_ordenes (
  id               uuid primary key default gen_random_uuid(),
  numero           text unique,
  requerimiento_id uuid not null references public.compras_requerimientos(id),
  obra_id          uuid not null references public.obras(id),
  proveedor_ruc    text not null references public.proveedores(ruc),
  proforma_id      uuid references public.compras_proformas(id),
  fecha            date not null default current_date,
  fecha_entrega    date,
  lugar_entrega    text,
  forma_pago       text,
  iva_pct          numeric(5,2) not null default 15,
  subtotal         numeric(14,2) not null default 0,
  iva              numeric(14,2) not null default 0,
  total            numeric(14,2) not null default 0,
  estado           text not null default 'borrador' check (estado in ('borrador','emitida','parcial','recibida','facturada','anulada')),
  emitida_por      text,
  emitida_en       timestamptz,
  created_at       timestamptz not null default now()
);
alter table public.compras_ordenes add column if not exists categoria text not null default 'materiales';  -- categoría del gasto en Control de costos
alter table public.compras_ordenes add column if not exists capitulo text;
alter table public.compras_ordenes add column if not exists notas text;
drop trigger if exists trg_num_oc on public.compras_ordenes;
create trigger trg_num_oc before insert on public.compras_ordenes for each row execute function public.compras_numerar('OC');

create table if not exists public.compras_orden_items (
  id              uuid primary key default gen_random_uuid(),
  orden_id        uuid not null references public.compras_ordenes(id) on delete cascade,
  req_item_id     uuid references public.compras_req_items(id),
  linea           int not null,
  descripcion     text not null,
  unidad          text not null,
  cantidad        numeric(14,3) not null,
  precio_unitario numeric(14,4) not null
);

-- 5. Recepción en obra (guía de entrega GE) con la guía de remisión del proveedor
create table if not exists public.compras_entregas (
  id             uuid primary key default gen_random_uuid(),
  numero         text unique,
  orden_id       uuid not null references public.compras_ordenes(id) on delete cascade,
  fecha          date not null default current_date,
  recibido_por   text not null,
  guia_remision  text,
  guia_clave     text check (guia_clave is null or guia_clave ~ '^\d{49}$'),
  transportista  text,
  placa          text,
  observaciones  text,
  created_at     timestamptz not null default now()
);
alter table public.compras_entregas add column if not exists foto_key text;
alter table public.compras_entregas add column if not exists origen text not null default 'app';
drop trigger if exists trg_num_ge on public.compras_entregas;
create trigger trg_num_ge before insert on public.compras_entregas for each row execute function public.compras_numerar('GE');

create table if not exists public.compras_entrega_items (
  id                 uuid primary key default gen_random_uuid(),
  entrega_id         uuid not null references public.compras_entregas(id) on delete cascade,
  orden_item_id      uuid not null references public.compras_orden_items(id) on delete cascade,
  cantidad_recibida  numeric(14,3) not null default 0,
  cantidad_rechazada numeric(14,3) not null default 0,
  nota               text
);

-- 6. Factura de la orden. Se registra a mano o se toma del lector de facturas (facturas_proveedor), y crea el gasto en Control de costos.
create table if not exists public.compras_orden_facturas (
  id           uuid primary key default gen_random_uuid(),
  orden_id     uuid not null references public.compras_ordenes(id) on delete cascade,
  clave_acceso text unique,
  created_at   timestamptz not null default now()
);
alter table public.compras_orden_facturas alter column clave_acceso drop not null;
alter table public.compras_orden_facturas drop constraint if exists compras_orden_facturas_clave_acceso_fkey; -- ya no exige el módulo de facturas
alter table public.compras_orden_facturas add column if not exists numero   text;
alter table public.compras_orden_facturas add column if not exists fecha    date;
alter table public.compras_orden_facturas add column if not exists subtotal numeric(14,2);
alter table public.compras_orden_facturas add column if not exists iva      numeric(14,2);
alter table public.compras_orden_facturas add column if not exists total    numeric(14,2);
alter table public.compras_orden_facturas add column if not exists gasto_id uuid;

create index if not exists compras_req_obra_idx on public.compras_requerimientos (obra_id, etapa);
create index if not exists compras_oc_req_idx on public.compras_ordenes (requerimiento_id);
create index if not exists compras_oc_obra_idx on public.compras_ordenes (obra_id, estado);
create index if not exists compras_ge_oc_idx on public.compras_entregas (orden_id);

-- 7. Permisos
-- Quita las políticas abiertas "equipo dlv" del módulo anterior (incluida la que abría la tabla obras a todos)
do $$
declare t text;
begin
  foreach t in array array['obras','compras_contadores','compras_requerimientos','compras_req_items','compras_invitados','compras_proformas',
    'compras_proforma_items','compras_ordenes','compras_orden_items','compras_entregas','compras_entrega_items','compras_orden_facturas',
    'whatsapp_usuarios','whatsapp_mensajes']
  loop
    if to_regclass('public.' || t) is not null then execute format('drop policy if exists "equipo dlv" on public.%I', t); end if;
  end loop;
end $$;

alter table public.proveedores            enable row level security;
alter table public.compras_contadores     enable row level security;  -- solo la función de numeración la usa
alter table public.compras_requerimientos enable row level security;
alter table public.compras_req_items      enable row level security;
alter table public.compras_invitados      enable row level security;
alter table public.compras_proformas      enable row level security;
alter table public.compras_proforma_items enable row level security;
alter table public.compras_ordenes        enable row level security;
alter table public.compras_orden_items    enable row level security;
alter table public.compras_entregas       enable row level security;
alter table public.compras_entrega_items  enable row level security;
alter table public.compras_orden_facturas enable row level security;

-- Proveedores: todos los consultan, el administrador los mantiene
drop policy if exists "lectura app" on public.proveedores;
drop policy if exists prov_ver on public.proveedores;
create policy prov_ver on public.proveedores for select to authenticated using (true);
drop policy if exists prov_admin on public.proveedores;
create policy prov_admin on public.proveedores for all to authenticated using (public.es_admin()) with check (public.es_admin());

-- Pedidos: el residente los crea y corrige mientras están por aprobar; el administrador hace todo lo demás
drop policy if exists req_ver on public.compras_requerimientos;
create policy req_ver on public.compras_requerimientos for select to authenticated using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists req_crear on public.compras_requerimientos;
create policy req_crear on public.compras_requerimientos for insert to authenticated with check (public.es_admin() or (public.es_miembro(obra_id) and tipo = 'directo' and etapa = 'pedido'));
drop policy if exists req_editar on public.compras_requerimientos;
create policy req_editar on public.compras_requerimientos for update to authenticated
  using (public.es_admin() or (public.es_miembro(obra_id) and etapa = 'pedido')) with check (public.es_admin() or (public.es_miembro(obra_id) and etapa = 'pedido'));
drop policy if exists req_borrar on public.compras_requerimientos;
create policy req_borrar on public.compras_requerimientos for delete to authenticated using (public.es_admin() or (public.es_miembro(obra_id) and etapa = 'pedido'));

drop policy if exists reqit_ver on public.compras_req_items;
create policy reqit_ver on public.compras_req_items for select to authenticated
  using (exists (select 1 from public.compras_requerimientos r where r.id = requerimiento_id and (public.es_admin() or public.es_miembro(r.obra_id))));
drop policy if exists reqit_editar on public.compras_req_items;
create policy reqit_editar on public.compras_req_items for all to authenticated
  using (exists (select 1 from public.compras_requerimientos r where r.id = requerimiento_id and (public.es_admin() or (public.es_miembro(r.obra_id) and r.etapa = 'pedido'))))
  with check (exists (select 1 from public.compras_requerimientos r where r.id = requerimiento_id and (public.es_admin() or (public.es_miembro(r.obra_id) and r.etapa = 'pedido'))));

-- Cotización, comparativo y facturas: solo administradores
do $$
declare t text;
begin
  foreach t in array array['compras_invitados','compras_proformas','compras_proforma_items','compras_orden_facturas']
  loop
    execute format('drop policy if exists solo_admin on public.%I', t);
    execute format('create policy solo_admin on public.%I for all to authenticated using (public.es_admin()) with check (public.es_admin())', t);
  end loop;
end $$;

-- Órdenes: el residente ve las de su obra; el administrador las crea, emite y anula
drop policy if exists oc_ver on public.compras_ordenes;
create policy oc_ver on public.compras_ordenes for select to authenticated using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists oc_admin on public.compras_ordenes;
create policy oc_admin on public.compras_ordenes for all to authenticated using (public.es_admin()) with check (public.es_admin());
drop policy if exists ocit_ver on public.compras_orden_items;
create policy ocit_ver on public.compras_orden_items for select to authenticated
  using (exists (select 1 from public.compras_ordenes o where o.id = orden_id and (public.es_admin() or public.es_miembro(o.obra_id))));
drop policy if exists ocit_admin on public.compras_orden_items;
create policy ocit_admin on public.compras_orden_items for all to authenticated using (public.es_admin()) with check (public.es_admin());

-- Recepción: la registra el residente de la obra (o el administrador); solo el administrador corrige o borra
drop policy if exists ge_ver on public.compras_entregas;
create policy ge_ver on public.compras_entregas for select to authenticated
  using (exists (select 1 from public.compras_ordenes o where o.id = orden_id and (public.es_admin() or public.es_miembro(o.obra_id))));
drop policy if exists ge_crear on public.compras_entregas;
create policy ge_crear on public.compras_entregas for insert to authenticated
  with check (exists (select 1 from public.compras_ordenes o where o.id = orden_id and o.estado in ('emitida','parcial','recibida') and (public.es_admin() or public.es_miembro(o.obra_id))));
drop policy if exists ge_admin on public.compras_entregas;
create policy ge_admin on public.compras_entregas for update to authenticated using (public.es_admin()) with check (public.es_admin());
drop policy if exists ge_borrar on public.compras_entregas;
create policy ge_borrar on public.compras_entregas for delete to authenticated using (public.es_admin());
drop policy if exists geit_ver on public.compras_entrega_items;
create policy geit_ver on public.compras_entrega_items for select to authenticated
  using (exists (select 1 from public.compras_entregas e join public.compras_ordenes o on o.id = e.orden_id where e.id = entrega_id and (public.es_admin() or public.es_miembro(o.obra_id))));
drop policy if exists geit_crear on public.compras_entrega_items;
create policy geit_crear on public.compras_entrega_items for insert to authenticated
  with check (exists (select 1 from public.compras_entregas e join public.compras_ordenes o on o.id = e.orden_id where e.id = entrega_id and (public.es_admin() or public.es_miembro(o.obra_id))));
drop policy if exists geit_admin on public.compras_entrega_items;
create policy geit_admin on public.compras_entrega_items for delete to authenticated using (public.es_admin());

-- 8. Si está instalado el lector de facturas (dlv-facturas), sus tablas quedan solo para administradores.
--    El lector usa la clave de servicio, así que sigue funcionando igual.
do $$
declare t text;
begin
  foreach t in array array['facturas_proveedor','facturas_proveedor_detalle','reglas_obra','facturas_correos']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists "lectura app" on public.%I', t);
      execute format('drop policy if exists "asignar obra" on public.%I', t);
      execute format('drop policy if exists solo_admin on public.%I', t);
      execute format('create policy solo_admin on public.%I for all to authenticated using (public.es_admin()) with check (public.es_admin())', t);
    end if;
  end loop;
end $$;

-- 9. El gasto de cada factura en Control de costos lleva el origen 'compra'
do $$
begin
  if to_regclass('public.gastos') is not null then
    alter table public.gastos add column if not exists orden_id uuid;
  end if;
end $$;

-- Activa el programa en el menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    update public.programas set url = '/compras', estado = 'beta', actualizado = now(),
           descripcion = 'Pedido de obra o cotización, comparativo de proformas, orden de pedido, recepción con guía de remisión y factura; carga el gasto a la obra.'
     where nombre = 'Compras' and coalesce(url, '') = '';
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> integraciones.sql
-- =====================================================================
-- DLV Plataforma — Integraciones: facturas de proveedores (correo + SRI) y pedidos por WhatsApp
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de compras.sql y costos.sql; se puede ejecutar más de una vez sin problema)
-- Las tablas las escribe el servicio "dlv-integraciones" con la clave de servicio; en la plataforma
-- solo las ven y cambian los administradores.
-- =====================================================================

-- ---------- 1. Facturas de proveedores (mismo diseño del lector dlv-facturas) ----------
create table if not exists public.facturas_proveedor (
  clave_acceso        text primary key check (clave_acceso ~ '^\d{49}$'),
  cod_doc             text not null,          -- 01 factura, 04 NC, 05 ND, 03 liquidación, 07 retención
  tipo                text not null,
  ruc_emisor          text not null,
  razon_social        text,
  numero              text not null,          -- 001-001-000000123
  fecha_emision       date not null,
  ambiente            text,
  id_receptor         text,
  subtotal            numeric(14,2),
  descuento           numeric(14,2),
  iva                 numeric(14,2),
  total               numeric(14,2),
  doc_modificado      text,                   -- en notas de crédito: factura que modifica
  info_adicional      jsonb not null default '[]',

  -- proceso
  estado              text not null default 'pendiente_sri'
                      check (estado in ('pendiente_sri','procesada','ajena','no_encontrada','no_autorizada','error')),
  estado_sri          text,
  numero_autorizacion text,
  fecha_autorizacion  text,
  intentos            int not null default 0,
  proximo_intento     timestamptz,
  ultimo_error        text,

  -- origen y archivos (R2)
  origen              text not null check (origen in ('correo','listado_sri','manual')),
  email_de            text,
  email_asunto        text,
  xml_key             text,
  pdf_key             text,
  en_listado_sri      boolean not null default false,

  -- asignación a obra (la confirma una persona en la app)
  obra_sugerida_id    uuid,
  obra_id             uuid,                   -- agrega FK a tu tabla de obras: references obras(id)
  asignada_por        text,
  asignada_en         timestamptz,

  creado_en           timestamptz not null default now(),
  actualizado_en      timestamptz not null default now()
);

create index if not exists facturas_proveedor_pend_idx on facturas_proveedor (estado, proximo_intento);
create index if not exists facturas_proveedor_fecha_idx on facturas_proveedor (fecha_emision);
create index if not exists facturas_proveedor_obra_idx on facturas_proveedor (obra_id);
create index if not exists facturas_proveedor_ruc_idx on facturas_proveedor (ruc_emisor);

create table if not exists public.facturas_proveedor_detalle (
  id               bigint generated always as identity primary key,
  clave_acceso     text not null references facturas_proveedor(clave_acceso) on delete cascade,
  linea            int not null,
  codigo           text,
  descripcion      text not null,
  cantidad         numeric(18,6),
  precio_unitario  numeric(18,6),
  descuento        numeric(14,2),
  subtotal         numeric(14,2),
  iva              numeric(14,2),
  tarifa_iva       numeric(5,2),
  rubro_id         uuid             -- opcional: para clasificar la línea en tu presupuesto/APU
);
create index if not exists facturas_detalle_clave_idx on facturas_proveedor_detalle (clave_acceso);
-- Clasificación de cada material al rubro del presupuesto (pestaña «Rubros» de Facturas SRI)
alter table public.facturas_proveedor_detalle add column if not exists rubro_confianza text check (rubro_confianza in ('alta','media','baja','sin_rubro'));
alter table public.facturas_proveedor_detalle add column if not exists rubro_nota text;


-- Reglas para sugerir obra: si el texto de "información adicional" o el asunto del correo
-- contiene el patrón (sin tildes, sin mayúsculas). Ej.: patron 'turi' → obra Edificio Turi.
create table if not exists reglas_obra (
  id          bigint generated always as identity primary key,
  patron      text not null,
  obra_id     uuid not null,
  ruc_emisor  text,              -- opcional: aplica solo a ese proveedor
  prioridad   int not null default 0,
  activa      boolean not null default true
);

-- Bitácora de correos recibidos (sirve para revisar los que no traían clave de acceso).
create table if not exists facturas_correos (
  id          bigint generated always as identity primary key,
  recibido_en timestamptz not null default now(),
  message_id  text,
  de          text,
  asunto      text,
  adjuntos    text[],
  claves      text[]
);

create or replace function tocar_actualizado() returns trigger language plpgsql as $$
begin new.actualizado_en := now(); return new; end $$;
drop trigger if exists trg_facturas_actualizado on facturas_proveedor;
create trigger trg_facturas_actualizado before update on facturas_proveedor
  for each row execute function tocar_actualizado();

-- Vistas para la app
create or replace view v_facturas_resumen with (security_invoker = true) as
  select estado, count(*)::int as n from facturas_proveedor group by estado
  union all
  select 'por_asignar', count(*)::int from facturas_proveedor
   where estado = 'procesada' and obra_id is null;

create or replace view v_facturas_por_asignar with (security_invoker = true) as
  select clave_acceso, tipo, ruc_emisor, razon_social, numero, fecha_emision,
         subtotal, iva, total, obra_sugerida_id, email_asunto, pdf_key
    from facturas_proveedor
   where estado = 'procesada' and obra_id is null
   order by fecha_emision desc;

-- Seguridad: solo el Worker (service key) y usuarios autenticados de la app.

-- Vínculos con la plataforma: obra (ya existe la tabla obras) y gasto creado en Control de costos
alter table public.facturas_proveedor add column if not exists gasto_id uuid;
alter table public.facturas_proveedor add column if not exists categoria text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'facturas_proveedor_obra_fk') then
    alter table public.facturas_proveedor add constraint facturas_proveedor_obra_fk foreign key (obra_id) references public.obras(id) on delete set null;
  end if;
end $$;

-- ---------- 2. WhatsApp: números autorizados y bitácora de mensajes ----------
alter table public.obras add column if not exists alias text[] not null default '{}';   -- "turi", "lv": cómo la nombran en los mensajes

create table if not exists public.whatsapp_usuarios (
  telefono   text primary key check (telefono ~ '^\d{10,15}$'),  -- formato internacional sin +: 593999501112
  nombre     text not null,
  rol        text not null default 'residente' check (rol in ('residente','bodega','compras','gerente')),
  obra_id    uuid references public.obras(id),       -- obra por defecto (vacío = todas)
  activo     boolean not null default true,
  creado_en  timestamptz not null default now()
);

create table if not exists public.whatsapp_mensajes (
  id               bigint generated always as identity primary key,
  wa_id            text unique,
  direccion        text not null check (direccion in ('entrada','salida')),
  telefono         text not null,
  nombre           text,
  tipo             text not null,
  texto            text,
  media_key        text,
  media_tipo       text,
  requerimiento_id uuid references public.compras_requerimientos(id) on delete set null,
  orden_id         uuid references public.compras_ordenes(id) on delete set null,
  resultado        text,
  error            text,
  created_at       timestamptz not null default now()
);
alter table public.whatsapp_mensajes add column if not exists transcripcion text;
create index if not exists whatsapp_mensajes_tel_idx on public.whatsapp_mensajes (telefono, created_at desc);
create index if not exists whatsapp_mensajes_req_idx on public.whatsapp_mensajes (requerimiento_id);

-- ---------- 3. Permisos: solo administradores (el servicio usa la clave de servicio) ----------
do $$
declare t text;
begin
  foreach t in array array['facturas_proveedor','facturas_proveedor_detalle','reglas_obra','facturas_correos','whatsapp_usuarios','whatsapp_mensajes']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "lectura app" on public.%I', t);
    execute format('drop policy if exists "asignar obra" on public.%I', t);
    execute format('drop policy if exists "equipo dlv" on public.%I', t);
    execute format('drop policy if exists solo_admin on public.%I', t);
    execute format('create policy solo_admin on public.%I for all to authenticated using (public.es_admin()) with check (public.es_admin())', t);
  end loop;
end $$;

-- Activa el programa en el menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    update public.programas set url = '/facturas', estado = 'beta', actualizado = now(),
           descripcion = 'Facturas que llegan por correo, validadas en el SRI: asignación a obra, cruce con órdenes y conciliación mensual.'
     where nombre = 'Facturas SRI' and coalesce(url, '') = '';
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> oficios.sql
-- =====================================================================
-- DLV Plataforma — Oficios con numeración por obra, redacción con Claude,
-- firma electrónica (agente local con pyHanko) y verificación por QR
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de schema.sql y rdi.sql; se puede ejecutar más de una vez sin problema)
-- =====================================================================

-- 1. Datos que necesitan los oficios en obras y perfiles
alter table public.obras    add column if not exists codigo text;          -- TUR, GSAL… forma DLV-TUR-OF-001-2026
alter table public.obras    add column if not exists ciudad text not null default 'Cuenca';
alter table public.perfiles add column if not exists titulo text;          -- Ing., Arq.
alter table public.perfiles add column if not exists cargo text;           -- Gerente de Proyectos
alter table public.perfiles add column if not exists puede_firmar boolean not null default false;

do $$ begin
  alter table public.obras add constraint obras_codigo_formato check (codigo is null or codigo ~ '^[A-Z0-9]{2,10}$');
exception when duplicate_object then null; end $$;
create unique index if not exists obras_codigo_unico on public.obras (codigo) where codigo is not null;

-- 2. Oficios
create table if not exists public.oficios (
  id                        uuid primary key default gen_random_uuid(),
  obra_id                   uuid not null references public.obras(id) on delete restrict,
  numero                    int,                 -- se asigna SOLO al emitir (mismo correlativo que la correspondencia enviada)
  codigo                    text unique,         -- DLV-TUR-OF-014-2026
  estado                    text not null default 'borrador'
                            check (estado in ('borrador', 'pendiente_firma', 'firmado', 'anulado')),
  destinatario_titulo       text not null default '',
  destinatario_nombre       text not null default '',
  destinatario_cargo        text not null default '',
  destinatario_institucion  text not null default '',
  asunto                    text not null default '',
  referencia                text not null default '',
  cuerpo                    text not null default '',
  anexos                    text not null default '',
  con_copia                 text not null default '',
  requiere_respuesta        boolean not null default false,
  plazo_respuesta           date,
  autor_id                  uuid not null references public.perfiles(id) default auth.uid(),
  autor_nombre              text,
  firmante_id               uuid references public.perfiles(id),
  firmante_nombre           text,               -- copia: los residentes no ven perfiles ajenos
  firmante_cargo            text,
  fecha_emision             date,
  emitido_en                timestamptz,
  firmado_en                timestamptz,
  pdf_key                   text,               -- R2: obras/<obra>/oficios/DLV-TUR-OF-014-2026.pdf
  docx_key                  text,
  hash_sha256               text,
  certificado_info          text,
  correspondencia_id        uuid references public.correspondencia(id) on delete set null,
  token_verificacion        text not null unique default replace(gen_random_uuid()::text, '-', ''),
  motivo_anulacion          text,
  creado                    timestamptz not null default now(),
  actualizado               timestamptz not null default now(),
  unique (obra_id, numero)
);
create index if not exists oficios_obra on public.oficios (obra_id, numero desc);
alter table public.oficios alter column token_verificacion set default replace(gen_random_uuid()::text, '-', '');

-- Vínculo con el visor 3D (modelo IFC): elementos a los que se refiere el oficio
alter table public.oficios add column if not exists elementos text[] not null default '{}';   -- GUID del IFC
alter table public.oficios add column if not exists elementos_resumen text;                   -- "4 Columna, 2 Viga"
alter table public.oficios add column if not exists elementos_niveles text;                   -- "Nivel 3, Nivel 4"
create index if not exists oficios_elementos on public.oficios using gin (elementos);
create index if not exists oficios_firmante on public.oficios (firmante_id, estado);

create table if not exists public.oficio_eventos (
  id         bigserial primary key,
  oficio_id  uuid not null references public.oficios(id) on delete cascade,
  usuario_id uuid references public.perfiles(id),
  usuario    text,
  accion     text not null,
  detalle    jsonb not null default '{}'::jsonb,
  creado     timestamptz not null default now()
);
create index if not exists oficio_eventos_of on public.oficio_eventos (oficio_id, creado);

create or replace function public.nombre_perfil(p uuid)
returns text language sql stable security definer set search_path = public as $$
  select trim(concat_ws(' ', nullif(titulo, ''), coalesce(nullif(nombre, ''), email))) from public.perfiles where id = p;
$$;

create or replace function public.oficio_evento(p_oficio uuid, p_accion text, p_detalle jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.oficio_eventos (oficio_id, usuario_id, usuario, accion, detalle)
  values (p_oficio, auth.uid(), public.nombre_perfil(auth.uid()), p_accion, coalesce(p_detalle, '{}'::jsonb));
$$;
revoke execute on function public.oficio_evento(uuid, text, jsonb) from public, anon, authenticated;

-- 3. Protección: número, código, estado, archivos y token solo cambian por las funciones oficiales
create or replace function public.oficios_proteger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('dlv.oficios', true), '') = 'on' then
    new.actualizado := now(); return new;
  end if;
  if tg_op = 'INSERT' then
    new.numero := null; new.codigo := null; new.estado := 'borrador';
    new.pdf_key := null; new.docx_key := null; new.hash_sha256 := null; new.certificado_info := null;
    new.fecha_emision := null; new.emitido_en := null; new.firmado_en := null; new.correspondencia_id := null;
    new.token_verificacion := replace(gen_random_uuid()::text, '-', '');
    new.autor_id := coalesce(auth.uid(), new.autor_id);
    new.autor_nombre := public.nombre_perfil(new.autor_id);
  elsif new.numero is distinct from old.numero or new.codigo is distinct from old.codigo
     or new.estado is distinct from old.estado or new.obra_id is distinct from old.obra_id
     or new.autor_id is distinct from old.autor_id or new.pdf_key is distinct from old.pdf_key
     or new.docx_key is distinct from old.docx_key or new.hash_sha256 is distinct from old.hash_sha256
     or new.token_verificacion is distinct from old.token_verificacion
     or new.fecha_emision is distinct from old.fecha_emision or new.correspondencia_id is distinct from old.correspondencia_id then
    raise exception 'Campo protegido del oficio: use Emitir o Anular';
  end if;
  new.firmante_nombre := public.nombre_perfil(new.firmante_id);
  new.firmante_cargo := (select cargo from public.perfiles where id = new.firmante_id);
  new.actualizado := now();
  return new;
end $$;
drop trigger if exists oficios_proteger on public.oficios;
create trigger oficios_proteger before insert or update on public.oficios
  for each row execute function public.oficios_proteger();

create or replace function public.oficios_creado()
returns trigger language plpgsql security definer set search_path = public as $$
begin perform public.oficio_evento(new.id, 'Creado'); return new; end $$;
drop trigger if exists oficios_creado on public.oficios;
create trigger oficios_creado after insert on public.oficios
  for each row execute function public.oficios_creado();

-- 4. Firmantes disponibles en una obra (los residentes no pueden leer perfiles ajenos)
create or replace function public.oficio_firmantes(p_obra uuid)
returns table (id uuid, nombre text, cargo text)
language sql stable security definer set search_path = public as $$
  select p.id, public.nombre_perfil(p.id), coalesce(p.cargo, '')
    from public.perfiles p
   where p.puede_firmar
     and (public.es_admin() or public.es_miembro(p_obra))
     and (p.rol = 'admin' or exists (select 1 from public.obra_miembros m where m.obra_id = p_obra and m.user_id = p.id))
   order by 2;
$$;

-- 5. EMITIR: número correlativo de la obra, sin repetir ni saltar.
-- Bloquea la fila de la obra mientras asigna, y usa el mismo correlativo que la
-- correspondencia enviada de /rdi (OF-001…): el oficio queda registrado allí también.
create or replace function public.emitir_oficio(p_oficio uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  o public.oficios%rowtype;
  ob public.obras%rowtype;
  v_num int; v_cod text; v_corr uuid;
  v_hoy date := (now() at time zone 'America/Guayaquil')::date;
begin
  select * into o from public.oficios where id = p_oficio for update;
  if not found then raise exception 'Oficio no encontrado'; end if;
  if o.estado <> 'borrador' then raise exception 'El oficio ya fue emitido (%)', o.codigo; end if;
  if not (public.es_admin() or (o.autor_id = auth.uid() and public.es_miembro(o.obra_id))) then
    raise exception 'Solo el autor o un administrador pueden emitir';
  end if;
  if trim(o.destinatario_nombre) = '' or trim(o.asunto) = '' or trim(o.cuerpo) = '' then
    raise exception 'Faltan datos: destinatario, asunto y cuerpo son obligatorios';
  end if;
  if o.cuerpo ~ '\[[^\]]{2,40}\]' then
    raise exception 'El cuerpo tiene datos por completar entre corchetes, por ejemplo [fecha]';
  end if;
  if o.firmante_id is null or not exists (select 1 from public.oficio_firmantes(o.obra_id) f where f.id = o.firmante_id) then
    raise exception 'Elija un firmante habilitado para esta obra';
  end if;

  select * into ob from public.obras where id = o.obra_id for update;   -- turno de la obra
  if coalesce(ob.codigo, '') = '' then
    raise exception 'La obra no tiene código para los oficios. Un administrador debe asignarlo en Oficios → Configuración';
  end if;

  select greatest(
           coalesce((select max(numero) from public.correspondencia where obra_id = o.obra_id and direccion = 'enviada'), 0),
           coalesce((select max(numero) from public.oficios where obra_id = o.obra_id), 0)) + 1
    into v_num;
  v_cod := format('DLV-%s-OF-%s-%s', ob.codigo, lpad(v_num::text, 3, '0'), extract(year from v_hoy)::int);

  insert into public.correspondencia (obra_id, numero, fecha, direccion, de, para, asunto, referencia, resumen,
                                      requiere_respuesta, plazo, estado, ubicacion, creado_por)
  values (o.obra_id, v_num, v_hoy, 'enviada', 'DLV Construcciones',
          trim(concat_ws(' ', nullif(o.destinatario_titulo, ''), o.destinatario_nombre)) ||
            case when o.destinatario_institucion <> '' then ' — ' || o.destinatario_institucion else '' end,
          o.asunto, v_cod, left(regexp_replace(o.cuerpo, '\s+', ' ', 'g'), 400),
          o.requiere_respuesta, case when o.requiere_respuesta then o.plazo_respuesta end,
          case when o.requiere_respuesta then 'pendiente' else 'archivada' end,
          'Plataforma DLV · Oficios (pendiente de firma)', auth.uid())
  returning id into v_corr;

  perform set_config('dlv.oficios', 'on', true);
  update public.oficios set numero = v_num, codigo = v_cod, estado = 'pendiente_firma',
         fecha_emision = v_hoy, emitido_en = now(), correspondencia_id = v_corr
   where id = p_oficio;
  perform set_config('dlv.oficios', 'off', true);
  perform public.oficio_evento(p_oficio, 'Emitido · ' || v_cod);
  return v_cod;
end $$;

-- 6. REGISTRAR FIRMA: la llama el servidor con la sesión del firmante, después de guardar el PDF en R2
create or replace function public.registrar_firma_oficio(p_oficio uuid, p_pdf_key text, p_docx_key text, p_hash text, p_cert text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.oficios%rowtype;
begin
  select * into o from public.oficios where id = p_oficio for update;
  if not found then raise exception 'Oficio no encontrado'; end if;
  if o.estado <> 'pendiente_firma' then raise exception 'El oficio no está pendiente de firma'; end if;
  if o.firmante_id is distinct from auth.uid() then raise exception 'Usted no es el firmante asignado'; end if;
  if p_pdf_key is distinct from format('obras/%s/oficios/%s.pdf', o.obra_id, o.codigo) or p_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Archivo firmado inválido';
  end if;
  perform set_config('dlv.oficios', 'on', true);
  update public.oficios set estado = 'firmado', firmado_en = now(), pdf_key = p_pdf_key,
         docx_key = nullif(p_docx_key, ''), hash_sha256 = p_hash, certificado_info = left(p_cert, 300)
   where id = p_oficio;
  perform set_config('dlv.oficios', 'off', true);
  update public.correspondencia set ubicacion = 'Plataforma DLV · ' || p_pdf_key where id = o.correspondencia_id;
  perform public.oficio_evento(p_oficio, 'Firmado electrónicamente', jsonb_build_object('hash', p_hash, 'certificado', p_cert));
end $$;

-- 7. ANULAR: el número queda registrado como anulado (sin huecos en la secuencia)
create or replace function public.anular_oficio(p_oficio uuid, p_motivo text)
returns void language plpgsql security definer set search_path = public as $$
declare o public.oficios%rowtype;
begin
  select * into o from public.oficios where id = p_oficio for update;
  if not found then raise exception 'Oficio no encontrado'; end if;
  if o.estado = 'borrador' then raise exception 'Un borrador se elimina, no se anula'; end if;
  if o.estado = 'anulado' then raise exception 'El oficio ya está anulado'; end if;
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Indique el motivo de la anulación'; end if;
  if not (public.es_admin() or (o.estado = 'pendiente_firma' and o.autor_id = auth.uid())) then
    raise exception 'Solo un administrador puede anular un oficio firmado';
  end if;
  perform set_config('dlv.oficios', 'on', true);
  update public.oficios set estado = 'anulado', motivo_anulacion = trim(p_motivo) where id = p_oficio;
  perform set_config('dlv.oficios', 'off', true);
  update public.correspondencia set asunto = 'ANULADO · ' || asunto, estado = 'archivada', requiere_respuesta = false
   where id = o.correspondencia_id and asunto not like 'ANULADO · %';
  perform public.oficio_evento(p_oficio, 'Anulado', jsonb_build_object('motivo', p_motivo));
end $$;

-- 8. VERIFICACIÓN PÚBLICA (destino del QR): solo datos básicos de oficios emitidos
create or replace function public.verificar_oficio(p_token text)
returns table (codigo text, estado text, asunto text, destinatario text, obra text, fecha_emision date,
               firmado_en timestamptz, firmante text, firmante_cargo text, certificado text, hash_sha256 text,
               motivo_anulacion text, pdf_key text)
language sql stable security definer set search_path = public as $$
  select o.codigo, o.estado, o.asunto,
         trim(concat_ws(' ', nullif(o.destinatario_titulo, ''), o.destinatario_nombre)) ||
           case when o.destinatario_institucion <> '' then ' — ' || o.destinatario_institucion else '' end,
         ob.nombre, o.fecha_emision, o.firmado_en, o.firmante_nombre, o.firmante_cargo, o.certificado_info,
         o.hash_sha256, o.motivo_anulacion, case when o.estado = 'firmado' then o.pdf_key end
    from public.oficios o join public.obras ob on ob.id = o.obra_id
   where o.token_verificacion = p_token and o.estado <> 'borrador' and p_token ~ '^[0-9a-f]{32}$';
$$;
grant execute on function public.verificar_oficio(text) to anon, authenticated;

-- 9. Seguridad (RLS)
alter table public.oficios        enable row level security;
alter table public.oficio_eventos enable row level security;

drop policy if exists oficios_ver on public.oficios;
create policy oficios_ver on public.oficios for select to authenticated
  using ((public.es_admin() or public.es_miembro(obra_id))
         and (estado <> 'borrador' or autor_id = auth.uid() or public.es_admin()));
drop policy if exists oficios_crear on public.oficios;
create policy oficios_crear on public.oficios for insert to authenticated
  with check (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists oficios_editar on public.oficios;
create policy oficios_editar on public.oficios for update to authenticated
  using (estado = 'borrador' and (autor_id = auth.uid() or public.es_admin()))
  with check (estado = 'borrador');
drop policy if exists oficios_borrar on public.oficios;
create policy oficios_borrar on public.oficios for delete to authenticated
  using (estado = 'borrador' and (autor_id = auth.uid() or public.es_admin()));

drop policy if exists oficio_eventos_ver on public.oficio_eventos;
create policy oficio_eventos_ver on public.oficio_eventos for select to authenticated
  using (exists (select 1 from public.oficios o where o.id = oficio_id));
revoke insert, update, delete on public.oficio_eventos from anon, authenticated;
revoke all on public.oficios from anon;

-- 10. Activa el programa en el menú del portal
do $$
begin
  if to_regclass('public.programas') is not null then
    insert into public.programas (nombre, descripcion, url, categoria, icono, estado, orden)
    select 'Oficios', 'Oficios numerados por obra con la plantilla DLV, redacción con Claude, firma electrónica y verificación por QR.',
           '/oficios', 'Obra', 'reporte', 'beta', 35
     where not exists (select 1 from public.programas where nombre = 'Oficios');
  end if;
end $$;

-- Para habilitar a alguien como firmante (o desde Oficios → Configuración):
--   update public.perfiles set puede_firmar = true, titulo = 'Ing.', cargo = 'Gerente de Proyectos'
--    where email = 'su-correo@dominio.com';


-- ===================== avisos.sql =====================
-- =====================================================================
-- DLV Plataforma — Avisos en el celular (notificaciones push de la app instalada)
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (después de compras.sql y oficios.sql; se puede ejecutar más de una vez)
--
-- Cómo funciona: cada celular que activa los avisos guarda aquí su suscripción.
-- Los disparadores de abajo crean un aviso para quien corresponde; justo después,
-- la misma pantalla de quien hizo el cambio pide al servidor (/api/push) que los envíe.
-- =====================================================================

create table if not exists public.push_suscripciones (
  id        uuid primary key default gen_random_uuid(),
  user_id   uuid not null default auth.uid() references public.perfiles(id) on delete cascade,
  endpoint  text not null unique,
  p256dh    text not null,
  auth      text not null,
  agente    text,
  creado    timestamptz not null default now()
);
create index if not exists push_suscripciones_user on public.push_suscripciones (user_id);
alter table public.push_suscripciones enable row level security;
drop policy if exists push_propias on public.push_suscripciones;
create policy push_propias on public.push_suscripciones for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create table if not exists public.avisos (
  id          bigserial primary key,
  user_id     uuid not null references public.perfiles(id) on delete cascade,   -- quien lo recibe
  titulo      text not null,
  cuerpo      text not null default '',
  url         text not null default '/',
  creado_por  uuid default auth.uid(),
  enviado     boolean not null default false,
  creado      timestamptz not null default now()
);
create index if not exists avisos_pendientes on public.avisos (creado_por, enviado, creado);
alter table public.avisos enable row level security;
drop policy if exists avisos_propios on public.avisos;
create policy avisos_propios on public.avisos for select using (user_id = auth.uid());

-- Crea un aviso para cada destinatario (nunca para quien hizo el cambio)
create or replace function public.avisar(p_usuarios uuid[], p_titulo text, p_cuerpo text, p_url text)
returns void language sql security definer set search_path = public as $$
  insert into public.avisos (user_id, titulo, cuerpo, url, creado_por)
  select distinct u, left(p_titulo, 120), left(coalesce(p_cuerpo, ''), 240), p_url, auth.uid()
  from unnest(p_usuarios) u
  where u is not null and u is distinct from auth.uid();
$$;

-- 1. Pedido de obra nuevo → administradores
create or replace function public.aviso_pedido() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_obra text;
begin
  if new.tipo = 'directo' and new.etapa = 'pedido' then
    select nombre into v_obra from public.obras where id = new.obra_id;
    perform public.avisar(array(select id from public.perfiles where rol = 'admin'),
      case when new.urgente then 'Pedido URGENTE por aprobar' else 'Pedido por aprobar' end,
      coalesce(v_obra, '') || ' · ' || coalesce(new.titulo, ''), '/compras');
  end if;
  return new;
end $$;
drop trigger if exists aviso_pedido on public.compras_requerimientos;
create trigger aviso_pedido after insert on public.compras_requerimientos
  for each row execute function public.aviso_pedido();

-- 2. Orden de compra emitida → residentes de la obra (para que la reciban)
create or replace function public.aviso_orden() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_obra text;
begin
  if new.estado = 'emitida' and (tg_op = 'INSERT' or old.estado is distinct from 'emitida') then
    select nombre into v_obra from public.obras where id = new.obra_id;
    perform public.avisar(array(select user_id from public.obra_miembros where obra_id = new.obra_id),
      'Orden emitida: ' || coalesce(new.numero, ''), coalesce(v_obra, '') || ' · por recibir en obra', '/compras');
  end if;
  return new;
end $$;
drop trigger if exists aviso_orden on public.compras_ordenes;
create trigger aviso_orden after insert or update of estado on public.compras_ordenes
  for each row execute function public.aviso_orden();

-- 3. Oficio emitido → quien debe firmarlo
create or replace function public.aviso_oficio() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_obra text;
begin
  if new.estado = 'pendiente_firma' and old.estado is distinct from 'pendiente_firma' then
    select nombre into v_obra from public.obras where id = new.obra_id;
    perform public.avisar(array[new.firmante_id], 'Oficio por firmar: ' || coalesce(new.codigo, ''),
      coalesce(v_obra, '') || ' · ' || coalesce(new.asunto, ''), '/oficios');
  end if;
  return new;
end $$;
do $$ begin
  if to_regclass('public.oficios') is not null then
    execute 'drop trigger if exists aviso_oficio on public.oficios';
    execute 'create trigger aviso_oficio after update of estado on public.oficios for each row execute function public.aviso_oficio()';
  end if;
end $$;

-- El servidor pide, con la sesión de quien hizo el cambio, los avisos que ese usuario generó
-- y aún no salieron, junto con los celulares de cada destinatario. Quedan marcados como enviados.
create or replace function public.push_pendientes()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if auth.uid() is null then return '[]'::jsonb; end if;
  with tomados as (
    update public.avisos set enviado = true
    where creado_por = auth.uid() and not enviado and creado > now() - interval '2 hours'
    returning id, user_id, titulo, cuerpo, url
  )
  select coalesce(jsonb_agg(jsonb_build_object('titulo', t.titulo, 'cuerpo', t.cuerpo, 'url', t.url,
           'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
    into r
  from tomados t join public.push_suscripciones s on s.user_id = t.user_id;
  return r;
end $$;
revoke all on function public.push_pendientes() from public, anon;
grant execute on function public.push_pendientes() to authenticated;

-- Borra suscripciones que el servicio de avisos del celular ya no reconoce (app desinstalada, permiso quitado)
create or replace function public.push_quitar(p_endpoints text[])
returns void language sql security definer set search_path = public as $$
  delete from public.push_suscripciones where endpoint = any(p_endpoints)
    and exists (select 1 from public.avisos a where a.creado_por = auth.uid() and a.creado > now() - interval '2 hours');
$$;
revoke all on function public.push_quitar(text[]) from public, anon;
grant execute on function public.push_quitar(text[]) to authenticated;

revoke all on function public.avisar(uuid[], text, text, text) from public, anon, authenticated;

-- >>>>>>>>>>>>>>>>>>>> armado.sql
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


-- >>>>>>>>>>>>>>>>>>>> hormigon.sql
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

-- =====================================================================
-- DLV Plataforma — Control de hormigón: borrar y corregir fundidas solo el administrador, con motivo y respaldo
-- Ejecutar después de hormigon.sql (se puede ejecutar más de una vez sin problema)
-- =====================================================================
create table if not exists public.hormigon_borrados (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references public.obras(id) on delete cascade,
  elemento     text,
  nivel        text,
  componente   text,
  registro     jsonb not null,
  motivo       text not null,
  borrado_por  uuid references public.perfiles(id) on delete set null,
  borrado_nom  text,
  borrado      timestamptz not null default now()
);
create index if not exists hormigon_borrados_obra on public.hormigon_borrados (obra_id, borrado desc);
alter table public.hormigon_borrados enable row level security;
revoke all on public.hormigon_borrados from anon, authenticated;
grant select on public.hormigon_borrados to authenticated;
drop policy if exists hormigon_borrados_ver on public.hormigon_borrados;
create policy hormigon_borrados_ver on public.hormigon_borrados for select to authenticated using (public.es_admin());

-- Sin política de DELETE nadie borra directo: el único camino es hormigon_borrar()
drop policy if exists hormigon_reg_borrar on public.hormigon_registros;
drop policy if exists hormigon_reg_editar on public.hormigon_registros;
create policy hormigon_reg_editar on public.hormigon_registros for update to authenticated
  using (public.es_admin()) with check (public.es_admin());

create or replace function public.hormigon_borrar(p_ids uuid[], p_motivo text)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede borrar registros de hormigón.' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_motivo, ''))) < 5 then
    raise exception 'Escribe el motivo del borrado (mínimo 5 letras).' using errcode = '22023';
  end if;
  with del as (
    delete from public.hormigon_registros where id = any(p_ids) returning *
  )
  insert into public.hormigon_borrados (obra_id, elemento, nivel, componente, registro, motivo, borrado_por, borrado_nom)
  select d.obra_id, i.elemento, i.nivel, i.componente, to_jsonb(d), btrim(p_motivo), auth.uid(),
         (select coalesce(nombre, email) from public.perfiles where id = auth.uid())
  from del d join public.hormigon_items i on i.id = d.item_id;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.hormigon_borrar(uuid[], text) from public, anon;
grant execute on function public.hormigon_borrar(uuid[], text) to authenticated;

-- Los resultados de probetas llegan a los 7 y 28 días: quien registró la fundida puede completarlos una vez;
-- cambiar un resultado ya guardado es solo del administrador.
create or replace function public.hormigon_ensayos(p_ids uuid[], p_fc7 numeric, p_fc28 numeric)
returns setof public.hormigon_registros language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then
    if public.es_externo() or exists (select 1 from public.hormigon_registros r where r.id = any(p_ids)
         and (r.creado_por is distinct from auth.uid() or not public.es_miembro(r.obra_id))) then
      raise exception 'Solo quien registró la fundida o el administrador puede poner los resultados.' using errcode = '42501';
    end if;
    if exists (select 1 from public.hormigon_registros r where r.id = any(p_ids)
         and ((r.fc7 is not null and r.fc7 is distinct from p_fc7) or (r.fc28 is not null and r.fc28 is distinct from p_fc28))) then
      raise exception 'Ese resultado ya está guardado; solo el administrador puede cambiarlo.' using errcode = '42501';
    end if;
  end if;
  return query update public.hormigon_registros set fc7 = p_fc7, fc28 = p_fc28 where id = any(p_ids) returning *;
end $$;
revoke all on function public.hormigon_ensayos(uuid[], numeric, numeric) from public, anon;
grant execute on function public.hormigon_ensayos(uuid[], numeric, numeric) to authenticated;


-- >>>>>>>>>>>>>>>>>>>> planos.sql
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

-- =====================================================================
-- Horarios de trabajo: plantillas que el administrador asigna a cada trabajador.
-- Con horario, las horas se cuentan desde la hora de entrada (llegar antes no suma),
-- el atraso se avisa y lo trabajado después de la salida es hora extra por aprobar.
-- =====================================================================
create table if not exists public.horarios (
  id                 uuid primary key default gen_random_uuid(),
  nombre             text not null,
  dias               jsonb not null default '{}'::jsonb,   -- { "1": { "e": "07:00", "s": "16:00", "alm": 60 }, ... }  1 = lunes … 7 = domingo; día ausente = no laborable
  tolerancia_min     int not null default 5,               -- minutos de gracia antes de contar atraso o salida anticipada
  extra_desde_min    int not null default 30,              -- minutos después de la salida a partir de los cuales hay hora extra
  extra_redondeo_min int not null default 30,              -- la hora extra se redondea hacia abajo a este múltiplo
  creado             timestamptz not null default now()
);
alter table public.horarios enable row level security;
drop policy if exists horarios_ver on public.horarios;
create policy horarios_ver on public.horarios for select to authenticated using (true);
drop policy if exists horarios_admin on public.horarios;
create policy horarios_admin on public.horarios for all to authenticated using (public.es_admin()) with check (public.es_admin());
revoke all on public.horarios from anon;

alter table public.trabajadores add column if not exists horario_id uuid references public.horarios(id) on delete set null;
alter table public.marcaciones  add column if not exists atraso_min int;      -- minutos de atraso de la primera entrada del día (lo pone el servidor)

-- Horas extra aprobadas por día (el sistema las calcula; el residente o el administrador las aprueba)
create table if not exists public.marcacion_extras (
  trabajador_id uuid not null references public.trabajadores(id) on delete cascade,
  fecha         date not null,
  obra_id       uuid not null references public.obras(id) on delete cascade,
  horas         numeric not null check (horas >= 0 and horas <= 16),
  calculadas    numeric,
  aprobado_por  uuid references public.perfiles(id) default auth.uid(),
  aprobado      timestamptz not null default now(),
  primary key (trabajador_id, fecha)
);
alter table public.marcacion_extras enable row level security;
drop policy if exists mextras_todo on public.marcacion_extras;
create policy mextras_todo on public.marcacion_extras for all to authenticated
  using (public.es_admin() or public.es_miembro(obra_id)) with check (public.es_admin() or public.es_miembro(obra_id));
revoke all on public.marcacion_extras from anon;

-- Turnos: horario de un trabajador en una fecha concreta (turnos rotativos). Manda sobre su horario fijo.
-- Se cargan desde Excel en Marcación → Horarios. Un turno es: una plantilla de horario, unas horas escritas, o día libre.
create table if not exists public.turnos (
  trabajador_id uuid not null references public.trabajadores(id) on delete cascade,
  fecha         date not null,
  obra_id       uuid not null references public.obras(id) on delete cascade,
  horario_id    uuid references public.horarios(id) on delete cascade,   -- plantilla que rige ese día
  e             text,                                                    -- o entrada y salida escritas (HH:MM)
  s             text,
  alm           int not null default 0,
  libre         boolean not null default false,                          -- o día libre
  creado_por    uuid references public.perfiles(id) default auth.uid(),
  creado        timestamptz not null default now(),
  primary key (trabajador_id, fecha)
);
create index if not exists turnos_obra_fecha on public.turnos (obra_id, fecha);
alter table public.turnos enable row level security;
drop policy if exists turnos_todo on public.turnos;
create policy turnos_todo on public.turnos for all to authenticated
  using (public.es_admin() or public.es_miembro(obra_id)) with check (public.es_admin() or public.es_miembro(obra_id));
revoke all on public.turnos from anon;


-- ===================== maquinaria.sql =====================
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

-- >>>>>>>>>>>>>>>>>>>> cde.sql (siempre al final)
-- =====================================================================
-- DLV Plataforma — CDE: entorno común de datos por obra
-- (planos vigentes, revisión y aprobación, archivo de contratos y oficios, acceso de proyectistas externos)
-- Pegar TODO este archivo en Supabase > SQL Editor > New query > Run
-- (al final, después de todos los demás; se puede ejecutar más de una vez sin problema)
--
-- Estados de una revisión, según la lógica de la ISO 19650:
--   trabajo      en trabajo: solo la ven su autor y los administradores
--   revision     compartida: espera aprobación, NO es para construir
--   observado    devuelta al autor con observaciones
--   vigente      publicada: la única válida para obra (una por documento)
--   reemplazado  archivada: hubo una posterior
--   retirado     la retiró su autor o la dejó sin efecto una corrección
-- Las tablas son de solo lectura para la app: todo cambio pasa por las funciones cde_… de abajo.
-- =====================================================================

-- 1. Rol "externo": arquitectos y calculistas que solo entran al CDE
alter table public.perfiles drop constraint if exists perfiles_rol_check;
alter table public.perfiles add constraint perfiles_rol_check check (rol in ('admin', 'residente', 'externo'));

create or replace function public.es_externo()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfiles where id = auth.uid() and rol = 'externo');
$$;

-- 2. Tablas
create table if not exists public.cde_accesos (
  obra_id        uuid not null references public.obras(id) on delete cascade,
  user_id        uuid not null references public.perfiles(id) on delete cascade,
  puede_subir    boolean not null default true,
  puede_aprobar  boolean not null default false,
  creado         timestamptz not null default now(),
  primary key (obra_id, user_id)
);

create table if not exists public.cde_documentos (
  id            uuid primary key default gen_random_uuid(),
  obra_id       uuid not null references public.obras(id) on delete restrict,
  codigo        text not null check (codigo ~ '^[A-Z0-9][A-Z0-9._-]{0,59}$'),
  titulo        text not null check (length(trim(titulo)) between 1 and 200),
  clase         text not null default 'plano' check (clase in ('plano', 'tecnico', 'contrato', 'oficio')),
  especialidad  text not null default 'General',
  nivel         text,
  contraparte   text,                                 -- contratos y oficios: con quién
  fecha         date,                                 -- contratos y oficios: fecha del documento
  vence         date,
  reservado     boolean not null default false,       -- solo administradores
  archivado     boolean not null default false,
  creado_por    uuid references public.perfiles(id) on delete set null,
  creado        timestamptz not null default now(),
  actualizado   timestamptz not null default now(),
  unique (obra_id, codigo)
);

create table if not exists public.cde_revisiones (
  id              uuid primary key default gen_random_uuid(),
  documento_id    uuid not null references public.cde_documentos(id) on delete restrict,
  revision        text not null check (revision ~ '^[A-Z0-9][A-Z0-9._-]{0,11}$'),
  estado          text not null check (estado in ('trabajo', 'revision', 'observado', 'vigente', 'reemplazado', 'retirado')),
  cambios         text,
  archivo_key     text not null unique,
  archivo_nombre  text not null,
  archivo_tamano  bigint,
  autor_id        uuid references public.perfiles(id) on delete set null,
  autor           text,
  enviado_en      timestamptz,
  resuelto_por    text,
  resuelto_en     timestamptz,
  comentario      text,
  creado          timestamptz not null default now()
);
create index if not exists cde_revisiones_doc on public.cde_revisiones (documento_id, creado desc);
-- La base impide que un documento tenga dos revisiones vigentes, o dos en aprobación
create unique index if not exists cde_una_vigente  on public.cde_revisiones (documento_id) where estado = 'vigente';
create unique index if not exists cde_una_revision on public.cde_revisiones (documento_id) where estado = 'revision';
create unique index if not exists cde_rev_unica    on public.cde_revisiones (documento_id, revision) where estado <> 'retirado';

create table if not exists public.cde_recibidos (
  revision_id  uuid not null references public.cde_revisiones(id) on delete cascade,
  user_id      uuid not null references public.perfiles(id) on delete cascade,
  nombre       text,
  fecha        timestamptz not null default now(),
  primary key (revision_id, user_id)
);

create table if not exists public.cde_eventos (
  id            bigserial primary key,
  documento_id  uuid not null references public.cde_documentos(id) on delete cascade,
  revision_id   uuid references public.cde_revisiones(id) on delete cascade,
  usuario       text,
  accion        text not null,
  detalle       text,
  creado        timestamptz not null default now()
);
create index if not exists cde_eventos_doc on public.cde_eventos (documento_id, creado desc);

-- 3. Permisos
create or replace function public.cde_ve_doc(p_obra uuid, p_clase text, p_reservado boolean)
returns boolean language sql stable security definer set search_path = public as $$
  select public.es_admin() or (not p_reservado and case when public.es_externo()
    then p_clase in ('plano', 'tecnico') and exists (select 1 from cde_accesos where obra_id = p_obra and user_id = auth.uid())
    else public.es_miembro(p_obra) or exists (select 1 from cde_accesos where obra_id = p_obra and user_id = auth.uid()) end);
$$;
create or replace function public.cde_sube(p_obra uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.es_admin()
    or coalesce((select puede_subir from cde_accesos where obra_id = p_obra and user_id = auth.uid()),
                public.es_miembro(p_obra) and not public.es_externo());
$$;
create or replace function public.cde_aprueba(p_obra uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.es_admin() or (not public.es_externo()
    and exists (select 1 from cde_accesos where obra_id = p_obra and user_id = auth.uid() and puede_aprobar));
$$;

alter table public.cde_accesos    enable row level security;
alter table public.cde_documentos enable row level security;
alter table public.cde_revisiones enable row level security;
alter table public.cde_recibidos  enable row level security;
alter table public.cde_eventos    enable row level security;
revoke all on public.cde_accesos, public.cde_documentos, public.cde_revisiones, public.cde_recibidos, public.cde_eventos from anon, authenticated;
grant select on public.cde_accesos, public.cde_documentos, public.cde_revisiones, public.cde_recibidos, public.cde_eventos to authenticated;

drop policy if exists cde_acc_ver on public.cde_accesos;
create policy cde_acc_ver on public.cde_accesos for select to authenticated using (user_id = auth.uid() or public.es_admin());
drop policy if exists cde_doc_ver on public.cde_documentos;
create policy cde_doc_ver on public.cde_documentos for select to authenticated using (public.cde_ve_doc(obra_id, clase, reservado));
drop policy if exists cde_rev_ver on public.cde_revisiones;
create policy cde_rev_ver on public.cde_revisiones for select to authenticated using (
  exists (select 1 from public.cde_documentos d where d.id = documento_id
          and (estado in ('revision', 'vigente', 'reemplazado') or autor_id = auth.uid() or public.es_admin()
               or (estado = 'observado' and public.cde_aprueba(d.obra_id)))));
drop policy if exists cde_rec_ver on public.cde_recibidos;
create policy cde_rec_ver on public.cde_recibidos for select to authenticated using (
  (user_id = auth.uid() or not public.es_externo()) and exists (select 1 from public.cde_revisiones r where r.id = revision_id));
drop policy if exists cde_eve_ver on public.cde_eventos;
create policy cde_eve_ver on public.cde_eventos for select to authenticated using (
  not public.es_externo() and exists (select 1 from public.cde_documentos d where d.id = documento_id)
  and (revision_id is null or exists (select 1 from public.cde_revisiones r where r.id = revision_id)));

-- 4. Funciones internas (nadie las llama desde la app)
create or replace function public.cde_evento(p_doc uuid, p_rev uuid, p_accion text, p_detalle text)
returns void language sql security definer set search_path = public as $$
  insert into cde_eventos (documento_id, revision_id, usuario, accion, detalle)
  values (p_doc, p_rev, public.nombre_perfil(auth.uid()), p_accion, nullif(trim(p_detalle), ''));
$$;
create or replace function public.cde_doc_editable(p_doc uuid)
returns public.cde_documentos language plpgsql security definer set search_path = public as $$
declare d cde_documentos;
begin
  select * into d from cde_documentos where id = p_doc for update;     -- en fila: dos personas a la vez no chocan
  if d.id is null or not public.cde_ve_doc(d.obra_id, d.clase, d.reservado) then raise exception 'Documento no encontrado'; end if;
  return d;
end $$;
create or replace function public.cde_publicar(d public.cde_documentos, p_rev uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_obra text; v_rev text;
begin
  update cde_revisiones set estado = 'reemplazado' where documento_id = d.id and estado = 'vigente' and id <> p_rev;
  update cde_revisiones set estado = 'vigente', resuelto_por = public.nombre_perfil(auth.uid()), resuelto_en = now()
   where id = p_rev returning revision into v_rev;
  select nombre into v_obra from obras where id = d.obra_id;
  if not d.reservado then
    perform public.avisar(array(
      select m.user_id from obra_miembros m join perfiles p on p.id = m.user_id where m.obra_id = d.obra_id and p.rol <> 'externo'
      union select a.user_id from cde_accesos a join perfiles p on p.id = a.user_id
        where a.obra_id = d.obra_id and (p.rol <> 'externo' or d.clase in ('plano', 'tecnico'))),
      'Vigente: ' || d.codigo || ' rev. ' || v_rev, v_obra || ' · ' || d.titulo, '/cde?doc=' || d.id);
  end if;
end $$;
create or replace function public.cde_avisar_revision(d public.cde_documentos, p_revision text)
returns void language sql security definer set search_path = public as $$
  select public.avisar(array(
      select id from perfiles where rol = 'admin'
      union select user_id from cde_accesos where obra_id = d.obra_id and puede_aprobar and not d.reservado),
    'Por aprobar: ' || d.codigo || ' rev. ' || p_revision,
    (select nombre from obras where id = d.obra_id) || ' · ' || d.titulo, '/cde?doc=' || d.id);
$$;

-- 5. Funciones de la app
-- Obras que el usuario ve en el CDE y qué puede hacer en cada una
create or replace function public.cde_obras()
returns table (id uuid, nombre text, codigo text, puede_subir boolean, puede_aprobar boolean)
language sql stable security definer set search_path = public as $$
  select o.id, o.nombre, o.codigo, public.cde_sube(o.id), public.cde_aprueba(o.id)
    from obras o where o.activa and public.cde_ve_doc(o.id, 'plano', false) order by o.nombre;
$$;

-- Crea (p_id nulo) o corrige los datos de un documento
create or replace function public.cde_guardar(p_id uuid, p_obra uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare d cde_documentos; v_id uuid; v_clase text := coalesce(p->>'clase', 'plano'); v_res boolean := coalesce((p->>'reservado')::boolean, false);
begin
  if v_clase in ('contrato', 'oficio') and public.es_externo() then raise exception 'Solo puedes cargar planos y documentos técnicos'; end if;
  if v_res and not public.es_admin() then raise exception 'Solo un administrador puede marcar un documento como reservado'; end if;
  if p_id is null then
    if not public.cde_sube(p_obra) then raise exception 'No tienes permiso para cargar documentos en esta obra'; end if;
    insert into cde_documentos (obra_id, codigo, titulo, clase, especialidad, nivel, contraparte, fecha, vence, reservado, creado_por)
    values (p_obra, upper(trim(p->>'codigo')), trim(p->>'titulo'), v_clase, coalesce(nullif(trim(p->>'especialidad'), ''), 'General'),
            nullif(trim(p->>'nivel'), ''), nullif(trim(p->>'contraparte'), ''), nullif(p->>'fecha', '')::date, nullif(p->>'vence', '')::date, v_res, auth.uid())
    returning id into v_id;
    perform public.cde_evento(v_id, null, 'creado', null);
    return v_id;
  end if;
  d := public.cde_doc_editable(p_id);
  if not public.es_admin() and (d.creado_por is distinct from auth.uid() or not public.cde_sube(d.obra_id)
     or exists (select 1 from cde_revisiones where documento_id = d.id and estado = 'vigente')) then
    raise exception 'Con una revisión vigente, solo un administrador cambia los datos del documento';
  end if;
  update cde_documentos set codigo = upper(trim(p->>'codigo')), titulo = trim(p->>'titulo'), clase = v_clase,
    especialidad = coalesce(nullif(trim(p->>'especialidad'), ''), 'General'), nivel = nullif(trim(p->>'nivel'), ''),
    contraparte = nullif(trim(p->>'contraparte'), ''), fecha = nullif(p->>'fecha', '')::date, vence = nullif(p->>'vence', '')::date,
    reservado = v_res, actualizado = now() where id = d.id;
  perform public.cde_evento(d.id, null, 'datos cambiados', d.codigo || ' · ' || d.titulo);
  return d.id;
end $$;

-- El servidor pregunta antes de recibir el archivo; devuelve la obra
create or replace function public.cde_puede_cargar(p_doc uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select obra_id from cde_documentos where id = p_doc and not archivado
     and public.cde_ve_doc(obra_id, clase, reservado) and public.cde_sube(obra_id);
$$;

-- Registra una revisión ya subida. p_destino: trabajo | revision | vigente (este último, solo administradores)
create or replace function public.cde_cargar(p_doc uuid, p_revision text, p_cambios text, p_key text, p_nombre text, p_tamano bigint, p_destino text)
returns uuid language plpgsql security definer set search_path = public as $$
declare d cde_documentos; v_id uuid; v_rev text := upper(trim(p_revision));
begin
  d := public.cde_doc_editable(p_doc);
  if d.archivado or not public.cde_sube(d.obra_id) then raise exception 'No tienes permiso para cargar revisiones de este documento'; end if;
  if p_destino is null or p_destino not in ('trabajo', 'revision', 'vigente') then raise exception 'Destino inválido'; end if;
  if p_destino = 'vigente' and not public.es_admin() then raise exception 'Solo un administrador puede publicar sin aprobación'; end if;
  if p_key is null or left(p_key, 78) <> 'cde/' || d.obra_id || '/' || d.id || '/' then raise exception 'Archivo inválido'; end if;
  if exists (select 1 from cde_revisiones where documento_id = d.id and revision = v_rev and estado not in ('retirado', 'observado')) then
    raise exception 'La revisión % de % ya existe', v_rev, d.codigo; end if;
  if p_destino <> 'trabajo' then
    if exists (select 1 from cde_revisiones where documento_id = d.id and estado = 'revision') then
      raise exception '% ya tiene una revisión esperando aprobación', d.codigo; end if;
  end if;
  -- la corrección deja sin efecto lo observado
  update cde_revisiones set estado = 'retirado' where documento_id = d.id and estado = 'observado'
    and (p_destino <> 'trabajo' or revision = v_rev);
  insert into cde_revisiones (documento_id, revision, estado, cambios, archivo_key, archivo_nombre, archivo_tamano, autor_id, autor, enviado_en)
  values (d.id, v_rev, case when p_destino = 'trabajo' then 'trabajo' else 'revision' end, nullif(trim(p_cambios), ''), p_key, left(p_nombre, 200), p_tamano,
          auth.uid(), public.nombre_perfil(auth.uid()), case when p_destino <> 'trabajo' then now() end) returning id into v_id;
  if p_destino = 'vigente' then
    perform public.cde_publicar(d, v_id);
    perform public.cde_evento(d.id, v_id, 'publicado sin revisión previa', 'Rev. ' || v_rev);
  elsif p_destino = 'revision' then
    perform public.cde_evento(d.id, v_id, 'enviado a aprobación', 'Rev. ' || v_rev);
    perform public.cde_avisar_revision(d, v_rev);
  else
    perform public.cde_evento(d.id, v_id, 'cargado en trabajo', 'Rev. ' || v_rev);
  end if;
  return v_id;
end $$;

-- p_accion: enviar | aprobar | observar | retirar
create or replace function public.cde_resolver(p_rev uuid, p_accion text, p_comentario text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r cde_revisiones; d cde_documentos; v_doc uuid; v_com text := nullif(trim(p_comentario), '');
begin
  select documento_id into v_doc from cde_revisiones where id = p_rev;
  d := public.cde_doc_editable(v_doc);
  select * into r from cde_revisiones where id = p_rev;                 -- se lee con el documento ya bloqueado
  if d.archivado then raise exception 'El documento está archivado'; end if;
  if p_accion in ('enviar', 'retirar') then
    if r.autor_id is distinct from auth.uid() and not public.es_admin() then raise exception 'Solo quien cargó la revisión puede hacerlo'; end if;
    if p_accion = 'enviar' then
      if r.estado <> 'trabajo' then raise exception 'Esta revisión ya no está en trabajo'; end if;
      if not public.cde_sube(d.obra_id) then raise exception 'Ya no tienes permiso para enviar revisiones en esta obra'; end if;
      if exists (select 1 from cde_revisiones where documento_id = d.id and estado = 'revision') then raise exception '% ya tiene una revisión esperando aprobación', d.codigo; end if;
      if exists (select 1 from cde_revisiones where documento_id = d.id and estado = 'vigente' and creado > r.creado) then
        raise exception 'Después de esta revisión se publicó otra: carga una nueva'; end if;
      update cde_revisiones set estado = 'retirado' where documento_id = d.id and estado = 'observado';
      update cde_revisiones set estado = 'revision', enviado_en = now() where id = r.id;
      perform public.cde_evento(d.id, r.id, 'enviado a aprobación', 'Rev. ' || r.revision);
      perform public.cde_avisar_revision(d, r.revision);
    else
      if r.estado not in ('trabajo', 'revision', 'observado') then raise exception 'Esta revisión ya no se puede retirar'; end if;
      update cde_revisiones set estado = 'retirado' where id = r.id;
      perform public.cde_evento(d.id, r.id, 'retirado', 'Rev. ' || r.revision);
    end if;
  elsif p_accion in ('aprobar', 'observar') then
    if not public.cde_aprueba(d.obra_id) then raise exception 'No tienes permiso para aprobar en esta obra'; end if;
    if r.estado <> 'revision' then raise exception 'Esta revisión ya fue resuelta'; end if;
    if r.autor_id = auth.uid() and not public.es_admin() then raise exception 'No puedes aprobar una revisión que cargaste tú'; end if;
    if p_accion = 'aprobar' then
      update cde_revisiones set comentario = v_com where id = r.id;
      perform public.cde_publicar(d, r.id);
      perform public.cde_evento(d.id, r.id, 'aprobado', concat_ws(' · ', 'Rev. ' || r.revision, v_com));
      perform public.avisar(array[r.autor_id], 'Aprobado: ' || d.codigo || ' rev. ' || r.revision, d.titulo, '/cde?doc=' || d.id);
    else
      if v_com is null then raise exception 'Escribe qué hay que corregir'; end if;
      update cde_revisiones set estado = 'observado', comentario = v_com, resuelto_por = public.nombre_perfil(auth.uid()), resuelto_en = now() where id = r.id;
      perform public.cde_evento(d.id, r.id, 'observado', 'Rev. ' || r.revision || ' · ' || v_com);
      perform public.avisar(array[r.autor_id], 'Con observaciones: ' || d.codigo || ' rev. ' || r.revision, v_com, '/cde?doc=' || d.id);
    end if;
  else raise exception 'Acción inválida';
  end if;
end $$;

-- Confirma que se recibió la revisión vigente
create or replace function public.cde_recibir(p_rev uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from cde_revisiones r join cde_documentos d on d.id = r.documento_id
                  where r.id = p_rev and r.estado = 'vigente' and public.cde_ve_doc(d.obra_id, d.clase, d.reservado)) then
    raise exception 'Esta revisión ya no es la vigente: actualiza la pantalla'; end if;
  insert into cde_recibidos (revision_id, user_id, nombre) values (p_rev, auth.uid(), public.nombre_perfil(auth.uid())) on conflict do nothing;
end $$;

-- Saca un documento de circulación (o lo devuelve). No se borra nada.
create or replace function public.cde_archivar(p_doc uuid, p_si boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo un administrador puede archivar'; end if;
  update cde_documentos set archivado = p_si, actualizado = now() where id = p_doc;
  perform public.cde_evento(p_doc, null, case when p_si then 'archivado' else 'reactivado' end, null);
end $$;

-- Da o cambia el acceso de una persona a una obra; con p_externo queda limitada al CDE
create or replace function public.cde_dar_acceso(p_obra uuid, p_user uuid, p_externo boolean, p_subir boolean, p_aprobar boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_rol text;
begin
  if not public.es_admin() then raise exception 'Solo un administrador da accesos'; end if;
  select rol into v_rol from perfiles where id = p_user for update;
  if v_rol is null then raise exception 'Usuario no encontrado'; end if;
  if v_rol = 'admin' then raise exception 'Los administradores ya tienen acceso completo'; end if;
  if p_externo and exists (select 1 from obra_miembros where user_id = p_user) then
    raise exception 'Esta persona es del equipo de una obra. Quítala del equipo antes de darle acceso como externo'; end if;
  if v_rol = 'externo' and not p_externo then
    raise exception 'Esta persona es externa. Para pasarla al equipo, cambia su rol en perfiles'; end if;
  if p_externo and p_aprobar then raise exception 'Un externo no puede aprobar'; end if;
  if p_externo then update perfiles set rol = 'externo' where id = p_user; end if;
  insert into cde_accesos (obra_id, user_id, puede_subir, puede_aprobar) values (p_obra, p_user, p_subir, p_aprobar)
  on conflict (obra_id, user_id) do update set puede_subir = excluded.puede_subir, puede_aprobar = excluded.puede_aprobar;
end $$;
create or replace function public.cde_quitar_acceso(p_obra uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.es_admin() then raise exception 'Solo un administrador quita accesos'; end if;
  delete from cde_accesos where obra_id = p_obra and user_id = p_user;       -- sigue siendo externo: no gana acceso a nada
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'cde\_%' or p.proname = 'es_externo') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not in ('cde_evento', 'cde_doc_editable', 'cde_publicar', 'cde_avisar_revision') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

-- 6. Candado para externos: no leen ni escriben NINGUNA otra tabla de la plataforma, aunque su regla diga "todos".
--    Vuelve a ejecutar este archivo cuando agregues tablas nuevas.
do $$
declare t record;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relrowsecurity
            and c.relname not like 'cde\_%' and c.relname not in ('perfiles', 'programas', 'avisos', 'push_suscripciones') loop
    execute format('drop policy if exists solo_equipo on public.%I', t.relname);
    execute format('create policy solo_equipo on public.%I as restrictive for all to public using (not (select public.es_externo())) with check (not (select public.es_externo()))', t.relname);
  end loop;
end $$;
-- las reglas "to public" también se evalúan sin sesión
grant execute on function public.es_externo() to anon;
drop policy if exists solo_equipo on public.programas;
create policy solo_equipo on public.programas as restrictive for all to authenticated
  using (url = '/cde' or not (select public.es_externo())) with check (not (select public.es_externo()));

-- 7. Menú del portal
insert into public.programas (nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
select 'CDE · Planos y documentos', 'Planos vigentes por obra, revisiones con aprobación y archivo de contratos y oficios.', '/cde', 'Obra', 'plano', 'beta', false, 15
where not exists (select 1 from public.programas where url = '/cde');
-- =====================================================================
-- Marcación — mejoras (dic 2026). Pegar en Supabase > SQL Editor después de marcacion.sql.
--  · personal móvil: puede marcar en cualquier obra activa que tenga zona
--  · prueba de vida: la selfie pide girar la cabeza (se activa o apaga por obra)
--  · salida automática: si alguien olvida marcar la salida, el sistema la cierra y la deja por revisar
-- =====================================================================
alter table public.trabajadores add column if not exists movil       boolean not null default false;
alter table public.obras        add column if not exists prueba_vida boolean not null default true;
alter table public.marcaciones  add column if not exists vida        boolean;                       -- null = no se evaluó
alter table public.marcaciones  add column if not exists auto        boolean not null default false; -- salida puesta por el sistema
create index if not exists marcaciones_revisar on public.marcaciones (estado) where estado = 'revisar';


-- =====================================================================
-- Marcación con QR y PIN, sin rostro (ene 2027). Pegar en Supabase > SQL Editor después de marcacion.sql y marcacion_mejoras.sql.
--  · cada obra elige su forma de marcar: 'qr' (QR cambiante en la tablet + PIN de respaldo, sin selfie ni rostro) o 'rostro' (como hasta ahora)
--  · las obras que ya existen siguen igual hasta que el administrador las cambie en Marcación → Zona; las nuevas nacen con 'qr'
-- Se puede ejecutar más de una vez sin problema.
-- =====================================================================
alter table public.obras add column if not exists marca_metodo text check (marca_metodo in ('qr','rostro'));   -- null = como antes (rostro)
alter table public.obras alter column marca_metodo set default 'qr';

-- Marcación hecha escaneando el QR de la obra
alter table public.marcaciones drop constraint if exists marcaciones_modo_check;
alter table public.marcaciones add  constraint marcaciones_modo_check check (modo in ('quiosco','celular','manual','qr'));

-- PIN de cada trabajador. Se guarda cifrado (no se puede volver a ver) y solo lo lee el servidor: no tiene políticas.
create table if not exists public.marcacion_pines (
  trabajador_id   uuid primary key references public.trabajadores(id) on delete cascade,
  hash            text not null,
  intentos        int not null default 0,        -- fallos seguidos
  bloqueado_hasta timestamptz,
  creado_por      uuid references public.perfiles(id),
  creado          timestamptz not null default now()
);
alter table public.marcacion_pines enable row level security;
revoke all on public.marcacion_pines from anon, authenticated;

-- Celular vinculado a cada trabajador: uno solo. Se guarda la huella de la llave, no la llave.
create table if not exists public.marcacion_equipos (
  trabajador_id uuid primary key references public.trabajadores(id) on delete cascade,
  llave_hash    text not null unique,
  vinculado     timestamptz not null default now()
);
alter table public.marcacion_equipos enable row level security;
revoke all on public.marcacion_equipos from anon, authenticated;

-- >>>>>>>>>>>>>>>>>>>> cortes.sql
-- =====================================================================
-- DLV Plataforma — Optimización de cortes de hierro: planes guardados y retazos de obra
-- Se ejecuta después de armado.sql y cde.sql (se puede ejecutar más de una vez)
-- =====================================================================
create table if not exists public.cortes_planes (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  nombre      text not null,
  varillas    int not null default 0,
  kg          numeric not null default 0,
  datos       jsonb not null,                    -- { op, alcance, res: [{ d, … }] }
  cortado     timestamptz,                       -- cuándo se confirmó el corte en taller (actualiza los retazos)
  creado_por  uuid references public.perfiles(id) default auth.uid(),
  creado      timestamptz not null default now()
);
create index if not exists cortes_planes_obra on public.cortes_planes (obra_id, creado desc);

create table if not exists public.cortes_retazos (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  diametro    int not null check (diametro between 4 and 50),
  longitud    numeric not null check (longitud > 0 and longitud <= 18),
  cantidad    int not null check (cantidad >= 0),
  nota        text,
  creado      timestamptz not null default now()
);
create index if not exists cortes_retazos_obra on public.cortes_retazos (obra_id, diametro, longitud);

alter table public.cortes_planes  enable row level security;
alter table public.cortes_retazos enable row level security;

drop policy if exists cortes_planes_ver on public.cortes_planes;
create policy cortes_planes_ver on public.cortes_planes for select to authenticated using (public.es_admin() or public.es_miembro(obra_id));
drop policy if exists cortes_planes_crear on public.cortes_planes;
create policy cortes_planes_crear on public.cortes_planes for insert to authenticated
  with check ((public.es_admin() or public.es_miembro(obra_id)) and creado_por = auth.uid() and cortado is null);
drop policy if exists cortes_planes_borrar on public.cortes_planes;
create policy cortes_planes_borrar on public.cortes_planes for delete to authenticated
  using (public.es_admin() or (creado_por = auth.uid() and public.es_miembro(obra_id) and cortado is null));
drop policy if exists cortes_retazos_todo on public.cortes_retazos;
create policy cortes_retazos_todo on public.cortes_retazos for all to authenticated
  using (public.es_admin() or public.es_miembro(obra_id)) with check (public.es_admin() or public.es_miembro(obra_id));

-- Confirmar el corte: descuenta los retazos usados y guarda los nuevos, todo o nada y una sola vez por plan.
create or replace function public.cortes_confirmar(p_plan uuid)
returns void language plpgsql security definer set search_path = public as $$
declare pl public.cortes_planes; r jsonb; p jsonb; n int;
begin
  select * into pl from cortes_planes where id = p_plan for update;
  if pl.id is null or es_externo() or not (es_admin() or es_miembro(pl.obra_id)) then raise exception 'No tienes acceso a este plan.'; end if;
  if pl.cortado is not null then raise exception 'Este plan ya se registró como cortado.'; end if;
  for r in select * from jsonb_array_elements(pl.datos->'res') loop
    for p in select * from jsonb_array_elements(r->'patrones') loop
      if p->>'retazo' is not null then
        update cortes_retazos set cantidad = cantidad - (p->>'n')::int
          where id = (p->>'retazo')::uuid and obra_id = pl.obra_id and cantidad >= (p->>'n')::int;
        get diagnostics n = row_count;
        if n = 0 then raise exception 'Ya no están disponibles los retazos Ø% de este plan. Vuelve a calcularlo.', r->>'d'; end if;
      end if;
      if (p->>'reutilizable')::boolean then
        update cortes_retazos set cantidad = cantidad + (p->>'n')::int
          where id = (select id from cortes_retazos where obra_id = pl.obra_id and diametro = (r->>'d')::int and longitud = (p->>'sobra')::numeric order by creado limit 1);
        get diagnostics n = row_count;
        if n = 0 then
          insert into cortes_retazos (obra_id, diametro, longitud, cantidad, nota)
          values (pl.obra_id, (r->>'d')::int, (p->>'sobra')::numeric, (p->>'n')::int, 'Plan: ' || pl.nombre);
        end if;
      end if;
    end loop;
  end loop;
  delete from cortes_retazos where obra_id = pl.obra_id and cantidad = 0;
  update cortes_planes set cortado = now() where id = p_plan;
end $$;
revoke all on function public.cortes_confirmar(uuid) from public, anon;
grant execute on function public.cortes_confirmar(uuid) to authenticated;

-- Los proyectistas externos del CDE no entran aquí
do $$ declare t text; begin
  if to_regprocedure('public.es_externo()') is not null then
    foreach t in array array['cortes_planes', 'cortes_retazos'] loop
      execute format('drop policy if exists solo_equipo on public.%I', t);
      execute format('create policy solo_equipo on public.%I as restrictive for all to public using (not (select public.es_externo())) with check (not (select public.es_externo()))', t);
    end loop;
  end if;
  if to_regclass('public.programas') is not null then
    insert into public.programas (nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
    select 'Cortes de hierro', 'Plan de corte de varillas con el menor desperdicio, desde la planilla de armado, usando primero los retazos de obra.', '/cortes', 'Obra', 'presupuesto', 'beta', false, 26
    where not exists (select 1 from public.programas where url = '/cortes');
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> lookahead.sql
-- =====================================================================
-- DLV Plataforma — Lookahead de obra (Last Planner): actividades, restricciones, plan semanal y PPC
-- Se ejecuta después de schema.sql, portal.sql y cde.sql (se puede ejecutar más de una vez)
-- =====================================================================
create table if not exists public.look_actividades (
  id          uuid primary key default gen_random_uuid(),
  obra_id     uuid not null references public.obras(id) on delete cascade,
  nombre      text not null check (length(trim(nombre)) > 0),
  responsable text,
  inicio      date not null,
  fin         date not null,
  hecha       boolean not null default false,
  creado_por  uuid references public.perfiles(id) default auth.uid(),
  creado      timestamptz not null default now(),
  check (fin >= inicio),
  unique (id, obra_id)
);
create index if not exists look_act_obra on public.look_actividades (obra_id, inicio);

create table if not exists public.look_restricciones (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null,
  actividad_id uuid not null,
  texto        text not null check (length(trim(texto)) > 0),
  tipo         text not null,
  responsable  text,
  limite       date,
  liberada     date,                                  -- vacío = pendiente
  creado_por   uuid references public.perfiles(id) default auth.uid(),
  creado       timestamptz not null default now(),
  foreign key (actividad_id, obra_id) references public.look_actividades (id, obra_id) on delete cascade
);
create index if not exists look_res_act on public.look_restricciones (actividad_id);
create index if not exists look_res_obra on public.look_restricciones (obra_id);

-- El nombre y el responsable se copian para que el historial no cambie si luego se edita o borra la actividad
create table if not exists public.look_compromisos (
  id           uuid primary key default gen_random_uuid(),
  obra_id      uuid not null references public.obras(id) on delete cascade,
  actividad_id uuid,
  nombre       text not null,
  responsable  text,
  semana       date not null check (extract(isodow from semana) = 1),
  estado       text not null default 'pend' check (estado in ('pend', 'ok', 'no')),
  causa        text,
  creado_por   uuid references public.perfiles(id) default auth.uid(),
  creado       timestamptz not null default now(),
  unique (actividad_id, semana),
  check (estado <> 'no' or coalesce(causa, '') <> ''),
  foreign key (actividad_id, obra_id) references public.look_actividades (id, obra_id) on delete set null (actividad_id)
);
create index if not exists look_com_obra on public.look_compromisos (obra_id, semana);

-- Regla del sistema: no se compromete una actividad con restricciones sin liberar.
-- La fila de la actividad se bloquea para que nadie agregue una restricción justo en ese momento.
create or replace function public.look_comprometer() returns trigger
language plpgsql set search_path = public as $$
declare a public.look_actividades;
begin
  select * into a from look_actividades where id = new.actividad_id and obra_id = new.obra_id for share;
  if a.id is null then raise exception 'La actividad ya no existe.'; end if;
  if a.hecha then raise exception 'La actividad ya está terminada.'; end if;
  if a.inicio > new.semana + 6 or a.fin < new.semana then raise exception 'La actividad no está programada en esa semana.'; end if;
  if exists (select 1 from look_restricciones where actividad_id = a.id and liberada is null) then
    raise exception 'No se puede comprometer: tiene restricciones sin liberar.';
  end if;
  new.nombre := a.nombre; new.responsable := a.responsable; new.estado := 'pend'; new.causa := null;
  return new;
end $$;
drop trigger if exists look_comprometer on public.look_compromisos;
create trigger look_comprometer before insert on public.look_compromisos for each row execute function public.look_comprometer();

alter table public.look_actividades   enable row level security;
alter table public.look_restricciones enable row level security;
alter table public.look_compromisos   enable row level security;

do $$ declare t text; begin
  foreach t in array array['look_actividades', 'look_restricciones', 'look_compromisos'] loop
    execute format('drop policy if exists %I on public.%I', t || '_ver', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.es_admin() or public.es_miembro(obra_id))', t || '_ver', t);
    execute format('drop policy if exists %I on public.%I', t || '_crear', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.es_admin() or public.es_miembro(obra_id))', t || '_crear', t);
    execute format('drop policy if exists %I on public.%I', t || '_editar', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.es_admin() or public.es_miembro(obra_id)) with check (public.es_admin() or public.es_miembro(obra_id))', t || '_editar', t);
    execute format('drop policy if exists %I on public.%I', t || '_borrar', t);
    -- un compromiso ya cerrado cuenta para el PPC: solo lo borra el administrador
    execute format('create policy %I on public.%I for delete to authenticated using (public.es_admin() or (public.es_miembro(obra_id) %s))', t || '_borrar', t,
      case when t = 'look_compromisos' then 'and estado = ''pend''' else '' end);
    if to_regprocedure('public.es_externo()') is not null then
      execute format('drop policy if exists solo_equipo on public.%I', t);
      execute format('create policy solo_equipo on public.%I as restrictive for all to public using (not (select public.es_externo())) with check (not (select public.es_externo()))', t);
    end if;
  end loop;
  -- En un compromiso solo se cambia el resultado y su causa
  revoke update on public.look_compromisos from anon, authenticated;
  grant update (estado, causa) on public.look_compromisos to authenticated;
  if to_regclass('public.programas') is not null then
    insert into public.programas (nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
    select 'Lookahead', 'Próximas semanas de obra: actividades, restricciones por liberar, plan semanal y PPC con causas.', '/lookahead', 'Obra', 'reporte', 'beta', false, 12
    where not exists (select 1 from public.programas where url = '/lookahead');
  end if;
end $$;

-- >>>>>>>>>>>>>>>>>>>> comparar.sql
-- DLV Plataforma — Comparar planos: solo agrega el programa al menú (no usa tablas propias)
insert into public.programas (nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
select 'Comparar planos', 'Qué cambió entre dos versiones de un plano en PDF: líneas, textos y cotas, con informe.', '/comparar', 'Obra', 'plano', 'beta', false, 16
where not exists (select 1 from public.programas where url = '/comparar');
