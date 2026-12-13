-- Las sesiones del panel se guardan solo como huella SHA-256: una copia de la base ya no sirve para entrar.
-- Las sesiones abiertas se conservan convertidas.
UPDATE gov_sessions SET token = encode(sha256(convert_to(token, 'UTF8')), 'hex');
