import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const { Pool } = pg;

export const pool = new Pool({
  user:     process.env.DB_USER,
  host:     process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: String(process.env.DB_PASS || ""), 
  port:     parseInt(process.env.DB_PORT || "5432"),
});

// Verificar conexión e inicializar la base de datos si es necesario
pool.query('SELECT NOW()')
  .then(() => {
    console.log(`Connected successfully to database: ${process.env.DB_NAME}`);
  })
  .catch(err => {
    console.error(`Error connecting to database ${process.env.DB_NAME}:`, err.message);
  });
