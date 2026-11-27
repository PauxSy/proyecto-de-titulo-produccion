import { Pool } from '@neondatabase/serverless';
import fs from 'fs';

// Corrige las recetas para que usen la misma unidad que sus insumos (envases, 'un').
// El inventario (stock, lotes, costos, historial) NO se toca: solo se reescriben filas de ingrediente_receta
// de recetas que todavía no se usaron en comandas. No modifica el esquema.
//
//   node scripts/corregir-recetas-a-envases.mjs            -> SIMULA: muestra antes y después y hace ROLLBACK
//   node scripts/corregir-recetas-a-envases.mjs --aplicar  -> aplica los cambios (COMMIT)
//
// Ejemplo: 80 gr de "Harina 1kg" (insumo en 'un', envase de 1000 gr) pasa a 0.08 un.
//
// OJO: cantidad_requerida es NUMERIC(10,2), así que la menor cantidad posible es 0.01 envase (10 gr de un saco de 1kg).
// Las filas cuyo redondeo se aleja más del 10 % de la cantidad real NO se corrigen solas: se listan para decidir.
// Con --aceptar-redondeo también se corrigen (quedarán con la cantidad redondeada).
const APLICAR = process.argv.includes('--aplicar');
const ACEPTAR_REDONDEO = process.argv.includes('--aceptar-redondeo');
const TOLERANCIA = 0.10;

// Contenido de un envase de cada insumo, en la unidad en que lo piden las recetas
const CONTENIDO = {
  102: { cantidad: 1000, unidad: 'gr' }, // Harina de Trigo Tradicional 1kg
  103: { cantidad: 1000, unidad: 'gr' }, // Harina sin Polvos de Horno 1kg
  104: { cantidad: 1000, unidad: 'gr' }, // Azúcar Granulada 1kg
  105: { cantidad: 500, unidad: 'gr' },  // Azúcar Flor 500g
  107: { cantidad: 250, unidad: 'gr' },  // Polvos de Horno 250g
  113: { cantidad: 1000, unidad: 'gr' }, // Manjar Tradicional Repostero 1kg
  116: { cantidad: 1000, unidad: 'ml' }, // Crema para Batir UHT 1L
  119: { cantidad: 385, unidad: 'ml' },  // Leche Evaporada 385g (equivalencia elegida: 1 lata = 385 ml)
  121: { cantidad: 250, unidad: 'gr' },  // Mantequilla sin Sal 250g
  123: { cantidad: 1000, unidad: 'ml' }, // Aceite Vegetal Maravilla 1L
  125: { cantidad: 100, unidad: 'ml' },  // Esencia de Vainilla 100ml
  166: { cantidad: 100, unidad: 'gr' },  // Canela en Polvo 100g
  184: { cantidad: 750, unidad: 'ml' },  // Pisco Chileno 35° 750ml
  201: { cantidad: 1000, unidad: 'gr' }, // Sal Fina de Mesa 1kg
};
// Huevos de Gallina (Caja 30 un): las recetas cuentan huevos sueltos, el insumo está en cajas
const ID_HUEVOS = 124;
const HUEVOS_POR_CAJA = 30;

const url = fs.readFileSync('.dev.vars', 'utf8').match(/DATABASE_URL=(.+)/)[1].trim();
console.log(`Base de datos: ${new URL(url.replace(/^postgres(ql)?:/, 'http:')).hostname}`);
console.log(APLICAR ? 'MODO: APLICAR (COMMIT)\n' : 'MODO: SIMULACIÓN (ROLLBACK, no cambia nada)\n');

