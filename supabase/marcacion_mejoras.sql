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
