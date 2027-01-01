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
