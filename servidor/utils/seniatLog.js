import crypto from 'crypto';

const HASH_BASE = '0'.repeat(64);

function construirHash({ usuario_login, rol_usuario, accion, recurso, detalle, hash_previo }) {
  const payload = JSON.stringify({
    usuario_login,
    rol_usuario,
    accion,
    recurso,
    detalle,
    hash_previo,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

export async function registrarEventoSeniat(db, evento) {
  const usuario_login = String(evento.usuario_login || 'SENIAT');
  const rol_usuario = String(evento.rol_usuario || 'SENIAT');
  const accion = String(evento.accion || 'CONSULTA');
  const recurso = String(evento.recurso || 'GENERAL');
  const detalle = evento.detalle ?? {};

  // Traer el hash previo de la tabla
  const { rows } = await db.query(
    `SELECT hash_integridad FROM logs_auditoria_inalterable ORDER BY creado_en DESC, id DESC LIMIT 1`
  );
  
  const hash_previo = rows[0]?.hash_integridad || HASH_BASE;
  const hash_integridad = construirHash({ usuario_login, rol_usuario, accion, recurso, detalle, hash_previo });

  // Inserción forzada en la tabla logs_auditoria_inalterable
  await db.query(
    `INSERT INTO logs_auditoria_inalterable (
      usuario_login, rol_usuario, accion, recurso, detalle, ip, user_agent, hash_previo, hash_integridad
    ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)`,
    [
      usuario_login,
      rol_usuario,
      accion,
      recurso,
      JSON.stringify(detalle),
      evento.ip || null,
      evento.user_agent || null,
      hash_previo,
      hash_integridad
    ]
  );
}
