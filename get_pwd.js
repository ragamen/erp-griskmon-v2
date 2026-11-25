import { pool } from './servidor/db.js';

async function run() {
  try {
    const res = await pool.query("SELECT rif, nombre_empresa, password FROM public.suscriptores WHERE rif = 'V-080557848'");
    console.log(res.rows);
  } catch (err) {
    console.error(err);
  } finally {
    process.exit(0);
  }
}
run();
