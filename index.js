const fs = require('fs');
const path = require('path');
const sql = require('mssql/msnodesqlv8');

// Reutiliza Chrome o Edge del sistema para evitar descargas adicionales de Puppeteer
const browserPaths = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];
const executablePath = browserPaths.find((p) => fs.existsSync(p));

const jsreport = require('jsreport')(
  executablePath
    ? { chrome: { launchOptions: { executablePath } } }
    : {}
);

const dbConfig = {
  connectionString: 'Driver={SQL Server};Server=(local);Database=AdventureWorks2019;Trusted_Connection=yes;'
};

const CONSULTA_SQL = `
  SELECT
    pc.Name AS Categoria,
    p.Name AS Producto,
    SUM(sod.OrderQty) AS CantidadTotalVendida,
    SUM(sod.LineTotal) AS MontoTotalVentas
  FROM Sales.SalesOrderHeader soh
  INNER JOIN Sales.SalesOrderDetail sod
    ON soh.SalesOrderID = sod.SalesOrderID
  INNER JOIN Production.Product p
    ON sod.ProductID = p.ProductID
  INNER JOIN Production.ProductSubcategory psc
    ON p.ProductSubcategoryID = psc.ProductSubcategoryID
  INNER JOIN Production.ProductCategory pc
    ON psc.ProductCategoryID = pc.ProductCategoryID
  WHERE soh.OrderDate >= @fechaInicio
    AND soh.OrderDate <= @fechaFin
  GROUP BY pc.Name, p.Name
  ORDER BY pc.Name ASC, MontoTotalVentas DESC;
`;

function formatoNumero(valor, decimales = 2) {
  return Number(valor).toLocaleString('en-US', {
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales
  });
}

/**
 * Agrupa los resultados planos de SQL por categoría y calcula
 * el precio promedio por unidad y la clasificación de venta (> 500 unidades).
 */
function agruparPorCategoria(rows) {
  const mapa = new Map();
  let totalUnidades = 0;
  let totalGeneral = 0;

  for (const row of rows) {
    const cantidad = Number(row.CantidadTotalVendida);
    const monto = Number(row.MontoTotalVentas);
    const precioPromedio = cantidad > 0 ? monto / cantidad : 0;
    const esAltaVenta = cantidad > 500;

    totalUnidades += cantidad;
    totalGeneral += monto;

    if (!mapa.has(row.Categoria)) {
      mapa.set(row.Categoria, {
        categoria: row.Categoria,
        subtotal: 0,
        productos: []
      });
    }

    const grupo = mapa.get(row.Categoria);
    grupo.subtotal += monto;
    grupo.productos.push({
      producto: row.Producto,
      cantidadFormateada: formatoNumero(cantidad, 0),
      montoFormateado: formatoNumero(monto, 2),
      precioPromedioFormateado: formatoNumero(precioPromedio, 2),
      esAltaVenta,
      clasificacion: esAltaVenta ? 'Alta Venta' : 'Baja Venta'
    });
  }

  const categorias = Array.from(mapa.values()).map((g) => ({
    ...g,
    subtotalFormateado: formatoNumero(g.subtotal, 2)
  }));

  return {
    categorias,
    totalCategorias: categorias.length,
    totalProductos: rows.length,
    totalUnidades: formatoNumero(totalUnidades, 0),
    totalGeneral: formatoNumero(totalGeneral, 2)
  };
}

async function generarReporte(pool, fechaInicio, fechaFin, nombreArchivo) {
  console.log(`\nConsultando ventas del ${fechaInicio} al ${fechaFin}...`);
  // Se usa VarChar(10) en formato ISO para compatibilidad con el controlador ODBC estándar
  const result = await pool
    .request()
    .input('fechaInicio', sql.VarChar(10), fechaInicio)
    .input('fechaFin', sql.VarChar(10), fechaFin)
    .query(CONSULTA_SQL);

  const datosAgrupados = agruparPorCategoria(result.recordset);
  const templatePath = path.join(__dirname, 'templates', 'reporte-ventas.hbs');
  const templateHtml = fs.readFileSync(templatePath, 'utf8');

  const fechaActual = new Date().toLocaleDateString('es-CR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });

  const out = await jsreport.render({
    template: {
      content: templateHtml,
      engine: 'handlebars',
      recipe: 'chrome-pdf',
      chrome: {
        displayHeaderFooter: true,
        marginTop: '15mm',
        marginBottom: '18mm',
        marginLeft: '10mm',
        marginRight: '10mm',
        headerTemplate: '<div></div>',
        footerTemplate: `
          <div style="width: 100%; font-size: 9px; color: #6b7280; padding: 0 15mm; display: flex; justify-content: space-between; font-family: Arial, sans-serif;">
            <span>Reporte generado para fines académicos</span>
            <span>Página <span class="pageNumber"></span> de <span class="totalPages"></span></span>
          </div>
        `
      }
    },
    data: {
      fechaActual,
      fechaInicio,
      fechaFin,
      ...datosAgrupados
    }
  });

  const outputDir = path.join(__dirname, 'output');
  fs.mkdirSync(outputDir, { recursive: true });
  const outputPath = path.join(outputDir, nombreArchivo);
  fs.writeFileSync(outputPath, out.content);
  console.log(`PDF generado: ${outputPath} (${result.recordset.length} productos)`);
}

async function main() {
  await jsreport.init();
  const pool = await sql.connect(dbConfig);

  try {
    await generarReporte(pool, '2011-01-01', '2011-12-31', 'reporte_ventas_2011.pdf');
    await generarReporte(pool, '2013-01-01', '2013-06-30', 'reporte_ventas_2013_S1.pdf');
  } finally {
    await pool.close();
    await jsreport.close();
  }
}

main().catch((err) => {
  console.error('Error al generar el reporte:', err);
  process.exit(1);
});
