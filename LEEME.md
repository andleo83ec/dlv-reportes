# DLV Plataforma (Cloudflare Pages)

Plataforma web interna de DLV Construcciones: portal de inicio con el menú de programas, reporte diario de obra (formato DLV-FOR-RDO-01) y visor 3D de avance.

| Dirección | Programa |
|---|---|
| `/` | Portal: menú de programas y estado de los reportes del día |
| `/reportes` | Reporte diario de obra |
| `/visor` | Visor 3D y avance (modelo IFC) |
| `/cde` | CDE: planos vigentes por obra, revisiones con aprobación, archivo de contratos y oficios, acceso de externos |
| `/planillas` | Estado de pago: presupuesto por obra y planillas al mandante con PDF |
| `/subcontratos` | Subcontratos y garantías: contratos, planillas de subcontratistas, pólizas y evaluación |
| `/rdi` | RDI, actas de reunión con seguimiento de acuerdos y registro de correspondencia |
| `/oficios` | Oficios numerados por obra con la plantilla DLV, redacción con Claude, firma electrónica y verificación por QR |
| `/tablero` | Tablero gerencial de todas las obras e informe semanal en PDF |
| `/armado` | Control de armado: acero de refuerzo por elemento, nivel y marca; registro en obra con fotos, comparación con el modelo, Excel e informe PDF |
| `/comparar` | Comparar planos: qué cambió entre dos versiones en PDF (líneas, textos y cotas), con zonas numeradas e informe A3 |
| `/lookahead` | Lookahead: actividades de las próximas semanas, restricciones, plan semanal y PPC con causas; carga desde Excel y PDF de reunión |
| `/cortes` | Cortes de hierro: plan de corte de varillas con el menor desperdicio desde la planilla de armado o una lista, usando primero los retazos; PDF para taller y Excel |
| `/planos` | Planos por elemento: láminas de despiece de cada elemento junto a su avance de armado y de hormigón, con enlaces a los dos controles |
| `/hormigon` | Control de hormigón: metrado por elemento y fundida; volumen colocado vs. teórico, guías, asentamiento, probetas y resistencias a 7/28 días, fotos, Excel e informe PDF |
| `/ciclo` | Inicio y cierre de obra: listas de arranque y cierre, recepción, balance final y encuesta al cliente |
| `/costos` | Control de costos por obra: gastos reales, presupuesto meta, margen a la fecha y proyectado, caja |
| `/personal` | Personal: trabajadores, asistencia diaria, avisos de entrada al IESS y roles de pago |
| `/documentos` | Control de documentos: listado maestro, versiones con archivo, revisiones y acuse de lectura |
| `/compras` | Compras: pedido de obra o cotización, comparativo, orden de pedido, recepción y factura |
| `/facturas` | Facturas SRI: las de proveedores llegan por correo, se validan en el SRI y se asignan a la obra (solo admin) |
| `/propuestas` | Estudio de propuestas: presupuesto de oferta, cotizaciones, efectividad comercial y adjudicación (solo admin) |

| Carpeta | Qué es | Dónde se usa |
|---|---|---|
| `public/` | La app (pantallas, PDF, íconos) | Cloudflare Pages la publica |
| `functions/api/` | Funciones del servidor (configuración, fotos y modelos IFC) | Cloudflare Pages las ejecuta |
| `agente-oficios/` | Agente de firma de oficios (Python + pyHanko) y plantilla Word | En la computadora de cada firmante |
| `worker/` | Servicio **dlv-integraciones**: correo de facturas, consultas al SRI y WhatsApp | Un Worker aparte en Cloudflare (ver más abajo) |
| `supabase/instalar_todo.sql` | **Todo junto, en orden** (base + todos los módulos) | Se pega una sola vez en Supabase → SQL Editor; se puede repetir sin perder datos |
| `supabase/schema.sql` | Tablas, usuarios y permisos | Se pega una vez en Supabase → SQL Editor |
| `supabase/portal.sql` | Menú de programas del portal | Se pega una vez en Supabase → SQL Editor, después de `schema.sql` |
| `supabase/planillas.sql` | Presupuesto (rubros) y planillas del estado de pago | Se pega una vez en Supabase → SQL Editor, después de `schema.sql` |
| `supabase/subcontratos.sql` | Subcontratos, sus planillas y garantías | Se pega una vez en Supabase → SQL Editor, después de `schema.sql` |
| `supabase/rdi.sql` | RDI, actas y correspondencia | Se pega una vez en Supabase → SQL Editor, después de `schema.sql` |
| `supabase/oficios.sql` | Oficios, firma y verificación por QR | Se pega una vez en Supabase → SQL Editor, después de `rdi.sql` |
| `supabase/tablero.sql` | Activa el tablero en el menú (no crea tablas) | Se pega una vez en Supabase → SQL Editor |
| `supabase/propuestas.sql` | Propuestas y cotizaciones (solo administradores) | Se pega una vez en Supabase → SQL Editor, después de `schema.sql` |
| `supabase/ciclo.sql` | Inicio y cierre de obra | Se pega una vez en Supabase → SQL Editor, después de `schema.sql` |
| `supabase/costos.sql` | Control de costos por obra | Se pega una vez en Supabase → SQL Editor, después de `planillas.sql` |
| `supabase/personal.sql` | Personal y roles de pago | Se pega una vez en Supabase → SQL Editor, después de `schema.sql` |
| `supabase/documentos.sql` | Control de documentos | Se pega una vez en Supabase → SQL Editor, después de `schema.sql` |
| `supabase/compras.sql` | Compras | Se pega una vez en Supabase → SQL Editor, después de `costos.sql`. Reemplaza los permisos de `002_compras.sql` del módulo dlv-compras |
| `supabase/integraciones.sql` | Facturas por correo y pedidos por WhatsApp | Se pega una vez en Supabase → SQL Editor, después de `compras.sql` |
| `supabase/avisos.sql` | Avisos en el celular (notificaciones) | Se pega una vez en Supabase → SQL Editor, después de `oficios.sql` |
| `supabase/armado.sql` | Control de armado (base teórica por marca y registros de obra) | Se pega una vez en Supabase → SQL Editor, después de `schema.sql` |
| `supabase/armado_borrado.sql` | Control de armado: borrado solo del administrador, con motivo y respaldo | Después de `armado.sql` |
| `supabase/comparar.sql` | Agrega «Comparar planos» al menú (no crea tablas) | Después de `portal.sql` |
| `supabase/lookahead.sql` | Lookahead (actividades, restricciones y compromisos) | Después de `portal.sql` y `cde.sql` |
| `supabase/cortes.sql` | Cortes de hierro (planes guardados y retazos) | Después de `armado.sql` y `cde.sql` |
| `supabase/armado_formas.sql` | Croquis de doblado por marca (Control de armado y Cortes de hierro) | Después de `armado.sql` |
| `supabase/planos.sql` | Planos por elemento (páginas de láminas en R2 vinculadas a los elementos) | Se pega una vez en Supabase → SQL Editor, después de `schema.sql` |
| `supabase/hormigon.sql` | Control de hormigón (metrado por componente, fundidas y ensayos) | Se pega una vez en Supabase → SQL Editor, después de `schema.sql` |
| `supabase/hormigon_borrado.sql` | Control de hormigón: borrar y editar solo el administrador, con motivo y respaldo | Después de `hormigon.sql` |
| `supabase/cde.sql` | CDE por obra y candado para usuarios externos | Se pega en Supabase → SQL Editor, **al final de todos**; se repite cada vez que se agreguen tablas |
| `supabase/avance_bim.sql` | Tablas del visor 3D (modelos y avance por elemento) | Se pega una vez en Supabase → SQL Editor, después de `schema.sql` |

