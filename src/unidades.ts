// Unidades de medida y conversión a la unidad base del producto.
// El stock se guarda siempre en la unidad base del producto (gr, ml o un); kg y l solo existen como forma de
// escribir cantidades y se convierten antes de guardar. No requiere cambios en la base de datos.

export type UnidadBase = 'gr' | 'ml' | 'un';
type Familia = 'masa' | 'volumen' | 'conteo';

const UNIDADES: Record<string, { familia: Familia; base: UnidadBase; factor: number }> = {
  gr: { familia: 'masa', base: 'gr', factor: 1 },
  g: { familia: 'masa', base: 'gr', factor: 1 },
  kg: { familia: 'masa', base: 'gr', factor: 1000 },
  ml: { familia: 'volumen', base: 'ml', factor: 1 },
  l: { familia: 'volumen', base: 'ml', factor: 1000 },
  lt: { familia: 'volumen', base: 'ml', factor: 1000 },
  un: { familia: 'conteo', base: 'un', factor: 1 },
};

export const UNIDADES_ACEPTADAS = Object.keys(UNIDADES);
// Las columnas de cantidad de la BD (lote, movimiento, merma, producto e ingrediente_receta) son NUMERIC(10,2):
// admitir más decimales haría que Postgres redondeara sin avisar.
export const DECIMALES_MAXIMOS = 2;

export const esUnidadAceptada = (unidad: unknown): unidad is string =>
  typeof unidad === 'string' && Object.prototype.hasOwnProperty.call(UNIDADES, unidad);

// Convierte `cantidad` expresada en `unidad` a la unidad base del producto.
// Devuelve el error si las unidades no son de la misma familia (por ejemplo ml contra gr) o si el resultado
// tiene más decimales de los permitidos.
export const convertirAUnidadProducto = (
  cantidad: number,
  unidad: string,
  unidadProducto: string
): { cantidad: number } | { error: string } => {
  const origen = UNIDADES[unidad];
  const destino = UNIDADES[unidadProducto];
  if (!origen || !destino) return { error: `unidad no reconocida (${origen ? unidadProducto : unidad})` };
  if (origen.familia !== destino.familia) {
    return { error: `la unidad ${unidad} no es compatible con la unidad del insumo (${unidadProducto})` };
  }
  const convertida = (cantidad * origen.factor) / destino.factor;
  const redondeada = Number(convertida.toFixed(DECIMALES_MAXIMOS));
  if (Math.abs(redondeada - convertida) > 1e-9) {
    return { error: `la cantidad admite como máximo ${DECIMALES_MAXIMOS} decimales en ${unidadProducto}` };
  }
  if (redondeada <= 0) return { error: `la cantidad debe ser mayor a 0 en ${unidadProducto}` };
  return { cantidad: redondeada };
};
