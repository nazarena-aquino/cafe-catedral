import { Pool } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

export const db = {
  query: async (text: string, params?: unknown[]) => {
    const result = await pool.query(text, params);
    return result;
  },
  getClient: async () => {
    return await pool.connect();
  },
};

export default pool;