## Instalar como Worker (recomendado)

Cloudflare ahora crea los proyectos nuevos como Workers. El `wrangler.toml` de la raíz y `plataforma.js` publican la misma plataforma así: Workers & Pages → Create application → **Connect GitHub** → `dlv-reportes` (sin cambiar la carpeta raíz) → Deploy. El bucket `dlv-fotos` debe existir antes. Las variables de Supabase ya están en `wrangler.toml`.

## Configuración en Cloudflare Pages (alternativa)

- Build command: (vacío)
- Build output directory: `public`
- Variables: `SUPABASE_URL`, `SUPABASE_ANON_KEY`
- Vínculo R2: nombre `FOTOS` → bucket `dlv-fotos`

## Hacerte administrador (Supabase → SQL Editor)

```sql
update public.perfiles set rol = 'admin' where email = 'tu-correo@ejemplo.com';
```

La guía completa está en el documento "Guía de instalación DLV Reportes".

## Visor 3D y avance de obra (`/visor.html`)

1. En Supabase → SQL Editor, pega y ejecuta `supabase/avance_bim.sql` (una sola vez).
2. En la app, en la tarjeta de la obra, toca **Visor 3D y avance** y sube el IFC exportado desde ArchiCAD.
   Se guarda comprimido en el mismo bucket R2 (`obras/<obra>/modelos/`), hasta 95 MB.
3. Toca elementos del modelo y registra su estado (no iniciado, en ejecución con %, terminado, observado) con nota y hasta 4 fotos.
4. En el reporte diario, la sección **3D · Avance en el modelo** muestra lo registrado en la fecha del reporte.
   **Pasar al reporte** agrega cada registro como actividad (con m³), sus fotos al panel fotográfico y los observados a novedades.

El avance se guarda por GUID de cada elemento, así que una nueva exportación del mismo proyecto de ArchiCAD conserva lo registrado.

## Agregar un programa al menú

En el portal (`/`), un administrador toca **Administrar** y luego **Agregar programa**:

- **Programa de esta misma plataforma:** su página va en `public/` (por ejemplo `public/hierro.html`) y en el menú se registra con la dirección `/hierro`. Comparte el login y la base de datos.
- **Programa en otro repositorio o servidor** (Vercel, otra app de Cloudflare, una web): se registra con su dirección completa `https://…` y se abre en otra pestaña.
- **Programa en desarrollo:** estado «En desarrollo» y sin dirección; aparece en el menú, atenuado y sin enlace.

Los cambios del menú se ven al instante para todos, sin publicar código. Los programas marcados «Solo administradores» no aparecen a los residentes.

## Estado de pago (`/planillas`)

1. En Supabase → SQL Editor, ejecuta `supabase/planillas.sql` (una sola vez).
2. **Presupuesto:** el admin copia desde Excel las columnas Código · Descripción · Unidad · Cantidad · Precio unitario y las pega. Las filas sin cantidad ni precio quedan como capítulos. Reconoce números con coma decimal (1.234,56) o punto decimal (1,234.56).
3. **Obras adicionales:** se agregan como rubros marcados «Adicional»; suman aparte del contrato.
4. **Planilla:** cantidad del período por rubro; calcula anterior, acumulado, % de avance, amortización del anticipo, fondo de garantía, multas, IVA y líquido a pagar. Avisa si un rubro supera la cantidad contratada.
5. **Estados:** Borrador → Presentada → Aprobada → Pagada. Fuera de borrador las cantidades quedan bloqueadas. Solo el admin aprueba, marca pagada o borra.
6. **PDF** A4 horizontal: carátula con resumen y firmas (DLV, fiscalización, mandante) y detalle por rubro.

## Subcontratos y garantías (`/subcontratos`)

1. En Supabase → SQL Editor, ejecuta `supabase/subcontratos.sql` (activa también el programa en el menú).
2. **Contrato:** datos del subcontratista, alcance, rubros (a mano, pegados desde Excel o traídos del presupuesto de la obra con el precio del subcontratista), condiciones de pago y la revisión antes de firmar (10 puntos).
3. **Planillas del subcontratista:** como el estado de pago, pero además descuenta el fondo de garantía y las retenciones de renta e IVA (DLV como agente de retención). PDF con carátula, balance del contrato, liquidación y firmas.
4. **Garantías y pólizas:** las que entregan los subcontratistas y las que DLV entrega al mandante. Semáforo de vencimiento; las que vencen en 30 días o ya vencieron aparecen como alerta en el portal.
5. **Evaluación al cierre:** calidad, plazos, seguridad, orden y documentación (1 a 5) y si se le volvería a contratar.

Los montos se escriben como en Ecuador: `3.096` es tres mil noventa y seis y `1,75` es uno coma setenta y cinco.

## RDI, actas y correspondencia (`/rdi`)

1. En Supabase → SQL Editor, ejecuta `supabase/rdi.sql` (activa también el programa en el menú).
2. **RDI:** asunto, a quién va dirigido, referencia (plano o eje), consulta, propuesta de DLV, hasta 4 fotos y fecha límite de respuesta. Semáforo: abierto, por vencer, vencido, respondido. Al registrar la respuesta se marca el impacto en costo o plazo. PDF con espacio para la respuesta y firmas.
3. **Actas:** asistentes (se pueden copiar de la última acta), temas tratados y acuerdos con responsable, plazo y estado. El acta muestra los pendientes de actas anteriores. PDF con columna de firma para cada asistente.
4. **Acuerdos:** todos los acuerdos sin cumplir de la obra, ordenados por plazo; se marcan cumplidos con un toque.
5. **Oficios:** registro de correspondencia enviada (OF-001…) y recibida (REC-001…), con plazo cuando espera respuesta y dónde está el original.