const p = new Pool({ connectionString: url });
const client = await p.connect();
try {
  await client.query('BEGIN');

  const filas = await client.query(`
    SELECT ir.id, r.id AS receta_id, r.nombre_plato, ir.id_producto, pr.nombre AS insumo,
           ir.cantidad_requerida, ir.unidad_medida AS unidad_receta, pr.unidad_medida AS unidad_insumo,
           EXISTS (SELECT 1 FROM movimiento m WHERE m.id_receta = r.id) AS usada
    FROM ingrediente_receta ir
    JOIN receta r ON r.id = ir.id_receta
    JOIN producto pr ON pr.id = ir.id_producto
    WHERE (ir.unidad_medida <> pr.unidad_medida) OR (ir.id_producto = $1 AND ir.cantidad_requerida >= 1)
    ORDER BY r.nombre_plato, pr.nombre
  `, [ID_HUEVOS]);

  const cambios = [];
  const sinRegla = [];
  for (const f of filas.rows) {
    if (f.usada) { sinRegla.push({ ...f, motivo: 'la receta ya se usó en comandas' }); continue; }
    const actual = Number(f.cantidad_requerida);
    let nueva;
    if (f.id_producto === ID_HUEVOS) {
      nueva = actual / HUEVOS_POR_CAJA;
    } else if (CONTENIDO[f.id_producto] && CONTENIDO[f.id_producto].unidad === f.unidad_receta && f.unidad_insumo === 'un') {
      nueva = actual / CONTENIDO[f.id_producto].cantidad;
    } else {
      sinRegla.push({ ...f, motivo: 'sin regla de conversión' });
      continue;
    }
    const exacta = nueva;
    nueva = Number(exacta.toFixed(2));
    if (nueva <= 0) { sinRegla.push({ ...f, motivo: `con 2 decimales quedaría en 0 (exacto: ${exacta.toFixed(4)} un)` }); continue; }
    const error = Math.abs(nueva - exacta) / exacta;
    if (error > TOLERANCIA && !ACEPTAR_REDONDEO) {
      sinRegla.push({ ...f, motivo: `redondeo de ${(error * 100).toFixed(0)} % (exacto ${exacta.toFixed(4)} un, quedaría ${nueva} un)` });
      continue;
    }
    cambios.push({ ...f, nueva, error });
  }

  // Respaldo de los valores originales antes de escribir: permite volver atrás aunque la BD no tenga otra copia
  if (APLICAR && cambios.length > 0) {
    const archivo = `scripts/respaldo-ingrediente-receta-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    fs.writeFileSync(archivo, JSON.stringify(cambios.map((c) => ({
      id: c.id, receta: c.nombre_plato, insumo: c.insumo, cantidad_requerida: c.cantidad_requerida, unidad_medida: c.unidad_receta,
    })), null, 2));
    console.log(`Respaldo de los valores originales guardado en ${archivo}\n`);
  }

  for (const c of cambios) {
    await client.query(
      `UPDATE ingrediente_receta SET cantidad_requerida = $2, unidad_medida = 'un' WHERE id = $1`,
      [c.id, c.nueva]
    );
  }

  console.log(`${cambios.length} ingrediente(s) corregidos:`);
  console.table(cambios.map((c) => ({
    receta: c.nombre_plato,
    insumo: c.insumo,
    antes: `${c.cantidad_requerida} ${c.unidad_receta}`,
    despues: `${c.nueva} un`,
    error_redondeo: `${(c.error * 100).toFixed(1)} %`,
  })));

  if (sinRegla.length > 0) {
    console.log('Sin corregir:');
    console.table(sinRegla.map((s) => ({ receta: s.nombre_plato, insumo: s.insumo, motivo: s.motivo })));
  }

  const restantes = await client.query(`
    SELECT r.nombre_plato, pr.nombre AS insumo, ir.unidad_medida AS unidad_receta, pr.unidad_medida AS unidad_insumo
    FROM ingrediente_receta ir JOIN receta r ON r.id = ir.id_receta JOIN producto pr ON pr.id = ir.id_producto
    WHERE ir.unidad_medida <> pr.unidad_medida
  `);
  console.log(`Ingredientes con unidad distinta a la del insumo tras la corrección: ${restantes.rowCount}`);
  if (restantes.rowCount > 0) console.table(restantes.rows);

  if (APLICAR) {
    await client.query('COMMIT');
    console.log(`\nCOMMIT realizado (${cambios.length} cambios).${restantes.rowCount > 0 ? ' Las recetas con ingredientes sin corregir seguirán rechazando comandas.' : ''}`);
  } else {
    await client.query('ROLLBACK');
    console.log('\nROLLBACK: simulación, no se cambió nada.');
  }
} catch (err) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('ERROR:', err.message);
  process.exitCode = 1;
} finally {
  client.release();
  await p.end();
}
