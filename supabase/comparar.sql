-- DLV Plataforma — Comparar planos: solo agrega el programa al menú (no usa tablas propias)
insert into public.programas (nombre, descripcion, url, categoria, icono, estado, nueva_pestana, orden)
select 'Comparar planos', 'Qué cambió entre dos versiones de un plano en PDF: líneas, textos y cotas, con informe.', '/comparar', 'Obra', 'plano', 'beta', false, 16
where not exists (select 1 from public.programas where url = '/comparar');