El portal avisa cuando hay RDI sin respuesta o acuerdos de actas fuera de plazo.

## Oficios (`/oficios`)

1. En Supabase → SQL Editor, ejecuta `supabase/oficios.sql` (activa también el programa en el menú). Si usas `instalar_todo.sql`, ya está incluido.
2. En Cloudflare → `dlv-plataforma` → Settings → Variables and Secrets agrega el secreto **`ANTHROPIC_API_KEY`** (para redactar con Claude). Opcional: `ANTHROPIC_MODEL` (por defecto `claude-sonnet-5-5`) y `VERIFICACION_PDF_PUBLICO = no` si el QR no debe mostrar el PDF.
3. Un administrador entra a **Oficios → Configuración**: asigna el **código** de la obra (TUR, GSAL…), sube `agente-oficios/plantilla_oficio_dlv.docx` como **plantilla general** y marca quién **puede firmar** (con título y cargo).
4. **Redactar:** cualquier miembro de la obra crea el oficio, escribe la idea y toca **Redactar** (o **Mejorar texto**); revisa el texto y elige quién firma. Los borradores solo los ven su autor y los administradores.
5. **Emitir:** asigna el número siguiente de la obra (`DLV-TUR-OF-014-2026`) sin repetir ni saltar aunque dos personas emitan a la vez. Es el mismo correlativo que la correspondencia enviada de `/rdi`: el oficio aparece allí como **OF-014**. Emitido ya no se edita; si hay un error se **anula** y el número queda registrado.
6. **Firmar:** el firmante ejecuta el agente en su computadora (`agente-oficios/`, ver su README). Llena la plantilla Word, la convierte a PDF, la firma con su certificado `.p12` de Security Data (PAdES con pyHanko) y pone el sello con el **código QR**. El PDF y el Word quedan en R2, en `obras/<obra>/oficios/`. La clave del certificado nunca sale de su computadora.
7. **Desde el visor 3D:** selecciona uno o varios elementos del modelo IFC (columnas, vigas, losas…) y toca **Crear oficio**. El oficio nuevo llega con los elementos vinculados, la referencia al modelo y, si están **observados**, la observación lista para que Claude la redacte. Desde el oficio, **Ver en el modelo 3D** abre el visor con esos elementos seleccionados, y al tocar un elemento en el visor aparecen sus oficios.
8. **Verificar:** el QR abre `/v/<código>`, una página pública con el estado (válido, pendiente o anulado), quién firmó, la fecha y la huella SHA‑256; quien recibió el PDF puede comprobar ahí que no fue alterado.

## Tablero gerencial (`/tablero`)

No tiene datos propios: lee los de los demás programas (si alguno no está activado, esa parte queda en blanco).

- **Todas las obras:** semáforo (al día, atención, en riesgo) con el motivo, y tres barras: tiempo transcurrido del plazo, avance físico (el % del último reporte diario) y avance económico (planillado sobre el contrato). Arriba, el total contratado, planillado y por cobrar.
- **En riesgo** si el plazo venció sin terminar, el atraso pasa de 10 puntos, hay más de 3 días sin reporte, una póliza vencida o RDI sin respuesta fuera de plazo. **Atención** con atraso de 5 a 10 puntos, pólizas por vencer, acuerdos vencidos o incidentes de seguridad.
- **Detalle de la obra:** curva de avance real contra programado lineal, plazo, reportes, estado de pago, subcontratos y pendientes, con acceso directo a cada programa.
- **Informe semanal en PDF:** elige la semana y arma el informe con avance físico y económico, personal y clima por día, actividades sumadas, avance en el modelo 3D, novedades y seguridad, pendientes, 4 fotos y firmas.

Para que la curva y el semáforo sirvan, cada obra necesita su **inicio y plazo** (Editar obra) y el **% de avance físico acumulado** en cada reporte diario.

## Estudio de propuestas (`/propuestas`, solo administradores)

1. En Supabase → SQL Editor, ejecuta `supabase/propuestas.sql` (activa también el programa en el menú, visible solo para administradores).
2. **Propuesta:** proyecto, cliente, fecha límite de entrega (avisa 3 días antes) y plazo de obra.
3. **Presupuesto de costos:** pega desde Excel Código · Descripción · Unidad · Cantidad · Costo unitario. Con indirectos y utilidad calcula el precio unitario de oferta (redondeado a centavos), el total sin IVA y con IVA.
4. **Cotizaciones:** cada cotización va en un grupo (por ejemplo «Hormigón premezclado»); el comparativo marca la más baja y la diferencia de las demás, y se elige una por grupo.
5. **PDF:** presupuesto referencial para el cliente y, en hoja aparte, el cuadro comparativo de uso interno.
6. **Resultado:** presentada, adjudicada, perdida (con quién ganó y por cuánto) o desistida. La efectividad comercial del año se calcula en número y en monto.
7. **Adjudicada:** «Crear la obra con este presupuesto» crea la obra y carga sus rubros a precio de oferta en Estado de pago, listos para planillar.

Todos los PDF reemplazan los símbolos que la fuente del PDF no puede dibujar (signo menos, visto, casillas).

## Inicio y cierre de obra (`/ciclo`)

1. En Supabase → SQL Editor, ejecuta `supabase/ciclo.sql` (activa también el programa en el menú).
2. **Inicio:** fecha de inicio contractual y plazo (los usa el tablero gerencial; solo el admin los cambia), entrega de la obra adjudicada (12 puntos) y análisis previo a la ejecución (12 puntos).
3. **Cierre:** fechas de recepción provisional y definitiva (calcula el plazo real), balance final con Estado de pago y Subcontratos, desmovilización, recepción y entrega al cliente, y certificados municipales y de servicios de Cuenca (Bomberos, Centrosur, ETAPA…).
4. Cada punto cumplido guarda fecha, responsable y dónde está el documento. Algunos muestran lo que la plataforma ya sabe (rubros cargados, pólizas, actas, RDI, subcontratos terminados). Se pueden agregar puntos propios de cada obra.
5. **Encuesta al cliente** (6 criterios de 1 a 5 y si nos recomendaría) y **lecciones aprendidas**.
6. **PDF** del protocolo de inicio o de cierre, con firmas.

