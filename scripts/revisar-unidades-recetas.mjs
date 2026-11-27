import { Pool } from '@neondatabase/serverless';
import fs from 'fs';

// SOLO LECTURA: lista los ingredientes de receta cuya unidad no coincide con la unidad del insumo.
// POST /comandas rechaza (409) las recetas con estos ingredientes porque el stock está en la unidad del insumo.
// No modifica ningún dato ni ninguna tabla.
const url = fs.readFileSync('.dev.vars', 'utf8').match(/DATABASE_URL=(.+)/)[1].trim();
const p = new Pool({ connectionString: url });

try {
  const r = await p.query(`
    SELECT r.id AS receta_id, r.nombre_plato, r.estado AS estado_receta,
           p.nombre AS insumo, ir.cantidad_requerida, ir.unidad_medida AS unidad_receta, p.unidad_medida AS unidad_insumo,
           EXISTS (SELECT 1 FROM movimiento m WHERE m.id_receta = r.id) AS usada_en_comandas
    FROM ingrediente_receta ir
    JOIN receta r ON r.id = ir.id_receta
    JOIN producto p ON p.id = ir.id_producto
    WHERE ir.unidad_medida <> p.unidad_medida
    ORDER BY r.estado, r.nombre_plato, p.nombre
  `);

  if (r.rowCount === 0) {
    console.log('OK - todas las recetas usan la misma unidad que sus insumos.');
  } else {
    console.log(`${r.rowCount} ingrediente(s) con unidad distinta a la del insumo:`);
    console.table(r.rows);
    console.log('Si la receta no se usó en comandas, edítala desde la app (el backend convertirá la unidad).');
    console.log('Si ya se usó, sus ingredientes no se pueden cambiar: crea una receta nueva y desactiva esta.');
  }
} catch (err) {
  console.error('ERROR:', err.message);
  process.exitCode = 1;
} finally {
  await p.end();
}
