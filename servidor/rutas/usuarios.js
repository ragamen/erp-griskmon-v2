import { Router } from 'express';
import { registrarEventoSeniat } from '../utils/seniatLog.js';

export const usuariosRouter = Router();

// 1. Listar usuarios internos de la empresa
usuariosRouter.get('/', async (req, res) => {
  try {
    const { rows } = await req.db.query(
      `SELECT id, usuario, nombre_completo, rol, centro_costo, activo, creado_el 
       FROM usuarios_internos 
       ORDER BY creado_el DESC`
    );
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 2. Crear un usuario interno (Dueño o Gerente general puede)
usuariosRouter.post('/', async (req, res) => {
  const { usuario, password, nombre_completo, rol, centro_costo } = req.body;

  if (!usuario || !password || !nombre_completo || !rol || !centro_costo) {
    return res.status(400).json({ error: 'Faltan campos requeridos (usuario, password, nombre_completo, rol, centro_costo)' });
  }

  const solicitanteRol = req.headers['x-user-rol'] || 'Dueño';

  if (!['Dueño', 'GerenteGeneral', 'Gerente'].includes(solicitanteRol)) {
    return res.status(403).json({ error: 'Permisos insuficientes para crear usuarios.' });
  }

  try {
    const existe = await req.db.query(
      'SELECT id FROM usuarios_internos WHERE usuario = $1', [usuario]
    );
    if (existe.rows.length > 0) {
      return res.status(409).json({ error: `El usuario "${usuario}" ya se encuentra registrado.` });
    }

    const { rows } = await req.db.query(
      `INSERT INTO usuarios_internos (usuario, password_hash, nombre_completo, rol, centro_costo)
       VALUES ($1, $2, $3, $4, $5) 
       RETURNING id, usuario, nombre_completo, rol, centro_costo`,
      [usuario, password, nombre_completo, rol, centro_costo]
    );

    res.status(201).json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 3. Modificar usuario
usuariosRouter.put('/:id', async (req, res) => {
  const { id } = req.params;
  const { nombre_completo, rol, centro_costo, password } = req.body;

  try {
    const campos = [];
    const valores = [];
    let idx = 1;

    if (nombre_completo) { campos.push(`nombre_completo = $${idx++}`); valores.push(nombre_completo); }
    if (rol)             { campos.push(`rol = $${idx++}`); valores.push(rol); }
    if (centro_costo)    { campos.push(`centro_costo = $${idx++}`); valores.push(centro_costo); }
    if (password)        { campos.push(`password_hash = $${idx++}`); valores.push(password); }

    if (campos.length === 0) return res.status(400).json({ error: 'Nada que actualizar.' });

    valores.push(id);
    await req.db.query(
      `UPDATE usuarios_internos SET ${campos.join(', ')} WHERE id = $${idx}`,
      valores
    );

    res.json({ success: true, mensaje: 'Usuario actualizado con éxito.' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 4. Activar / Desactivar usuario
usuariosRouter.patch('/:id/estado', async (req, res) => {
  const { id } = req.params;
  const { activo } = req.body;
  try {
    await req.db.query(
      'UPDATE usuarios_internos SET activo = $1 WHERE id = $2',
      [activo, id]
    );
    res.json({ success: true, mensaje: `Usuario ${activo ? 'activado' : 'inhabilitado'}.` });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 5. Login interno de cajero / mesero / recepcionista (Portal 2)
usuariosRouter.post('/login', async (req, res) => {
  const { usuario, password } = req.body;

  if (!usuario || !password) {
    return res.status(400).json({ error: 'Usuario y contraseña son requeridos.' });
  }

  try {
    const { rows } = await req.db.query(
      `SELECT id, usuario, nombre_completo, rol, centro_costo, activo, password_hash
       FROM usuarios_internos 
       WHERE LOWER(usuario) = LOWER($1)`,
      [usuario]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: 'Credenciales inválidas.' });
    }

    const user = rows[0];
    if (user.password_hash !== password) {
      return res.status(401).json({ error: 'Credenciales inválidas.' });
    }

    if (!user.activo) {
      return res.status(403).json({ error: 'Usuario inhabilitado por el administrador.' });
    }

    const { password_hash: _omit, ...safeUser } = user;

    // Si es auditor SENIAT o Auditor fiscal, dejamos logs inalterables
    if (['SENIAT', 'Auditor'].includes(safeUser.rol)) {
      try {
        await registrarEventoSeniat(req.db, {
          usuario_login: safeUser.usuario,
          rol_usuario: safeUser.rol,
          accion: 'LOGIN',
          recurso: 'AUTH',
          detalle: { exito: true },
          ip: req.ip,
          user_agent: req.headers['user-agent']
        });
      } catch (auditErr) {
        console.error('[AUDITORIA SENIAT LOG ERROR]', auditErr.message);
      }
    }

    res.json(safeUser);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 6. Login de SENIAT con clave del RIF
usuariosRouter.post('/login-seniat', async (req, res) => {
  const { password } = req.body;

  if (!password) {
    return res.status(400).json({ error: 'La clave SENIAT es obligatoria.' });
  }

  try {
    const { rows } = await req.db.query(
      `SELECT id, usuario, nombre_completo, rol, centro_costo, activo, password_hash
       FROM usuarios_internos
       WHERE rol = 'SENIAT' AND activo = TRUE
       LIMIT 1`
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'No se encuentra configurado el acceso SENIAT para esta empresa.' });
    }

    const user = rows[0];
    if (user.password_hash !== password) {
      return res.status(401).json({ error: 'Clave de auditoría incorrecta.' });
    }

    const { password_hash: _omit, ...safeUser } = user;

    // Inserción forzada de log de acceso inalterable (Providencia 00121)
    await registrarEventoSeniat(req.db, {
      usuario_login: safeUser.usuario,
      rol_usuario: safeUser.rol,
      accion: 'LOGIN_SENIAT_AUDIT',
      recurso: 'AUTH_BLOQUEADA',
      detalle: { exito: true, modo: 'auditoria_seniat' },
      ip: req.ip,
      user_agent: req.headers['user-agent']
    });

    res.json(safeUser);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

export default usuariosRouter;