## Control de costos por obra (`/costos`)

1. En Supabase → SQL Editor, ejecuta `supabase/costos.sql` (crea gastos y metas, agrega el costo unitario a los rubros y activa el programa en el menú).
2. **Gastos:** facturas, roles, alquileres y caja chica, sin IVA, en cinco categorías (materiales, mano de obra, equipos y transporte, indirectos, otros). Se registran uno a uno o se pegan desde Excel (Fecha · Proveedor · Documento · Descripción · Categoría · Monto); si falta la categoría se deduce del texto. Filtros por categoría, mes y pendientes de pago, y descarga en CSV.
3. **Subcontratos y roles de pago:** no se registran como gasto; se suman solos desde las planillas de subcontratos y los roles de Personal aprobados o pagados.
4. **Presupuesto meta** (solo administradores): lo que se espera gastar por categoría. Se sugiere a partir del costo directo del estudio de propuestas (o venta ÷ 1,298 si no lo hay) y se ajusta a mano.
5. **Resumen** (solo administradores): venta, planillado, costo real, margen a la fecha, costo y margen proyectados al cierre (costo real ÷ avance planillado), meta vs real por categoría con semáforo, gráfico mensual, flujo de caja, gasto por capítulo y principales proveedores. **Informe PDF** con todo el detalle.
6. Los residentes ven y registran los gastos de sus obras, pero no los márgenes; solo editan lo que ellos registraron y solo el administrador borra.
7. Las obras creadas desde una propuesta adjudicada guardan el costo unitario de cada rubro. El tablero gerencial muestra el margen de cada obra y avisa si el costo supera lo planillado o la meta.

## Personal y roles de pago (`/personal`)

1. En Supabase → SQL Editor, ejecuta `supabase/personal.sql` (activa también el programa en el menú).
2. **Trabajadores:** ficha con cédula (valida el dígito verificador), cargo, jornal diario, ingreso, obra, aviso de entrada al IESS y contacto de emergencia. El residente registra al personal de su obra; solo el administrador lo cambia de obra o borra fichas. Al dar de baja recuerda el aviso de salida y el finiquito.
3. **Asistencia diaria** desde el celular: P (jornada), ½ (medio día) o F (falta) y horas extra por trabajador, botón para marcar a todos presentes y resumen de los últimos 7 días.
4. **Roles de pago** por quincena, semana o mes: días y horas extra salen de la asistencia; se agregan bonos, anticipos y descuentos. Calcula aporte personal (9,45 %), patronal (12,15 % = 11,15 % + IECE + SECAP), horas extra con 50 % de recargo y provisiones (décimos, vacaciones y fondos de reserva desde el año). Valores 2026: salario básico USD 482. Los parámetros se pueden cambiar en cada rol.
5. El residente prepara el rol en borrador; el administrador lo aprueba y lo marca como pagado. **PDF** con columna de firma por trabajador.
6. Integraciones: el costo de los roles aprobados pasa a mano de obra en Control de costos y en el tablero; el reporte diario trae la asistencia del día por cargo y horas; el portal avisa de trabajadores sin aviso de entrada al IESS.

## Control de documentos (`/documentos`)

1. En Supabase → SQL Editor, ejecuta `supabase/documentos.sql` (activa también el programa en el menú). Los archivos se guardan en el mismo bucket R2 (`functions/api/documentos.js`): todos los usuarios con sesión los leen; solo el administrador los sube.
2. **Listado maestro** agrupado por tipo (manuales, políticas, procedimientos, instructivos, formatos y registros, documentos externos), con filtros y PDF del listado. Código tipo-área-número (PR-OBR-02, FO-ADM-03…); el programa sugiere el siguiente código libre.
3. Con el listado vacío, el administrador puede **cargar un listado sugerido** con los procesos que ya cubre la plataforma; quedan "en elaboración" para asignar responsable y publicar.
4. **Publicar versión:** número, fecha, qué cambió, elaboró, revisó, aprobó y el archivo. La nueva pasa a vigente y la anterior queda obsoleta en el historial. Cada documento tiene su revisión periódica (12 meses por defecto) con aviso de vencimiento.
5. **Acuse de lectura:** cada persona confirma que leyó la versión vigente; el portal avisa de los documentos nuevos o actualizados en los últimos 30 días que el usuario aún no leyó.

## CDE: planos y documentos por obra (`/cde`)

1. En Supabase → SQL Editor, ejecuta `supabase/cde.sql` **antes** de publicar la pantalla. Los archivos van al mismo bucket R2, en `cde/<obra>/<documento>/`.
2. **Estados** (lógica ISO 19650): en trabajo → por aprobar → vigente → reemplazada. La base impide dos revisiones vigentes del mismo documento. Nada se borra: queda en el historial.
3. **Subir archivos:** varios a la vez. Del nombre `MOMA-EST-012 Rev B Planta nivel 3.pdf` salen el código, la revisión y el título. Si el código ya existe, entra como nueva revisión.
4. **Aprobar:** administradores y las personas del equipo con ese permiso (no aprueban lo que ellas cargaron). El administrador puede publicar sin revisión previa; queda anotado en el historial.
5. **Contratos** entran como reservados: solo los ven los administradores, salvo que se desmarque.
6. **Externos** (arquitectos, calculistas): crea su usuario en Authentication → Users y **enseguida** dale acceso en CDE → Accesos como «Externo». Solo ven planos y documentos técnicos de sus obras; el resto de la plataforma queda cerrado para ellos en la base (regla `solo_equipo`). Mientras no se marque como externo, entra como parte del equipo.
7. **Al agregar tablas nuevas a la plataforma**, vuelve a ejecutar `supabase/cde.sql` para que el candado también las cubra.

## Compras (`/compras`)

