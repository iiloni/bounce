import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { env } from '../env';
import * as schema from './schema';
import { nudgeWalAfterCommits } from './walNudge';

// A connection that is cut off while it asks for the types of arrays throws where nobody catches it,
// which would stop the server. So a query cannot send or read an array: pass a list as JSON.
export const sql = postgres(env.DATABASE_URL, { fetch_types: false });
nudgeWalAfterCommits(sql);

export const db = drizzle(sql, { schema, casing: 'snake_case' });

export type Db = typeof db;
export type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];
