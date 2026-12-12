// Última opción de aire acondicionado elegida por el chofer en este dispositivo (valor inicial del registro)
const KEY = 'enlace_culiacan_driver_has_ac';

export function getLastAc() {
  try {
    return window.localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function rememberAc(value) {
  try {
    window.localStorage.setItem(KEY, value ? '1' : '0');
  } catch {
    /* sin almacenamiento: se usa el valor del servidor */
  }
}