1. En Supabase → SQL Editor, ejecuta `supabase/compras.sql` (después de `costos.sql`). Usa las mismas tablas y numeración del módulo **dlv-compras** (SC, PD, OC, GE). **No ejecutes `002_compras.sql` de ese módulo**: abría la tabla de obras y todas las compras a cualquier usuario. Si ya lo ejecutaste, `compras.sql` quita esas políticas y deja los permisos por obra; también cierra a solo administradores las tablas del lector de facturas (`facturas_proveedor`…), que sigue funcionando con su clave de servicio.
2. **Pedido de obra (PD):** el residente pide el material de su obra (ítems a mano o pegados desde Excel). El administrador lo aprueba eligiendo proveedor y precios —con el último precio pagado como referencia— y la orden sale emitida; o lo pasa a cotización, o lo rechaza con motivo.
3. **Cotización (SC):** proveedores invitados (con el texto listo para pedir la proforma por WhatsApp), proformas con precio por ítem, marca, "cumple", plazo y forma de pago; **comparativo** con el menor precio resaltado, adjudicación por ítem o "todo a uno" con justificación obligatoria, y una orden en borrador por proveedor. PDF del comparativo.
4. **Orden de pedido (OC):** se revisa y se emite; PDF con firmas y botón para enviarla por WhatsApp al proveedor. Se puede anular mientras no tenga recepciones.
5. **Recepción (GE):** el residente registra lo recibido y rechazado con la guía de remisión, transportista y placa; acepta entregas parciales y no deja recibir más de lo pendiente. PDF del acta de recepción.
6. **Factura:** el administrador la registra (o la elige entre las que llegaron por correo, si está el lector de facturas) y ve el cruce **pedido / recibido / facturado** sin IVA: cuadra si la diferencia es menor al 1 % (mínimo $1). Al guardarla, el subtotal entra como **gasto** de la obra en Control de costos, y las órdenes emitidas aún sin factura aparecen como **comprometido**.
7. El portal avisa de pedidos por aprobar, órdenes por recibir y entregas atrasadas. Los pedidos por WhatsApp llegan aquí también (ver la sección siguiente).

## Facturas por correo y pedidos por WhatsApp (`/facturas` y Compras → WhatsApp)

Juntan en la plataforma los módulos **dlv-facturas** y **dlv-compras/WhatsApp**. Las pantallas viven en Pages; lo que recibe correos, consulta al SRI cada 15 minutos y atiende a WhatsApp es un Worker aparte (`worker/`), porque Pages no puede recibir correos ni correr tareas programadas.

1. **Base de datos:** ejecuta `supabase/integraciones.sql` (después de `compras.sql`), o vuelve a correr `instalar_todo.sql`, que ya lo incluye. Todas las tablas quedan solo para administradores; el Worker entra con la clave de servicio.
2. **Crear el Worker:** Cloudflare → Workers & Pages → Create → *Import a repository* → `dlv-reportes`, con **Root directory = `worker`**. El `wrangler.toml` ya trae el nombre (`dlv-integraciones`), la tarea cada 15 minutos, el bucket `dlv-fotos` y Workers AI (para las notas de voz).
3. **Variables** (Settings → Variables): revisa en `wrangler.toml` `SUPABASE_URL`, `RUC_EMPRESA` (RUC de DLV; varios separados por coma), `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_NUMERO` y `APP_URL`. **Secretos:** `SUPABASE_SERVICE_KEY` (obligatorio), `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` (una frase que tú inventas) y, opcional, `ANTHROPIC_API_KEY` para leer fotos de listas escritas a mano.
4. **Correo de facturas:** Cloudflare → tu dominio → Email → Email Routing → crea `facturas@tudominio` con acción **Send to a Worker → dlv-integraciones**. Pide a los proveedores que manden ahí el XML/PDF (o reenvía ese correo desde el que ya usan). Cada factura se valida en el SRI; si el SRI no responde, se reintenta sola.
5. **Unir Pages con el Worker:** en el proyecto de Pages → Settings → Bindings → *Service binding* llamado **`INTEGRACIONES`** → `dlv-integraciones`. (Alternativa: variable `INTEGRACIONES_URL` con la dirección `https://dlv-integraciones.<tu-cuenta>.workers.dev`.) Vuelve a desplegar Pages.
6. **WhatsApp (Meta):** en developers.facebook.com → tu app → WhatsApp → Configuration, Webhook = `https://dlv-integraciones.<tu-cuenta>.workers.dev/webhook`, Verify token = el mismo `WHATSAPP_VERIFY_TOKEN`, y suscribe el campo **messages**. Usa un token permanente de usuario del sistema.
7. **En la plataforma:** Compras → pestaña **WhatsApp**: agrega los números autorizados (residentes) y los nombres cortos de cada obra («turi», «casa ejemplo»). Un mensaje como «Pedido Turi / 20 sacos cemento / 2 m3 arena / Urgente», una nota de voz o la foto de una lista crea un **pedido de obra por aprobar**. Al aprobar, pasar a cotización o rechazar, el residente recibe el aviso por WhatsApp (si pasaron más de 24 h desde su último mensaje, Meta no deja escribirle sin plantilla y la plataforma lo indica). También puede consultar «estado» o confirmar «recibido OC-2026-0012» con la foto de la guía.
8. **Facturas SRI** (`/facturas`): las que llegan quedan **por asignar** con la obra sugerida (por proveedor o por las reglas de palabras). Al asignarlas entran como gasto en Control de costos, o se vinculan a una orden de compra abierta; las de oficina se marcan "No es de obra". Las notas de crédito restan. En **Conciliar** se sube el TXT de *Comprobantes recibidos* del SRI para traer las que no llegaron por correo. Una factura asignada aquí no se duplica si luego se registra en la orden de Compras.
9. Si el Worker no está configurado, las pantallas siguen funcionando con lo que ya está en la base y lo indican.

## App en el teléfono y avisos

La plataforma se instala como app: en el iPhone, Safari → **Compartir → Agregar a pantalla de inicio** (en Android, Chrome ofrece **Instalar**). Abre a pantalla completa, con el ícono de DLV, y con mala señal muestra lo último que se cargó (`public/sw.js`); sin conexión no se guardan cambios.

**Avisos (notificaciones):** ejecuta `supabase/avisos.sql`. Cada persona, desde la app instalada, toca la **campana** al pie del menú lateral y acepta el permiso. Avisa de: pedido de obra por aprobar (a los administradores), orden emitida por recibir (a los residentes de la obra) y oficio por firmar (al firmante). Las claves del servicio de avisos se crean solas en R2 (`_sistema/vapid.json`); no hay que configurar nada en Cloudflare. En el iPhone hace falta iOS 16.4 o posterior y abrir la app desde el ícono de la pantalla de inicio.



## Control de armado (`/armado`)

1. En Supabase → SQL Editor, ejecuta `supabase/armado.sql` (crea las tablas y agrega el programa al menú). Si usas `instalar_todo.sql`, ya está incluido.
2. Como administrador, abre **Control de armado**, elige la obra y en **Importar base** sube el Excel de control generado desde el modelo
   (hoja «Control»: ID, Elemento, Eje, Tipo, Nivel, Tramo, Sección, Marca, Tipo pieza, Ø, L teórica, Piezas teóricas, Traslape requerido).
   Se puede volver a importar: las filas con el mismo ID se actualizan y los registros de obra se conservan. Si el Excel ya trae piezas colocadas, se importan como registros.
