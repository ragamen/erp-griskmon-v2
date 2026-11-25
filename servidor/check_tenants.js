import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const { Client } = pg;

const client = new Client({
  user:     process.env.DB_USER,
  host:     process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: String(process.env.DB_PASS || ""), 
  port:     parseInt(process.env.DB_PORT || "5432"),
});

async function main() {
  try {
    await client.connect();
    console.log('Conectado a la base de datos...');
    const res = await client.query('SELECT rif, nombre_empresa, industria, subdominio FROM public.suscriptores');
    console.log('Inquilinos registrados:');
    console.log(res.rows);
  } catch (err) {
    console.error('Error:', err.message);
  } finally {
    await client.end();
  }
}

main();
