// Muestra la llave de huellas (INE, licencia y códigos) para copiarla a APP_SECRET en .env:  npm run clave
// Los respaldos no la incluyen a propósito: junto con los datos permitiría probar claves de elector.
import { closeDb } from './conexion.mjs';
import { getAppSecret } from './registro/secretos.mjs';

console.log(process.env.APP_SECRET ? 'APP_SECRET ya está definida en el entorno.' : `APP_SECRET=${await getAppSecret()}`);
await closeDb();
