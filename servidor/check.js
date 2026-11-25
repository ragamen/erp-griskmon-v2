import { pool } from './db.js';

async function run() {
  try {
    const res = await pool.query('SELECT usuario, password_hash, rol FROM emp_v080557848.usuarios_internos');
    console.log(res.rows);
  } catch (err) {
    console.error(err);
  } finally {
    process.exit(0);
  }
}
run();
