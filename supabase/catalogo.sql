-- Catálogo de materiales (clase › subclase › grupo › recurso). Las tablas cat_clase, cat_subclase, cat_grupo y cat_recurso,
-- las columnas recurso y factor de facturas_proveedor_detalle y la función cat_recurso_nuevo se crearon con la migración
-- «catalogo_materiales»; el catálogo (2.315 recursos) se cargó desde el Excel de DLV y no se guarda en el repositorio.
-- Lo que sigue es la migración «catalogo_asignar».

-- Asignar líneas de factura a un material del catálogo (cat_recurso) mediante equivalencias por proveedor
alter table public.material_equivalencias
  add column if not exists recurso text references public.cat_recurso(codigo),
  add column if not exists factor numeric;
comment on column public.material_equivalencias.recurso is 'Material del catálogo al que se asigna lo que coincide con el patrón';
comment on column public.material_equivalencias.factor is 'Cantidad de catálogo por cada unidad facturada (p. ej. kg por varilla); vacío = misma unidad';

create or replace function public.facturas_nombrar(p_clave text default null)
 returns setof text language sql security definer set search_path to 'public'
as $function$
  update facturas_proveedor_detalle d set unidad = x.unidad
  from (select d1.id,
          (select d2.unidad from facturas_proveedor_detalle d2 join facturas_proveedor f2 using (clave_acceso)
            where f2.ruc_emisor = f1.ruc_emisor and d2.unidad is not null and d2.id <> d1.id
              and upper(regexp_replace(trim(d2.descripcion), '\s+', ' ', 'g')) = upper(regexp_replace(trim(d1.descripcion), '\s+', ' ', 'g'))
            order by d2.id desc limit 1) unidad
        from facturas_proveedor_detalle d1 join facturas_proveedor f1 using (clave_acceso)
        where p_clave is not null and d1.clave_acceso = p_clave and d1.unidad is null) x
  where x.id = d.id and x.unidad is not null;
  with s as (
    select d.id, d.clave_acceso, e.mat, e.recurso, e.factor
    from facturas_proveedor_detalle d join facturas_proveedor f using (clave_acceso)
    left join lateral (
      select case when e.material ~ '\\[1-9]'
                then regexp_replace((regexp_match(d.descripcion || ' ' || coalesce(d.codigo,''), '(' || e.patron || ')', 'i'))[1], e.patron, e.material, 'i')
                else e.material end mat, e.recurso, e.factor
         from material_equivalencias e
        where e.activa and (e.ruc_emisor is null or e.ruc_emisor = f.ruc_emisor)
          and (d.descripcion || ' ' || coalesce(d.codigo,'')) ~* e.patron
        order by (e.ruc_emisor is null), length(e.patron) desc, e.creado desc limit 1) e on true
    where p_clave is null or d.clave_acceso = p_clave),
  u as (update facturas_proveedor_detalle d set material = s.mat, recurso = s.recurso, factor = s.factor from s
        where s.id = d.id and (d.material is distinct from s.mat or d.recurso is distinct from s.recurso or d.factor is distinct from s.factor)
        returning s.clave_acceso)
  select distinct clave_acceso from u;
$function$;

-- Precio real de compra por material del catálogo: promedio ponderado, mínimo, máximo y último
create or replace view public.cat_recurso_precios with (security_invoker = true) as
select d.recurso, count(*)::int lineas, count(distinct f.ruc_emisor)::int proveedores,
  round(sum(d.subtotal) / nullif(sum(d.cantidad * coalesce(nullif(d.factor,0),1)),0), 4) precio_prom,
  round(min(d.precio_unitario / coalesce(nullif(d.factor,0),1)), 4) precio_min,
  round(max(d.precio_unitario / coalesce(nullif(d.factor,0),1)), 4) precio_max,
  round((array_agg(d.precio_unitario / coalesce(nullif(d.factor,0),1) order by f.fecha_emision desc, d.id desc))[1], 4) precio_ultimo,
  max(f.fecha_emision) ultima_compra,
  sum(d.cantidad * coalesce(nullif(d.factor,0),1)) cantidad, sum(d.subtotal) subtotal
from facturas_proveedor_detalle d join facturas_proveedor f using (clave_acceso)
where d.recurso is not null and f.estado = 'procesada' and f.cod_doc <> '04' and d.cantidad > 0
group by d.recurso;
grant select on public.cat_recurso_precios to authenticated;

-- Migración «facturas_detalle_codigo_aux»: columnas del RIDE que antes se mezclaban en la descripción
alter table public.facturas_proveedor_detalle
  add column if not exists codigo_aux text,
  add column if not exists detalle text,
  add column if not exists releido_en timestamptz;
-- Migración «facturas_sri_codigo_aux_detalle»: facturas_sri_procesar_una guarda también codigoAuxiliar y detallesAdicionales del XML.
-- Dic 2026: 1.914 líneas cargadas desde el texto del PDF se releyeron por columnas (texto anterior en descripcion_original).
