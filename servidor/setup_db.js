import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const { Client } = pg;

const client = new Client({
  user:     process.env.DB_USER,
  host:     process.env.DB_HOST,
  database: 'postgres',
  password: String(process.env.DB_PASS || ""), 
  port:     parseInt(process.env.DB_PORT || "5432"),
});

async function main() {
  try {
    await client.connect();
    console.log('Conectado a PostgreSQL para verificar base de datos...');
    
    const dbName = process.env.DB_NAME || 'erp_griskmon_v2';
    
    // Verificar si la base de datos existe
    const res = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    
    if (res.rows.length === 0) {
      console.log(`Creando base de datos ${dbName}...`);
      await client.query(`CREATE DATABASE "${dbName}"`);
      console.log(`✅ Base de datos ${dbName} creada con éxito.`);
    } else {
      console.log(`La base de datos ${dbName} ya existe.`);
    }
  } catch (error) {
    console.error('Error al configurar la base de datos:', error.message);
  } finally {
    await client.end();
  }
}

main();
