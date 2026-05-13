import { Pool } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

if (!process.env.DATABASE_URL) {
  throw new Error('❌ DATABASE_URL no configurada en .env');
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

// Simulamos la interfaz de supabaseAdmin para no cambiar todos los controllers
export const supabaseAdmin = {
  from: (table: string) => new QueryBuilder(pool, table),
  storage: {
    from: (bucket: string) => ({
      upload: async (path: string, buffer: Buffer, options?: { contentType?: string; upsert?: boolean }) => {
        // Para storage seguís necesitando Supabase o Cloudinary
        throw new Error('Storage no disponible con Neon. Usá URLs externas para imágenes.');
      },
      getPublicUrl: (path: string) => ({
        data: { publicUrl: '' }
      }),
    }),
  },
};

export default supabaseAdmin;

// ========================
// Query Builder
// ========================
class QueryBuilder {
  private pool: Pool;
  private table: string;
  private conditions: string[] = [];
  private params: unknown[] = [];
  private selectFields = '*';
  private orderByClause = '';
  private limitClause = '';
  private offsetClause = '';
  private isSingle = false;
  private countOnly = false;
  private operation: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private insertData: Record<string, unknown> = {};
  private updateData: Record<string, unknown> = {};
  private returnFields = '';
  private headOnly = false;

  constructor(pool: Pool, table: string) {
    this.pool = pool;
    this.table = table;
  }

  select(fields = '*', options?: { count?: string; head?: boolean }) {
    this.selectFields = fields.replace(/\*/g, 'tbl.*').replace(/,\s*(\w+)\(([^)]+)\)/g, '');
    this.operation = 'select';
    if (options?.head) this.headOnly = true;
    return this;
  }

  insert(data: Record<string, unknown>) {
    this.operation = 'insert';
    this.insertData = data;
    return this;
  }

  update(data: Record<string, unknown>) {
    this.operation = 'update';
    this.updateData = data;
    return this;
  }

  delete() {
    this.operation = 'delete';
    return this;
  }

  eq(field: string, value: unknown) {
    this.params.push(value);
    this.conditions.push(`${field} = $${this.params.length}`);
    return this;
  }

  in(field: string, values: unknown[]) {
    const placeholders = values.map((_, i) => `$${this.params.length + i + 1}`).join(', ');
    this.params.push(...values);
    this.conditions.push(`${field} IN (${placeholders})`);
    return this;
  }

  gte(field: string, value: unknown) {
    this.params.push(value);
    this.conditions.push(`${field} >= $${this.params.length}`);
    return this;
  }

  lte(field: string, value: unknown) {
    this.params.push(value);
    this.conditions.push(`${field} <= $${this.params.length}`);
    return this;
  }

  order(field: string, options?: { ascending?: boolean }) {
    this.orderByClause = `ORDER BY ${field} ${options?.ascending === false ? 'DESC' : 'ASC'}`;
    return this;
  }

  range(from: number, to: number) {
    this.offsetClause = `OFFSET ${from}`;
    this.limitClause = `LIMIT ${to - from + 1}`;
    return this;
  }

  limit(n: number) {
    this.limitClause = `LIMIT ${n}`;
    return this;
  }

  single() {
    this.isSingle = true;
    this.limitClause = 'LIMIT 1';
    return this;
  }

  async execute(): Promise<{ data: any; error: any; count?: number }> {
    try {
      let query = '';
      const whereClause = this.conditions.length > 0 ? `WHERE ${this.conditions.join(' AND ')}` : '';
  
      if (this.operation === 'select') {
        query = `SELECT * FROM ${this.table} ${whereClause} ${this.orderByClause} ${this.limitClause} ${this.offsetClause}`;
        const result = await this.pool.query(query, this.params);
        const data = this.isSingle ? (result.rows[0] || null) : result.rows;
        return { data, error: null, count: result.rowCount ?? 0 };
      }
  
      if (this.operation === 'insert') {
        const keys = Object.keys(this.insertData);
        const values = Object.values(this.insertData);
        const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
        query = `INSERT INTO ${this.table} (${keys.join(', ')}) VALUES (${placeholders}) RETURNING *`;
        const result = await this.pool.query(query, values);
        return { data: result.rows[0], error: null };
      }
  
      if (this.operation === 'update') {
        const keys = Object.keys(this.updateData);
        const values = Object.values(this.updateData);
        const setClause = keys.map((k, i) => `${k} = $${i + 1}`).join(', ');
        const adjustedConditions = this.conditions.map(c =>
          c.replace(/\$(\d+)/g, (_, n) => `$${parseInt(n) + values.length}`)
        );
        const adjustedWhere = adjustedConditions.length > 0 ? `WHERE ${adjustedConditions.join(' AND ')}` : '';
        const allParams = [...values, ...this.params];
        query = `UPDATE ${this.table} SET ${setClause} ${adjustedWhere} RETURNING *`;
        const result = await this.pool.query(query, allParams);
        return { data: this.isSingle ? result.rows[0] : result.rows, error: null };
      }
  
      if (this.operation === 'delete') {
        query = `DELETE FROM ${this.table} ${whereClause}`;
        await this.pool.query(query, this.params);
        return { data: null, error: null };
      }
  
      return { data: null, error: null };
    } catch (err) {
      return { data: null, error: err };
    }
  }
  
  then(resolve: (value: { data: any; error: any; count?: number }) => void, reject?: (reason: unknown) => void) {
    return this.execute().then(resolve, reject);
  }
}