import React from 'react';
import DriverApp from './DriverApp';
import DriverDemo from './DriverDemo';

// La app del chofer real o su Modo DEMO. Ambas viajan en el mismo paquete para que
// el cambio sea inmediato y se pueda animar; `key` reinicia el estado al alternar.
export default function DriverStation({ demo, ...props }) {
  return demo ? <DriverDemo key="demo" {...props} /> : <DriverApp key="real" {...props} />;
}
