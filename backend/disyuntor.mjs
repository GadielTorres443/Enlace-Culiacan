// Disyuntor para servicios externos: tras varios fallos seguidos deja de consultarlos un rato,
// para que cada búsqueda no espere su tiempo límite completo mientras el servicio está caído.
export function crearDisyuntor({ fallos = 3, pausaMs = 60000 } = {}) {
  let seguidos = 0;
  let abiertoHasta = 0;
  return {
    get abierto() {
      return Date.now() < abiertoHasta;
    },
    ok() {
      seguidos = 0;
    },
    fallo() {
      seguidos += 1;
      if (seguidos >= fallos) {
        abiertoHasta = Date.now() + pausaMs;
        seguidos = 0;
      }
    },
  };
}
