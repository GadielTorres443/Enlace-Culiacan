import { flushSync } from 'react-dom';

// Fundido al cambiar tema o modo claro/oscuro. El navegador cruza la imagen anterior con la
// nueva, así que no deja transiciones permanentes ni anima el diseño. Sin soporte o con
// "reducir movimiento", el cambio es inmediato.
export function withThemeFade(update) {
  if (
    !document.startViewTransition ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    update();
    return;
  }
  document.startViewTransition(() => flushSync(update));
}
