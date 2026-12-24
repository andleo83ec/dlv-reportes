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