3. En obra: elige el elemento (por código de eje, ej. CH07-7C), abre el nivel y toca **Registrar** en cada marca: piezas colocadas, longitud y traslape medidos (opcionales), observación y hasta 4 fotos.
   **Registrar nivel completo** marca de una vez todas las marcas pendientes del nivel con las piezas teóricas.
4. La comparación es automática: completo, incompleto, exceso, traslape corto (menor al del cuadro) y longitud distinta (más de 2 %).
   **Resumen** muestra el avance por tipo y la matriz elemento × nivel en kg. **Excel** exporta la comparación y **Informe PDF** arma el informe con el panel fotográfico y firmas.

## Control de armado: resumen por diámetro

**Resumen → Por diámetro** separa varilla (Ø6 o más) y malla electrosoldada, con subtotales; también sale en el Excel y el informe PDF, y hay filtro por diámetro. «Total varilla» es el número que usa Cortes de hierro.

## Control de armado: borrar registros

Solo el administrador puede borrar (o modificar) un registro guardado: ficha del elemento → **Historial** → **Borrar**, con motivo obligatorio. Si se guardó junto con otros
(nivel completo o registro por marca) se pueden borrar todos a la vez. Lo borrado queda en `armado_borrados` y se ve en **Resumen → Registros borrados**.
La regla está en la base de datos (función `armado_borrar`), no solo en la pantalla.

## Control de armado: registro por marca

En **Control de armado → Marcas** se ve el avance de cada marca (piezas teóricas y colocadas en toda la obra). **Registrar** abre la marca con todas sus ubicaciones
(elemento, nivel y tramo): se marcan las colocadas —o «Marcar pendientes»—, se corrige el número de piezas si hace falta y se registran todas juntas con fecha,
responsable, observación y fotos. Cada ubicación queda con su propio registro, igual que si se hubiera registrado desde la ficha del elemento.

## Control de hormigón: borrar fundidas

Igual que en armado: solo el administrador edita o borra (**Fundidas y ensayos → Borrar**, con motivo). Lo borrado queda en `hormigon_borrados` y se ve en **Fundidas → Registros borrados**.
Quien registró la fundida puede completar los resultados de probetas que falten; cambiar uno ya guardado es solo del administrador.

## Control de hormigón (`/hormigon`)

