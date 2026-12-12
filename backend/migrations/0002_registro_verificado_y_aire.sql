-- Registro de choferes con correo y teléfono verificados, validación de licencia e INE,
-- y dato de aire acondicionado de la unidad.

ALTER TABLE drivers
  ADD COLUMN email TEXT,
  ADD COLUMN email_verified_at TEXT,
  ADD COLUMN phone_verified_at TEXT,
  -- La clave de elector (INE) no se guarda: solo su huella HMAC (evita duplicados) y los últimos 4 caracteres
  ADD COLUMN ine_hash TEXT,
  ADD COLUMN ine_last4 TEXT,
  -- Resultado de la validación contra el padrón: unchecked | verified | unavailable
  ADD COLUMN license_check TEXT NOT NULL DEFAULT 'unchecked' CHECK (license_check IN ('unchecked', 'verified', 'unavailable')),
  ADD COLUMN ine_check TEXT NOT NULL DEFAULT 'unchecked' CHECK (ine_check IN ('unchecked', 'verified', 'unavailable')),
  ADD COLUMN docs_check_mode TEXT,
  ADD COLUMN docs_checked_at TEXT,
  ADD COLUMN has_ac INTEGER NOT NULL DEFAULT 0 CHECK (has_ac IN (0, 1));

CREATE UNIQUE INDEX uq_drivers_email ON drivers (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX uq_drivers_ine ON drivers (ine_hash) WHERE ine_hash IS NOT NULL;

-- Registros en curso: el chofer verifica correo y teléfono antes de crear su perfil.
-- Los códigos se guardan solo como huella (HMAC) y vencen; nunca en texto claro.
CREATE TABLE driver_registrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  email_code_hash TEXT,
  email_code_expires_ms BIGINT,
  email_attempts INTEGER NOT NULL DEFAULT 0,
  email_sends INTEGER NOT NULL DEFAULT 0,
  email_last_sent_ms BIGINT,
  email_verified_at TEXT,
  phone_code_hash TEXT,
  phone_code_expires_ms BIGINT,
  phone_attempts INTEGER NOT NULL DEFAULT 0,
  phone_sends INTEGER NOT NULL DEFAULT 0,
  phone_last_sent_ms BIGINT,
  phone_verified_at TEXT,
  license_hash TEXT,
  ine_hash TEXT,
  ine_last4 TEXT,
  license_check TEXT,
  ine_check TEXT,
  docs_mode TEXT,
  docs_attempts INTEGER NOT NULL DEFAULT 0,
  created_ms BIGINT NOT NULL,
  expires_ms BIGINT NOT NULL,
  consumed_ms BIGINT
);
CREATE INDEX idx_driver_registrations_email ON driver_registrations (lower(email), created_ms);
CREATE INDEX idx_driver_registrations_phone ON driver_registrations (phone, created_ms);

CREATE TABLE app_secrets (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
