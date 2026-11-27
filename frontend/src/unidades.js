// Unidades de medida en la interfaz. El stock siempre viaja y se guarda en la unidad base del insumo
// (gr, ml o un); kg y l solo sirven para escribir y leer cantidades con comodidad.

const FAMILIAS = {
  gr: { grande: 'kg', factor: 1000, chica: 'g' },
  ml: { grande: 'l', factor: 1000, chica: 'ml' },
}

const numero = (n) => n.toLocaleString('es-CL', { maximumFractionDigits: 3 })

// 800 gr -> "800 g"; 1250 gr -> "1,25 kg"; 1500 ml -> "1,5 l"; 3 un -> "3 un"
export const formatearCantidad = (valor, unidadBase) => {
  const n = Number(valor)
  if (!Number.isFinite(n)) return '—'
  const familia = FAMILIAS[unidadBase]
  if (!familia) return `${numero(n)} ${unidadBase || ''}`.trim()
  if (Math.abs(n) >= familia.factor) return `${numero(n / familia.factor)} ${familia.grande}`
  return `${numero(n)} ${familia.chica}`
}

// Cuánto trae un envase, leído del nombre del insumo: "Harina 1kg" -> 1000 gr, "Aceite 1L" -> 1000 ml,
// "Pisco 750ml" -> 750 ml, "Huevos (Caja 30 un)" -> 30 un. Devuelve null si el nombre no lo indica.
// La BD no guarda el contenido del envase, así que se toma del nombre (se usa el último número con unidad).
const UNIDADES_EN_NOMBRE = {
  kg: { unidad: 'gr', factor: 1000 }, g: { unidad: 'gr', factor: 1 }, gr: { unidad: 'gr', factor: 1 },
  l: { unidad: 'ml', factor: 1000 }, lt: { unidad: 'ml', factor: 1000 }, ml: { unidad: 'ml', factor: 1 },
  un: { unidad: 'un', factor: 1 },
}
// Insumos cuyo contenido se mide en otra unidad que la del envase (acordado con la usuaria)
const EXCEPCIONES_UNIDAD = [{ patron: /leche evaporada/i, unidad: 'ml' }]

export const contenidoPorEnvase = (nombreProducto) => {
  const coincidencias = [...String(nombreProducto || '').matchAll(/(\d+(?:[.,]\d+)?)\s*(kg|gr|g|lt|ml|l|un)\b/gi)]
  const ultima = coincidencias[coincidencias.length - 1]
  if (!ultima) return null
  const medida = UNIDADES_EN_NOMBRE[ultima[2].toLowerCase()]
  const cantidad = Number(ultima[1].replace(',', '.')) * medida.factor
  if (!Number.isFinite(cantidad) || cantidad <= 0) return null
  const excepcion = EXCEPCIONES_UNIDAD.find((e) => e.patron.test(nombreProducto))
  return { cantidad, unidad: excepcion && medida.unidad !== 'un' ? excepcion.unidad : medida.unidad }
}

// Unidades en que se puede escribir una cantidad de un insumo, según cómo está guardado:
//  - insumo en gr o ml: solo esa unidad
//  - insumo en envases (un) con contenido conocido ("Harina 1kg"): gramos/ml del contenido, o envases
//  - insumo en envases sin contenido en el nombre ("Tomate fresco"): solo envases
//  - insumo en envases que traen unidades ("Caja 30 un"): 'sueltas' (huevos) o envases
export const unidadesParaEscribir = (nombreProducto, unidadProducto) => {
  if (!unidadProducto) return ['gr', 'ml', 'un']
  if (unidadProducto !== 'un') return [unidadProducto]
  const contenido = contenidoPorEnvase(nombreProducto)
  if (!contenido) return ['un']
  return [contenido.unidad === 'un' ? 'sueltas' : contenido.unidad, 'un']
}

// Nombre de cada opción en el selector: 'un' de un insumo con contenido es un envase (bandeja, saco, caja)
export const etiquetaUnidad = (valor, nombreProducto, unidadProducto) => {
  if (valor === 'sueltas') return 'unid. sueltas'
  if (valor === 'un' && unidadProducto === 'un' && contenidoPorEnvase(nombreProducto)) return 'envase'
  return valor
}

// Convierte lo escrito (p. ej. 80 gr) a la unidad en que se guarda el insumo (0,08 envases de 1 kg).
// Devuelve null si no se puede convertir. Se guarda con 2 decimales, como acepta la BD.
export const aUnidadDelInsumo = (cantidad, unidadEscrita, nombreProducto, unidadProducto) => {
  const n = Number(cantidad)
  if (!Number.isFinite(n)) return null
  if (unidadEscrita === unidadProducto) return Number(n.toFixed(2))
  const contenido = contenidoPorEnvase(nombreProducto)
  if (unidadProducto !== 'un' || !contenido) return null
  const coincide = unidadEscrita === 'sueltas' ? contenido.unidad === 'un' : contenido.unidad === unidadEscrita
  if (!coincide) return null
  return Number((n / contenido.cantidad).toFixed(2))
}

// Equivalente de una cantidad en envases: 0,08 envases de "Harina 1kg" -> "80 g"
export const equivalenteEnEnvases = (valor, nombreProducto) => {
  const contenido = contenidoPorEnvase(nombreProducto)
  const n = Number(valor)
  if (!contenido || !Number.isFinite(n)) return null
  const total = n * contenido.cantidad
  // Sin decimales de más: 300,3 ml -> 300 ml; en unidades sueltas (huevos) se redondea al entero
  const redondeado = contenido.unidad === 'un' || total >= 10 ? Math.round(total) : Number(total.toFixed(1))
  return formatearCantidad(redondeado, contenido.unidad)
}

// "0,08 un (80 g)": la cantidad en la unidad del insumo y, si es un envase, cuánto equivale en g, ml o unidades
export const formatearConEquivalente = (valor, unidadBase, nombreProducto) => {
  const base = formatearCantidad(valor, unidadBase)
  if (unidadBase !== 'un') return base
  const equivalente = equivalenteEnEnvases(valor, nombreProducto)
  return equivalente ? `${base} (${equivalente})` : base
}

// Opciones del selector al ingresar un lote: [{ valor, etiqueta, factor }] según la unidad base del insumo
export const opcionesDeEntrada = (unidadBase) => {
  const familia = FAMILIAS[unidadBase]
  if (!familia) return [{ valor: unidadBase || 'un', etiqueta: unidadBase || 'un', factor: 1 }]
  return [
    { valor: unidadBase, etiqueta: familia.chica, factor: 1 },
    { valor: familia.grande, etiqueta: familia.grande, factor: familia.factor },
  ]
}

// Convierte lo escrito por el usuario a la unidad base, sin errores de coma flotante.
// La BD guarda las cantidades con 2 decimales como máximo (NUMERIC(10,2)).
export const aUnidadBase = (cantidad, factor) => Number((Number(cantidad) * factor).toFixed(2))