1. En Supabase → SQL Editor, ejecuta `supabase/hormigon.sql` (crea las tablas y agrega el programa al menú). Si usas `instalar_todo.sql`, ya está incluido.
2. Como administrador, abre **Control de hormigón**, elige la obra y en **Importar base** sube el Excel de control generado desde el metrado del modelo
   (hoja «Control»: ID, Grupo, Elemento, Eje, Tipo, Nivel, Componente, Dimensiones, f'c, Vol. teórico, Cofre, Fundida). Se puede volver a importar: las filas con el mismo ID se actualizan y los registros de obra se conservan.
3. En obra: elige el elemento (Z09-7D, CA1-B(3-4), MU-F(1-2), CH07-7C, LOSA N+4.50…) y toca **Registrar fundida** en cada componente: fecha, volumen de las guías, planta,
   asentamiento, códigos de probetas, observación y hasta 4 fotos. **Registrar fundida del elemento** reparte un volumen total entre los componentes pendientes (p. ej. losa y vigas).
   **Fundida de varios elementos** (en Elementos o con «Registrar» en cada fila de Fundidas) permite marcar varios elementos —p. ej. las columnas de un nivel o un grupo de zapatas— y registrar una sola fundida: el volumen de las guías se reparte en proporción al teórico pendiente de cada componente.
4. Los resultados de las probetas se agregan después con **Resultados de probetas** (7 y 28 días). La pestaña **Ensayos** lista las probetas que ya cumplieron la edad y no tienen resultado.
   En una fundida conjunta el resultado se carga una sola vez y se aplica a todos sus componentes. **Editar** corrige fecha, volumen total (se reparte en la misma proporción), guías, planta,
   asentamiento, probetas y observación; **Borrar fundida** elimina la fundida completa y **Quitar este componente** saca uno y reparte su volumen entre los demás.
5. Alertas automáticas: sobreconsumo (más de 5 % sobre el teórico), f'c a 7 días menor al 65 % de f'c, f'c a 28 días menor a f'c y fundida sin probetas.
   **Fundidas** muestra el avance por fundida y por grupo. **Excel** exporta el control y **Informe PDF** arma el informe con panel fotográfico y firmas.

## Planos por elemento (`/planos`)

1. En Supabase → SQL Editor, ejecuta `supabase/planos.sql` (o `instalar_todo.sql`).
2. Como administrador, en **Cargar láminas** sube el PDF de láminas (por ejemplo `ARCUS_Laminas_Acero_Total.pdf`). Cada página se convierte en imagen (R2) y se guarda
   con su título y su texto. Volver a subir un PDF con el mismo nombre reemplaza sus páginas.
3. Cada elemento de los controles de armado y de hormigón muestra sus láminas: las que contienen su código (Z09-7D, CA1-B(3-4), MU-F(1-2)…), las de su tipo de columna
   (CH07), las de su nivel de losa (N+4.50), la planta de cimentación y el catálogo de muros. La ficha junta el plano con el avance de armado por nivel y el de hormigón
   por componente, con botones para abrir cada control. Desde las fichas de armado y de hormigón, **Plano y …** abre el mismo elemento aquí.


## Marcación de asistencia (`/marcacion` y `/marcar`)

Cada trabajador marca su entrada y su salida con una selfie. Hay dos formas, y las dos llegan al mismo panel:

- **Quiosco:** un teléfono o tablet fijo en la obra. El trabajador toca su nombre y se toma la selfie.
- **Enlace personal:** para quien no pasa por el quiosco. Marca desde su celular y queda registrada su ubicación.

La hora la pone el servidor, no el teléfono. Nadie necesita usuario ni contraseña para marcar: el permiso es el enlace.

1. En Supabase → SQL Editor, ejecuta `supabase/marcacion.sql` (después de `personal.sql`). Agrega el programa al menú.
2. En Cloudflare → `dlv-plataforma` → Settings → Variables and Secrets, agrega el secreto **`SUPABASE_SERVICE_KEY`** (Supabase → Project Settings → API → `service_role`). Sin este secreto la pantalla de marcar avisa que falta.
3. En **Marcación → Zona y quiosco** (administrador): escribe las coordenadas del centro de la obra y el radio, o párate en la obra y usa «Usar mi ubicación actual». Crea el enlace del quiosco y ábrelo en el equipo que se queda en la obra.
4. En **Marcación → Enlaces y rostros**: crea el enlace de cada trabajador que marcará desde su celular y envíalo por WhatsApp (usa el teléfono de su ficha). «Renovar» anula el enlace anterior, por ejemplo si cambió de teléfono.
5. **Día:** entradas, salidas, horas y selfies de cada trabajador. Quedan **por revisar** las marcaciones fuera de la zona, sin ubicación, sin cara visible o con un rostro que no coincide; el residente las aprueba o las anula. «Agregar a mano» corrige un olvido y queda identificada como manual.
6. **Pasar a asistencia** llena la asistencia diaria de Personal: presente con 6 horas o más, medio día entre 2 y 6. No cambia a quien ya tenga asistencia tomada ni toca las horas extra. Desde ahí sigue igual el rol de pagos.

**Comparación de rostro (opcional).** Sin configurar nada más, la selfie se guarda como evidencia y no se compara. Para compararla automáticamente hay que publicar el servicio de la carpeta `servicio-rostros/` (pasos en su `README.md`) y agregar en Cloudflare los secretos **`ROSTROS_URL`** y **`ROSTROS_CLAVE`**. Después, en «Enlaces y rostros», se toma la foto de registro de cada trabajador.

Notas:

- **Zona:** se marca fuera de zona cuando la distancia supera el radio más la imprecisión del GPS (hasta 50 m). Una marcación fuera de zona no se bloquea: se guarda y queda por revisar.
- **Datos personales:** la foto, la ubicación y el rostro son datos personales; el rostro es un dato biométrico. Conviene que cada trabajador firme un consentimiento antes de registrar su rostro. «Borrar rostro» elimina la foto de registro y su vector.
- **Sin señal:** la marcación se guarda en el teléfono (selfie, hora y ubicación) y se envía sola al volver la conexión. Queda con la hora del teléfono, señalada como «Sin señal» y por revisar. El teléfono debe haber abierto el enlace con internet al menos una vez.
- Pruebas del servidor: `node --test pruebas/marcar.test.mjs`.

### QR y PIN, sin rostro

Cada obra elige su forma de marcar en **Marcación → Zona → Forma de marcar**. Con **QR y PIN** no se toma foto, no se compara el rostro y solo el personal móvil usa GPS.

1. En Supabase → SQL Editor, ejecuta `supabase/marcacion_qr.sql` **antes** de publicar esta versión. Las obras que ya existen siguen con selfie hasta que las cambies; las nuevas nacen con QR.
2. En **Zona**, elige «QR y PIN», guarda y crea el enlace del quiosco si no existe. Ábrelo en la tablet: muestra el código.
3. En **Enlaces**, crea los PIN y entrégalos (se ven una sola vez).
4. La primera vez, el trabajador escanea el código con la cámara y escribe su cédula y su PIN. Después solo escanea y toca «Marcar».

Reglas:

- El código cambia cada 30 segundos; al abrirlo hay 5 minutos para marcar. La hora la pone el servidor.
- Un celular por trabajador y un trabajador por celular. Si cambia de teléfono o borra los datos del navegador: «Liberar celular». Si desde un celular vinculado se intenta vincular a otro trabajador, se bloquea y llega un aviso.
- Cinco PIN equivocados seguidos bloquean 15 minutos.
- Si la tablet se queda sin internet, el código dura hasta 10 minutos más y el PIN sigue funcionando: la marcación se guarda en la tablet, se envía al volver la señal y queda por revisar.
- Lo que no evita: que alguien entregue su celular o su PIN a un compañero. El residente debe comparar la lista del día con quien está en obra.
- Los PIN y los celulares dependen de `SUPABASE_SERVICE_KEY` (o de `MARCA_SECRETO`, si se define en Cloudflare). Si esa clave cambia, hay que crear PIN nuevos y volver a vincular los celulares.

Pruebas: `node --test pruebas/`.

### Horarios, atrasos y horas extra

En **Marcación → Horarios** el administrador crea plantillas de horario (días laborables, entrada, salida y minutos de almuerzo por día) y se las asigna a cada trabajador, uno por uno o a toda la obra. Cambiar una plantilla actualiza a todos los que la tienen.

Con horario asignado, el panel del día cuenta así:

- **Horas normales:** desde la hora de entrada del horario hasta la de salida. Llegar antes no suma (entrada a las 7:00, llega 6:44: cuenta desde las 7:00). El almuerzo se descuenta cuando se trabajan más de 5 horas.
- **Atraso:** si la primera entrada pasa la tolerancia (5 minutos por defecto), queda marcado en rojo y llega una notificación a los administradores y a los residentes de la obra que tengan los avisos activados.
- **Salida anticipada:** se muestra cuando sale antes de la hora, pasada la tolerancia.
- **Hora extra:** lo trabajado después de la hora de salida, a partir del mínimo configurado (30 minutos) y redondeado hacia abajo en tramos (30 minutos). Queda **por aprobar**: el residente o el administrador puede cambiar las horas antes de aprobarlas. En un día no laborable, todo lo trabajado es hora extra por aprobar.
- **Pasar a asistencia:** presente si cumplió el 75 % de la jornada, medio día entre el 30 % y el 75 %, y pasa las horas extra aprobadas al rol de pagos. Los días no laborables no se pasan.

**Cargar desde Excel.** En Horarios, «Descargar plantilla» entrega un archivo con los trabajadores de la obra y los días del mes elegido en la pestaña Día. Tiene dos hojas:

- **Trabajadores:** Cédula, Nombres, Cargo, Teléfono, Obra, Horario y Jornal. Si la cédula ya existe se actualizan sus datos; si no, se crea el trabajador (necesita Nombres y Obra). Las celdas vacías no cambian nada.
- **Turnos:** una fila por trabajador y una columna por fecha, para turnos que cambian de un día a otro. En cada celda va el nombre de un horario, unas horas como `07:00-16:00` (o `07:00-16:00/60` con el almuerzo), `Libre`, o `Fijo` para volver al horario fijo. El turno de una fecha manda sobre el horario fijo.

Al subir el archivo se muestra qué se va a crear, actualizar y qué filas tienen problemas; nada se guarda hasta confirmar. Los turnos no cruzan la medianoche: la salida debe ser el mismo día que la entrada.

Sin horario asignado se cuentan las horas entre entrada y salida, como antes. La tolerancia, el mínimo y el tramo de hora extra se configuran en cada plantilla.

### Reportes por semana y por mes

En **Marcación → Reportes** se elige el tipo, el período (semana o mes) y, si se quiere, un solo trabajador. Cada reporte se descarga en PDF y en Excel.

- **General:** todo lo marcado. Resumen por trabajador (días trabajados, faltas, atrasos, horas normales, horas extra aprobadas y total) y el detalle día por día con entrada, salida y observaciones.
- **Jornada ordinaria:** solo los días laborables del horario de cada trabajador y las horas dentro de ese horario. No incluye horas extra ni días no laborables trabajados, aunque los haya. En PDF sale una hoja por trabajador, con espacio para firmas. Quien no tiene horario asignado no sale, porque no se sabe cuáles son sus días laborables.

No cuentan como falta los días futuros, los anteriores a la primera marcación de la obra, ni los que están fuera de las fechas de ingreso y salida del trabajador.

### App Android «Marcar DLV» (`app-marcar/`)

Es la misma pantalla `/marcar` dentro de una app. Los cambios de esa pantalla no necesitan una app nueva. Añade:

- **Cámara en vivo:** la selfie se toma dentro de la app, sin abrir la cámara del teléfono.
- **Fijar esta pantalla** (modo quiosco): la tablet queda en la app y con la pantalla encendida. Android pide confirmar; para soltarla, el gesto habitual de Android (mantener Atrás y Recientes).
- **Ubicación simulada:** si el teléfono usa una app de GPS falso, la marcación queda por revisar.

Instalar:

1. Descarga `MarcarDLV.apk` en GitHub → Releases → «Marcar DLV para Android (última)» y permite instalar desde esa fuente.
2. Abre el enlace personal o de quiosco en Chrome y toca **Abrir en la app Marcar DLV**, o abre la app y pega el enlace.
3. Acepta los permisos de cámara y ubicación.

La app se compila sola en GitHub (Actions → «App Marcar Android») cuando cambia `app-marcar/`.

**Firma:** mientras no exista el secreto `MARCAR_KEYSTORE` en GitHub (Settings → Secrets and variables → Actions), cada compilación lleva una firma distinta y para actualizar hay que desinstalar la app anterior, lo que borra el enlace guardado y las marcaciones sin enviar. El secreto es un almacén de claves de depuración en base64 (`keytool -genkeypair -keystore debug.keystore -storepass android -alias androiddebugkey -keypass android -keyalg RSA -validity 10000`, luego `base64 -w0 debug.keystore`). Para publicar en Play Store hará falta además una compilación de lanzamiento con su propia clave.

## Maquinaria y volquetes (`/maquinaria`)

Para subcontratos de movimiento de tierras. Se configura una vez por subcontrato (Configurar): máquinas ligadas a los rubros por hora del contrato y volquetes con su placa y capacidad. En obra, desde el celular:
- **Viaje de volquete:** foto de la placa → Claude la lee → suma la capacidad del volquete (m³) al rubro elegido (desalojo, subbase…). Sin señal o sin foto: botón **+1 viaje** por placa.
- **Hoja de trabajo:** foto de la hoja firmada del contratista → Claude lee la máquina, las fechas y las horas → se confirman con un toque.
- **Hoja de ruta:** foto de la hoja del volquete → registra los viajes que falten de ese día.

Alertas: viaje repetido (misma placa en menos de 20 min), placa no registrada, m³ distintos a la capacidad, más de 10 h de máquina en un día, horas sin foto de la hoja. En **Planilla** se arma el cuadro del período, se sube la planilla del contratista (PDF o foto) para compararla línea por línea, se genera el PDF de respaldo con membrete y anexo de fotos, y se crea la planilla del subcontrato en borrador. SQL: `supabase/maquinaria.sql`.

## Cortes de hierro (`/cortes`)

1. En **Qué cortar** elige elementos, niveles y diámetros de la planilla (o pega una lista de Excel) y toca **Calcular cortes**.
2. El plan sale en PDF para taller y en Excel. El largo se redondea hacia arriba al centímetro y la malla (menor a Ø6) no se incluye.
3. Guarda el plan y, cuando el taller termine, toca **Registrar como cortado**: descuenta los retazos usados y guarda los nuevos.
4. El motor es propio (`public/cortes-motor.js`); pruebas: `node --test pruebas/cortes-motor.test.mjs`.
5. **Por marcas** permite elegir marcas sueltas (con los mismos filtros de elementos, niveles y diámetros) en vez de toda la planilla.
6. Debajo de cada varilla cortada, en pantalla y en el PDF, van los **doblados** de las piezas que salen de ella; el Excel los trae en la hoja Doblado. Los croquis se cargan en Control de armado → Importar base → **Leer de las láminas** (`public/formas.js` los saca del
   texto de las láminas de Planos por elemento y los comprueba contra la longitud de corte). Línea entrecortada = por confirmar. Bayoneta y escalonada van con línea llena y la nota «Quiebre: doblar en obra».
   Las filas con `croquis.fte = "tekla"` vienen del modelo barra por barra y «Leer de las láminas» no las toca. `prom`: la marca tiene un solo largo promedio (losas) y no se debe cortar con ese dato.

## Lookahead (`/lookahead`)

1. Agrega actividades o carga el cronograma desde Excel (actividad, inicio, fin, responsable).
2. En cada actividad anota sus restricciones y quién las libera. Una actividad con restricciones abiertas no se puede comprometer; la regla también está en la base.
3. En **Plan** compromete la semana y, al cierre, marca cumplida o no cumplida con su causa.
4. **PPC** muestra el cumplimiento por semana, las causas ordenadas y el resultado por responsable. Un compromiso cerrado solo lo borra el administrador.

## Comparar planos (`/comparar`)

1. Elige el PDF anterior y el nuevo, o abre **Ver qué cambió** en una revisión de Planos y documentos.
2. Empareja las láminas por su contenido y alinea cada dibujo con los textos que se repiten, aunque cambien el tamaño de hoja o la escala. En rojo lo que estaba antes, en azul lo nuevo.
3. Los archivos se comparan en el equipo de cada persona; no se suben ni se guardan. Solo PDF. Los planos escaneados se comparan hoja sobre hoja, con menos precisión.
4. El motor es propio (`public/comparar-motor.js`) y usa pdf.js para leer los PDF.
